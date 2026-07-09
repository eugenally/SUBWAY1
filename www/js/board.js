import { state, PROXY_BASE_URL } from './state.js';
import { getPlatformHint, expressServicesAt, lineKeyFromSubwayId } from './config.js';

// 프록시 서버가 연결되지 않았을 때(PROXY_BASE_URL 빈 값) 보여줄 모의 데이터
const BOARD_LINES = [
  { line:'2호선', dest:'성수행', dir:'상행' },
  { line:'2호선', dest:'신도림행', dir:'하행' },
  { line:'3호선', dest:'대화행', dir:'상행' },
  { line:'9호선', dest:'김포공항행', dir:'급행' },
];
const boardState = BOARD_LINES.map(b => ({ ...b, time: Math.floor(Math.random()*8)+1 }));

export function shortLineLabel(lineKey){
  const s = String(lineKey);
  const seoul = s.match(/^(\d+)호선$/);
  if(seoul) return seoul[1];
  const incheon = s.match(/^인천(\d+)호선$/);
  if(incheon) return `인${incheon[1]}`;
  return s.slice(0, 2);
}

function renderBoardRows(rows){
  const board = document.getElementById('board');
  board.innerHTML = rows.map(b => {
    const soon = b.time <= 0;
    return `<div class="board-row" style="border-left-color:${b.color}">
      <div class="board-left">
        <div class="line-chip" style="background:${b.color}">${b.lineLabel}</div>
        <div class="board-dest">${b.dest}<span class="dir">${b.dir}</span></div>
      </div>
      <div class="board-time mono ${soon?'soon':''}">${soon ? '진입중' : b.time+'분'}</div>
    </div>`;
  }).join('');
}

function renderMockBoard(){
  renderBoardRows(boardState.map(b => ({
    color: state.LINE_COLOR_HEX[b.line], lineLabel: shortLineLabel(b.line), dest: b.dest, dir: b.dir, time: b.time,
  })));
  renderTransferBlock([]); // 목업 모드에서는 환승 노선 실데이터가 없으므로 숨김
}

async function fetchStationArrivals(stationName){
  const res = await fetch(`${PROXY_BASE_URL}/api/arrival/${encodeURIComponent(stationName)}`);
  if(!res.ok) throw new Error('proxy error');
  const data = await res.json();
  return (data.arrivals || []).map(a => {
    // subwayId(1001~) -> 앱 노선명. 표에 없으면 API 가 준 노선명(lineName) 으로 대체
    const lineKey = lineKeyFromSubwayId(a.line) || a.lineName || '기타';
    return {
      lineKey,
      color: state.LINE_COLOR_HEX[lineKey] || '#8d95a3',
      lineLabel: shortLineLabel(lineKey),
      dest: a.destination + '행',
      dir: a.direction,
      trainType: a.trainType,
      time: a.minutesLeft,
    };
  });
}

async function renderRealBoard(stationName){
  try{
    const arrivals = await fetchStationArrivals(stationName);
    renderBoardRows(arrivals.slice(0, 4));

    const lines = state.STATIONS[stationName]?.lines || [];
    renderTransferBlock(lines.length > 1 ? lines : []);
  }catch(err){
    console.error('실시간 도착 정보 조회 실패, 데모 데이터로 표시합니다', err);
    renderMockBoard();
  }
}

function renderTransferBlock(lines){
  const block = document.getElementById('transferBlock');
  const rows = document.getElementById('transferRows');
  if(!lines.length){
    block.style.display = 'none';
    return;
  }
  block.style.display = 'block';
  rows.innerHTML = lines.map(line => {
    const hint = getPlatformHint(state.currentStation, line);
    const color = state.LINE_COLOR_HEX[line] || '#8d95a3';
    return `<div class="transfer-row">
      <div class="line-chip" style="background:${color}; width:22px; height:22px; font-size:10px;">${shortLineLabel(line)}</div>
      <span>${line} 방면</span>
      <span class="platform ${hint ? '' : 'unknown'}">${hint || '승강장 안내판 확인'}</span>
    </div>`;
  }).join('');
}

/* =========================================================
   출발역 실시간 출발 정보 (급행/일반 구분)
   - 프록시 연결 시: 실시간 도착 데이터의 btrainSttus(급행/일반)로 구분
   - 데모 모드: 노선별로 일반열차, 급행 정차역이면 급행열차 출발 시각을 생성
========================================================= */
function currentOrigin(){
  const sel = document.getElementById('origin');
  return (sel && state.STATIONS?.[sel.value]) ? sel.value : state.currentStation;
}

