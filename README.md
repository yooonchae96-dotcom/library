# 나의 도서관 투어

## 파일 구성
- `index.html` — 앱 전체 (화면, 스타일, 스크립트)
- `sgg.json` — 투어 지도에 그리는 시·군·구 경계 (통계청 2018 경계, southkorea-maps 공개 데이터를 단순화)
- `api/books.js` — Vercel 서버리스 함수. 카카오 → 국립중앙도서관 → Google Books 순으로 도서를 검색
- `package.json` — `api/books.js`를 ES 모듈로 실행하기 위한 설정

## 도서 검색 켜기 (Vercel)
`api/books.js`가 서버에서 도서 API를 대신 호출합니다. 키는 Vercel 환경변수에만 넣고, HTML·JavaScript에는 넣지 않습니다.

| 환경변수 | 어디서 받나 | 필수 |
|---|---|---|
| `KAKAO_REST_API_KEY` | 카카오 디벨로퍼스 > 내 애플리케이션 > REST API 키 (`KakaoAK` 앞말 없이) | 필수 |
| `NL_CERT_KEY` | 국립중앙도서관 Open API 인증키 신청 (ISBN 서지정보 API) | 선택 |
| `GOOGLE_BOOKS_API_KEY` | Google Cloud Console > Books API 사용 설정 후 API 키 | 선택 |

Vercel 프로젝트 > Settings > Environment Variables에 넣고 다시 배포하면 됩니다.

### 동작
- 검색 기준: 전체 / 도서명 / 저자명 / ISBN. 전체에 ISBN 숫자를 넣으면 자동으로 ISBN 검색이 됩니다.
- 입력을 멈추고 500ms가 지나면 자동으로 검색합니다 (Enter·찾기 버튼은 즉시).
- 카카오 결과가 5권 미만이면 국립중앙도서관과 Google Books 결과를 함께 가져와 보완합니다.
- ISBN-13 기준으로 중복을 제거합니다 (ISBN-10은 13자리로 바꿔 비교). ISBN이 없으면 제목+첫 저자로 비교합니다.
- 결과 카드: 표지, 제목, 저자(옮긴이), 출판사, 출판일, 책 소개(3줄), 출처, 상세 보기 링크.
- 결과가 없으면 아래 직접 입력 칸으로 안내합니다.

### 데이터·이미지 이용 원칙 (코드에 반영한 것)
- 각 결과 카드와 목록 하단에 출처를 표시합니다 (Daum 책 검색(Kakao) / 국립중앙도서관 / Google Books).
- 표지는 각 서비스가 준 주소로 그대로 보여 주며, 이미지를 내려받거나 다시 올리지 않습니다.
- 책 소개 글은 화면에 보여 주기만 하고 저장하지 않습니다. 저장하는 것은 사용자가 고른 책의 기본 서지정보(제목, 저자, 출판사, 출판일, ISBN, 표지 주소, 출처)뿐입니다.
- 서버 응답은 하루 동안 캐시해 호출량을 줄입니다.
- 배포 전에 각 서비스의 최신 이용약관(카카오 검색 API 운영정책, 국립중앙도서관 Open API 이용 조건, Google Books API 서비스 약관)을 직접 확인하세요. 특히 상업적 이용·표지 이미지 표시 조건은 서비스마다 다를 수 있습니다.

## Firebase로 옮길 때 바꿀 곳
앱은 Claude 전용 기능 세 가지를 씁니다. `index.html` 맨 아래 boot 부분과 각 호출 위치를 바꾸면 됩니다.

| 지금 (Claude) | Firebase로 바꿀 것 |
|---|---|
| `claude.use('db')` — `libs` 컬렉션, `meta/catalog` 문서 | Firestore. `collection().doc().set/update/delete`, `onSnapshot` 형태가 거의 같아서 compat SDK를 쓰면 수정이 적습니다. |
| `claude.use('assets')` — 사진, 공공데이터 JSON 업로드 | Firebase Storage. 지금은 문서에 asset id를 저장하고 `/_blob/{id}`로 표시하므로, Storage 다운로드 URL(또는 경로)을 저장하도록 바꿉니다. |
| `claude.use('sample')` — Claude 책 찾기 (`/api/books`가 없을 때만 사용) | 배포 후에는 쓰이지 않으므로 지워도 됩니다. |

## 지금 저장된 데이터 옮기기
목록(60곳), 별점, 읽은 책, 사진은 현재 Claude 저장소에 있습니다. 옮길 때가 되면 Claude에게 "도서관 투어 데이터를 JSON으로 내보내 줘"라고 요청하면 Firestore에 넣을 수 있는 형태로 꺼내 줄 수 있습니다. 사진 파일도 함께 내려받아야 합니다.
