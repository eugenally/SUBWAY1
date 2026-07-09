// 현재 활성화된 지도 엔진(SVG 또는 MapLibre GL)의 렌더 함수를 보관/위임한다.
// route.js / trains.js 는 엔진 종류를 몰라도 아래 함수만 호출하면 된다.
let _highlight = () => {};
let _trains = () => {};

export function setActiveHighlight(fn){
  _highlight = fn || (() => {});
}

export function highlightActiveRoute(result, origin, dest){
  _highlight(result, origin, dest);
}

export function setActiveTrains(fn){
  _trains = fn || (() => {});
}

export function renderActiveTrains(trains){
  _trains(trains);
}
