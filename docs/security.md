# 보안 (Security)

## 개요
누룽지도의 보안 점검 결과·패치 진행 상황·후속 백로그를 한 곳에서 추적한다.

권한 모델 변경(팀 owner 자율 수정 + 긴급구인 토글) 직전 점검에서, 사용자 입력이 그대로 `innerHTML`로 박히는 저장형 XSS 결함과 인증·권한 룰 부족 사항이 다수 발견되어 4개 phase로 순차 패치한다.

## 위협 모델
- **저장형 XSS**: 팀 등록자가 자기 팀 필드(`name`, `urgent_msg`, `link`, `insta`, `id` 등)에 악성 페이로드를 박아두면 그 팀을 본 모든 방문자가 공격 대상이 된다.
- **권한 우회**: 클라이언트 PIN 검사·UI 버튼 숨김에만 의존하는 가짜 게이트.
- **공개 엔드포인트 남용**: 인증 없는 Cloud Function이 외부에서 임의 트리거되어 카카오톡 쿼터·Functions 비용 소진.
- **개인정보 노출**: 모든 가입자 이메일이 `users` 공개 read로 덤프 가능 (PIPA 위험).
- **Storage 임의 쓰기**: 인증된 사용자가 다른 팀 사진 경로를 덮어쓰거나 SVG에 스크립트를 박아 호스팅.

## 발견 사항

| # | 항목 | 위치 | 심각도 |
|---|------|------|--------|
| 1 | `innerHTML`에 사용자 입력 직접 삽입 (XSS) | `js/club-detail.js:251,257-264,428`, `js/map-core.js:63,125`, `js/lunchbox.js:305,469`, `js/profile.js:105` | 🔴 Critical |
| 2 | `link`/`insta` 미검증 — `javascript:` URL, 속성 깨짐 | `js/club-detail.js:250,258` | 🔴 Critical |
| 3 | 급구 토글 PIN 1234 클라이언트 체크 (가짜 보안) | `js/club-detail.js:502-536` | 🔴 Critical |
| 4 | `verificationNotify` 무인증 공개 POST | `functions/index.js:117` | 🔴 Critical |
| 5 | Storage SVG 업로드 허용 + 경로 무제한 | `storage.rules` | 🟠 High |
| 6 | `users.email` 공개 read · `admins` list 가능 | `firestore.rules:50,55` | 🟠 High |

## Phase 진행 상황

> ✅ **Phase 1-4 전부 구현·머지·운영 배포·검증 완료 (2026-05-12).** 자동 91/91 + 운영 스팟체크 4/4 PASS. 상세는 [`security-review-log.md`](./security-review-log.md). 이후 작업은 Phase 5+ 백로그.

### Phase 1 — 권한 확대 가드 (XSS + URL + PIN)
권한 확대의 전제 조건. 출력단을 막아 owner가 임의 입력을 써도 다른 사용자가 공격당하지 않도록 함.

순서: **1-3 → 1-2 → 1-1** (XSS 출력단을 먼저 닫고, URL 입력단을 검증한 뒤, 마지막으로 PIN을 제거하면서 권한 확대를 안전하게 잠금 해제)

- [x] **1-3 (XSS 출력단 escape)** — 모든 `innerHTML` 사용처를 `textContent` 또는 escape 헬퍼로 통일
  - 신규 `js/dom-utils.js`에 `escapeHtml`, `sanitizeUrl`, `sanitizeInstaHandle` 추가 (`sanitizeFilename`은 Phase 3에서)
  - 적용 파일: `js/club-detail.js`(타이틀/태그/급구배너/티커/거절사유), `js/map-core.js`(CustomOverlay→HTMLElement), `js/lunchbox.js`(슬롯·주간뷰), `js/profile.js`(메인팀), `js/share.js`(세로쓰기 escape)
