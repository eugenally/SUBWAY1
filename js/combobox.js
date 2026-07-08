import { state } from './state.js';
import { shortLineLabel } from './board.js';

// 검색형 역 선택 콤보박스 (WAI-ARIA 1.2 combobox + listbox 패턴).
// 647개 역을 긴 <select> 대신 입력하면서 좁혀 고를 수 있게 한다.
//  - input.value 에는 "확정된 역명"만 담긴다 -> 나머지 코드는 종전대로 .value 로 읽고 쓴다
//  - 유효한 역을 고르면 onCommit(name) 콜백이 호출된다 (경로 재검색 트리거)
//  - 키보드: ↓/↑ 이동, Enter 선택, Esc 취소, 스크린리더 aria-activedescendant 안내

const MAX_RESULTS = 60;

function filterStations(query){
  const names = Object.keys(state.STATIONS);
  const q = query.trim();
  if(!q) return names.slice().sort((a, b) => a.localeCompare(b, 'ko'));
  return names
    .filter(n => n.includes(q))
    // 접두 일치를 위로, 그다음 가나다순
    .sort((a, b) => (a.indexOf(q) - b.indexOf(q)) || a.localeCompare(b, 'ko'));
}

function lineChips(name){
  return (state.STATIONS[name]?.lines || [])
    .map(l => `<span class="combo-chip" style="background:${state.LINE_COLOR_HEX[l] || '#8d95a3'}">${shortLineLabel(l)}</span>`)
    .join('');
}

/**
 * 이미 존재하는 <input> 을 콤보박스로 강화한다.
 * @param {HTMLInputElement} input
 * @param {(name:string)=>void} onCommit 유효한 역이 확정될 때 호출
 */
export function enhanceCombobox(input, onCommit){
  const field = input.closest('.field');
  field.classList.add('combo-field');

  const listId = `${input.id}-listbox`;
  const list = document.createElement('ul');
  list.className = 'combo-list';
  list.id = listId;
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  field.appendChild(list);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('spellcheck', 'false');

  let committed = state.STATIONS?.[input.value] ? input.value : '';
  let activeIndex = -1;

  function optionEls(){ return [...list.querySelectorAll('.combo-opt')]; }

  function open(){
    if(list.hidden){
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }
  }
  function close(){
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    activeIndex = -1;
  }

  function render(query){
    const results = filterStations(query);
    const shown = results.slice(0, MAX_RESULTS);
    let html = shown.map((name, idx) =>
      `<li role="option" id="${input.id}-opt-${idx}" class="combo-opt" data-name="${name}" aria-label="${name}, ${state.STATIONS[name].lines.join(' ')}">
         <span class="combo-name">${name}</span><span class="combo-lines">${lineChips(name)}</span>
       </li>`).join('');
    if(!results.length){
      html = `<li class="combo-msg" aria-disabled="true">일치하는 역이 없습니다</li>`;
    }else if(results.length > MAX_RESULTS){
      html += `<li class="combo-msg" aria-disabled="true">…외 ${results.length - MAX_RESULTS}개 · 더 입력해 좁혀보세요</li>`;
    }
    list.innerHTML = html;
    activeIndex = -1;
  }

  function setActive(idx){
    const opts = optionEls();
    if(!opts.length) return;
    activeIndex = (idx + opts.length) % opts.length;
    opts.forEach(o => o.classList.remove('active'));
    const el = opts[activeIndex];
    el.classList.add('active');
    el.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', el.id);
  }

  function commit(name){
    if(!state.STATIONS[name]) return false;
    input.value = name;
    committed = name;
    close();
    onCommit?.(name);
    return true;
  }

  input.addEventListener('focus', () => {
    if(state.STATIONS[input.value]) committed = input.value; // 프로그램적으로 바뀐 값 동기화
    input.select();
    render('');
    open();
  });

  input.addEventListener('input', () => {
    render(input.value);
    open();
  });

  input.addEventListener('keydown', e => {
    if(e.key === 'ArrowDown'){
      e.preventDefault();
      if(list.hidden){ render(input.value); open(); }
      setActive(activeIndex + 1);
    }else if(e.key === 'ArrowUp'){
      e.preventDefault();
      setActive(activeIndex - 1);
    }else if(e.key === 'Enter'){
      const opts = optionEls();
      if(!list.hidden && activeIndex >= 0 && opts[activeIndex]){
        e.preventDefault();
        commit(opts[activeIndex].dataset.name);
      }else if(state.STATIONS[input.value.trim()]){
        e.preventDefault();
        commit(input.value.trim());
      }
    }else if(e.key === 'Escape'){
      input.value = committed;
      close();
    }
  });

  // mousedown 로 처리해야 input blur 보다 먼저 실행되어 선택이 유지된다
  list.addEventListener('mousedown', e => {
    const li = e.target.closest('.combo-opt');
    if(li){ e.preventDefault(); commit(li.dataset.name); }
  });

  input.addEventListener('blur', () => {
    // 옵션 클릭(mousedown)에 의한 commit 이 끝난 뒤 검사하도록 지연
    setTimeout(() => {
      if(state.STATIONS[input.value.trim()]) committed = input.value.trim();
      else input.value = committed; // 유효하지 않게 남은 입력은 마지막 확정값으로 되돌림
      close();
    }, 0);
  });
}
