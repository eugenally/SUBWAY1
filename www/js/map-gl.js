import { state } from './state.js';
import { APP_CONFIG } from './app-config.js';

// MapLibre GL 기반 전체 노선도 (벡터타일 배경 + GeoJSON 노선/역 오버레이).
//
// 활성화 조건 (셋 다 준비돼야 동작):
//   1) APP_CONFIG.MAP_ENGINE === 'gl'
//   2) vendor/maplibre-gl.js, vendor/maplibre-gl.css, vendor/pmtiles.js 로드됨
//      (index.html 에서 <script>/<link> 로 self-host)
//   3) map/style.json (PMTiles 배경 스타일) + geo/*.geojson 존재
//
// 준비 전에는 initNetworkMapGL() 이 throw 하므로 main.js 가 SVG 노선도로 폴백한다.

const EXPRESS_RED = '#e5484d';

let map = null;
let ready = false;

function assertDeps(){
  if(APP_CONFIG.MAP_ENGINE !== 'gl') throw new Error('MAP_ENGINE 이 gl 이 아님 (SVG 사용)');
  if(!window.maplibregl) throw new Error('maplibre-gl.js 미로드');
}

/** 노선 색상별로 line-color 를 데이터 기반(property color)으로 칠하는 레이어 */
function addSubwayLayers(){
  map.addSource('subway-lines', { type: 'geojson', data: 'geo/lines.geojson' });
  map.addSource('subway-stations', { type: 'geojson', data: 'geo/stations.geojson' });
  // 경로 강조 + 실시간 열차용 (처음엔 비어 있음)
  const empty = { type: 'FeatureCollection', features: [] };
  map.addSource('route-line', { type: 'geojson', data: empty });
  map.addSource('route-express', { type: 'geojson', data: empty });
  map.addSource('trains', { type: 'geojson', data: empty });

  map.addLayer({
    id: 'subway-lines', type: 'line', source: 'subway-lines',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.4, 13, 4],
      'line-opacity': 0.85,
    },
  });

  map.addLayer({
    id: 'route-line', type: 'line', source: 'route-line',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  });
  // 급행: 빨간 대시를 노선 위에 덧그림
  map.addLayer({
    id: 'route-express', type: 'line', source: 'route-express',
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': EXPRESS_RED, 'line-width': 4, 'line-dasharray': [1.5, 2.2] },
  });

  map.addLayer({
    id: 'subway-stations', type: 'circle', source: 'subway-stations',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'],
        9, ['case', ['==', ['get', 'transfer'], 1], 3.2, 2],
        14, ['case', ['==', ['get', 'transfer'], 1], 7, 4.5]],
      'circle-color': ['case', ['==', ['get', 'transfer'], 1], '#0a0c0f', ['get', 'color']],
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': ['case', ['==', ['get', 'transfer'], 1], 2, 1],
    },
  });

  map.addLayer({
    id: 'station-labels', type: 'symbol', source: 'subway-stations',
    minzoom: 11,
    filter: ['any', ['>=', ['zoom'], 13], ['==', ['get', 'transfer'], 1]],
    layout: {
      'text-field': ['get', 'name'],
      'text-size': 11,
      'text-offset': [0, 1.1],
      'text-anchor': 'top',
      'text-font': ['Noto Sans Regular'],
    },
    paint: { 'text-color': '#eef0f3', 'text-halo-color': '#0a0c0f', 'text-halo-width': 1.4 },
  });

  // 실시간 열차 마커
  map.addLayer({
    id: 'trains', type: 'circle', source: 'trains',
    paint: {
      'circle-radius': ['case', ['==', ['get', 'express'], true], 6, 5],
      'circle-color': ['get', 'color'],
      // 급행: 빨간 굵은 테두리, 일반: 흰 테두리
      'circle-stroke-color': ['case', ['==', ['get', 'express'], true], EXPRESS_RED, '#ffffff'],
      'circle-stroke-width': ['case', ['==', ['get', 'express'], true], 2.5, 1.5],
    },
  });

  // 역 클릭 -> 도착역으로 검색
  map.on('click', 'subway-stations', e => {
    const name = e.features?.[0]?.properties?.name;
    const originSel = document.getElementById('origin');
    const destSel = document.getElementById('destination');
    if(name && originSel && destSel && originSel.value !== name){
      destSel.value = name;
      import('./route.js').then(m => m.runSearch());
    }
  });
  map.on('mouseenter', 'subway-stations', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'subway-stations', () => { map.getCanvas().style.cursor = ''; });
}

