import { state, TRANSFER_PENALTY } from './state.js';
import {
  FALLBACK_STATIONS, FALLBACK_EDGES, FALLBACK_LINE_COLOR_HEX,
  EXPRESS_SERVICES, EXPRESS_SPEEDUP,
} from './config.js';

export function rebuildAdjacency(){
  Object.keys(state.adj).forEach(k => delete state.adj[k]);
  Object.keys(state.STATIONS).forEach(s => state.adj[s] = []);
}

export function addEdge(a, b, line, w){
  if(!state.adj[a] || !state.adj[b]) return;
  state.adj[a].push({ to:b, w, line });
  state.adj[b].push({ to:a, w, line });
}

/**
 * build_subway_graph.py 로 생성한 stations.json / edges.json / line_colors.json 을
 * 이 HTML과 같은 폴더에서 불러온다. 실패하면 config.js 의 내장 샘플로 대체한다.
 */
export async function loadGraph(){
  try{
    const [stRes, edRes, colRes] = await Promise.all([
      fetch('stations.json'), fetch('edges.json'), fetch('line_colors.json'),
    ]);
    if(!stRes.ok || !edRes.ok) throw new Error('그래프 파일 없음');

    const stationsData = await stRes.json();
    const edgesData = await edRes.json();
    const colorsData = colRes.ok ? await colRes.json() : FALLBACK_LINE_COLOR_HEX;

    state.STATIONS = {};
    Object.entries(stationsData).forEach(([name, info]) => {
      state.STATIONS[name] = { lines: info.lines, lat: info.lat, lng: info.lng };
    });
    // line_colors.json 의 _order 키는 노선 표시 순서, 나머지는 색상표
    const { _order, ...colors } = colorsData;
    state.LINE_COLOR_HEX = colors;
    state.LINE_ORDER = _order || Object.keys(colors);

    rebuildAdjacency();
    edgesData.forEach(e => addEdge(e.from, e.to, e.line, e.minutes));
    state.EDGES = edgesData;

    console.log(`외부 그래프 로드 완료: 역 ${Object.keys(state.STATIONS).length}개, 간선 ${edgesData.length}개`);
  }catch(err){
    console.warn('외부 그래프를 불러오지 못해 내장 샘플 데이터로 동작합니다:', err.message);
    state.STATIONS = FALLBACK_STATIONS;
    state.LINE_COLOR_HEX = FALLBACK_LINE_COLOR_HEX;
    state.LINE_ORDER = Object.keys(FALLBACK_LINE_COLOR_HEX);
    rebuildAdjacency();
    FALLBACK_EDGES.forEach(([a, b, line, w]) => addEdge(a, b, line, w));
    state.EDGES = FALLBACK_EDGES.map(([from, to, line, minutes]) => ({ from, to, line, minutes }));
  }
  buildExpressEdges();
}

/** 해당 노선의 일반 간선만 따라 a->b 최단 경로(역 목록)와 소요시간 합을 구한다 (BFS + 가중치 합산) */
function linePathBetween(line, a, b){
  const prev = new Map();
  const queue = [a];
  prev.set(a, null);
  while(queue.length){
    const cur = queue.shift();
    if(cur === b) break;
    for(const e of state.adj[cur] || []){
      if(e.line !== line || e.express || prev.has(e.to)) continue;
      prev.set(e.to, { from: cur, w: e.w });
      queue.push(e.to);
    }
  }
  if(!prev.has(b)) return null;

  const via = [b];
  let minutes = 0;
  let cur = b;
  while(prev.get(cur)){
    const { from, w } = prev.get(cur);
    minutes += w;
    via.unshift(from);
    cur = from;
  }
  return { via, minutes };
}

/**
 * EXPRESS_SERVICES 로부터 급행 간선을 만들어 인접 리스트에 추가한다.
 * 급행 간선은 정차역끼리 직접 연결되며, 실제 선로 경유역 목록(via)을
 * 보존해 지도에서 노선을 따라 그릴 수 있게 한다.
 */
export function buildExpressEdges(){
  EXPRESS_SERVICES.forEach(svc => {
    const stops = svc.stops.filter(s => state.STATIONS[s]);
    for(let i = 0; i < stops.length - 1; i++){
      const a = stops[i], b = stops[i + 1];
      const seg = linePathBetween(svc.line, a, b);
      if(!seg){
        console.warn(`급행 구간을 이을 수 없습니다: ${svc.name} ${a}-${b}`);
        continue;
      }
      const w = Math.max(1, Math.round(seg.minutes * EXPRESS_SPEEDUP * 10) / 10);
      const km = seg.via.slice(1).reduce((sum, st, j) => sum + edgeKm(seg.via[j], st), 0);
      state.adj[a].push({ to: b, w, line: svc.line, express: true, name: svc.name, via: seg.via, km });
      state.adj[b].push({ to: a, w, line: svc.line, express: true, name: svc.name, via: [...seg.via].reverse(), km });
    }
  });
}

