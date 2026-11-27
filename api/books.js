// Vercel 서버리스 함수: 도서 검색 중계
// - 1차: 카카오(Daum) 책 검색
// - 결과가 부족하면(MIN_RESULTS 미만) 국립중앙도서관 ISBN 서지정보 API, Google Books API로 보완
// - ISBN 기준으로 중복 제거
// - API 키는 환경변수로만 관리 (브라우저에 노출되지 않음)
//
// 환경변수
//   KAKAO_REST_API_KEY   카카오 디벨로퍼스 REST API 키 (필수)
//   NL_CERT_KEY          국립중앙도서관 ISBN 서지정보 API 인증키 (선택)
//   GOOGLE_BOOKS_API_KEY Google Books API 키 (선택, 없어도 소량 호출 가능)
//
// 요청: GET /api/books?query=검색어&target=all|title|author|isbn

const MIN_RESULTS = 5;
const MAX_RESULTS = 20;
const TIMEOUT_MS = 4000;

const clean = s => String(s ?? '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const https = u => (u ? String(u).replace(/^http:\/\//, 'https://') : '');
const digits = s => String(s || '').replace(/[^0-9Xx]/g, '').toUpperCase();

// ISBN-10 → ISBN-13 (중복 비교용)
function toIsbn13(raw) {
  const d = digits(raw);
  if (d.length === 13) return d;
  if (d.length !== 10) return '';
  const core = '978' + d.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += +core[i] * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}
function pickIsbn13(list) {
  for (const x of list) { const v = toIsbn13(x); if (v) return v; }
  return '';
}
const isIsbnQuery = q => /^(\d{9}[\dX]|\d{13})$/i.test(digits(q)) && digits(q).length === String(q).replace(/[-\s]/g, '').length;

function normDate(s) {
  const d = String(s || '').replace(/[^0-9]/g, '');
  if (d.length >= 8) return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  if (d.length >= 6) return `${d.slice(0, 4)}-${d.slice(4, 6)}`;
  return d.slice(0, 4);
}

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

// 1) 카카오 책 검색 — GET https://dapi.kakao.com/v3/search/book
async function kakao(query, target) {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key) return [];
  const t = { title: 'title', author: 'person', isbn: 'isbn' }[target];
  const p = new URLSearchParams({ query: target === 'isbn' ? digits(query) : query, size: '20' });
  if (t) p.set('target', t);
  const j = await getJson('https://dapi.kakao.com/v3/search/book?' + p, { Authorization: 'KakaoAK ' + key });
  return (j.documents || []).map(d => ({
    title: clean(d.title),
    authors: (d.authors || []).map(clean).filter(Boolean),
    translators: (d.translators || []).map(clean).filter(Boolean),
    publisher: clean(d.publisher),
    date: normDate(d.datetime),
    description: cut(clean(d.contents), 300),
    isbn: pickIsbn13(String(d.isbn || '').split(' ')),
    thumbnail: https(d.thumbnail),
    link: https(d.url),
    source: 'kakao'
  }));
}

// 2) 국립중앙도서관 ISBN 서지정보 — GET https://www.nl.go.kr/seoji/SearchApi.do
async function nl(query, target) {
  const key = process.env.NL_CERT_KEY;
  if (!key) return [];
  const p = new URLSearchParams({ cert_key: key, result_style: 'json', page_no: '1', page_size: '10' });
  if (target === 'isbn') p.set('isbn', digits(query));
  else if (target === 'author') p.set('author', query);
  else p.set('title', query);
  const j = await getJson('https://www.nl.go.kr/seoji/SearchApi.do?' + p);
  const docs = j.docs || j.DOCS || [];
  return docs.map(d => ({
    title: clean(d.TITLE),
    authors: clean(d.AUTHOR) ? [clean(d.AUTHOR)] : [],
    translators: [],
    publisher: clean(d.PUBLISHER),
    date: normDate(d.PUBLISH_PREDATE),
    description: cut(clean(d.BOOK_INTRODUCTION || d.BOOK_SUMMARY || ''), 300),
    isbn: pickIsbn13([d.EA_ISBN, d.SET_ISBN]),
    thumbnail: https(d.TITLE_URL),
    link: '',
    source: 'nl'
  }));
}

// 3) Google Books — GET https://www.googleapis.com/books/v1/volumes
async function google(query, target) {
  const q = target === 'isbn' ? 'isbn:' + digits(query) : target === 'author' ? 'inauthor:' + query : target === 'title' ? 'intitle:' + query : query;
  const p = new URLSearchParams({ q, maxResults: '20', printType: 'books' });
  if (process.env.GOOGLE_BOOKS_API_KEY) p.set('key', process.env.GOOGLE_BOOKS_API_KEY);
  const j = await getJson('https://www.googleapis.com/books/v1/volumes?' + p);
  return (j.items || []).map(it => {
    const v = it.volumeInfo || {};
    const ids = (v.industryIdentifiers || []).filter(x => /ISBN/.test(x.type)).map(x => x.identifier);
    return {
      title: clean([v.title, v.subtitle].filter(Boolean).join(': ')),
      authors: (v.authors || []).map(clean).filter(Boolean),
      translators: [],
      publisher: clean(v.publisher),
      date: normDate(v.publishedDate),
      description: cut(clean(v.description), 300),
      isbn: pickIsbn13(ids),
      thumbnail: https(v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail),
      link: https(v.canonicalVolumeLink || v.infoLink),
      source: 'google'
    };
  });
}

// ISBN 기준 중복 제거. 먼저 나온(우선순위 높은) 결과를 남기고, 빈 칸은 뒤 결과로 채움
function merge(lists) {
  const out = [];
  const byKey = new Map();
  for (const list of lists) for (const b of list) {
    if (!b.title) continue;
    const key = b.isbn || 't:' + b.title.replace(/\s/g, '').toLowerCase() + '|' + (b.authors[0] || '').replace(/\s/g, '').toLowerCase();
    const prev = byKey.get(key);
    if (prev) {
      for (const f of ['publisher', 'date', 'description', 'thumbnail', 'link']) if (!prev[f] && b[f]) prev[f] = b[f];
      if (!prev.authors.length && b.authors.length) prev.authors = b.authors;
      continue;
    }
    byKey.set(key, b);
    out.push(b);
  }
  return out.slice(0, MAX_RESULTS);
}

export default async function handler(req, res) {
  const query = String(req.query.query || '').trim().slice(0, 100);
  let target = String(req.query.target || 'all');
  if (!['all', 'title', 'author', 'isbn'].includes(target)) target = 'all';
  if (!query) return res.status(400).json({ error: '검색어가 필요해요.' });
  if (target === 'all' && isIsbnQuery(query)) target = 'isbn';
  if (!process.env.KAKAO_REST_API_KEY) return res.status(500).json({ error: 'KAKAO_REST_API_KEY 환경변수가 없어요.' });

  const used = [];
  const safe = async (name, fn) => { try { const r = await fn(query, target); if (r.length) used.push(name); return r; } catch { return []; } };

  const first = await safe('kakao', kakao);
  let lists = [first];
  if (merge([first]).length < MIN_RESULTS) {
    const [a, b] = await Promise.all([safe('nl', nl), safe('google', google)]);
    lists = [first, a, b];
  }
  const documents = merge(lists);

  res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
  return res.status(200).json({ source: 'books-proxy', sources: used, target, documents });
}
