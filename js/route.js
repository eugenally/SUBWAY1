import { state, TRANSFER_PENALTY } from './state.js';
import { dijkstra } from './graph.js';
import { getPlatformHint } from './config.js';
import { highlightActiveRoute } from './map-adapter.js';
import { shortLineLabel, refreshDepartures } from './board.js';
import { setTrackedLines } from './trains.js';
import { addHistory, renderHistoryChips } from './history.js';

// 경로 계산 기준 3종: 추천(시간+환승), 최단 시간(순수 이동시간), 최단 거리(좌표 기반)
const ROUTE_MODES = [
  { key: 'rec',  label: '추천',      desc: '시간 + 환승 고려' },
  { key: 'time', label: '최단 시간', desc: '구간 소요시간 기준' },
  { key: 'dist', label: '최단 거리', desc: '역 위치정보(거리) 기준' },
];

let currentOptions = [];               // [{ key, label, labels[], desc, result }]
let currentOD = { origin: null, dest: null };
let includeExpress = true;             // 급행열차 포함 여부 (토글로 변경)

export function runSearch(){
  const originSel = document.getElementById('origin');
  const destSel = document.getElementById('destination');
  const routeArea = document.getElementById('routeArea');

  const origin = originSel.value;
  const dest = destSel.value;

  refreshDepartures(); // 출발역 실시간 출발 정보도 함께 갱신

  if(!state.STATIONS[dest] || !state.STATIONS[origin]){
    routeArea.innerHTML = `<div class="route-empty"><div class="big">⚠️</div><div>출발/도착역을 확인해주세요</div></div>`;
    return;
  }
  if(origin === dest){
    routeArea.innerHTML = `<div class="route-empty"><div class="big">📍</div><div>출발역과 도착역이 같습니다</div></div>`;
    return;
  }

  // 세 기준으로 각각 계산하고, 결과 경로가 같으면 하나의 옵션으로 합친다
  const options = [];
  ROUTE_MODES.forEach(mode => {
    const result = dijkstra(origin, dest, mode.key, includeExpress);
    if(!result) return;
    // 급행 사용 구간까지 같아야 동일 경로로 본다
    const sig = result.edgesUsed.map(e => `${e.from}>${e.to}${e.express ? 'E' : ''}`).join('|');
    const dup = options.find(o => o.sig === sig);
    if(dup){
      dup.labels.push(mode.label);
    }else{
      options.push({ ...mode, labels: [mode.label], sig, result });
    }
  });

  if(!options.length){
    routeArea.innerHTML = `<div class="route-empty"><div class="big">🚧</div><div>연결된 경로를 찾을 수 없습니다</div></div>`;
    return;
  }

  currentOptions = options;
  currentOD = { origin, dest };

  addHistory(origin, dest);
  renderHistoryChips();

  selectRoute(0);
}

function selectRoute(index){
  const routeArea = document.getElementById('routeArea');
  const option = currentOptions[index];

  routeArea.innerHTML = buildTrainToggleHtml() + buildTabsHtml(index) + buildDetailHtml(option.result);

  routeArea.querySelectorAll('.route-tab').forEach(tab => {
    tab.addEventListener('click', () => selectRoute(Number(tab.dataset.i)));
  });
  routeArea.querySelectorAll('.train-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.express === '1';
      if(next === includeExpress) return;
      includeExpress = next;
      runSearch(); // 열차 종류가 바뀌면 경로를 다시 계산
    });
  });

  highlightActiveRoute(option.result, currentOD.origin, currentOD.dest);

  // 실시간 열차 추적: 이 경로의 노선별 승차/하차역을 함께 넘겨
  // "가는 방향"의 열차만 보이도록 한다.
  const segs = buildSegments(option.result.path, option.result.edgesUsed);
  const dirMap = new Map();
  segs.forEach(s => {
    if(!dirMap.has(s.line)) dirMap.set(s.line, { from: s.from, to: s.to });
    else dirMap.get(s.line).to = s.to; // 같은 노선을 여러 구간 타면 하차역을 마지막으로 확장
  });
  setTrackedLines([...dirMap].map(([line, d]) => ({ line, from: d.from, to: d.to })));
}

function buildTrainToggleHtml(){
  return `
    <div class="train-select">
      <span class="train-select-label">열차 종류</span>
      <button type="button" class="train-btn ${includeExpress ? 'active' : ''}" data-express="1">
        <span class="exp-swatch"></span>급행 포함
      </button>
      <button type="button" class="train-btn ${!includeExpress ? 'active' : ''}" data-express="0">일반열차만</button>
    </div>`;
}

function buildTabsHtml(activeIndex){
  const tabs = currentOptions.map((o, i) => {
    const r = o.result;
    const hasExpress = r.edgesUsed.some(e => e.express);
    return `
      <button type="button" class="route-tab ${i === activeIndex ? 'active' : ''}" data-i="${i}" title="${o.desc}">
        <span class="rt-label">${hasExpress ? '⚡ ' : ''}${o.labels.join(' · ')}</span>
        <span class="rt-time">${Math.round(r.totalTime)}분</span>
        <span class="rt-meta">환승 ${r.transfers} · ${r.path.length}역 · ${r.totalKm.toFixed(1)}km</span>
      </button>`;
  }).join('');
  return `<div class="route-tabs">${tabs}</div>`;
}

/**
 * 다익스트라 결과를 노선별 구간(segment)으로 묶는다.
 * segment = { line, from, to, stations:[중간역...], minutes, towards }
 */
