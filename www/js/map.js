import { state } from './state.js';

// 노선도 스타일 SVG 네트워크맵.
// 위경도를 웹 메르카토르(OSM 타일과 같은 좌표계)로 투영해서 그리므로
// 배경에 OSM 지도 타일을 깔면 노선과 정확히 정합된다.
//
// 줌 적응형 렌더링:
//  - 선 굵기는 vector-effect:non-scaling-stroke 로 화면 기준 고정
//  - 역 점 크기/역명 라벨은 확대 배율에 맞춰 다시 계산
//  - 환승역 라벨은 중간 줌부터, 전체 역명은 고배율에서 표시

const NS = 'http://www.w3.org/2000/svg';
const PAD = 48;
const BASE_W = 1200;
const TILE_ZOOM = 10;                 // 배경 타일 줌 레벨 (수도권 전체 ~40장)
// 다크 테마용 사전 렌더링 타일 (CSS 필터로 반전하면 렌더링이 매우 느려져 사용 금지)
const TILE_URL = (z, x, y) => `https://basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`;
const MAP_BG_KEY = 'subway.mapBg';    // 배경 지도 켬/끔 저장

// 화면(px) 기준 크기 상수
const DOT_R_PX = 2.8;          // 일반역 반지름
const DOT_R_TRANSFER_PX = 4.6; // 환승역 반지름
const LABEL_FONT_PX = 11;
const LABEL_GAP_PX = 7;
const ZOOM_LABEL_TRANSFER = 2.0; // 환승역 라벨 표시 배율
const ZOOM_LABEL_ALL = 4.2;      // 전체 라벨 표시 배율

let projection = null;
let svgEl = null;
let viewBox = null;     // { x, y, w, h } - 현재 확대/이동 상태
let baseViewBox = null; // 초기(전체 보기) 상태

let dotEls = [];    // { el, isTransfer }
let labelEls = [];  // { el, cx, cy, isTransfer }
let markerEls = []; // { circle, text, cx, cy, rPx, gapPx }
let stripeEls = []; // 급행 줄무늬 오버레이 (줌에 맞춰 dash 길이 재계산)
let trainEls = [];  // 실시간 열차 마커 { g, cx, cy }
let lastTrains = []; // 마지막으로 그린 열차 목록 (줌 시 재배치용)
let lastAdaptiveW = 0;

function el(tag, attrs = {}) {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

// 웹 메르카토르 "슬리피 맵" 정규화 좌표 (0..1, OSM 타일 인덱스와 동일 체계)
function lngToSlippyX(lng) { return (lng + 180) / 360; }
function latToSlippyY(lat) {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
}

function buildProjection(stations) {
  const entries = Object.values(stations).filter(s => s.lat != null && s.lng != null);
  const xs = entries.map(s => lngToSlippyX(s.lng));
  const ys = entries.map(s => latToSlippyY(s.lat));
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);

  const scale = (BASE_W - 2 * PAD) / Math.max(maxX - minX, 1e-9);
  const height = (maxY - minY) * scale + 2 * PAD;

  return {
    width: BASE_W,
    height,
    minX, minY, scale,
    project(lat, lng) {
      return {
        x: PAD + (lngToSlippyX(lng) - minX) * scale,
        y: PAD + (latToSlippyY(lat) - minY) * scale,
      };
    },
  };
}

/** 투영 범위를 덮는 OSM 타일들을 SVG image 로 배치한다. */
function buildTileLayer() {
  const g = el('g', { id: 'tileLayer', class: 'map-tiles' });
  const n = 2 ** TILE_ZOOM;
  const { minX, minY, scale, width, height } = projection;

  // SVG 전체(패딩 포함)가 커버하는 슬리피 좌표 범위
  const sx0 = minX - PAD / scale, sx1 = sx0 + width / scale;
  const sy0 = minY - PAD / scale, sy1 = sy0 + height / scale;

  const txStart = Math.floor(sx0 * n), txEnd = Math.floor(sx1 * n);
  const tyStart = Math.floor(sy0 * n), tyEnd = Math.floor(sy1 * n);
  const tileSize = scale / n;

  for (let tx = txStart; tx <= txEnd; tx++) {
    for (let ty = tyStart; ty <= tyEnd; ty++) {
      g.appendChild(el('image', {
        href: TILE_URL(TILE_ZOOM, tx, ty),
        x: PAD + (tx / n - minX) * scale,
        y: PAD + (ty / n - minY) * scale,
        width: tileSize,
        height: tileSize,
        preserveAspectRatio: 'none',
      }));
    }
  }
  return g;
}

