import { h, store } from './dom.js';

// A draggable, keyboard-operable divider. Sets `prop` on `box` as a percentage of its size.
export function splitter(box, { prop, vertical, label, initial, min, max }) {
  const key = `cfp:split:${prop}`;
  let value = initial;
  const set = (v, save = true) => {
    value = Math.min(max, Math.max(min, v));
    box.style.setProperty(prop, `${value}%`);
    bar.setAttribute('aria-valuenow', Math.round(value));
    if (save) store.set(key, value);
  };
  const fromEvent = (e) => {
    const r = box.getBoundingClientRect();
    return vertical ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100;
  };
  const [less, more] = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  const bar = h('div', {
    class: `splitter ${vertical ? 'vertical' : 'horizontal'}`, role: 'separator', tabindex: 0, title: 'Drag to resize, double-click to reset',
    'aria-label': label, 'aria-orientation': vertical ? 'vertical' : 'horizontal', 'aria-valuemin': min, 'aria-valuemax': max,
    onpointerdown: (e) => { bar.setPointerCapture(e.pointerId); e.preventDefault(); bar.focus({ preventScroll: true }); },
    onpointermove: (e) => { if (bar.hasPointerCapture(e.pointerId)) set(fromEvent(e)); },
    ondblclick: () => set(initial),
    onkeydown: (e) => {
      if (e.key !== less && e.key !== more) return;
      e.preventDefault();
      set(value + (e.key === more ? 2 : -2));
    },
  });
  const saved = store.get(key);
  set(typeof saved === 'number' ? saved : initial, false);
  return bar;
}
