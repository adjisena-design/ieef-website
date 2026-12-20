// Team -> Arrange: the five layers as one board. Drag by the handle, or use the arrow buttons and the
// layer menu. Each person is in one layer only. Nothing is written until "Save order".
import { LAYERS, type LayerKey } from '../data/layers';

export interface BoardPerson { id: string; name: string; role_en?: string | null; photo: string | null; published: boolean; layer?: LayerKey | null; layer_pos?: number; also_expert?: boolean }
interface Options {
  people: BoardPerson[];
  save: (layout: Record<LayerKey, string[]>) => Promise<boolean>;
  open: (id: string) => void;
  dirty: (on: boolean) => void;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n;
};
const button = (cls: string, text: string, label: string, fn: () => void) => {
  const b = el('button', cls, text); b.type = 'button'; b.setAttribute('aria-label', label); b.onclick = fn; return b;
};

export function teamBoard(opt: Options): HTMLElement {
  const byId = new Map(opt.people.map((p) => [p.id, p]));
  const read = () => Object.fromEntries(LAYERS.map((l) => [l.key,
    opt.people.filter((p) => p.layer === l.key).sort((a, b) => (a.layer_pos ?? 0) - (b.layer_pos ?? 0)).map((p) => p.id)])) as Record<LayerKey, string[]>;
  let layout = read(), saved = JSON.stringify(layout), saving = false;
  const root = el('div', 'board'), say = el('p', 'sr'); say.setAttribute('aria-live', 'polite');
  const sections = el('div', 'board-layers');
  const bar = el('div', 'board-bar'), barText = el('span', '', 'You have unsaved changes to the team order.');
  const undo = button('btn ghost', 'Undo all', 'Undo all changes', () => { layout = JSON.parse(saved); draw(); });
  const save = button('btn primary', 'Save order', 'Save order', async () => {
    saving = true; save.disabled = undo.disabled = true; save.textContent = 'Saving...';
    if (await opt.save(structuredClone(layout))) saved = JSON.stringify(layout);
    saving = false; save.disabled = undo.disabled = false; save.textContent = 'Save order'; mark();
  });
  bar.append(barText, undo, save); root.append(say, sections, bar);
  const mark = () => { const d = JSON.stringify(layout) !== saved; bar.classList.toggle('on', d); opt.dirty(d); };
  const placed = (id: string) => LAYERS.some((l) => layout[l.key].includes(id));
  const title = (k: LayerKey) => LAYERS.find((l) => l.key === k)!.en;

  function step(k: LayerKey, id: string, by: -1 | 1) {
    const a = layout[k], i = a.indexOf(id), j = i + by;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]]; draw();
    say.textContent = `${byId.get(id)!.name}: place ${j + 1} of ${a.length} in ${title(k)}.`;
    const li = sections.querySelector(`[data-layer="${k}"] [data-id="${id}"]`);
    const b = li?.querySelector<HTMLButtonElement>(by < 0 ? '.up' : '.down');
    (b && !b.disabled ? b : li?.querySelector<HTMLButtonElement>(by < 0 ? '.down' : '.up'))?.focus();
  }

  /** Moves a person to the end of another layer (null = not on the team section). */
  function moveTo(id: string, to: LayerKey | null) {
    for (const l of LAYERS) layout[l.key] = layout[l.key].filter((x) => x !== id);
    if (to) layout[to].push(id);
    say.textContent = `${byId.get(id)!.name} moved to ${to ? title(to) : 'Not placed yet'}.`;
    draw(); sections.querySelector<HTMLElement>(`[data-id="${id}"] select`)?.focus();
  }

  // drag by the handle; works with mouse, pen and touch
  function drag(e: PointerEvent, li: HTMLElement, from: LayerKey | null, id: string) {
    if (e.button || saving) return;
    e.preventDefault();
    const r = li.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const ghost = li.cloneNode(true) as HTMLElement; ghost.classList.add('board-ghost'); ghost.style.width = `${r.width}px`; ghost.removeAttribute('data-id');
    root.append(ghost); li.classList.add('lifted'); document.body.classList.add('board-dragging');
    let x = e.clientX, y = e.clientY, raf = 0;
    const lists = [...sections.querySelectorAll<HTMLElement>('ul[data-layer]')];
    const place = () => {
      ghost.style.transform = `translate(${x - dx}px, ${y - dy}px)`;
      const sec = lists.map((u) => ({ u, b: u.parentElement!.getBoundingClientRect() })).find(({ b }) => y >= b.top && y <= b.bottom);
      lists.forEach((u) => u.parentElement!.classList.toggle('over', u === sec?.u));
      if (!sec) return;
      const next = [...sec.u.querySelectorAll<HTMLElement>('li[data-id]')].filter((n) => n !== li).find((n) => { const b = n.getBoundingClientRect(); return y < b.top + b.height / 2; });
      if (li.parentElement !== sec.u || li.nextElementSibling !== (next ?? null)) sec.u.insertBefore(li, next ?? null);
    };
    const loop = () => {                                  // scroll when the pointer is near the top or bottom
      const edge = 90, v = y < edge ? y - edge : y > innerHeight - edge ? y - innerHeight + edge : 0;
      if (v) { scrollBy(0, v / 5); place(); }
      raf = requestAnimationFrame(loop);
    };
    const move = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; x = ev.clientX; y = ev.clientY; place(); };
    const end = (ev: PointerEvent | KeyboardEvent) => {
      if (ev instanceof KeyboardEvent ? ev.key !== 'Escape' : ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(raf); ghost.remove(); document.body.classList.remove('board-dragging');
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); removeEventListener('keydown', end);
      const to = li.parentElement!.dataset.layer as LayerKey | undefined;
      if (ev.type === 'pointerup' && to) {
        const order = [...li.parentElement!.querySelectorAll<HTMLElement>('li[data-id]')].map((n) => n.dataset.id!);
        if (from && from !== to) layout[from] = layout[from].filter((q) => q !== id);
        layout[to] = order;
        say.textContent = `${byId.get(id)!.name} moved to ${title(to)}, place ${order.indexOf(id) + 1}.`;
      }
      draw();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end); addEventListener('keydown', end);
    place(); loop();
  }

  function card(id: string, k: LayerKey | null, i = 0, n = 0) {
    const p = byId.get(id)!, li = el('li', 'board-card'); li.dataset.id = id;
    const grip = el('span', 'board-grip'); grip.innerHTML = '<svg viewBox="0 0 12 20" width="12" height="20" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="4" r="1.6"/><circle cx="9" cy="4" r="1.6"/><circle cx="3" cy="10" r="1.6"/><circle cx="9" cy="10" r="1.6"/><circle cx="3" cy="16" r="1.6"/><circle cx="9" cy="16" r="1.6"/></g></svg>';
    grip.title = 'Drag to move'; grip.onpointerdown = (e) => drag(e, li, k, id);
    const ph = el('span', 'board-ph'); if (p.photo) { const im = el('img'); im.src = p.photo; im.alt = ''; im.loading = 'lazy'; im.draggable = false; ph.append(im); }
    const tx = button('board-name', '', `Edit ${p.name}`, () => opt.open(id)); tx.append(el('b', '', p.name));
    tx.append(el('span', 'muted', p.role_en ?? ''));
    const acts = el('span', 'board-acts');
    if (!p.published) acts.append(el('span', 'pill off', 'Hidden'));
    if (k) {
      const up = button('board-btn up', '↑', `Move ${p.name} up in ${title(k)}`, () => step(k, id, -1)), down = button('board-btn down', '↓', `Move ${p.name} down in ${title(k)}`, () => step(k, id, 1));
      up.disabled = i === 0; down.disabled = i === n - 1; acts.append(up, down);
    }
    const sel = el('select', 'board-move'); sel.setAttribute('aria-label', `Layer for ${p.name}`);
    sel.append(new Option('Not placed', '', !k, !k), ...LAYERS.map((l) => new Option(l.en, l.key, l.key === k, l.key === k)));
    sel.onchange = () => moveTo(id, (sel.value || null) as LayerKey | null); acts.append(sel);
    li.append(grip, ph, tx, acts); return li;
  }

  function draw() {
    sections.textContent = '';
    const loose = opt.people.filter((p) => !placed(p.id));
    if (loose.length) {
      const s = el('section', 'board-layer loose'), u = el('ul');
      s.append(el('h2', '', 'Not placed yet'), el('p', 'small muted', 'These people are not on the team section of the website. Drag them into a layer, or pick one from the menu.'), u);
      loose.forEach((p) => u.append(card(p.id, null))); sections.append(s);
    }
    LAYERS.forEach((l, n) => {
      const s = el('section', 'board-layer'), hd = el('h2'), u = el('ul'), ids = layout[l.key];
      hd.append(el('span', 'board-n', String(n + 1)), document.createTextNode(l.en), el('span', 'count', String(ids.length)));
      u.dataset.layer = l.key; ids.forEach((id, i) => u.append(card(id, l.key, i, ids.length)));
      s.append(hd);
      if (l.key === 'expert') {                        // directors marked "Also list among Experts" (set in each person's form)
        const also = layout.directors.map((id) => byId.get(id)!).filter((p) => p.also_expert);
        if (also.length) s.append(el('p', 'small muted', `Also shown at the top of Experts, from the Board of Directors: ${also.map((p) => p.name.split(',')[0]).join('; ')}. Change this in each person's form ("Also list among Experts").`));
      }
      s.append(u, el('p', 'board-empty small muted', 'Empty. The website shows "To be announced".'));
      sections.append(s);
    });
    mark();
  }
  draw();
  return root;
}