function mapBgEnabled() {
  return localStorage.getItem(MAP_BG_KEY) !== 'off';
}

function lineColor(line) {
  return state.LINE_COLOR_HEX?.[line] || '#8d95a3';
}

function renderLegend() {
  const legend = document.getElementById('mapLegend');
  if (!legend) return;
  const usedLines = new Set(state.EDGES.map(e => e.line));
  const ordered = [
    ...state.LINE_ORDER.filter(l => usedLines.has(l)),
    ...[...usedLines].filter(l => !state.LINE_ORDER.includes(l)).sort(),
  ];
  legend.innerHTML = ordered.map(l =>
    `<div class="legend-item"><div class="legend-dot" style="background:${lineColor(l)}"></div>${l}</div>`,
  ).join('')
  + `<div class="legend-item"><div class="legend-dot express-sample"></div>급행 구간</div>`;
}

/** 1 화면픽셀당 SVG 사용자 좌표 크기 */
function userPerPx() {
  const rect = svgEl.getBoundingClientRect();
  return rect.width ? viewBox.w / rect.width : 1;
}

/** 줌 배율에 따라 점 크기·라벨 노출·마커 크기를 다시 계산한다 */
function updateZoomAdaptive() {
  if (!svgEl) return;
  if (viewBox.w === lastAdaptiveW) return; // 팬(이동)만 한 경우 재계산 생략
  lastAdaptiveW = viewBox.w;

  const upp = userPerPx();
  const zoom = baseViewBox.w / viewBox.w;

  dotEls.forEach(({ el: dot, isTransfer }) => {
    dot.setAttribute('r', (isTransfer ? DOT_R_TRANSFER_PX : DOT_R_PX) * upp);
    dot.setAttribute('stroke-width', 1.5 * upp);
  });

  const labelsLayer = document.getElementById('mapLabelsLayer');
  if (labelsLayer) labelsLayer.setAttribute('font-size', LABEL_FONT_PX * upp);
  const showAll = zoom >= ZOOM_LABEL_ALL;
  const showTransfer = zoom >= ZOOM_LABEL_TRANSFER;
  const routeActive = svgEl.classList.contains('has-route');
  // 경로 지정 시 라벨 3단계: 환승역(2)=크게, 정차역(1)=중간, 그 외(0)=작고 흐리게
  const TIER_FONT_PX = [8, 10.5, 13.5];
  labelEls.forEach(L => {
    const { el: label, cx, cy, isTransfer } = L;
    const tier = routeActive ? (L.routeTier || 0) : 0;
    // 경로 정차/환승역 라벨은 줌과 무관하게 항상 표시, 그 외는 줌 규칙대로
    const visible = (routeActive && tier > 0) || showAll || (isTransfer && showTransfer);
    label.style.display = visible ? '' : 'none';
    if (visible) {
      label.setAttribute('x', cx);
      label.setAttribute('y', cy - (DOT_R_TRANSFER_PX + LABEL_GAP_PX - 2) * upp);
      if (routeActive) {
        label.setAttribute('font-size', TIER_FONT_PX[tier] * upp);
      } else {
        label.removeAttribute('font-size'); // 그룹 기본 크기 사용
      }
    }
  });

  const markersLayer = document.getElementById('routeMarkersLayer');
  if (markersLayer) markersLayer.setAttribute('font-size', 12.5 * upp);
  markerEls.forEach(({ circle, text, cx, cy, rPx, gapPx }) => {
    circle.setAttribute('r', rPx * upp);
    text.setAttribute('y', cy - gapPx * upp);
  });

  // 급행 줄무늬: 화면 기준 대시 길이 유지
  stripeEls.forEach(elm => elm.setAttribute('stroke-dasharray', `${6 * upp} ${9 * upp}`));

  // 열차 마커 크기(화면 기준 고정)
  if (trainEls.length) sizeTrains(upp);
}

