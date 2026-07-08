// 현재 활성화된 지도 엔진(SVG 또는 MapLibre GL)의 경로 강조 함수를 보관/위임한다.
// route.js 는 엔진 종류를 몰라도 highlightActiveRoute() 만 호출하면 된다.
let _highlight = () => {};

export function setActiveHighlight(fn){
  _highlight = fn || (() => {});
}

export function highlightActiveRoute(result, origin, dest){
  _highlight(result, origin, dest);
}
