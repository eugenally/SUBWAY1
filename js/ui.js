import { state } from './state.js';
import { FAVORITE_HINTS } from './config.js';
import { runSearch } from './route.js';
import { locateUser } from './geo.js';
import { getHistory, renderHistoryChips } from './history.js';
import { enhanceCombobox } from './combobox.js';

/** 그래프 로딩이 끝난 뒤 호출: 출발/도착 콤보박스와 즐겨찾기를 준비하고 기본 경로를 표시한다. */
export function initStationUI(){
  const originSel = document.getElementById('origin');
  const destSel = document.getElementById('destination');

  // 유효한 역이 확정되면 곧바로 경로를 재검색한다
  enhanceCombobox(originSel, runSearch);
  enhanceCombobox(destSel, runSearch);

  const names = Object.keys(state.STATIONS);
  // URL 로 초기 경로 지정 가능: ?from=검단오류&to=강남
  const params = new URLSearchParams(location.search);
  const urlFrom = params.get('from'), urlTo = params.get('to');
  const defaultOrigin = state.STATIONS[urlFrom] ? urlFrom
    : state.STATIONS['강남'] ? '강남' : names[0];
  originSel.value = defaultOrigin;

  renderHistoryChips(); // 최근 검색 기록(없으면 추천 경로) 칩

  const recent = getHistory().find(([a, b]) => state.STATIONS[a] && state.STATIONS[b]);
  const validFavorites = FAVORITE_HINTS.filter(([a, b]) => state.STATIONS[a] && state.STATIONS[b]);

  // 초기 경로 우선순위: URL 파라미터 > 최근 검색 > 추천 > 인접역
  if(!urlFrom && recent) originSel.value = recent[0];
  const defaultDest = state.STATIONS[urlTo] ? urlTo
    : recent?.[1] || validFavorites[0]?.[1] || state.adj[originSel.value]?.[0]?.to || names[1];
  destSel.value = defaultDest;
  runSearch();

  locateUser(); // 그래프 준비 완료 후 현재 위치 기반 최근접역 조회 시작
}

/** 페이지 로드 시 한 번만 연결하면 되는 정적 이벤트 리스너 모음 */
export function wireStaticEventListeners(){
  const originSel = document.getElementById('origin');
  const destSel = document.getElementById('destination');

  document.getElementById('swapBtn').onclick = () => {
    const o = originSel.value, d = destSel.value;
    originSel.value = d;
    destSel.value = o;
    runSearch();
  };

  document.getElementById('searchBtn').onclick = runSearch;
  document.getElementById('locateBtn').addEventListener('click', locateUser);
}

export function tickClock(){
  document.getElementById('clock').textContent = new Date().toLocaleTimeString('ko-KR', { hour12:false });
}

export function startClock(){
  tickClock();
  setInterval(tickClock, 1000);
}
