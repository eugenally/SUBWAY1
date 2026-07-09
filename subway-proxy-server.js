// 지하철 실시간 도착정보 프록시 서버 (프로덕션용)
//
// 설치:  npm install
// 실행:  SUBWAY_API_KEY=발급키 node subway-proxy-server.js
//        (또는 .env 파일에 SUBWAY_API_KEY 를 넣고 `node -r dotenv/config subway-proxy-server.js`)
//
// 역할:
//  1) 서울시 실시간 도착 API 를 브라우저 대신 호출 (API 키 은닉 + CORS 우회)
//  2) 짧은 TTL 메모리 캐시로 동일 역 반복 호출을 줄여 공공 API 호출 한도를 보호
//  3) (선택) 같은 서버에서 PWA 정적 파일도 서빙 -> 한 번의 배포로 앱+API 제공
//
// 환경변수:
//  SUBWAY_API_KEY   서울 열린데이터광장에서 발급받은 실시간 도착 API 키 (필수)
//  PORT             수신 포트 (기본 4000)
//  ALLOW_ORIGIN     CORS 허용 오리진 (기본 '*'; 예: 'https://myapp.pages.dev')
//  SERVE_STATIC     '1' 이면 현재 폴더의 PWA 정적 파일도 함께 서빙
//  CACHE_TTL_MS     캐시 유효시간(ms), 기본 8000

const express = require('express');
const fetch = require('node-fetch'); // node-fetch@2 (CommonJS)
const cors = require('cors');
const path = require('path');

const app = express();

const SUBWAY_API_KEY = process.env.SUBWAY_API_KEY || '4243456e4a65756735376c564d4d6c';
const PORT = process.env.PORT || 4000;
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || '*';
const CACHE_TTL_MS = parseInt(process.env.CACHE_TTL_MS, 10) || 8000;

app.use(cors({ origin: ALLOW_ORIGIN }));

// --- 간단한 TTL 메모리 캐시 -------------------------------------------------
const cache = new Map(); // key -> { at, data }

function getCached(key){
  const hit = cache.get(key);
  if(hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  return null;
}
function setCached(key, data){
  cache.set(key, { at: Date.now(), data });
  // 캐시가 지나치게 커지지 않게 오래된 항목 정리
  if(cache.size > 500){
    const cutoff = Date.now() - CACHE_TTL_MS;
    for(const [k, v] of cache){ if(v.at < cutoff) cache.delete(k); }
  }
}

// 서울 API 응답 1건을 프론트엔드가 쓰기 쉬운 형태로 가공
function shapeArrival(item){
  const recptnDt = new Date(item.recptnDt.replace(' ', 'T'));
  const delaySec = Math.floor((Date.now() - recptnDt.getTime()) / 1000);
  const barvlSec = parseInt(item.barvlDt, 10) || 0;
  const adjustedSec = Math.max(0, barvlSec - delaySec); // recptnDt 시차 보정
  return {
    line: item.subwayId,
    lineName: item.trainLineNm,
    direction: item.updnLine,
    destination: item.bstatnNm,
    trainType: item.btrainSttus, // '급행' / '일반' 등 -> 프론트에서 급행 판별
    message: item.arvlMsg2,
    secondsLeft: adjustedSec,
    minutesLeft: Math.ceil(adjustedSec / 60),
  };
}

async function fetchArrivals(station){
  const cacheKey = `st:${station}`;
  const cached = getCached(cacheKey);
  if(cached) return cached;

  const url = `http://swopenAPI.seoul.go.kr/api/subway/${SUBWAY_API_KEY}/json/realtimeStationArrival/0/12/${encodeURIComponent(station)}`;
  const response = await fetch(url, { timeout: 8000 });
  const data = await response.json();
  if(!data.realtimeArrivalList) throw Object.assign(new Error('no data'), { raw: data });

  const arrivals = data.realtimeArrivalList.map(shapeArrival);
  setCached(cacheKey, arrivals);
  return arrivals;
}

// --- 라우트 ----------------------------------------------------------------
app.get('/health', (_req, res) => res.json({ ok: true, uptime: process.uptime() }));

// GET /api/arrival/강남
app.get('/api/arrival/:station', async (req, res) => {
  try{
    const arrivals = await fetchArrivals(req.params.station);
    res.json({ station: req.params.station, arrivals, updatedAt: new Date().toISOString() });
  }catch(err){
    res.status(502).json({ error: '실시간 데이터를 가져오지 못했습니다', detail: err.message });
  }
});

// --- 실시간 열차 위치 (realtimePosition) -----------------------------------
function shapePosition(t){
  return {
    subwayId: t.subwayId,
    line: t.subwayNm,                                    // '2호선' 등
    station: t.statnNm,                                  // 현재(또는 진입/도착 중) 역명
    dest: (t.statnTnm || '').replace(/(행|종착|방면)$/, ''),
    trainNo: t.trainNo,
    updn: t.updnLine,                                    // '0' 상행/내선, '1' 하행/외선
    status: t.trainSttus,                                // '0'진입 '1'도착 '2'출발 '3'전역출발
    express: t.directAt === '1' || t.directAt === '7',   // 급행/특급
    last: t.lstcarAt === '1',                            // 막차
  };
}

async function fetchPositions(line){
  const cacheKey = `pos:${line}`;
  const cached = getCached(cacheKey);
  if(cached) return cached;

  const url = `http://swopenAPI.seoul.go.kr/api/subway/${SUBWAY_API_KEY}/json/realtimePosition/0/100/${encodeURIComponent(line)}`;
  const response = await fetch(url, { timeout: 8000 });
  const data = await response.json();
  if(!data.realtimePositionList) throw Object.assign(new Error('no data'), { raw: data });

  const trains = data.realtimePositionList.map(shapePosition);
  setCached(cacheKey, trains);
  return trains;
}

// GET /api/positions/2호선
app.get('/api/positions/:line', async (req, res) => {
  try{
    const trains = await fetchPositions(req.params.line);
    res.json({ line: req.params.line, trains, updatedAt: new Date().toISOString() });
  }catch(err){
    res.status(502).json({ error: '열차 위치를 가져오지 못했습니다', detail: err.message });
  }
});

// GET /api/arrivals/batch?stations=강남,잠실,홍대입구
app.get('/api/arrivals/batch', async (req, res) => {
  const stationList = (req.query.stations || '')
    .split(',').map(s => s.trim()).filter(Boolean);

  if(stationList.length === 0) return res.status(400).json({ error: 'stations 쿼리 파라미터가 필요합니다' });
  if(stationList.length > 20) return res.status(400).json({ error: '한 번에 최대 20개 역까지 조회할 수 있습니다' });

  const results = await Promise.all(stationList.map(async station => {
    try{ return { station, arrivals: await fetchArrivals(station) }; }
    catch(err){ return { station, arrivals: [], error: err.message }; }
  }));
  res.json({ results, updatedAt: new Date().toISOString() });
});

// (선택) PWA 정적 파일 서빙: 한 서버에서 앱 + API 를 함께 제공
if(process.env.SERVE_STATIC === '1'){
  app.use(express.static(__dirname));
  app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`Subway proxy running on :${PORT} (cache ${CACHE_TTL_MS}ms, origin ${ALLOW_ORIGIN})`);
  if(SUBWAY_API_KEY.startsWith('여기에')) console.warn('[경고] SUBWAY_API_KEY 가 설정되지 않았습니다. 실데이터가 조회되지 않습니다.');
});
