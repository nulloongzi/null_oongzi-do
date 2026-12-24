## 프로젝트 개요
- 누룽지도: 한국 배구 동호회 찾기 지도 앱
- 기술 스택: Vanilla JS, Firebase (Auth/Firestore/Storage), Kakao Maps SDK, GitHub Pages
- 데이터: Firestore 단일 소스 (`clubs` 컬렉션). 인앱 등록 + Cloud Functions(`functions/`)로 관리
- 커밋 규칙: Conventional Commits

## 파일 구조
```
index.html          ← 메인 엔트리 (HTML 셸 + script 태그)
css/main.css        ← 전체 CSS
js/                 ← 기능별 JS 모듈
  i18n.js           ← 다국어 (KO/EN 수동 토글, data-i18n 속성 + window.t)
  firebase-init.js  ← Firebase compat SDK 초기화
  data.js           ← 데이터 로딩 (Firestore clubs 컬렉션 단일 소스)
  auth.js           ← 인증 (Google/Email)
  profile.js        ← 프로필 카드, 닉네임
  friends.js        ← 밥친구 (🍚 팝업 둘째 장: 초대코드·신청·수락·끊기)
  friends-share.js  ← 밥친구 식단표 공유 (보일 팀 사본·눈 스위치·겹쳐 보기·합석/익힘)
  inbox-card.js     ← 🍚 팝업 셋째 장: 처리함 요약(운영자에게만)
  droplet.js        ← 위쪽 창의 물방울 모양·움직임 계산(앱 lib/widgets/droplet.dart 와 같은 식)
  top-bar.js        ← 지도 위쪽 한 줄과 아이콘에서 펴지는 창(window.topBar)
  top-panels.js     ← 그 창의 내용: 고객센터·사용설명서(표지는 assets/guide)·검색
  lunchbox.js       ← 도시락 (localStorage 폴백 포함)
  map-core.js       ← 카카오맵 마커/클러스터
  club-detail.js    ← 클럽 상세 바텀시트
  filters.js        ← 검색/필터
  registration.js   ← 팀 등록 (Firebase Storage)
  share.js          ← 공유/스크린샷
  back-nav.js       ← 폰 뒤로가기로 열린 창(시트·팝업) 닫기 — 창을 열 때 backNav.open, 다른 방법으로 닫을 때 backNav.closed
  spring.js         ← 손을 뗀 뒤의 움직임 계산(시트 스프링·고무줄·움직임 줄이기 window.calmMotion)
  popup-motion.js   ← 도시락·내 카드가 버튼에서 나와 버튼으로 돌아가는 움직임(window.popIn/popOut)
  toast.js          ← 화면을 막지 않는 짧은 알림 window.showToast (alert 대신)
  field-error.js    ← 입력 실수를 틀린 칸 바로 아래에 window.fieldError (alert 대신)
  dialog.js         ← 누룽지 모양 가운데 팝업 window.nzConfirm / nzPrompt (confirm·prompt 대신)
  support-receipts.js ← 신고·문의 접수증(localStorage) + 새 답글 알림
  support-push.js   ← 답글 푸시 받기(권한·구독). 받는 쪽은 루트 sw.js(캐시 안 함)
  support.js        ← 고객센터(support.html): 내가 보낸 신고·문의와 답글
  places.js         ← 내 장소(집·회사)에서 갈 수 있는 팀 계산·기기 저장(앱 my_places.dart 와 같은 식)
  places-map.js     ← 내 장소 지도: 실제 경로 불러오기(서버 placeRoute)와 경로선·핀 그리기
  places-ui.js      ← 내 장소 아래 패널(출발·도착·들를 곳). docs/places.md
  places-pick.js    ← 내 장소 정하기: 찾기 → 지도에서 확인 → 이름(#placesOverlay·#placeSpot)
  places-week.js    ← 내 일정(요일별 일정 줄·운동할 요일·성별, #weekOverlay)
  anchigi-image.js  ← 안치기(anchigi.html) 누적표·라운드 배치를 그림으로 저장
  app.js            ← 초기화 오케스트레이션
functions/          ← Cloud Functions (운영자 알림·처리함, 관리 스크립트)
llms.txt            ← AI 브라우저가 따라 하는 동작 사전. 동작·버튼 이름·주소가 바뀌면 함께 고친다(tests/llms-txt.test.js)
assets/             ← 이미지 에셋
tokens/             ← 디자인 토큰 원본(design-tokens.json) → npm run tokens 로 css :root·앱 Dart 생성
docs/               ← 기능별 문서 (화면 정의는 docs/ui-ux-spec.md, 모션은 docs/motion-spec.md, 디자인 규칙은 docs/design-system.md)
```

## 주의사항
- main 브랜치 직접 push 금지
- JS는 var/function 사용 (classic script, window.* 전역 통신)
- Firebase compat SDK 사용 (ES module 아님)
- Cloud Functions(`functions/`)는 firebase-functions v2 + admin SDK (Node)
- `css/main.css` 의 `:root`(`<design-tokens>` 블록)는 생성물 — 값은 `tokens/design-tokens.json` 에서 고친다