function buildSegments(path, edgesUsed){
  const segments = [];
  edgesUsed.forEach((edge, i) => {
    const last = segments[segments.length - 1];
    if(!last || last.line !== edge.line || last.express !== !!edge.express){
      segments.push({
        line: edge.line,
        express: !!edge.express,
        name: edge.express ? (edge.name || `${edge.line} 급행`) : edge.line,
        from: path[i],
        to: path[i + 1],
        stations: [],          // from/to 사이 중간 정차역
        minutes: edge.w,
        towards: path[i + 1],  // 첫 진행 방향(방면 표시용)
      });
    }else{
      last.stations.push(path[i]);
      last.to = path[i + 1];
      last.minutes += edge.w;
    }
  });
  return segments;
}

function buildDetailHtml(result){
  const { LINE_COLOR_HEX } = state;
  const { path, edgesUsed, transfers, totalTime, totalKm } = result;
  const origin = path[0], dest = path[path.length - 1];
  const now = new Date();
  const arrive = new Date(now.getTime() + totalTime * 60000);
  const arriveStr = arrive.toLocaleTimeString('ko-KR', { hour:'2-digit', minute:'2-digit' });

  const segments = buildSegments(path, edgesUsed);

  let html = `
    <div class="route-summary">
      <div class="time-big">${Math.round(totalTime)}<small>분</small></div>
      <div class="route-meta">
        <div class="arrive">도착 예정 ${arriveStr}</div>
        <div class="sub">${origin} → ${dest} · 환승 ${transfers}회 · ${path.length}개 역 · ${totalKm.toFixed(1)}km</div>
      </div>
    </div>
    <div class="journey">
  `;

  segments.forEach((seg, i) => {
    const color = LINE_COLOR_HEX[seg.line] || '#8d95a3';
    const stops = seg.stations.length + 1; // 승차역 제외, 하차역 포함 정차 수
    const isFirst = i === 0;
    const isLast = i === segments.length - 1;
    const expBadge = seg.express ? '<span class="exp-badge">급행</span>' : '';

    // 승강장 안내: 노선·방면으로 자동 생성하고, PLATFORM_HINTS 에 실측값이
    // 있으면 그 내용을 함께 보여준다 (승강장 번호는 공공 API 미제공)
    const hint = getPlatformHint(seg.from, seg.line);
    const platformHtml = `
      <div class="j-platform" style="--seg-color:${color}">
        <span class="p-chip" style="background:${color}">${shortLineLabel(seg.line)}</span>
        <span class="p-text"><b>${seg.towards} 방면</b> 승강장${seg.express ? ' · 급행 정차 위치 확인' : ''}</span>
        ${hint ? `<span class="p-hint">${hint}</span>` : ''}
      </div>`;

    // ── 승차/환승 노드 ──
    if(isFirst){
      html += `
      <div class="j-node">
        <div class="j-dot start" style="border-color:${color}"></div>
        <div class="j-node-body">
          <div class="j-station">${seg.from}<span class="j-tag start-tag">출발</span></div>
          <div class="j-desc">${seg.name} 승차</div>
          ${platformHtml}
        </div>
      </div>`;
    }else{
      const prevSeg = segments[i - 1];
      const sameLine = prevSeg.line === seg.line;
      const desc = sameLine
        ? `${seg.express ? '급행' : '일반'}열차로 갈아타기(같은 노선) · 환승 약 ${TRANSFER_PENALTY}분`
        : `${prevSeg.name} 하차 → ${seg.name}(으)로 갈아타기 · 환승 약 ${TRANSFER_PENALTY}분`;
      html += `
      <div class="j-node">
        <div class="j-dot transfer" style="border-color:${color}"></div>
        <div class="j-node-body">
          <div class="j-station">${seg.from}<span class="j-tag transfer-tag">환승</span></div>
          <div class="j-desc">${desc}</div>
          ${platformHtml}
        </div>
      </div>`;
    }

    // ── 구간(세로 라인 + 정차 정보) ──
    const midLabel = seg.express ? '중간 정차역(급행)' : '중간 정차역';
    const midList = seg.stations.length
      ? `<details class="j-mid">
           <summary>${midLabel} ${seg.stations.length}개</summary>
           <div class="j-mid-list">${seg.stations.map(s => `<span>${s}</span>`).join('')}</div>
         </details>`
      : '';
    html += `
      <div class="j-seg" style="--seg-color:${color}">
        <div class="j-seg-rail${seg.express ? ' express' : ''}"></div>
        <div class="j-seg-body">
          <div class="j-seg-info">
            <span class="line-chip${seg.express ? ' express' : ''}" style="background:${color}">${shortLineLabel(seg.line)}</span>
            <b>${seg.express ? seg.name : seg.line}</b>${seg.express && !seg.name.includes('급행') ? expBadge : ''} · ${stops}개 역 이동 · 약 ${Math.round(seg.minutes)}분
          </div>
          ${midList}
        </div>
      </div>`;

    // ── 도착 노드 ──
    if(isLast){
      html += `
      <div class="j-node">
        <div class="j-dot end"></div>
        <div class="j-node-body">
          <div class="j-station">${seg.to}<span class="j-tag end-tag">도착</span></div>
          <div class="j-desc">${arriveStr} 도착 예정</div>
        </div>
      </div>`;
    }
  });

  html += `</div>`;
  return html;
}
