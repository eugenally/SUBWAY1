import { state } from './state.js';
import { refreshBoard, refreshDepartures } from './board.js';

export function haversineKm(lat1, lng1, lat2, lng2){
  const R = 6371;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng/2)**2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function findNearestStation(lat, lng){
  let best = null, bestDist = Infinity;
  Object.entries(state.STATIONS).forEach(([name, info]) => {
    if(info.lat == null || info.lng == null) return;
    const d = haversineKm(lat, lng, info.lat, info.lng);
    if(d < bestDist){ bestDist = d; best = name; }
  });
  return best ? { name: best, distanceKm: bestDist } : null;
}

export function fallbackToDefaultStation(){
  const fallback = state.STATIONS['강남'] ? '강남' : Object.keys(state.STATIONS)[0];
  state.currentStation = fallback;
  document.getElementById('nearbyName').textContent = `${fallback}역 (기본값)`;
  document.getElementById('nearbyDist').textContent = '';
  refreshBoard();
}

/**
 * 현재 위치 1회 조회.
 * - 네이티브 앱(Capacitor): Geolocation 플러그인 (안드로이드 권한 팝업 자동 처리)
 * - 웹/PWA: 브라우저 navigator.geolocation
 * 성공 시 {latitude, longitude} resolve, 실패 시 reject.
 */
function getCurrentPosition(){
  const cap = window.Capacitor;
  if(cap?.isNativePlatform?.() && cap?.Plugins?.Geolocation){
    return cap.Plugins.Geolocation
      .getCurrentPosition({ enableHighAccuracy: true, timeout: 8000 })
      .then(pos => pos.coords);
  }
  return new Promise((resolve, reject) => {
    if(!navigator.geolocation) return reject(new Error('geolocation unsupported'));
    navigator.geolocation.getCurrentPosition(
      pos => resolve(pos.coords),
      err => reject(err),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  });
}

/** 위치 권한을 요청해 가장 가까운 역을 계산하고 화면을 갱신한다. */
export function locateUser(){
  const nameEl = document.getElementById('gpsStation');
  const distEl = document.getElementById('gpsDistance');
  const nearbyNameEl = document.getElementById('nearbyName');
  const nearbyDistEl = document.getElementById('nearbyDist');
  const locateBtn = document.getElementById('locateBtn');
  const originSel = document.getElementById('origin');

  locateBtn.classList.add('loading');
  nameEl.textContent = '확인 중...';

  getCurrentPosition()
    .then(({ latitude, longitude }) => {
      const nearest = findNearestStation(latitude, longitude);
      locateBtn.classList.remove('loading');

      if(!nearest){
        nameEl.textContent = '가까운 역 없음';
        fallbackToDefaultStation();
        return;
      }

      state.currentStation = nearest.name;
      const distText = nearest.distanceKm < 1
        ? `약 ${Math.round(nearest.distanceKm * 1000)}m`
        : `약 ${nearest.distanceKm.toFixed(1)}km`;

      nameEl.textContent = `${nearest.name}역`;
      distEl.textContent = `· ${distText}`;
      nearbyNameEl.textContent = `${nearest.name}역`;
      nearbyDistEl.textContent = distText;
      if(originSel) originSel.value = nearest.name;

      refreshBoard();
      refreshDepartures(); // 출발역이 최근접역으로 바뀌었으니 출발 정보도 즉시 갱신
    })
    .catch(err => {
      console.warn('위치 조회 실패, 기본 역으로 대체합니다', err);
      locateBtn.classList.remove('loading');
      nameEl.textContent = '위치 접근 거부됨';
      fallbackToDefaultStation();
    });
}