- [x] **1-2 (URL/insta 검증 + 등록폼 길이 가드)** — `js/registration.js`의 `submitRegistration` 진입 시 길이(name/target/address/price)·스킴(link http(s) 한정)·인스타 핸들 형식 검증
- [x] **1-1 (PIN 제거 + canModifyClub 게이트 + rel=noopener)** — `js/club-detail.js`의 `toggleClubUrgentState` PIN 1234 분기 제거 후 `canModifyClub` 게이트, 인증된 팀 owner/admin만 급구 버튼 노출(※ 당시엔 화면만 막았고 규칙은 미인증 팀의 급구 켜기를 막지 않았다 — 2026-10-05 `urgentChangeOk()` 로 규칙에서도 막음), `urgent_msg` 200자 가드, `index.html`의 길찾기 링크 등 모든 `target="_blank"`에 `rel="noopener noreferrer"`
- [x] 권한 확대 (owner 자율 수정 + 긴급구인) 활성화 — 1-1 완료. 기존 edit/delete 흐름은 이미 `canModifyClub`로 게이트되어 있고 Firestore rules가 owner/admin write를 허용 중이므로 추가 코드 변경 불필요. 1-3·1-2로 출력단/입력단이 막혀 있어 안전

### Phase 2 — `verificationNotify` 인증
- [x] HTTP 엔드포인트 폐기 → Firestore `onDocumentCreated("verification_requests/{requestId}")` 트리거(`onVerificationCreated`)로 마이그레이션
- [x] `js/verification.js`의 `VERIFICATION_WEBHOOK_URL` 호출 블록 삭제 + `js/app.js`의 전역 선언 제거
- [x] 미정의 `approveUrl` 참조 버그 — 기존 함수 본문과 함께 제거됨

**배포 주의:** Firebase Console에서 기존 `verificationNotify` v2 HTTP 함수를 수동 삭제하거나 `firebase functions:delete verificationNotify` 실행. 신규 트리거는 `firebase deploy --only functions:onVerificationCreated`로 배포.

### Phase 3 — Storage 룰 강화
- [x] `storage.rules`: `verification_photos/{userId}/{fileName}`, `club_photos/{userId}/{fileName}`로 uid 격리 (write rule)
- [x] contentType 화이트리스트 `image/(jpeg|png|webp|gif)` — SVG 등 차단
- [x] 사이즈 한도 5MB로 하향, fileName 100자 한도
- [x] `js/dom-utils.js`에 `sanitizeFilename` 헬퍼 추가, `js/verification.js` 업로드 경로에 `currentUser.uid` + `sanitizeFilename` 적용
- [x] 기존 평면 경로 read는 공개 유지 (chatbot 캐러셀 thumbnail 호환). 신규 업로드만 uid 디렉터리로 들어감

### Phase 4 — `users` 공개/비공개 분리 + `admins` list 차단
- [x] `users/{uid}/private/profile` 서브문서로 `email`, `bookmarks`, `customTeams` 이전
- [x] `firestore.rules`: 서브컬렉션 본인만 read/write, 공개 doc은 닉네임/색상 5개 필드만 화이트리스트
- [x] `js/auth.js`의 `loadOrCreateUserProfile`에 신규 분리 저장 + 기존 사용자 lazy migration 로직 추가 (`window.userPrivateRef` 헬퍼)
- [x] `js/lunchbox.js`의 user doc update 2건을 private path로 교체
- [x] admin owner 재할당을 `exports.adminReassignOwner = onCall(...)` Cloud Function으로 이관 (`admin.auth().getUserByEmail` 사용)
- [x] `js/registration.js`의 admin 분기를 onCall 호출로 교체. 편집 모달의 현재 소유자 힌트는 이메일 대신 닉네임으로
- [x] `firestore.rules`: `admins/{uid}` `allow get: if request.auth.uid == userId; allow list: if false;`로 list 차단
- [x] `index.html`에 `firebase-functions-compat` CDN 추가 + `firebase-init.js`에 `window.firebaseCallable` 래퍼

**배포 주의:**
- `firebase deploy --only firestore:rules,functions:adminReassignOwner`
- 기존 사용자는 다음 로그인 시 자동으로 비공개 필드가 마이그레이션됨
- 마이그레이션이 완료되기 전 사용자의 다른 기기 세션은 일시적으로 이메일이 양쪽에 있는 상태로 유지 (다음 로그인에서 정리)