export async function initNetworkMapGL(){
  assertDeps();
  const { maplibregl } = window;

  if(window.pmtiles && maplibregl.addProtocol){
    const protocol = new window.pmtiles.Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
  }

  const container = document.getElementById('mapContainer');
  container.innerHTML = '';

  map = new maplibregl.Map({
    container,
    style: APP_CONFIG.MAP_STYLE_URL,
    center: [126.99, 37.55],
    zoom: 10,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  await new Promise((resolve, reject) => {
    map.on('load', resolve);
    map.on('error', e => reject(e.error || new Error('MapLibre 스타일 로드 실패')));
  });

  addSubwayLayers();
  ready = true;
  return { highlightRoute: highlightRouteGL, renderTrains: renderTrainsGL };
}

/** 실시간 열차를 GL 지도에 점으로 표시 */
export function renderTrainsGL(trains){
  if(!ready) return;
  const features = (trains || []).filter(t => t.lat != null && t.lng != null).map(t => ({
    type: 'Feature',
    properties: { color: state.LINE_COLOR_HEX[t.line] || '#8d95a3', express: !!t.express },
    geometry: { type: 'Point', coordinates: [t.lng, t.lat] },
  }));
  map.getSource('trains')?.setData({ type: 'FeatureCollection', features });
}

/** 검색 경로를 지도에 강조 (급행 구간은 빨간 대시) */
export function highlightRouteGL(result){
  if(!ready || !result) return;
  const normal = [], express = [];
  result.edgesUsed.forEach(e => {
    const via = (e.express && e.via) ? e.via : [e.from, e.to];
    const coords = via.map(n => state.STATIONS[n]).filter(Boolean).map(s => [s.lng, s.lat]);
    if(coords.length < 2) return;
    const feat = { type: 'Feature', properties: { color: state.LINE_COLOR_HEX[e.line] || '#8d95a3' },
      geometry: { type: 'LineString', coordinates: coords } };
    normal.push(feat);
    if(e.express) express.push(feat);
  });
  map.getSource('route-line')?.setData({ type: 'FeatureCollection', features: normal });
  map.getSource('route-express')?.setData({ type: 'FeatureCollection', features: express });

  // 라벨 3단계: 환승역=크게(강조색), 경로 정차역=중간, 그 외=작고 흐리게
  const stops = result.path;
  const transfers = [];
  for(let i = 1; i < result.edgesUsed.length; i++){
    if(result.edgesUsed[i].line !== result.edgesUsed[i - 1].line) transfers.push(result.path[i]);
  }
  const inTrans = ['in', ['get', 'name'], ['literal', transfers]];
  const inStops = ['in', ['get', 'name'], ['literal', stops]];
  map.setLayoutProperty('station-labels', 'text-size', ['case', inTrans, 14, inStops, 11.5, 8]);
  map.setPaintProperty('station-labels', 'text-opacity', ['case', inTrans, 1, inStops, 1, 0.4]);
  map.setPaintProperty('station-labels', 'text-color', ['case', inTrans, '#ffd24d', inStops, '#eef0f3', '#5a636f']);
  // 경로 정차역 라벨은 줌과 무관하게 항상 표시
  map.setFilter('station-labels', ['any', ['>=', ['zoom'], 13], ['==', ['get', 'transfer'], 1], inStops]);

  // 경로에 맞춰 화면 이동
  const all = normal.flatMap(f => f.geometry.coordinates);
  if(all.length){
    const lons = all.map(c => c[0]), lats = all.map(c => c[1]);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
      { padding: 60, maxZoom: 14, duration: 500 });
  }
}
