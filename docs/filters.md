# 검색 및 필터 시스템 (Filters)

## 개요
지역, 요일, 대상 칩 필터와 키워드 검색을 조합하여 지도 마커를 필터링한다.
조건은 검색 창(돋보기) 안에서 펼치고, 고르는 즉시 지도에 반영된다. 검색어 칸은 하나뿐이다.

## 필터 카테고리

| 카테고리 | 값 예시 | 매칭 로직 |
|----------|---------|-----------|
| `region` | 서울, 경기, 충청, 전라, 경상... | 주소 prefix 매칭. 충청/전라/경상은 복수 시도 묶음 |
| `day` | 월, 화, 수, 목, 금, 토, 일 | 스케줄 텍스트에 포함 여부. "매일"은 항상 매칭 |
| `target` | 여성전용, 남성전용, 선출가능, 6인제... | 대상 문자열 포함. 특수 필터 없으면 "무관"도 매칭 |
| `flag` | `urgent`(🔥 게스트 급구만), `recruiting`(🍚 식구 모집) | `isUrgentActive` · `isRecruitingActive`. 둘 다 고르면 둘 다 맞는 팀(앱 `club_filter` 와 같다) |
| keyword | 팀명 또는 주소 | `name` 또는 `address` 포함 여부 |

## 주요 함수

| 함수 | 설명 |
|------|------|
| `toggleFilter(category, value, el)` | 칩 토글 + 바로 `applyFilters()` |
| `applyFilters()` | 모든 필터 조합 적용, 마커 표시/숨김, 'N곳 보기' 숫자 갱신 |
| `resetFilters()` | 모든 필터 초기화 + 칩 UI 리셋 |
| `trackFilters()` | 검색 창을 닫을 때 조건이 바뀌었으면 `filter_apply` 한 번 |
| `moveToMyLocation()` | GPS 위치로 지도 이동 + 내 위치 마커 표시 |

## 데이터 흐름
1. 칩 클릭 -> `toggleFilter()` -> `activeFilters` 업데이트
2. 이어서 바로 `applyFilters()` 실행
3. `window.markers` 순회하며 5가지 조건 AND 매칭
4. 매칭된 마커만 표시: 급구 마커는 직접 setMap, 일반 마커는 clusterer에 추가

> '🍚 여기 자리 있어요?' 시트는 이 필터를 따르지 않는다 — 따로 보는 목록이라 자기 칩(종류·날짜)만 쓴다(`docs/map.md`).
5. 필터/키워드 활성 시 `setBounds`로 결과 영역에 맞춤

## 조건 칸 UI (`#searchPanel` 안)
- `filterBtnIcon`: 조건 칸(`#filterFields`)과 아래 줄(`#filterFoot`)을 펼치고 접는다. 조건이 걸려 있으면 창을 열 때부터 펼쳐져 있다. 픽업 탭에서는 숨긴다(픽업 조건은 목록 위에 있다)
- `filterShow`: 지금 맞는 곳 수('12곳 보기'). 누르면 창을 닫고 지도를 본다
- 초기화는 창을 닫지 않는다. 검색어도 함께 지운다
- `filterBadge`: 활성 필터 존재 시 `.active` 클래스 추가

## 관련 파일
- `js/filters.js` - 필터 로직, GPS
- `js/top-panels.js` - 검색 창에서 조건 칸 펼치기
- `js/map-core.js` - `window.markers`, `window.clusterer`, `updateLabelVisibility()`