const TRAIN_R_PX = 6;
function sizeTrains(upp) {
  trainEls.forEach(({ g }) => g.setAttribute('transform', `${g.dataset.pos} scale(${upp})`));
}

function buildSvg() {
  const container = document.getElementById('mapContainer');
  if (!container) return null;
  container.innerHTML = '';
  dotEls = []; labelEls = []; markerEls = []; stripeEls = []; trainEls = []; lastTrains = [];
  lastAdaptiveW = 0;

  projection = buildProjection(state.STATIONS);
  baseViewBox = { x: 0, y: 0, w: projection.width, h: projection.height };
  viewBox = { ...baseViewBox };

  svgEl = el('svg', {
    viewBox: `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`,
    id: 'networkMapSvg',
  });

  const tileLayer = buildTileLayer();
  tileLayer.style.display = mapBgEnabled() ? '' : 'none';
  const edgesLayer = el('g', { id: 'edgesLayer' });
  const routeEdgesLayer = el('g', { id: 'routeEdgesLayer' });
  const stationsLayer = el('g', { id: 'stationsLayer' });
  const labelsLayer = el('g', { id: 'mapLabelsLayer', class: 'map-labels' });
  const markersLayer = el('g', { id: 'routeMarkersLayer', class: 'map-markers' });
  const trainsLayer = el('g', { id: 'trainsLayer', class: 'map-trains' });

  state.EDGES.forEach(e => {
    const a = state.STATIONS[e.from], b = state.STATIONS[e.to];
    if (!a || !b) return;
    const pa = projection.project(a.lat, a.lng);
    const pb = projection.project(b.lat, b.lng);
    edgesLayer.appendChild(el('line', {
      x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y,
      class: 'line-edge', stroke: lineColor(e.line), 'data-line': e.line,
    }));
  });

  Object.entries(state.STATIONS).forEach(([name, info]) => {
    if (info.lat == null || info.lng == null) return;
    const p = projection.project(info.lat, info.lng);
    const isTransfer = info.lines.length > 1;
    const dot = el('circle', {
      cx: p.x, cy: p.y, r: DOT_R_PX,
      class: `station-dot-map${isTransfer ? ' transfer' : ''}`,
      fill: isTransfer ? 'var(--bg)' : lineColor(info.lines[0]),
      stroke: isTransfer ? lineColor(info.lines[0]) : 'var(--bg)',
      'data-name': name,
    });
    const title = el('title');
    title.textContent = `${name} (${info.lines.join(', ')})`;
    dot.appendChild(title);
    dot.addEventListener('click', () => onStationClick(name));
    stationsLayer.appendChild(dot);
    dotEls.push({ el: dot, isTransfer });

    const label = el('text', {
      x: p.x, y: p.y, 'text-anchor': 'middle',
      class: `map-label${isTransfer ? ' transfer' : ''}`,
    });
    label.textContent = name;
    label.style.display = 'none';
    labelsLayer.appendChild(label);
    labelEls.push({ el: label, cx: p.x, cy: p.y, isTransfer });
  });

  svgEl.appendChild(tileLayer);
  svgEl.appendChild(edgesLayer);
  svgEl.appendChild(routeEdgesLayer);
  svgEl.appendChild(labelsLayer);
  svgEl.appendChild(stationsLayer);
  svgEl.appendChild(markersLayer);
  svgEl.appendChild(trainsLayer);
  container.appendChild(svgEl);

  // OSM 저작권 표시 (배경 지도 사용 시 필수)
  const attrib = document.createElement('div');
  attrib.className = 'map-attrib';
  attrib.innerHTML = '지도 © OpenStreetMap contributors © CARTO';
  container.appendChild(attrib);
  attrib.style.display = mapBgEnabled() ? '' : 'none';

  updateZoomAdaptive();
  return svgEl;
}

function onStationClick(name) {
  const destSel = document.getElementById('destination');
  const originSel = document.getElementById('origin');
  if (!destSel || !originSel) return;
  if (originSel.value === name) return;
  destSel.value = name;
  import('./route.js').then(m => m.runSearch());
}