function renderDepartRows(rows){
  const board = document.getElementById('departBoard');
  if(!board) return;
  if(!rows.length){
    board.innerHTML = `<div class="depart-empty">표시할 출발 정보가 없습니다</div>`;
    return;
  }
  board.innerHTML = rows.map(r => {
    const soon = r.time <= 0;
    return `<div class="board-row depart-row" style="border-left-color:${r.color}">
      <div class="board-left">
        <div class="line-chip${r.express ? ' express' : ''}" style="background:${r.color}">${r.lineLabel}</div>
        <div class="board-dest">${r.title}
          <span class="dir">${r.sub}</span>
        </div>
      </div>
      <div class="depart-right">
        <span class="train-badge ${r.express ? 'exp' : 'local'}">${r.express ? '급행' : '일반'}</span>
        <span class="board-time mono ${soon ? 'soon' : ''}">${soon ? '출발' : r.time + '분'}</span>
      </div>
    </div>`;
  }).join('');
}

function mockDepartures(station){
  const rows = [];
  const lines = state.STATIONS[station]?.lines || [];
  const expressLines = new Set(expressServicesAt(station).map(s => s.line));

  lines.forEach(line => {
    const color = state.LINE_COLOR_HEX[line] || '#8d95a3';
    const neighbors = (state.adj[station] || []).filter(e => e.line === line && !e.express);
    const dirA = neighbors[0]?.to, dirB = neighbors[1]?.to;

    rows.push({
      line, color, lineLabel: shortLineLabel(line), express: false,
      title: line, sub: dirA ? `${dirA} 방면` : '',
      time: Math.floor(Math.random() * 7) + 1,
    });
    if(dirB){
      rows.push({
        line, color, lineLabel: shortLineLabel(line), express: false,
        title: line, sub: `${dirB} 방면`,
        time: Math.floor(Math.random() * 7) + 1,
      });
    }
    if(expressLines.has(line)){
      const svc = expressServicesAt(station).find(s => s.line === line);
      rows.push({
        line, color, lineLabel: shortLineLabel(line), express: true,
        title: svc?.name || `${line} 급행`, sub: dirA ? `${dirA} 방면` : '',
        time: Math.floor(Math.random() * 12) + 2,
      });
    }
  });

  // 급행 행은 항상 포함하고, 나머지를 일반열차로 채운 뒤 시간순 정렬
  const express = rows.filter(r => r.express);
  const locals = rows.filter(r => !r.express).sort((a, b) => a.time - b.time);
  return [...express, ...locals.slice(0, Math.max(3, 7 - express.length))]
    .sort((a, b) => a.time - b.time);
}

async function realDepartures(station){
  const arrivals = await fetchStationArrivals(station);
  return arrivals.slice(0, 6).map(a => ({
    line: a.lineKey, color: a.color, lineLabel: a.lineLabel,
    express: /급행|특급/.test(a.trainType || ''),
    title: a.lineKey, sub: `${a.dest} ${a.dir || ''}`.trim(),
    time: a.time,
  }));
}

/** 현재 출발역 기준 급행/일반 출발 정보를 다시 그린다. */
export function refreshDepartures(){
  const station = currentOrigin();
  const titleEl = document.getElementById('departStation');
  if(!station){ return; }
  if(titleEl) titleEl.innerHTML = `<b>${station}역</b> 출발 기준`;

  if(PROXY_BASE_URL){
    realDepartures(station).then(renderDepartRows).catch(() => renderDepartRows(mockDepartures(station)));
  }else{
    renderDepartRows(mockDepartures(station));
  }
}

/** 현재 currentStation 기준으로 전광판/환승 정보를 다시 그린다. */
export function refreshBoard(){
  const title = document.getElementById('boardTitle');
  const station = state.currentStation || (state.STATIONS['강남'] ? '강남' : Object.keys(state.STATIONS)[0]);
  title.textContent = `내 주변 도착 정보 · ${station}역`;

  if(PROXY_BASE_URL){
    renderRealBoard(station);
  }else{
    renderMockBoard();
  }
}

/** 전광판 자동 갱신(모의 데이터 카운트다운 + 혼잡도) 폴링을 시작한다. */
export function startBoardPolling(){
  setInterval(() => {
    if(!PROXY_BASE_URL){
      boardState.forEach(b => {
        b.time -= 1;
        if(b.time < 0){ b.time = Math.floor(Math.random()*9)+3; }
      });
    }
    refreshBoard();
    refreshDepartures();
    document.getElementById('statTrains').textContent = Math.floor(Math.random()*3)+5;
    const levels = ['여유', '보통', '혼잡'];
    document.getElementById('statCongestion').textContent = levels[Math.floor(Math.random()*levels.length)];
  }, PROXY_BASE_URL ? 15000 : 60000);
}