## Phase 5+ 백로그
우선순위 순. 상태: ✅ 완료 / 🟡 부분(콘솔 설정 대기) / ⬜ 미착수 / ⏸ 보류

| # | 항목 | 상태 | 위치 | 메모 |
|---|------|------|------|------|
| 7 | Firebase **App Check** 도입 | 🟡 클라이언트 골격 완료 (8f6ddd7) | `index.html`, `js/firebase-init.js` | reCAPTCHA v3. **콘솔에서 사이트 키 발급 → `RECAPTCHA_V3_SITE_KEY` 입력 → enforcement** 단계 남음 (아래 "App Check 활성화 절차") |
| 8 | Firestore rule **필드 단위 검증** | ✅ 완료 (c80afc7) | `firestore.rules` `clubFieldsValid()` | name(≤80)/target(≤40)/address(≤250)/price/schedule/urgent_msg/contact/coordinates 타입·길이. create+owner update 적용, admin 우회. 테스트 8건 |
| 9 | **CSP** 헤더 (meta) | ⏸ 보류 | `index.html` | inline handler 多 → `unsafe-inline` 불가피, 효과 약함. 가성비 낮아 스킵 |
| 10 | CDN **SRI** 해시 | ⏸ 보류 | `index.html` script src | pretendard 는 `@1.3.9` 로 고정됨(2026-09, design-system §2), html2canvas 는 `index.html` 에서 빠졌다(공유 카드는 canvas 직접 렌더). 막던 이유가 없어졌으니 SRI 적용은 별건으로 진행 가능 |
| 11 | Cloud Functions 응답 raw `error.message` 제거 | ✅ 완료 (c80afc7) | `functions/index.js` | verificationAction(공개) + chatbot* 7개 일반화. console.error 로그 유지 |
| 12 | `generateId` → crypto 난수 | ✅ 완료 (c80afc7) | `js/registration.js` | `crypto.getRandomValues` 12자, 구형 폴백 유지 |
| 13 | 사용자당 클럽 생성 rate limit | ⏸ 보류 | Cloud Function | onCall createClub로 서버 전용 전환 필요(클라 흐름 변경·stale client 영향). App Check enforcement가 자동화 abuse를 상당 커버하므로 후순위 |

### App Check 활성화 절차 (#7 남은 단계)
1. Firebase Console > App Check > 앱 등록 → **reCAPTCHA v3** 선택 → 사이트 키 발급
2. `js/firebase-init.js`의 `RECAPTCHA_V3_SITE_KEY = ""` 에 발급받은 사이트 키 입력 → 배포
3. 클라이언트가 토큰 전송 시작(미강제). App Check 메트릭에서 verified 비율 모니터링 (수일)
4. verified가 충분히 올라오면 **Firestore → Storage → Functions 순으로 enforcement** 켜기 (한 번에 다 켜지 말고 단계적)
5. ⚠ enforcement를 토큰 전송 안정화 전에 켜면 정상 사용자도 차단되니 순서 엄수

## 검증 시나리오

### XSS (Phase 1-3 완료 후)
- 팀 이름을 `<img src=x onerror=alert(1)>`로 등록 → 마커/상세시트/티커/도시락 모두 alert 안 뜸
- `urgent_msg`에 `</div><script>alert(1)</script>` → 티커에서 텍스트로만 보임

### URL (Phase 1-2 완료 후)
- `link`을 `javascript:alert(1)`로 저장 → 클릭해도 동작 없음
- `insta`를 `";onclick="alert(1)`로 저장 → 인스타 아이콘에 핸들로 인식 안 됨(저장 거부)

### PIN (Phase 1-1 완료 후)
- 비owner 계정으로 인증된 팀 진입 → `🔥 급구` 버튼 자체가 안 보임
- owner 계정 → 정상 토글, PIN 모달 사라진 상태
- 미인증 팀 관리자가 콘솔/devtools 로 `is_urgent: true` 직접 쓰기 → 규칙에 막힘(끄기는 됨)
- (2026-10-05~) **인증된 팀 관리자도** 직접 쓰기로는 급구를 못 켠다 — `postUrgent` 만. 떠 있는 급구의
  문구·`urgent_until`·`urgent_at` 직접 수정, 끄면서 새 기한 심기, `urgent_blocked_until` 건드리기 → 거부

