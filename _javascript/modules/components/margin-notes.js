/**
 * 넓은 화면에서 각주를 본문 오른쪽 여백에, 번호가 있는 줄 옆에 보여 준다.
 *
 * 각주 목록은 HTML에 그대로 두고 내용을 복사한다. 목록은 여백 각주가 생긴 글의 넓은 화면에서만 CSS로 숨기므로
 * 좁은 화면, 인쇄, 자바스크립트가 꺼진 환경에서는 목록이 보인다. 좁은 화면의 각주 메모는 footnote-popover.js가 맡는다.
 */
import { cloneFootnote } from './footnote-clone';
import { panelMode } from './panel-mode';

const GAP = 12; // 위아래 각주 사이 최소 간격(px)

function createNote(ref, index) {
  const content = cloneFootnote(ref);
  if (!content) return null;

  const note = document.createElement('div');
  note.id = `margin-note-${index + 1}`;
  note.className = 'margin-note';
  note.setAttribute('role', 'note');
  note.append(...content);

  const number = document.createElement('strong');
  number.textContent = `${ref.textContent}. `;
  const first = note.firstElementChild;
  (first?.matches('p') ? first : note).prepend(number);

  return { ref, note, number };
}

/** 각주가 화면 밖에 있을 때만 보이는 곳까지 스크롤한다. */
function reveal(note, behavior = 'auto') {
  note.scrollIntoView({ block: 'nearest', behavior });
}

export function initMarginNotes() {
  const article = document.querySelector('main > article');
  const refs = document.querySelectorAll('.content sup a.footnote');
  if (!article || refs.length === 0) {
    return;
  }

  let column = null;
  let notes = [];

  // 번호가 있는 줄에 맞추되 앞 각주와 겹치면 그 아래로 민다.
  const place = () => {
    const columnTop = column.getBoundingClientRect().top;
    const boxes = notes.map(({ ref, note, number }) => {
      // 위 첨자인 본문 번호의 아래 끝은 그 줄의 세로 가운데와 거의 같다. 여기에 각주 번호의 세로 가운데를 맞춘다.
      // 각주 첫 줄에 수식이 있으면 줄이 높아지므로 각주 상자의 위쪽 끝을 기준으로 쓰지 않는다.
      const { top, bottom } = number.getBoundingClientRect();
      const numberCenter = (top + bottom) / 2 - note.getBoundingClientRect().top;
      return {
        note,
        line: ref.getBoundingClientRect().bottom - columnTop - numberCenter,
        height: note.offsetHeight
      };
    });

    let free = -Infinity;
    boxes.forEach(({ note, line, height }) => {
      const top = Math.max(line, free);
      note.style.top = `${top}px`;
      free = top + height + GAP;
    });
  };

  const highlight = (note) => {
    notes.forEach((item) => item.note.classList.toggle('is-active', item.note === note));
  };

  const connect = ({ ref, note }) => {
    ref.addEventListener('pointerenter', (e) => {
      if (panelMode.matches && e.pointerType === 'mouse') highlight(note);
    });
    ref.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') highlight(null);
    });
    ref.addEventListener('focus', () => {
      if (panelMode.matches) highlight(note);
    });
    ref.addEventListener('blur', () => highlight(null));
    ref.addEventListener('click', (e) => {
      if (!panelMode.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); // 링크가 가리키는 각주 목록은 숨겨져 있다.
      highlight(note);
      reveal(note);
    });
  };

  // 각주로 바로 가는 주소(#fn:1)로 들어오면 숨겨진 각주 목록 대신 여백 각주를 보여 준다.
  const revealTarget = () => {
    const target = notes.find(({ ref }) => ref.hash === location.hash);
    if (target && panelMode.matches) {
      place();
      // 부드럽게 스크롤하는 동안 위쪽 그림이 표시되면 목적지가 어긋나므로 바로 이동한다.
      reveal(target.note, 'instant');
    }
  };

  const build = () => {
    notes = [...refs].map(createNote).filter(Boolean);
    notes.forEach(connect);
    column = document.createElement('aside');
    column.id = 'margin-notes';
    column.setAttribute('aria-label', '각주');
    column.append(...notes.map(({ note }) => note));
    article.parentElement.after(column);
    article.classList.add('has-margin-notes');

    // 그림, 글꼴, 수식이 늦게 표시되거나 글꼴 설정과 화면 폭이 바뀌면 높이가 달라지므로 다시 배치한다.
    const observer = new ResizeObserver(place);
    observer.observe(article);
    notes.forEach(({ note }) => observer.observe(note));
  };

  const update = () => {
    if (panelMode.matches && !column) build();

    notes.forEach(({ ref, note }) => {
      if (panelMode.matches) {
        ref.setAttribute('aria-describedby', note.id);
      } else {
        ref.removeAttribute('aria-describedby');
      }
    });
  };

  update();
  panelMode.addEventListener('change', update);

  window.addEventListener('load', async () => {
    const { MathJax } = window;
    await MathJax?.startup?.promise;
    // MathJax가 수식을 찾은 뒤 바꿔 넣기 전에 각주를 복사했으면 복사본에 수식 원문이 남으므로 한 번 더 처리한다.
    if (column) await MathJax?.typesetPromise?.([column]);

    // 새로고침하거나 뒤로 가면 브라우저가 읽던 위치로 되돌리므로 새로 들어온 때만 이동한다.
    if (performance.getEntriesByType('navigation')[0]?.type === 'navigate') revealTarget();
  });
  window.addEventListener('hashchange', revealTarget);

  // 링크를 눌러도 포커스를 주지 않는 브라우저(Safari)에서는 blur가 오지 않으므로 다른 곳을 누르면 강조를 지운다.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('a.footnote')) highlight(null);
  });
}
