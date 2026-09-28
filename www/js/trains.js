import { state, PROXY_BASE_URL } from './state.js';
import { renderActiveTrains } from './map-adapter.js';
import { haversineKm } from './geo.js';
import { EXPRESS_SERVICES } from './config.js';

const EXPRESS_LINES = new Set(EXPRESS_SERVICES.map(s => s.line));

// 실시간 열차 위치 추적.
//  - 토글 ON 시에만 동작 (공공 API 일 1,000회 한도 보호)
//  - 현재 경로에 쓰인 노선만 폴링 (없으면 출발역이 속한 노선)
//  - 프록시 없으면 데모용 시뮬레이션으로 대체
//
// 서울 실시간 위치 API 는 인천1·2호선을 제공하지 않으므로 그 노선은 건너뛴다.

const POLL_MS = 20000; // 실데이터 폴링 주기(quota 보호)
const SIM_MS = 900;    // 데모 시뮬레이션 갱신 주기

// 위치 API 의 역명이 앱 역명과 다른 경우 보정
const POSITION_NAME_ALIAS = { '이수': '총신대입구', '신도림지선': '신도림' };

let tracking = false;
let trackedLines = new Set();
let lineDir = new Map();   // line -> { from, to } 승객의 승차/하차역 (진행 방향 판정용)
let realTimer = null;
let simTimer = null;
let simTrains = [];

function apiSupported(line){ return !/^인천/.test(line); }

function coordsFor(station){
  const name = POSITION_NAME_ALIAS[station] || station;
  const s = state.STATIONS[name];
  return s ? { lat: s.lat, lng: s.lng, name } : null;
}

/**
 * 승객의 진행 방향(from->to)과 같은 방향 열차의 updn 코드를 판정한다.
 *  - 상/하행별 대표 종착역 좌표를 구하고, 하차역(to)이 그 종착역에
 *    더 가까워지는 쪽(=승객이 향하는 끝)을 같은 방향으로 본다.
 *  - 두 방향 종착역이 사실상 같으면(순환선 등) 구분 불가 -> null(전체 표시)
 */
function directionUpdn(from, to, rawTrains){
  const B = coordsFor(from), A = coordsFor(to);
  if(!B || !A) return null;

  // updn 별 최빈 종착역
  const counts = {};
  rawTrains.forEach(t => {
    if(t.updn == null || !t.dest) return;
    (counts[t.updn] = counts[t.updn] || {});
    counts[t.updn][t.dest] = (counts[t.updn][t.dest] || 0) + 1;
  });
  const updns = Object.keys(counts);
  if(updns.length < 2) return null; // 한 방향만 있으면 필터 불필요

  const termOf = u => {
    const top = Object.entries(counts[u]).sort((a, b) => b[1] - a[1])[0];
    return top ? coordsFor(top[0]) : null;
  };
  const t0 = termOf(updns[0]), t1 = termOf(updns[1]);
  if(!t0 || !t1) return null;
  if(haversineKm(t0.lat, t0.lng, t1.lat, t1.lng) < 1.5) return null; // 순환선 등

  // 종착역에 하차역이 승차역보다 가까워지면 그쪽이 승객 방향
  const score = term => haversineKm(B.lat, B.lng, term.lat, term.lng) - haversineKm(A.lat, A.lng, term.lat, term.lng);
  return score(t0) >= score(t1) ? updns[0] : updns[1];
}

// ---- 실데이터 ----
async function fetchLine(line){
  const res = await fetch(`${PROXY_BASE_URL}/api/positions/${encodeURIComponent(line)}`);
  if(!res.ok) throw new Error('positions error');
  const data = await res.json();
  const raw = data.trains || [];

  const dir = lineDir.get(line);
  const wantUpdn = dir ? directionUpdn(dir.from, dir.to, raw) : null;

  // 표시 범위: 경로 앞뒤 3역까지만 (다가오는 열차 + 진행 구간)
  let windowSet = null;
  if(dir){
    const path = linePathStations(line, dir.from, dir.to) || [dir.from, dir.to];
    windowSet = new Set(extendPath(line, path));
  }

  return raw.map(t => {
    if(wantUpdn && t.updn !== wantUpdn) return null; // 가는 방향만
    const c = coordsFor(t.station);
    if(!c) return null;
    if(windowSet && !windowSet.has(c.name)) return null; // 경로 ±3역 밖은 숨김
    return {
      line, lat: c.lat, lng: c.lng, station: c.name,
      dest: t.dest, updn: t.updn, status: t.status,
      express: t.express, trainNo: t.trainNo,
    };
  }).filter(Boolean);
}

async function pollReal(){
  const lines = [...trackedLines].filter(apiSupported);
  if(!lines.length){ renderActiveTrains([]); return; }
  const results = await Promise.allSettled(lines.map(fetchLine));
  const trains = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  renderActiveTrains(trains);
}

// ---- 데모 시뮬레이션 (프록시 없을 때) ----
// 승객의 승차역->하차역 경로를 따라 "진행 방향으로만" 열차를 움직인다.

// 표시 범위: 경로 앞뒤로 이만큼의 역까지 열차를 보여준다 (다가오는 열차 확인용)
const WINDOW_STATIONS = 3;

/**
 * 경로(path)를 같은 노선을 따라 앞뒤로 count개 역씩 연장한다.
 * 앞쪽 연장 = 승차역으로 다가오는 열차 구간, 뒤쪽 연장 = 하차역 이후 진행 구간.
 */
