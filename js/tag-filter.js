import { fill, h, select } from './dom.js';

export function tagFilter(value, loadTags) {
  const any = ['', 'Any tag'];
  const el = select({ name: 'tag' }, [any], value || '');
  let seq = 0;
  let shown = null;
  return {
    el: h('label', null, 'Tag', el),
    async refresh() {
      const mine = ++seq;
      let tags;
      try { ({ tags } = await loadTags()); } catch { return; }
      const key = JSON.stringify(tags);
      if (mine !== seq || key === shown) return;
      shown = key;
      const now = el.value;
      const options = [any, ...tags.map((tag) => [tag, tag])];
      if (now && !tags.includes(now)) options.push([now, now]);
      fill(el, options.map(([v, label]) => h('option', { value: v }, label)));
      el.value = now;
    },
  };
}
