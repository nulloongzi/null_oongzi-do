// playwright.config.js — 헤드리스 스모크 (방법론 웹 티어 3).
// 로컬 정적 서버로 index.html을 실제 브라우저에서 "한 바퀴" 돌린다.
'use strict';

const fs = require('node:fs');
const { defineConfig } = require('@playwright/test');

// 샌드박스 환경: 프리인스톨 Chromium 심볼릭 링크 사용 (버전 불일치 회피).
// CI/일반 환경: playwright install 경로 사용.
const PREINSTALLED = '/opt/pw-browsers/chromium';
const executablePath =
  !process.env.CI && fs.existsSync(PREINSTALLED) ? PREINSTALLED : undefined;

// 카카오 스크립트는 일부러 끊는다. CI 에서 index.html 의 load 가 끝나지 않아 지도 테스트가
// 전부 60초씩 기다린 일이 있었고(2026-12, 한 번에 약 1시간) 러너에 따라 멈추는 카카오 응답으로 추정한다. 스모크는
// 카카오맵 없이도 화면이 도는지를 보므로 실제 SDK 가 필요 없다.
// Firestore 도 끊는다. 실제 팀이 늦게 도착하면 테스트가 넣은 팀을 덮어써서 띠·목록 검사가 흔들렸다(2026-12).
const OFFLINE_HOSTS = ['dapi.kakao.com', 't1.kakaocdn.net', 'firestore.googleapis.com'];
const NO_LIVE = ['--host-resolver-rules=' + OFFLINE_HOSTS.map((h) => `MAP ${h} ~NOTFOUND`).join(', ')];

module.exports = defineConfig({
  testDir: 'tests/smoke',
  testMatch: '**/*.spec.js',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0, // 외부 CDN 흔들림 1회 완충
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    headless: true,
    launchOptions: Object.assign({ args: NO_LIVE }, executablePath ? { executablePath } : {}),
  },
  webServer: {
    command: 'node tests/smoke/serve.js 4173',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 15_000,
  },
});
