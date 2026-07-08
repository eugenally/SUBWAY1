import { APP_CONFIG } from './app-config.js';

// 여러 모듈이 함께 읽고 쓰는 공유 상태입니다.
// 객체 하나를 통째로 export 해서, 각 모듈이 state.STATIONS 처럼
// 항상 최신 값을 참조하도록 합니다 (import 시점에 값을 복사해오지 않도록).
export const state = {
  STATIONS: null,      // { [역명]: { lines:[...], lat, lng } }
  LINE_COLOR_HEX: null, // { [호선명]: '#hex' }
  LINE_ORDER: [],       // 노선 표시 순서 (line_colors.json 의 _order)
  adj: {},              // 인접 리스트: { [역명]: [{to, w, line}, ...] }
  EDGES: [],             // 원본 간선 목록: [{from, to, line, minutes}, ...] (노선도 렌더링용)
  currentStation: null, // 현재 위치 기준 가장 가까운 역
};

// 환승 시 추가되는 페널티(분) - 다익스트라 결과에 더해서 총 소요시간을 추정
export const TRANSFER_PENALTY = 4;

// 실시간 프록시 주소는 app-config.js 에서 관리합니다 (배포 시 그 파일만 수정).
// 비워두면 데모용 모의 데이터로 동작합니다.
export const PROXY_BASE_URL = APP_CONFIG.PROXY_BASE_URL;
