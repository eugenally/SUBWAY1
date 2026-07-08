import { state } from './state.js';
import { FAVORITE_HINTS } from './config.js';

// 최근 검색 기록: localStorage 에 [from, to] 쌍을 최신순으로 저장한다.
const STORAGE_KEY = 'subway.searchHistory';
const MAX_HISTORY = 6;

export function getHistory(){
  try{
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(raw) ? raw : [];
  }catch{
    return [];
  }
}

export function addHistory(from, to){
  const list = getHistory().filter(([a, b]) => !(a === from && b === to));
  list.unshift([from, to]);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
}

export function clearHistory(){
  localStorage.removeItem(STORAGE_KEY);
}

/** 출발/도착 선택 아래 영역에 최근 검색(없으면 추천 경로) 칩을 그린다. */
export function renderHistoryChips(){
  const wrap = document.getElementById('favorites');
  if(!wrap || !state.STATIONS) return;

  const history = getHistory().filter(([a, b]) => state.STATIONS[a] && state.STATIONS[b]);
  const isHistory = history.length > 0;
  const items = isHistory
    ? history
    : FAVORITE_HINTS.filter(([a, b]) => state.STATIONS[a] && state.STATIONS[b]);

  wrap.innerHTML = '';

  const label = document.createElement('span');
  label.className = 'chips-label';
  label.textContent = isHistory ? '최근 검색' : '추천 경로';
  wrap.appendChild(label);

  items.forEach(([a, b]) => {
    const chip = document.createElement('div');
    chip.className = 'fav-chip';
    chip.textContent = `${a} → ${b}`;
    chip.onclick = () => {
      document.getElementById('origin').value = a;
      document.getElementById('destination').value = b;
      import('./route.js').then(m => m.runSearch());
    };
    wrap.appendChild(chip);
  });

  if(isHistory){
    const clear = document.createElement('div');
    clear.className = 'fav-chip chip-clear';
    clear.textContent = '기록 지우기';
    clear.onclick = () => { clearHistory(); renderHistoryChips(); };
    wrap.appendChild(clear);
  }
}
