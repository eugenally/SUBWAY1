import { loadGraph } from './graph.js';
import { initStationUI, wireStaticEventListeners, startClock } from './ui.js';
import { startBoardPolling } from './board.js';
import { renderNetworkMap, highlightRoute as svgHighlight, renderTrains as svgRenderTrains } from './map.js';
import { setActiveHighlight, setActiveTrains } from './map-adapter.js';
import { initTrainTracking } from './trains.js';
import { APP_CONFIG } from './app-config.js';

startClock();
wireStaticEventListeners();

/** 설정에 따라 지도 엔진을 고른다. GL 이 준비 안 됐으면 SVG 노선도로 폴백. */
async function setupMap(){
  if(APP_CONFIG.MAP_ENGINE === 'gl'){
    try{
      const { initNetworkMapGL } = await import('./map-gl.js');
      const { highlightRoute, renderTrains } = await initNetworkMapGL();
      setActiveHighlight(highlightRoute);
      setActiveTrains(renderTrains);
      return;
    }catch(err){
      console.warn('MapLibre GL 노선도를 쓸 수 없어 SVG 로 폴백합니다:', err.message);
    }
  }
  renderNetworkMap();
  setActiveHighlight(svgHighlight);
  setActiveTrains(svgRenderTrains);
}

// 그래프를 먼저 불러온 뒤에만 지도·UI·위치조회를 시작한다.
// 지도(강조 함수)가 준비된 다음 initStationUI 의 기본 경로 검색이 실행돼야
// 출발/환승/도착 표시가 함께 그려진다.
loadGraph().then(async () => {
  await setupMap();
  initStationUI();
  startBoardPolling();
  initTrainTracking(); // 🚊 실시간 열차 토글 배선
});