function extendPath(line, path, count = WINDOW_STATIONS){
  if(!path || path.length < 2) return path || [];
  const nextOf = (cur, prev) => {
    const ns = (state.adj[cur] || [])
      .filter(e => e.line === line && !e.express && e.to !== prev)
      .map(e => e.to);
    return ns[0] ?? null; // 분기점이면 첫 후보를 따른다
  };

  const before = [];
  let prev = path[1], cur = path[0];
  for(let i = 0; i < count; i++){
    const n = nextOf(cur, prev);
    if(!n || path.includes(n) || before.includes(n)) break;
    before.unshift(n);
    prev = cur; cur = n;
  }

  const after = [];
  prev = path[path.length - 2]; cur = path[path.length - 1];
  for(let i = 0; i < count; i++){
    const n = nextOf(cur, prev);
    if(!n || path.includes(n) || after.includes(n)) break;
    after.push(n);
    prev = cur; cur = n;
  }

  return [...before, ...path, ...after];
}

/** 해당 노선의 일반 간선만 따라 from->to 역 순서를 구한다 (BFS) */
function linePathStations(line, from, to){
  const prev = new Map([[from, null]]);
  const queue = [from];
  while(queue.length){
    const cur = queue.shift();
    if(cur === to) break;
    for(const e of state.adj[cur] || []){
      if(e.line !== line || e.express || prev.has(e.to)) continue;
      prev.set(e.to, cur);
      queue.push(e.to);
    }
  }
  if(!prev.has(to)) return null;
  const path = [to];
  let cur = to;
  while(prev.get(cur) != null){ cur = prev.get(cur); path.unshift(cur); }
  return path;
}

function buildSim(){
  simTrains = [];
  [...trackedLines].forEach(line => {
    const dir = lineDir.get(line);
    const routePath = dir ? linePathStations(line, dir.from, dir.to) : null;
    // 경로 앞뒤 3역까지 확장 -> 승차역으로 다가오는 열차도 보인다
    const path = routePath ? extendPath(line, routePath) : null;

    if(path && path.length >= 2){
      // 확장 구간을 따라 진행 방향으로만 배치, 끝에 닿으면 처음부터
      const count = Math.min(4, Math.max(2, Math.floor(path.length / 3)));
      for(let i = 0; i < count; i++){
        simTrains.push({
          line, path, t: i / count,
          dest: path[path.length - 1],
          express: EXPRESS_LINES.has(line) && i === 0, // 급행 운행 노선이면 1대는 급행으로
        });
      }
    }else{
      // 방향 정보가 없으면(경로 미지정) 노선 전체에 한 방향 순환으로 배치
      const edges = state.EDGES.filter(e => e.line === line
        && state.STATIONS[e.from] && state.STATIONS[e.to]);
      for(let i = 0; i < edges.length; i += 3){
        simTrains.push({ line, path: [edges[i].from, edges[i].to], t: Math.random(), dest: edges[i].to, express: false });
      }
    }
  });
}

function tickSim(){
  const out = [];
  simTrains.forEach(s => {
    s.t = (s.t + 0.02) % 1; // 진행 방향으로만 이동, 종점에서 처음부터
    const segs = s.path.length - 1;
    const f = s.t * segs;
    const i = Math.min(segs - 1, Math.floor(f));
    const frac = f - i;
    const a = state.STATIONS[s.path[i]], b = state.STATIONS[s.path[i + 1]];
    if(!a || !b) return;
    out.push({
      line: s.line,
      lat: a.lat + (b.lat - a.lat) * frac,
      lng: a.lng + (b.lng - a.lng) * frac,
      station: s.path[i], dest: s.dest,
      updn: '0', status: '2', express: s.express,
    });
  });
  renderActiveTrains(out);
}

// ---- 공개 API ----
function refresh(){
  if(!tracking) return;
  if(PROXY_BASE_URL){
    pollReal();
  }else{
    buildSim();
    tickSim();
  }
}

/**
 * 추적할 노선과 방향을 갱신 (경로 변경 시 route.js 가 호출).
 * @param {Array<{line:string, from:string, to:string}>} lineDirs
 */
export function setTrackedLines(lineDirs){
  trackedLines = new Set(lineDirs.map(d => d.line));
  lineDir = new Map(lineDirs.map(d => [d.line, { from: d.from, to: d.to }]));
  if(tracking) refresh();
}

function start(){
  tracking = true;
  // 추적 노선이 비어 있으면 출발역이 속한 노선으로 초기화
  if(!trackedLines.size){
    const originSel = document.getElementById('origin');
    const st = state.STATIONS[originSel?.value];
    if(st) trackedLines = new Set(st.lines);
  }
  if(PROXY_BASE_URL){
    refresh();
    realTimer = setInterval(pollReal, POLL_MS);
  }else{
    buildSim();
    simTimer = setInterval(tickSim, SIM_MS);
    tickSim();
  }
}

function stop(){
  tracking = false;
  clearInterval(realTimer); realTimer = null;
  clearInterval(simTimer); simTimer = null;
  renderActiveTrains([]); // 마커 제거
}

export function isTracking(){ return tracking; }

/** 🚊 토글 버튼을 배선한다 (main.js 에서 지도 준비 후 호출) */
export function initTrainTracking(){
  const btn = document.getElementById('mapTrainsToggle');
  if(!btn) return;
  btn.addEventListener('click', () => {
    if(tracking) stop(); else start();
    btn.classList.toggle('active', tracking);
    btn.setAttribute('aria-pressed', String(tracking));
  });
}
