// ==========================================================================
// 배포 설정 - 이 파일만 고치면 됩니다 (서비스 워커가 개별 파일로 캐시하므로
// 재배포 시 이 파일 하나만 갱신돼도 반영됩니다).
// ==========================================================================
export const APP_CONFIG = {
  // 실시간 도착정보 프록시 주소.
  //  - subway-proxy-server.js 를 HTTPS 로 배포한 뒤 그 주소를 넣으면
  //    출발 정보/도착 전광판이 실시간 데이터로 전환됩니다.
  //  - 비워두면(''): 데모(모의) 데이터로 동작합니다.
  //  - 네이티브(Capacitor)나 CI 에서 런타임 주입하려면 window.__NEXT_TRAIN_PROXY__ 사용.
  // [테스트 설정] 같은 와이파이의 PC 프록시(192.168.0.18)로 실시간 데이터 사용.
  //  - PC 에서 `node subway-proxy-server.js` 가 켜져 있어야 함
  //  - PC IP 가 바뀌면 이 값도 갱신 (ipconfig 로 확인)
  //  - ⚠ 스토어 제출 전: 배포된 HTTPS 프록시 주소로 바꾸거나 '' (데모) 로 되돌리고,
  //    capacitor.config.json 의 cleartext/allowMixedContent 도 제거할 것
  PROXY_BASE_URL: (typeof window !== 'undefined' && window.__NEXT_TRAIN_PROXY__)
    || 'http://192.168.0.18:4000',

  // 도착정보 자동 갱신 주기(ms). 프록시 연결 시 API 호출량과 직결되므로 신중히.
  REFRESH_MS_REALTIME: 15000,
  REFRESH_MS_DEMO: 60000,

  // --- 전체 노선도 지도 엔진 ---
  // 'svg'  : 내장 SVG 노선도 (기본, 외부 의존성 없음)
  // 'gl'   : MapLibre GL + 벡터타일 (vendor/maplibre-gl.js 와 map/style.json,
  //          지도 타일 PMTiles 가 준비된 뒤에만 동작. build_pmtiles.md 참고)
  MAP_ENGINE: 'svg',
  MAP_STYLE_URL: 'map/style.json',   // MapLibre 베이스 스타일 (PMTiles 소스 포함)
};