function edgeKm(a, b){
  const sa = state.STATIONS[a], sb = state.STATIONS[b];
  if(!sa || !sb) return 0;
  const R = 6371;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(sb.lat - sa.lat), dLng = toRad(sb.lng - sa.lng);
  const h = Math.sin(dLat/2)**2 + Math.cos(toRad(sa.lat)) * Math.cos(toRad(sb.lat)) * Math.sin(dLng/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 이진 최소 힙 (다익스트라 우선순위 큐) */
class MinHeap {
  constructor(){ this.a = []; }
  push(item){ // item = [cost, ...]
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while(i > 0){
      const p = (i - 1) >> 1;
      if(a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(){
    const a = this.a;
    if(!a.length) return null;
    const top = a[0], last = a.pop();
    if(a.length){
      a[0] = last;
      let i = 0;
      for(;;){
        const l = i*2+1, r = l+1;
        let m = i;
        if(l < a.length && a[l][0] < a[m][0]) m = l;
        if(r < a.length && a[r][0] < a[m][0]) m = r;
        if(m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size(){ return this.a.length; }
}

/** 노선 변경 또는 급행<->일반 변경이면 환승으로 본다 */
function isTransfer(prevLine, prevExp, edge){
  if(prevLine === '') return false;
  return prevLine !== edge.line || prevExp !== !!edge.express;
}

/**
 * (역, 진입노선, 급행여부) 상태 공간 다익스트라.
 * mode:
 *  - 'rec'  추천: 소요시간 + 환승 페널티를 함께 최소화 (기본)
 *  - 'time' 최단 시간: 순수 이동시간(분)만 최소화
 *  - 'dist' 최단 거리: 역 좌표 기반 물리 거리(km)를 최소화
 * includeExpress: false 면 급행 간선을 사용하지 않는다
 */
export function dijkstra(start, end, mode = 'rec', includeExpress = true){
  const { STATIONS, adj } = state;
  if(!STATIONS[start] || !STATIONS[end] || start === end) return null;

  const dist = new Map();   // stateKey -> 누적 비용
  const prev = new Map();   // stateKey -> { key: 이전 stateKey, edge }
  const startKey = start + '|/';
  dist.set(startKey, 0);

  const heap = new MinHeap();
  heap.push([0, startKey, start, '', false]);
  let endKey = null;

  while(heap.size){
    const [d, key, station, line, exp] = heap.pop();
    if(d > dist.get(key)) continue; // 이미 더 좋은 경로로 처리됨
    if(station === end){ endKey = key; break; }

    for(const edge of adj[station]){
      if(edge.express && !includeExpress) continue;
      const changed = isTransfer(line, exp, edge);
      let w;
      if(mode === 'dist'){
        w = (edge.km ?? edgeKm(station, edge.to)) + (changed ? 0.001 : 0); // 동률이면 환승 적은 쪽
      }else if(mode === 'time'){
        w = edge.w;
      }else{
        w = edge.w + (changed ? TRANSFER_PENALTY : 0);
      }
      const nExp = !!edge.express;
      const nKey = `${edge.to}|${edge.line}|${nExp ? 'E' : ''}`;
      const alt = d + w;
      if(alt < (dist.get(nKey) ?? Infinity)){
        dist.set(nKey, alt);
        prev.set(nKey, { key, edge: {
          from: station, to: edge.to, line: edge.line, w: edge.w,
          express: nExp, name: edge.name, via: edge.via, km: edge.km ?? edgeKm(station, edge.to),
        } });
        heap.push([alt, nKey, edge.to, edge.line, nExp]);
      }
    }
  }

  if(!endKey) return null;

  const path = [];
  const edgesUsed = [];
  let cur = endKey;
  while(prev.has(cur)){
    const { key, edge } = prev.get(cur);
    edgesUsed.unshift(edge);
    path.unshift(edge.to);
    cur = key;
  }
  path.unshift(start);

  let transfers = 0;
  for(let i = 1; i < edgesUsed.length; i++){
    if(edgesUsed[i].line !== edgesUsed[i-1].line || edgesUsed[i].express !== edgesUsed[i-1].express) transfers++;
  }

  const rideTime = edgesUsed.reduce((sum, e) => sum + e.w, 0);
  const totalKm = edgesUsed.reduce((sum, e) => sum + e.km, 0);
  const totalTime = rideTime + transfers * TRANSFER_PENALTY;

  return { path, edgesUsed, transfers, totalTime, rideTime, totalKm };
}