### Phase 2
- `curl -X POST <verificationNotify URL>` → 404 (엔드포인트 제거됨)
- 정상 인증 신청 → onCreate trigger로 카카오톡 알림 도착
- Functions 로그에서 `approveUrl is not defined` ReferenceError 사라짐

### Phase 3
- 다른 uid 경로로 업로드 시도 (devtools path 조작) → 권한 거부
- `.svg` 업로드 → contentType rule에 막힘
- 6MB 이미지 → 사이즈 룰에 막힘
- 정상 jpeg → chatbot 캐러셀 thumbnail 정상 표시

### Phase 4
- 비로그인 상태 `users.get()` → email 필드 없음
- 본인 `users/{myUid}/private/profile` get → 정상
- 타인이 동일 경로 시도 → 거부
- admin이 onCall로 owner 재할당 → 정상
- 비admin이 `admins.get()` 본인 uid → 정상, list → 거부

### 통합
- `firebase emulators:start --only firestore,storage,functions` 로 룰/함수 로컬 검증
- 배포 전 Firebase Console > Rules Playground에서 위 시나리오 재현

## 변경 이력

| 날짜 | Phase | 커밋 | 메모 |
|------|-------|------|------|
| 2026-05-07 | 점검 | — | 보안 대장 신설, Phase 1-4 계획 수립 |
| 2026-05-07 | 1-3 | 9d53927 | 저장형 XSS 차단: 모든 사용자입력 출력단을 textContent/escape로 교체, 카카오맵 오버레이 HTMLElement화 |
| 2026-05-07 | 1-2 | 5689ef2 | 등록/수정 입력단에 길이·URL 스킴·인스타 핸들 형식 검증 추가 |
| 2026-05-07 | 1-1 | 409f3e3 | PIN 1234 가짜 보안 제거. 급구 토글을 canModifyClub로 게이트. urgent_msg 200자 가드. 길찾기 링크 rel=noopener. 권한 확대 활성화 |
| 2026-05-07 | 2 | f8c7858 | verificationNotify HTTP 엔드포인트 폐기 → Firestore onDocumentCreated 트리거로 교체. 클라이언트 webhook fetch 제거. approveUrl ReferenceError 버그 제거 |
| 2026-05-07 | 3 | 9eb1a52 | Storage rules: uid 격리, SVG/HTML 차단(이미지 4종 화이트리스트), 5MB·파일명 100자 한도. 업로드 경로에 uid + sanitizeFilename 적용 |
| 2026-05-07 | 4 | 3261c8f | users 공개/비공개 분리: email·bookmarks·customTeams를 users/{uid}/private/profile로 이관. 기존 사용자 lazy migration. admins list 차단(본인 uid get만 허용). admin 소유자 재할당을 adminReassignOwner onCall Cloud Function으로 이관 |
| 2026-05-07 | 검증 | ed4e134 | `docs/security-review-log.md` 신설. Phase 1-4 검증 시나리오 23건(Claude Chrome Extension용 한국어 프롬프트 포함) + 실측 결과 칸 + 종합 표 |
| 2026-05-12 | 자동검증 | 535715f | 자동 테스트 추가: dom-utils 50 + Firestore rules 21 + Storage rules 20 = 91/91 PASS |
| 2026-05-12 | 머지·배포 | 287d5ae | PR #1 main 머지. 운영 배포: functions 11개(verificationNotify 삭제, onVerificationCreated/adminReassignOwner/migrateUsersPrivate 신규) + firestore.rules + storage.rules |
| 2026-05-12 | **검토 완료** | d9573cf | **운영 스팟체크 S-1~S-4 전부 PASS** (마이그레이션 migrated 21/21·email 분리, PIN 제거·권한, 옛 URL 폐기, onCreate 트리거 동작). 자동 91 + 운영 4 = FAIL 0건. **Phase 1-4 공식 종료.** 상세: [`security-review-log.md`](./security-review-log.md) |
| 2026-05-12 | 5 (#8·11·12) | c80afc7 | clubs 필드 검증 룰(clubFieldsValid) + generateId crypto화 + Functions raw error.message 제거. 룰 테스트 99/99 PASS |
| 2026-05-12 | 5 (#7) | 8f6ddd7 | App Check 클라이언트 골격(reCAPTCHA v3). 사이트 키·enforcement는 콘솔 단계 대기 |
| 2026-05-12 | 5 정리 | (이번 커밋) | Phase 5 백로그 상태 갱신. #8·11·12 완료, #7 부분(콘솔 대기), #9·10·13 보류 |

## 관련 파일
- `firestore.rules` - Firestore 보안 규칙
- `storage.rules` - Storage 보안 규칙
- `functions/index.js` - Cloud Functions
- `js/auth.js` - 인증/관리자 판별 (`canModifyClub`, `isAdmin`)
- `js/dom-utils.js` (신규) - 출력 escape 헬퍼
- [`docs/security-review-log.md`](./security-review-log.md) - Phase 1-4 검증 시나리오 + 실측 결과 기록 (Chrome Extension용)
| 2026-10-05 | 점검 | — | Storage 공개 사진 폴더 `read` → `get`(rules v2 의 `read` 는 list 까지 열어 uid 폴더 목록이 훑어졌다). `admins: []` = 관리자 없음(registered_by 폴백은 필드가 없을 때만). 급구 규칙: `is_urgent` bool 강제 · 새 팀은 꺼진 채로만 · 팀 관리자는 **인증된 팀에서만**, 비지 않은 문구와 함께 켤 수 있음(운영자 경로 그대로). 관리자 신청 생성: 심사 필드 금지 · 익명 금지 · 사진은 firebasestorage URL 만 |
| 2026-10-05 | 급구·모집 | (이번 브랜치) | 급구 켜기를 서버 callable `postUrgent` 로만(인증·관리자·운영자 차단·기한 7일·문구 60자/링크·전화번호 금지 + `urgent_log`). 규칙: 관리자 경로는 급구 네 필드 그대로 두기 또는 끄기만(기한·시각은 지우기만), `urgent_blocked_until` 불변, 새 팀은 급구·모집 꺼진 채·기한/차단 필드 없이, timestamp 타입 검사. `urgent_log` 운영자 읽기·쓰기 금지. 회원 모집: 미인증 팀 관리자도, 켤 때·문구 바꿀 때 `recruit_at == request.time`, 켜진 채로는 그대로/지금 시각만(앞날짜로 60일 정리 피하기 차단). 매시간 `sweepClubFlags` 가 끝난·미인증·관리자 없는 급구 끄기 + 낡은 모집 끄기 |
| 2026-10-07 | 알림 심사 | (이번 브랜치) | 새 공개 함수 `reviewRequest`(POST · cors `do.nulloongzi.com` 만) — 카카오 알림의 승인/거절 버튼 → `review.html` → 여기. 권한은 링크 서명 하나(`WEBHOOK_SECRET` 으로 (종류, 요청 id) HMAC 32자, `timingSafeEqual` 비교, 종류는 verify·admin 만, id 에 `/` 금지). 서명 틀리면 403·아무것도 안 씀. 링크를 열기만 해선 처리 안 됨(페이지에서 한 번 더 눌러야). 거절 사유는 목록 안의 값만 받는다. 처리는 챗봇과 같은 함수·트랜잭션. 예전 `verificationAction`(GET 으로 바로 처리, 링크를 만드는 곳 없음)은 그대로 둔다 — 지우려면 콘솔에서 함수 삭제가 따로 필요하다 |
| 2026-12-22 | 처리함·텔레그램 | (이번 브랜치) | 새 callable `adminInbox`·`adminTelegram`(둘 다 `admins/{uid}` 확인). 봇 토큰은 `system/telegram`(클라이언트 접근 불가), 화면·로그로 안 나간다. 운영자 대화 연결은 1회용 코드로만. `reviewRequest` 서명 종류에 claim·report 추가. `reports` 규칙에 `inquiry`·`contact`(메일 모양, 120자) 추가, `contact` 는 처리 90일 뒤 삭제 |