function applyViewBox() {
  if (!svgEl) return;
  svgEl.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
  updateZoomAdaptive();
}

function zoomAt(factor, cx, cy) {
  const newW = Math.min(baseViewBox.w, Math.max(baseViewBox.w / 24, viewBox.w * factor));
  const newH = viewBox.h * (newW / viewBox.w);
  const ratioX = (cx - viewBox.x) / viewBox.w;
  const ratioY = (cy - viewBox.y) / viewBox.h;
  viewBox = {
    x: cx - ratioX * newW,
    y: cy - ratioY * newH,
    w: newW,
    h: newH,
  };
  applyViewBox();
}

function initInteractions() {
  const container = document.getElementById('mapContainer');
  if (!container || !svgEl) return;

  svgEl.addEventListener('wheel', ev => {
    ev.preventDefault();
    const rect = svgEl.getBoundingClientRect();
    const px = viewBox.x + ((ev.clientX - rect.left) / rect.width) * viewBox.w;
    const py = viewBox.y + ((ev.clientY - rect.top) / rect.height) * viewBox.h;
    zoomAt(ev.deltaY > 0 ? 1.15 : 0.87, px, py);
  }, { passive: false });

  let dragging = false, lastX = 0, lastY = 0;
  svgEl.addEventListener('mousedown', ev => {
    dragging = true; lastX = ev.clientX; lastY = ev.clientY;
    svgEl.style.cursor = 'grabbing';
  });
  window.addEventListener('mousemove', ev => {
    if (!dragging) return;
    const rect = svgEl.getBoundingClientRect();
    const dx = (ev.clientX - lastX) * (viewBox.w / rect.width);
    const dy = (ev.clientY - lastY) * (viewBox.h / rect.height);
    viewBox.x -= dx; viewBox.y -= dy;
    lastX = ev.clientX; lastY = ev.clientY;
    applyViewBox();
  });
  window.addEventListener('mouseup', () => { dragging = false; if (svgEl) svgEl.style.cursor = 'grab'; });

  // 터치(모바일): 한 손가락 팬, 두 손가락 핀치 줌
  let touchState = null;
  svgEl.addEventListener('touchstart', ev => {
    if (ev.touches.length === 1) {
      touchState = { mode: 'pan', x: ev.touches[0].clientX, y: ev.touches[0].clientY };
    } else if (ev.touches.length === 2) {
      const [a, b] = ev.touches;
      touchState = { mode: 'pinch', dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    }
  }, { passive: true });
  svgEl.addEventListener('touchmove', ev => {
    if (!touchState) return;
    ev.preventDefault();
    const rect = svgEl.getBoundingClientRect();
    if (touchState.mode === 'pan' && ev.touches.length === 1) {
      const t = ev.touches[0];
      viewBox.x -= (t.clientX - touchState.x) * (viewBox.w / rect.width);
      viewBox.y -= (t.clientY - touchState.y) * (viewBox.h / rect.height);
      touchState.x = t.clientX; touchState.y = t.clientY;
      applyViewBox();
    } else if (touchState.mode === 'pinch' && ev.touches.length === 2) {
      const [a, b] = ev.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const midX = (a.clientX + b.clientX) / 2, midY = (a.clientY + b.clientY) / 2;
      const px = viewBox.x + ((midX - rect.left) / rect.width) * viewBox.w;
      const py = viewBox.y + ((midY - rect.top) / rect.height) * viewBox.h;
      zoomAt(touchState.dist / dist, px, py);
      touchState.dist = dist;
    }
  }, { passive: false });
  svgEl.addEventListener('touchend', () => { touchState = null; }, { passive: true });

  document.getElementById('mapZoomIn')?.addEventListener('click', () =>
    zoomAt(0.7, viewBox.x + viewBox.w / 2, viewBox.y + viewBox.h / 2));
  document.getElementById('mapZoomOut')?.addEventListener('click', () =>
    zoomAt(1.43, viewBox.x + viewBox.w / 2, viewBox.y + viewBox.h / 2));
  document.getElementById('mapZoomReset')?.addEventListener('click', () => {
    viewBox = { ...baseViewBox };
    applyViewBox();
  });

  const bgBtn = document.getElementById('mapBgToggle');
  if (bgBtn) {
    bgBtn.classList.toggle('active', mapBgEnabled());
    bgBtn.addEventListener('click', () => {
      const next = !mapBgEnabled();
      localStorage.setItem(MAP_BG_KEY, next ? 'on' : 'off');
      bgBtn.classList.toggle('active', next);
      const tiles = document.getElementById('tileLayer');
      if (tiles) tiles.style.display = next ? '' : 'none';
      const attrib = document.querySelector('.map-attrib');
      if (attrib) attrib.style.display = next ? '' : 'none';
    });
  }
}

export function renderNetworkMap() {
  buildSvg();
  renderLegend();
  initInteractions();
}

const STATUS_LABEL = { '0': '진입', '1': '도착', '2': '출발', '3': '전역출발' };

/** 실시간 열차 목록을 지도 위 마커로 그린다. trains = [{lat,lng,line,express,dest,status,station,updn}] */
export function renderTrains(trains) {
  if (!svgEl || !projection) return;
  lastTrains = trains || [];
  const layer = document.getElementById('trainsLayer');
  if (!layer) return;
  layer.replaceChildren();
  trainEls = [];

  const upp = userPerPx();
  lastTrains.forEach(t => {
    if (t.lat == null || t.lng == null) return;
    const p = projection.project(t.lat, t.lng);
    const color = lineColor(t.line);
    const g = el('g', { class: `train-marker-map${t.express ? ' express' : ''}` });
    // 급행: 빨간 굵은 테두리로 강조, 일반: 흰 테두리로 배경 노선 위에서도 또렷하게
    const body = el('rect', {
      x: -TRAIN_R_PX, y: -TRAIN_R_PX * 0.7, width: TRAIN_R_PX * 2, height: TRAIN_R_PX * 1.4,
      rx: 2.5, fill: color, stroke: t.express ? '#e5484d' : '#ffffff', 'stroke-width': t.express ? 2.4 : 1.3,
    });
    g.appendChild(body);
    const title = el('title');
    const st = STATUS_LABEL[t.status] || '';
    title.textContent = `${t.line} ${t.trainNo || ''} · ${t.station}${st ? ' ' + st : ''}${t.dest ? ' · ' + t.dest + ' 방면' : ''}${t.express ? ' (급행)' : ''}`.trim();
    g.appendChild(title);

    const pos = `translate(${p.x} ${p.y})`;
    g.dataset.pos = pos;
    g.setAttribute('transform', `${pos} scale(${upp})`);
    layer.appendChild(g);
    trainEls.push({ g, cx: p.x, cy: p.y });
  });
}

function clearRouteHighlight() {
  document.getElementById('routeEdgesLayer')?.replaceChildren();
  document.getElementById('routeMarkersLayer')?.replaceChildren();
  markerEls = [];
  stripeEls = [];
  document.querySelectorAll('.station-dot-map.route-start, .station-dot-map.route-end, .station-dot-map.route-transfer')
    .forEach(n => n.classList.remove('route-start', 'route-end', 'route-transfer'));
  labelEls.forEach(L => {
    L.routeTier = 0;
    L.el.classList.remove('lbl-transfer', 'lbl-stop', 'lbl-off');
    L.el.removeAttribute('font-size');
  });
  svgEl?.classList.remove('has-route');
}

/** 검색된 경로를 노선도 위에 굵은 선 + 출발/환승/도착 마커로 표시한다. */
export function highlightRoute(result, origin, dest) {
  if (!svgEl || !projection) return;
  clearRouteHighlight();
  svgEl.classList.add('has-route');

  const { path, edgesUsed } = result;
  const routeEdgesLayer = document.getElementById('routeEdgesLayer');
  const markersLayer = document.getElementById('routeMarkersLayer');

  edgesUsed.forEach(e => {
    if (e.express && e.via && e.via.length > 1) {
      // 급행: 실제 선로(경유역)를 따라 노선색 선 + 빨간 줄무늬 오버레이
      const pts = e.via
        .map(name => state.STATIONS[name])
        .filter(Boolean)
        .map(s => projection.project(s.lat, s.lng))
        .map(p => `${p.x},${p.y}`)
        .join(' ');
      routeEdgesLayer.appendChild(el('polyline', {
        points: pts, fill: 'none',
        class: 'route-edge', stroke: lineColor(e.line),
      }));
      const stripe = el('polyline', {
        points: pts, fill: 'none',
        class: 'route-edge-stripe', stroke: '#e5484d',
      });
      routeEdgesLayer.appendChild(stripe);
      stripeEls.push(stripe);
      return;
    }
    const a = state.STATIONS[e.from], b = state.STATIONS[e.to];
    if (!a || !b) return;
    const pa = projection.project(a.lat, a.lng);
    const pb = projection.project(b.lat, b.lng);
    routeEdgesLayer.appendChild(el('line', {
      x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y,
      class: 'route-edge', stroke: lineColor(e.line),
    }));
  });

  // 경로에서 실제 갈아타는 역만 환승 마커로 표시 (단순 경유 환승역 제외)
  const transferAt = new Set();
  for (let i = 1; i < edgesUsed.length; i++) {
    if (edgesUsed[i].line !== edgesUsed[i - 1].line) transferAt.add(path[i]);
  }

  // 라벨 3단계 지정: 환승역=2(크게), 경로 정차역=1(중간), 그 외=0(작고 흐리게)
  const stopSet = new Set(path);
  labelEls.forEach(L => {
    const name = L.el.textContent;
    L.routeTier = transferAt.has(name) ? 2 : stopSet.has(name) ? 1 : 0;
    L.el.classList.toggle('lbl-transfer', L.routeTier === 2);
    L.el.classList.toggle('lbl-stop', L.routeTier === 1);
    L.el.classList.toggle('lbl-off', L.routeTier === 0);
  });

  path.forEach((name, i) => {
    const dotEl = svgEl.querySelector(`.station-dot-map[data-name="${CSS.escape(name)}"]`);
    const isStart = i === 0, isEnd = i === path.length - 1;
    const isTransfer = transferAt.has(name);
    if (dotEl) {
      if (isStart) dotEl.classList.add('route-start');
      else if (isEnd) dotEl.classList.add('route-end');
      else if (isTransfer) dotEl.classList.add('route-transfer');
    }

    if (isStart || isEnd || isTransfer) {
      const info = state.STATIONS[name];
      const p = projection.project(info.lat, info.lng);
      const label = isStart ? '출발' : isEnd ? '도착' : '환승';
      const marker = el('g', { class: `route-marker ${isStart ? 'start' : isEnd ? 'end' : 'transfer'}` });
      const circle = el('circle', { cx: p.x, cy: p.y });
      const text = el('text', { x: p.x, 'text-anchor': 'middle' });
      text.textContent = `${label} · ${name}`;
      marker.appendChild(circle);
      marker.appendChild(text);
      markersLayer.appendChild(marker);
      markerEls.push({
        circle, text, cx: p.x, cy: p.y,
        rPx: isTransfer ? 8 : 9.5,
        gapPx: isTransfer ? 13 : 15,
      });
    }
  });

  fitToPath(path);
  // 같은 뷰박스여도 마커/줄무늬 크기를 새로 계산하도록 강제
  lastAdaptiveW = 0;
  updateZoomAdaptive();
}

function fitToPath(path) {
  if (!path.length) return;
  const pts = path
    .map(name => state.STATIONS[name])
    .filter(Boolean)
    .map(s => projection.project(s.lat, s.lng));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const padX = Math.max((maxX - minX) * 0.22, 40);
  const padY = Math.max((maxY - minY) * 0.22, 40);

  let w = Math.max(maxX - minX + padX * 2, baseViewBox.w / 24);
  let h = Math.max(maxY - minY + padY * 2, baseViewBox.h / 24);
  // 종횡비를 유지한다
  const ratio = baseViewBox.w / baseViewBox.h;
  if (w / h > ratio) h = w / ratio; else w = h * ratio;

  viewBox = {
    x: (minX + maxX) / 2 - w / 2,
    y: (minY + maxY) / 2 - h / 2,
    w, h,
  };
  applyViewBox();
}
