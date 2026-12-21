// IEEF Progress: dashboard client.
// Data comes from /api/sync every few seconds. Every edit is one small operation (one field, one task,
// one note) sent with the value the person started from, so the server can refuse it when someone else
// changed that same field in the meantime. Nothing ever saves the whole page.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = $('#main');

  const LAYER = {
    project: { name: 'Project', one: 'project', c: 'var(--l-project)' },
    hibah: { name: 'Hibah', one: 'hibah', c: 'var(--l-hibah)' },
    proposal: { name: 'Proposal', one: 'proposal', c: 'var(--l-proposal)' },
  };
  const STATUS_KIND = {
    Perencanaan: 'idle', Persiapan: 'idle', Draft: 'idle',
    Berjalan: 'go', Diajukan: 'go', Evaluasi: 'wait', Review: 'wait', 'Review internal': 'wait', Negosiasi: 'wait', Pelaporan: 'go', Didanai: 'done',
    Tertunda: 'wait', Selesai: 'done', Diterima: 'done', Batal: 'bad', Ditolak: 'bad',
  };
  const CLOSED = new Set(['Selesai', 'Batal', 'Ditolak', 'Diterima']);
  const MIX_COLOR = { idle: '#b9b6ad', go: '#4a6fb0', wait: '#d79a2b', done: '#2e9a63', bad: '#c2493f' };
  const ROLE = { owner: 'Superadmin', admin: 'Admin', editor: 'Editor', viewer: 'Pemantau' };
  const RANK = { viewer: 0, editor: 1, admin: 2, owner: 3 };
  const FIELD_LABEL = { title: 'Judul', status: 'Status', leader: 'Team leader', pics: 'PIC', partner: 'Mitra / pemberi dana', scheme: 'Skema',
    value: 'Nilai', start: 'Mulai', due: 'Tenggat', summary: 'Ringkasan', link: 'Tautan dokumen', progress: 'Progres', priority: 'Prioritas' };
  const AV_COLORS = ['#2d4aa0', '#189080', '#b4602a', '#6a4fa0', '#a0446a', '#3d7a2f', '#0d6c8f', '#8a6a1a'];

  const S = {
    version: 0, items: new Map(), log: [], members: [], presence: [], me: null, layers: null,
    route: { name: 'overview' }, filters: { q: '', status: '', person: '', archived: false }, history: null,
    active: true, timer: null, online: true, ready: false,
    lview: (() => { try { return localStorage.getItem('ieef-lview') || 'table'; } catch (e) { return 'table'; } })(),
    big: false, flash: new Map(), bio: [], events: [], posts: [], cver: null, calMonth: null, openPost: null,
  };

  // ---------- helpers ----------
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const colorOf = (n) => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; };
  // Photos come from each person's biodata on ieef.or.id/about-us. A board member is linked to it in Tim & Akses;
  // until then a name that matches exactly one team member (word by word, ignoring titles) is used.
  const HONORIFIC = new Set(['dr', 'prof', 'ir', 'pak', 'bu', 'ibu', 'bapak', 'mas', 'mbak', 'kak']);
  const words = (n) => String(n || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
  const matchBio = (n) => {
    const q = words(n).filter((w) => !HONORIFIC.has(w)); if (!q.length) return null;
    const hits = S.bio.filter((p) => { const w = words(p.name); return q.every((x) => w.some((y) => y.startsWith(x))); });
    return hits.length === 1 ? hits[0] : null;
  };
  const bioOfMember = (m) => (m.person ? S.bio.find((p) => p.slug === m.person) : matchBio(m.name)) || null;
  const photoMemo = new Map();
  const photoOf = (n) => {
    if (!S.bio.length || !n) return null;
    const key = String(n).toLowerCase();
    if (photoMemo.has(key)) return photoMemo.get(key);
    const m = S.members.find((x) => x.name.toLowerCase() === key);
    const p = m ? bioOfMember(m) : matchBio(n);
    const url = p && p.photo ? p.photo : null;
    photoMemo.set(key, url); return url;
  };
  const avStyle = (n) => { const u = photoOf(n); return u ? `background:${colorOf(n)} url('${esc(u)}') center 18% / cover no-repeat` : `background:${colorOf(n)}`; };
  const av = (n, live) => `<span class="av${live ? ' live' : ''}${photoOf(n) ? ' pic' : ''}" style="${avStyle(n)}" title="${esc(n)}">${photoOf(n) ? '' : esc(initials(n))}</span>`;
  const rupiah = (v) => (v == null || v === '' ? '' : 'Rp ' + Number(v).toLocaleString('id-ID'));
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const days = (iso) => (iso ? Math.round((new Date(iso + 'T00:00:00') - today()) / 86400000) : null);
  const fmtDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const ago = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 45) return 'baru saja';
    if (s < 3600) return Math.round(s / 60) + ' menit lalu';
    if (s < 86400) return Math.round(s / 3600) + ' jam lalu';
    if (s < 86400 * 7) return Math.round(s / 86400) + ' hari lalu';
    return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const dueText = (iso, closed) => {
    const d = days(iso);
    if (d == null) return { cls: '', txt: '' };
    if (closed) return { cls: '', txt: '' };
    if (d < 0) return { cls: 'late', txt: `lewat ${-d} hari` };
    if (d === 0) return { cls: 'soon', txt: 'hari ini' };
    if (d <= 14) return { cls: 'soon', txt: `${d} hari lagi` };
    return { cls: '', txt: `${d} hari lagi` };
  };
  const progressOf = (it) => {
    const ts = Object.values(it.tasks || {});
    if (ts.length) return Math.round((ts.filter((t) => t.done).length / ts.length) * 100);
    return it.progress || 0;
  };
  const isClosed = (it) => CLOSED.has(it.status);
  const canEdit = () => S.me && RANK[S.me.role] >= RANK.editor;
  const isAdmin = () => S.me && RANK[S.me.role] >= RANK.admin;
  const pill = (s) => `<span class="pill s-${STATUS_KIND[s] || 'idle'}">${esc(s)}</span>`;
  // numbers that roll instead of jumping (adjisena.com odometer, as in the SBM ITB 23 engine)
  const odo = (v) => `<span data-odo="${Math.max(0, Math.round(v || 0))}">${Math.max(0, Math.round(v || 0))}</span>`;
  const progBar = (p, c) => `<div class="prog" style="--c:${c}"><div class="bar"><i style="width:${p}%"></i></div><b>${odo(p)}%</b></div>`;
  const items = () => [...S.items.values()];
  const watchersOf = (id) => S.presence.filter((p) => p.view === 'item:' + id);
  const editorOf = (key) => S.presence.find((p) => p.editing === key);

  let toastT;
  const loadBio = async () => {
    try { const j = await api('team'); if (j && j.ok && Array.isArray(j.team) && j.team.length) { S.bio = j.team; photoMemo.clear(); render(); renderMe(); } } catch (e) {}
  };
  document.addEventListener('change', (e) => {
    const sel = e.target.closest && e.target.closest('select[data-bio]'); if (!sel) return;
    const name = sel.form && sel.form.elements.name; const p = S.bio.find((x) => x.slug === sel.value);
    if (name && p && !name.value.trim()) name.value = p.name.split(',')[0].replace(/^((Prof|Dr|Ir|H|Hj)\.\s*)+/g, '').trim().slice(0, 40);
  });
  const toast = (msg, err) => {
    const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), err ? 4500 : 2400);
  };

  // ---------- network ----------
  const api = async (path, body) => {
    const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    if (r.status === 401) { location.href = '/?locked=idle'; throw new Error('locked'); }
    const j = await r.json().catch(() => ({ ok: false }));
    j.status = r.status;
    return j;
  };
  const absorb = (it) => { if (!it) return; if (it.deleted) S.items.delete(it.id); else S.items.set(it.id, it); };

  const sync = async (force) => {
    clearTimeout(S.timer);
    if (document.hidden && !force) return;
    const view = S.route.name === 'item' ? 'item:' + S.route.id : S.route.name === 'layer' ? 'layer:' + S.route.layer : S.route.name;
    const ae = document.activeElement;
    const ed = ae && ae.dataset && (ae.dataset.field || ae.dataset.tfield) ? ae.dataset.key || null : null;
    try {
      const j = await api('sync', { since: S.version, view, editing: ed, active: S.active, members: S.route.name === 'tim', cver: S.cver });
      S.active = false;
      if (!j.ok) throw new Error('sync');
      if (!S.online) { S.online = true; $('.offline')?.remove(); }
      let changed = false;
      if (j.full) { S.items.clear(); S.log = []; }
      for (const it of j.items) { absorb(it); changed = true; }
      if (j.log.length && S.ready && !j.full) noticeLog(j.log);
      if (j.log.length) { S.log = [...j.log, ...S.log].filter((l, i, a) => a.findIndex((x) => x.id === l.id) === i).sort((a, b) => b.id - a.id).slice(0, 300); changed = true; }
      if (j.members) { S.members = j.members; photoMemo.clear(); changed = true; }
      if (j.layers) S.layers = j.layers;
      if (j.collab && absorbCollab(j.collab)) changed = true;
      const pres = JSON.stringify(j.presence.map((p) => [p.id, p.view, p.editing]));
      if (pres !== S._pres) { S._pres = pres; changed = true; }
      S.presence = j.presence;
      S.me = j.me;
      S.version = j.version;
      if (S.route.name === 'item' && S.history && j.log.some((l) => l.item_id === S.route.id)) S.history = null;
      if (!S.ready) { S.ready = true; changed = true; loadBio(); }
      if (changed) render();
    } catch (e) {
      if (e.message === 'locked') return;
      if (S.online) { S.online = false; document.body.insertAdjacentHTML('afterbegin', '<div class="offline">Koneksi terputus. Mencoba lagi…</div>'); }
    }
    S.timer = setTimeout(sync, document.hidden ? 30000 : 4000);
  };
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => addEventListener(ev, () => { S.active = true; }, { passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { S.active = true; sync(true); } });

  // Send one operation. On a clash, ask the person what to keep.
  const op = async (body, label) => {
    setSave('saving');
    try {
      const j = await api('op', body);
      setSave(j.ok ? 'saved' : 'error');
      if (j.ok) {
        if (j.item) absorb({ ...j.item, rev: j.version });
        if (j.version && j.version === S.version + 1) S.version = j.version;
        if (body.op === 'delete') S.items.delete(body.id);
        render();
        if (!j.unchanged) setTimeout(() => sync(true), 50);
        return j;
      }
      if (j.status === 409 && j.error === 'conflict') return clash(body, j, label);
      if (j.status === 404) { toast('Data ini sudah dihapus oleh orang lain.', true); sync(true); return j; }
      if (j.status === 403) { toast(j.error === 'readonly' ? 'Akun Anda hanya bisa melihat.' : 'Hanya admin yang bisa melakukan ini.', true); return j; }
      toast('Isian tidak valid.', true); render(); return j;
    } catch (e) { setSave('error'); if (e.message !== 'locked') toast('Gagal menyimpan. Periksa koneksi.', true); return { ok: false }; }
  };
  const shown = (v) => (v == null || v === '' ? '(kosong)' : Array.isArray(v) ? v.join(', ') || '(kosong)' : typeof v === 'boolean' ? (v ? 'Selesai' : 'Belum') : String(v));
  const clash = (body, j, label) => new Promise((resolve) => {
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog">
      <h2>${esc(j.by || 'Orang lain')} baru saja mengubah ${esc(label || 'isian ini')}</h2>
      <p>Perubahan ${esc(j.by || 'mereka')}${j.at ? ' (' + esc(ago(j.at)) + ')' : ''} masuk saat Anda sedang mengedit. Pilih yang dipakai:</p>
      <div class="cmp"><div><small>Versi ${esc(j.by || 'mereka')}</small>${esc(shown(j.current))}</div><div><small>Versi Anda</small>${esc(shown(body.value))}</div></div>
      <div class="acts"><button class="btn" value="theirs">Pakai versi ${esc(j.by || 'mereka')}</button><button class="btn primary" value="mine">Simpan versi saya</button></div>
    </form>`;
    d.onclose = async () => {
      d.onclose = null;
      if (d.returnValue === 'mine') resolve(await op({ ...body, base: j.current, force: true }, label));
      else { await sync(true); render(); resolve({ ok: false }); }
    };
    d.showModal();
  });

  // ---------- routing ----------
  const parse = () => {
    const h = location.hash.replace(/^#\/?/, '');
    const [a, b] = h.split('/');
    if (!a) return { name: 'overview' };
    if (LAYER[a]) return { name: 'layer', layer: a };
    if (a === 'item' && b) return { name: 'item', id: b };
    if (a === 'tim') return { name: 'tim' };
    if (a === 'kalender') return { name: 'kalender' };
    return { name: 'overview' };
  };
  addEventListener('hashchange', () => {
    const prev = S.route;
    S.route = parse();
    if (S.route.name !== prev.name || S.route.layer !== prev.layer) S.filters = { q: '', status: '', person: '', archived: false };
    if (S.route.name !== 'layer') S.big = false;
    S.adding = null;
    S.history = null; S.team = null;
    render(); window.scrollTo(0, 0); main.focus({ preventScroll: true });
    sync(true);
  });

  // ---------- render ----------
  // Rebuilding the view keeps whatever the person is typing: the focused field keeps its draft and cursor.
  // A new view is drawn once and blurs in. Every later change (polling, someone else's edit, your own)
  // morphs the live page toward the new markup, as the SBM ITB 23 engine does: nodes are kept, so focus,
  // typing, scroll and transitions survive, moved rows glide (FLIP) and numbers roll.
  const render = () => {
    if (!S.ready || drag || gd) return; // never redraw under a card or a deadline being dragged
    header();
    const r = S.route;
    const fresh = S.drawn !== routeKey();
    S.drawn = routeKey();
    const html = r.name === 'layer' ? viewLayer(r.layer) : r.name === 'item' ? viewItem(r.id) : r.name === 'tim' ? viewTeam() : r.name === 'kalender' ? viewCalendar() : viewOverview();
    S.rendering = true;
    try {
      if (fresh) {
        main.className = 'main enter';
        main.innerHTML = html;
        [...main.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
      } else {
        const before = new Map();
        if (!reduced()) $$('[data-flip][data-key]', main).forEach((el) => before.set(el.dataset.key, el.getBoundingClientRect()));
        morphChildren(main, parseHtml(html));
        before.forEach((r0, k) => {
          const el = main.querySelector(`[data-key="${CSS.escape(k)}"]`); if (!el) return;
          const r1 = el.getBoundingClientRect(); const dx = r0.left - r1.left, dy = r0.top - r1.top;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.16,1,.3,1)' });
        });
      }
    } finally { S.rendering = false; }
    $$('textarea.title-in', main).forEach(fit);
    wireOdometers(); wireBoxes(); renderPeers(); flashChanged(); bigDim();
    if (S.fly) { const k = S.fly; S.fly = null; setTimeout(() => flyTo(k), 80); }
    if (r.name === 'item' && !S.history && S.items.has(r.id)) loadHistory(r.id);
    if (r.name === 'tim' && !S.team) loadTeam();
  };

  // the current tab sits on a paper thumb that slides between tabs (adjisena.com segmented control)
  const moveThumb = () => {
    const t = $('.tabs .thumb'), a = $('.tabs a[aria-current]');
    if (!t) return;
    if (!a) { t.style.opacity = '0'; return; }
    const first = !t.style.width;
    if (first) t.style.transition = 'none';
    t.style.opacity = '1'; t.style.width = a.offsetWidth + 'px'; t.style.transform = `translateX(${a.offsetLeft}px)`;
    if (first) { void t.offsetWidth; t.style.transition = ''; }
  };
  addEventListener('resize', () => moveThumb());
  if (document.fonts) document.fonts.ready.then(() => moveThumb());
  const routeKey = () => JSON.stringify(S.route);
  const fit = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };

  const header = () => {
    const tab = S.route.name === 'layer' ? S.route.layer : S.route.name === 'item' ? S.items.get(S.route.id)?.layer : S.route.name;
    $$('.tabs a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.tab === tab) || (a.dataset.tab === tab && a.setAttribute('aria-current', 'page')));
    $$('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    moveThumb();
    renderHere();
    renderMe();
  };
  const renderMe = () => { if (S.me) $('#me').innerHTML = `${av(S.me.name)}<span>${esc(S.me.name)}</span>`; };

  // view header: the dusk painting in a rounded card, text on navy glass (as the research door on ieef.or.id)
  const hero = (title, sub, act) => `<section class="hero"><div class="hero-tx"><p class="eyebrow">Dashboard Progres IEEF</p><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${act ? `<div class="hero-act">${act}</div>` : ''}</section>`;
  const arrow = '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>';

  // ----- overview -----

  // layer icons (same drawings as the header tabs), used wherever a layer is named
  const LIP = {
    project: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17"/>',
    hibah: '<circle cx="12" cy="9" r="5"/><path d="M12 6.8v4.4M10.3 8h2.6a1 1 0 0 1 0 2h-1.8a1 1 0 0 0 0 2h2.6M8.5 13.2 7 20l5-2.5 5 2.5-1.5-6.8"/>',
    proposal: '<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8Z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4"/>',
  };
  const lic = (k) => `<svg class="li li-${LIP[k] ? k : 'project'}" viewBox="0 0 24 24" aria-hidden="true">${LIP[k] || LIP.project}</svg>`;
  // empty state: greyed sample rows so the card shows what will live there, then an icon, a line and a next step
  const emptyState = ({ icon, title, text, cta = '', ghost = '' }) => `<div class="es">${ghost ? `<div class="es-ghost" aria-hidden="true" inert><span class="es-tag">Contoh</span>${ghost}</div>` : ''}
    <div class="es-c"><span class="es-i">${icon}</span><div class="es-t"><b>${title}</b><p>${text}</p></div>${cta}</div></div>`;
  const ghostRows = (rows) => `<ul class="due-list">${rows.map(([w, t, sm, k]) => `<li><span class="when">${w}</span><div class="what"><span class="gl">${k ? lic(k) : ''} ${t}</span><small>${sm}</small></div></li>`).join('')}</ul>`;
  const GHOST_T = { project: [4, 6, 62, '12 Feb'], hibah: [2, 3, 45, '28 Jan'], proposal: [3, 5, 30, '5 Feb'] };
  const viewOverview = () => {
    const all = items().filter((i) => !i.archived);
    const h = new Date().getHours();
    const greet = h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam';
    const open = all.filter((i) => !isClosed(i));
    const late = open.filter((i) => days(i.due) != null && days(i.due) < 0).length;
    const tiles = Object.entries(LAYER).map(([k, L]) => {
      const list = all.filter((i) => i.layer === k);
      const act = list.filter((i) => !isClosed(i));
      const avg = act.length ? Math.round(act.reduce((s, i) => s + progressOf(i), 0) / act.length) : 0;
      const kinds = {};
      for (const i of list) { const kd = STATUS_KIND[i.status] || 'idle'; kinds[kd] = (kinds[kd] || 0) + 1; }
      const byStatus = {};
      for (const i of list) byStatus[i.status] = (byStatus[i.status] || 0) + 1;
      const order = (S.layers?.[k] || []).filter((s) => byStatus[s]);
      const next = act.filter((i) => i.due).sort((a, b) => a.due.localeCompare(b.due))[0];
      return `<div class="card tile t-${k}${list.length ? '' : ' is-empty'}" data-href="#/${k}" data-key="tile-${k}">
        <div class="row1"><h3>${lic(k)}${L.name}</h3><a class="more" href="#/${k}">Lihat semua ${arrow}</a></div>
        ${list.length ? `<div class="big"><b>${odo(act.length)}</b><span>aktif dari ${odo(list.length)}</span></div>
        <div class="stat"><span><b>${act.length ? odo(avg) + '%' : '—'}</b>rata-rata progres</span><span><b>${next ? esc(fmtDate(next.due)) : '—'}</b>tenggat terdekat</span></div>
        ${list.length ? `<div class="mix" role="img" aria-label="${order.map((s) => `${s} ${byStatus[s]}`).join(', ')}">${order.map((s) => `<i style="flex:${byStatus[s]};background:${MIX_COLOR[STATUS_KIND[s] || 'idle']}" title="${esc(s)}: ${byStatus[s]}"></i>`).join('')}</div>
        <div class="mixlegend">${order.map((s) => `<span><i style="background:${MIX_COLOR[STATUS_KIND[s] || 'idle']}"></i>${esc(s)} ${byStatus[s]}</span>`).join('')}</div>` : ''}` : `
        <div class="ghost-t" aria-hidden="true"><span class="es-tag">Contoh</span><div class="big"><b>${GHOST_T[k][0]}</b><span>aktif dari ${GHOST_T[k][1]}</span></div>
          <div class="stat"><span><b>${GHOST_T[k][2]}%</b>rata-rata progres</span><span><b>${GHOST_T[k][3]}</b>tenggat terdekat</span></div>
          <div class="mix"><i style="flex:3"></i><i style="flex:2"></i><i style="flex:1"></i></div></div>
        <div class="tile-cta"><span>Belum ada ${L.name.toLowerCase()}.</span>${canEdit() ? `<button class="btn sm" data-act="new" data-layer="${k}">+ Tambah ${L.name}</button>` : ''}</div>`}
      </div>`;
    }).join('');

    // deadlines: items and their open stages, next 30 days and overdue
    const dl = [];
    for (const i of open) {
      if (i.due && days(i.due) <= 30) dl.push({ due: i.due, id: i.id, title: i.title, layer: i.layer, sub: [i.leader && 'TL: ' + i.leader].filter(Boolean).join('') });
      for (const t of Object.values(i.tasks || {})) if (!t.done && t.due && days(t.due) <= 30) dl.push({ due: t.due, id: i.id, title: t.title, layer: i.layer, sub: `Tahapan di ${i.title}${t.pic ? ' · PIC ' + t.pic : ''}` });
    }
    dl.sort((a, b) => a.due.localeCompare(b.due));
    const dlHtml = dl.length ? `<ul class="due-list" data-key="dl">${dl.slice(0, 20).map((x) => {
      const d = days(x.due);
      const cls = d < 0 ? 'late' : d <= 7 ? 'soon' : '';
      return `<li data-key="dl-${esc(x.id)}-${esc(x.title)}" data-flip><span class="when ${cls}">${dueLabel(d)}</span>
        <div class="what"><a href="#/item/${x.id}">${lic(x.layer)} ${esc(x.title)}</a><small>${esc(fmtDate(x.due))}${x.sub ? ' · ' + esc(x.sub) : ''}</small></div></li>`;
    }).join('')}</ul>` : emptyState({ icon: ICON.clock, title: 'Tidak ada tenggat dekat', text: 'Tenggat pekerjaan dan tahapan 30 hari ke depan muncul di sini.',
      cta: canEdit() ? '<button class="btn sm" data-act="new">+ Pekerjaan</button>' : '',
      ghost: ghostRows([['3 hari', 'Laporan akhir kajian transisi', '24 Des · TL: Dina', 'project'], ['9 hari', 'Proposal hibah energi bersih', '30 Des · PIC: Bagas', 'proposal']]) });

    const feed = S.log.slice(0, 40);
    const feedHtml = feed.length ? `<ul class="feed">${feed.map(logLine).join('')}</ul>` : emptyState({ icon: ICON.pulse, title: 'Belum ada aktivitas', text: 'Setiap perubahan oleh tim tercatat di sini, lengkap dengan namanya.',
      cta: '<a class="btn sm" href="#/tim">Lihat tim</a>',
      ghost: `<ul class="feed"><li><span class="av gh"></span><div><b>Dina</b> mengubah progres di <span class="gl">${lic('project')} Kajian transisi</span><div class="t">5 menit lalu</div></div></li><li><span class="av gh"></span><div><b>Bagas</b> menambah tahapan di <span class="gl">${lic('hibah')} Hibah riset</span><div class="t">1 jam lalu</div></div></li></ul>` });

    return `${hero(`${greet}, ${esc(S.me?.name || '')}.`,
      `${open.length} pekerjaan berjalan${late ? ` · <span class="late-n">${late} lewat tenggat</span>` : ''}${S.presence.length ? ` · ${S.presence.length} orang lain sedang membuka dashboard` : ''}`,
      `${pdfBtn}${canEdit() ? `<button class="btn warm" data-act="new">+ Tambah pekerjaan</button>` : ''}`)}
      <div class="grid3">${tiles}</div>
      <div class="grid2 collab">${postsCard()}${calCard()}</div>
      <div class="grid3 trio">${myCard()}
        <section class="card c-due"><div class="card-h"><h2>Tenggat terdekat</h2><span class="muted" style="font-size:12.5px">30 hari</span></div>${dl.length ? scrollBox(dlHtml) + dlFoot(dl) : dlHtml}</section>
        <section class="card c-feed"><div class="card-h"><h2>Aktivitas terbaru</h2><span class="muted" style="font-size:12.5px">langsung dari tim</span></div>${feed.length ? scrollBox(feedHtml) : feedHtml}</section>
      </div>
      <section class="card c-all" style="margin-top:14px"><div class="card-h"><h2>Semua pekerjaan berjalan</h2>${open.length ? `<span class="muted" style="font-size:12.5px">${open.length} pekerjaan</span>` : ''}</div>${open.length ? `<div class="card-b tscroll">${table(open.sort(byDue), true)}</div>` : emptyState({ icon: ICON.case, title: 'Belum ada pekerjaan berjalan', text: 'Project, hibah, dan proposal yang aktif tampil di tabel ini.',
        cta: canEdit() ? '<button class="btn sm primary" data-act="new">+ Tambah pekerjaan</button>' : '',
        ghost: `<table class="list"><tbody><tr><td><span class="gl">${lic('project')} Kajian transisi energi daerah</span></td><td>Berjalan</td><td>62%</td><td>12 Feb</td></tr><tr><td><span class="gl">${lic('proposal')} Proposal hibah energi bersih</span></td><td>Penyusunan</td><td>30%</td><td>5 Feb</td></tr></tbody></table>` })}</section>`;
  };
  const dlFoot = (dl) => {
    const n = (f) => dl.filter((x) => f(days(x.due))).length;
    const a = n((d) => d < 0), b = n((d) => d >= 0 && d <= 7), c = n((d) => d > 7);
    return `<div class="dl-foot"><span class="late"><b>${a}</b>lewat tenggat</span><span class="soon"><b>${b}</b>minggu ini</span><span><b>${c}</b>8–30 hari</span>${canEdit() ? '<button class="btn sm" data-act="new">+ Pekerjaan</button>' : ''}</div>`;
  };
  const logLine = (l) => `<li data-key="log-${l.id}" data-enter>${av(l.who)}<div><b>${esc(l.who)}</b> ${esc(l.text)}${l.action === 'delete' ? ` <b>${esc(l.item_title)}</b>` : ` di <a href="#/item/${esc(l.item_id)}">${lic(esc(l.layer))} ${esc(l.item_title)}</a>`}<div class="t">${esc(ago(l.at))}</div></div></li>`;
  const dueLabel = (d) => (d < 0 ? (-d > 60 ? `lewat ${Math.round(-d / 30)} bln` : `lewat ${-d} hari`) : d === 0 ? 'hari ini' : d === 1 ? 'besok' : `${d} hari`);
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title);

  const table = (list, showLayer) => {
    if (!list.length) return '<p class="empty">Belum ada pekerjaan di sini.</p>';
    return `<table class="list"><thead><tr><th>Pekerjaan</th><th>Team leader</th><th>PIC</th><th>Status</th><th class="c-prog">Progres</th><th>Tenggat</th></tr></thead><tbody>
      ${list.map((i) => {
        const L = LAYER[i.layer];
        const dt = dueText(i.due, isClosed(i));
        const w = watchersOf(i.id);
        return `<tr data-go="${i.id}" data-key="row-${i.id}" data-flip data-flash="${i.id}" data-enter>
          <td><a class="ttl" href="#/item/${i.id}">${showLayer ? `${lic(i.layer)}` : ''}${esc(i.title)}${i.archived ? ' <span class="archived-tag">Arsip</span>' : ''}</a>
            <div class="sub">${esc([i.partner, i.value != null ? rupiah(i.value) : ''].filter(Boolean).join(' · '))}${w.length ? ` <span class="live-tag">${esc(w.map((p) => p.name).join(', '))}</span>` : ''}</div></td>
          <td data-l="Team leader" class="lead">${esc(i.leader || '—')}</td>
          <td data-l="PIC"><div class="people">${(i.pics || []).map((p) => `<span>${esc(p)}</span>`).join('') || '<span class="muted" style="background:none">—</span>'}</div></td>
          <td data-l="Status">${pill(i.status)}</td>
          <td data-l="Progres" class="c-prog">${progBar(progressOf(i), L.c)}</td>
          <td data-l="Tenggat"><div class="due ${dt.cls}">${i.due ? esc(fmtDate(i.due)) : '—'}<small>${esc(dt.txt)}</small></div></td>
        </tr>`;
      }).join('')}</tbody></table>`;
  };

  // ----- layer list -----
  const viewLayer = (k) => {
    const L = LAYER[k], f = S.filters;
    const statuses = S.layers?.[k] || [];
    const people = [...new Set(items().filter((i) => i.layer === k).flatMap((i) => [i.leader, ...(i.pics || [])]).filter(Boolean))].sort();
    const q = f.q.trim().toLowerCase();
    const list = items().filter((i) => i.layer === k)
      .filter((i) => (f.archived ? true : !i.archived))
      .filter((i) => !f.status || (f.status === '_open' ? !isClosed(i) : i.status === f.status))
      .filter((i) => !f.person || i.leader === f.person || (i.pics || []).includes(f.person))
      .filter((i) => !q || [i.title, i.partner, i.scheme, i.leader, ...(i.pics || []), i.summary].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (isClosed(a) - isClosed(b)) || byDue(a, b));
    const V = S.lview;
    const hint = V === 'board' ? (canEdit() ? 'Seret kartu ke kolom lain untuk mengganti status.' : 'Setiap kolom adalah satu status.') : V === 'time' ? (canEdit() ? 'Tarik ujung batang untuk menggeser tenggat. Klik batang untuk membuka.' : 'Garis merah adalah hari ini.') : 'Klik baris untuk melihat detail dan progresnya.';
    const body = V === 'board' ? board(k, list) : V === 'time' ? timeline(list) : `<div class="card-b tscroll">${table(list, false)}</div>`;
    return `${hero(L.name, hint, `${pdfBtn}${canEdit() ? `<button class="btn warm" data-act="new" data-layer="${k}">+ Tambah ${L.one}</button>` : ''}`)}
      <section class="card listcard${S.big ? ' big' : ''}" data-key="listcard">
        <div class="viewbar">${seg([['table', 'Tabel'], ['board', 'Papan'], ['time', 'Linimasa']], V)}
          <button class="btn sm ghost bigbtn" data-act="big" aria-pressed="${S.big}" title="${S.big ? 'Kecilkan (Esc)' : 'Perbesar'}">${bigIcon(S.big)}<span>${S.big ? 'Kecilkan' : 'Perbesar'}</span></button></div>
        <div class="toolbar">
          <label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" placeholder="Cari judul, mitra, orang…" value="${esc(f.q)}" data-filter="q" data-key="filter-q" aria-label="Cari"></label>
          <select class="sel" data-filter="status" aria-label="Status"><option value="">Semua status</option><option value="_open"${f.status === '_open' ? ' selected' : ''}>Masih berjalan</option>
            ${statuses.map((s) => `<option${f.status === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <select class="sel" data-filter="person" aria-label="Orang"><option value="">Semua orang</option>${people.map((p) => `<option${f.person === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>
          <label class="switch"><input type="checkbox" role="switch" data-filter="archived"${f.archived ? ' checked' : ''}><span class="sw" aria-hidden="true"></span>Tampilkan arsip</label>
          <span class="count">${odo(list.length)} ${L.one}</span>
        </div>
        ${body}</section>`;
  };

  // ----- item detail -----
  const stampOf = (it, field) => (it.f && it.f[field] ? `<span class="stamp">${esc(it.f[field].by)}, ${esc(ago(it.f[field].at))}</span>` : '');
  // who is editing a field is shown as an outline in their colour around the field itself (renderPeers)
  const busy = () => '';
  const lbl = (it, field, forId) => `<label${forId ? ` for="${forId}"` : ''}>${FIELD_LABEL[field]} ${busy(it, field)} ${stampOf(it, field)}</label>`;
  const peopleList = () => `<datalist id="people">${S.members.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>`;

  const viewItem = (id) => {
    const it = S.items.get(id);
    if (!it) return `<div class="crumb"><a href="#/">Ringkasan</a></div><section class="card"><div class="card-b"><p class="empty">Pekerjaan ini tidak ditemukan atau sudah dihapus.</p></div></section>`;
    const L = LAYER[it.layer];
    const ro = canEdit() ? '' : ' disabled';
    const tasks = Object.entries(it.tasks || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const p = S.slide && S.slide.id === it.id ? S.slide.v : progressOf(it);
    const k = (f) => `${it.id}.${f}`;
    const input = (f, type = 'text', extra = '') => `<input class="inp" id="f-${f}" type="${type}" data-key="${k(f)}" data-field="${f}" value="${esc(it[f] ?? '')}"${extra}${ro}>`;
    const watchers = watchersOf(it.id);
    return `${peopleList()}<div class="crumb"><a href="#/">Ringkasan</a> / <a href="#/${it.layer}">${L.name}</a></div>
    <div class="detail">
      <div>
        <section class="card dhead" style="--c:${L.c}">
          <span class="layer">${lic(it.layer)}${L.name}${it.archived ? ' · <span class="archived-tag">Arsip</span>' : ''}</span>
          <textarea class="title-in" rows="1" data-key="${k('title')}" data-field="title" aria-label="Judul"${ro}>${esc(it.title)}</textarea>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:12.5px">${busy(it, 'title')}${stampOf(it, 'title')}</div>
          <div class="bigprog"><b>${odo(p)}%</b><div style="flex:1"><div class="bar"><i style="width:${p}%"></i></div>
            <div class="how">${tasks.length ? `${tasks.filter(([, t]) => t.done).length} dari ${tasks.length} tahapan selesai` : 'Progres diisi manual. Tambahkan tahapan agar terhitung otomatis.'}</div></div></div>
          ${!tasks.length ? `<div class="manual"><span>Atur progres</span><input type="range" class="slide" min="0" max="100" step="1" value="${p}" style="--v:${p}%" data-key="${k('progress')}" data-field="progress" aria-label="Progres"${ro}><output class="slide-v" data-key="${k('progress-v')}">${p}%</output> ${busy(it, 'progress')}</div>` : ''}
        </section>

        <section class="card" style="margin-top:16px"><div class="card-h"><h2>Detail</h2></div><div class="card-b fields">
          <div class="fld">${lbl(it, 'status', 'f-status')}<select class="sel" id="f-status" data-key="${k('status')}" data-field="status"${ro}>${(S.layers?.[it.layer] || []).map((s) => `<option${s === it.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
          <div class="fld">${lbl(it, 'priority', 'f-priority')}<select class="sel" id="f-priority" data-key="${k('priority')}" data-field="priority"${ro}>${['', 'Tinggi', 'Sedang', 'Rendah'].map((s) => `<option value="${s}"${s === (it.priority || '') ? ' selected' : ''}>${s || '—'}</option>`).join('')}</select></div>
          <div class="fld">${lbl(it, 'leader', 'f-leader')}${input('leader', 'text', ' data-pick="people" autocomplete="off" placeholder="Pilih anggota atau ketik nama"')}</div>
          <div class="fld">${lbl(it, 'pics')}<div class="chips">${(it.pics || []).map((n) => `<span class="chip">${esc(n)}${canEdit() ? `<button type="button" data-act="pic-del" data-name="${esc(n)}" aria-label="Hapus ${esc(n)}">×</button>` : ''}</span>`).join('')}
            ${canEdit() ? `<input data-pick="people" autocomplete="off" placeholder="Tambah PIC" data-act="pic-add" data-draft="pic-${it.id}" aria-label="Tambah PIC">` : ''}</div></div>
          <div class="fld">${lbl(it, 'partner', 'f-partner')}${input('partner', 'text', ` placeholder="${it.layer === 'hibah' ? 'mis. LPDP, BRIN, Kemendikbudristek' : 'Klien / instansi'}"`)}</div>
          <div class="fld">${lbl(it, 'scheme', 'f-scheme')}${input('scheme', 'text', ' placeholder="Skema / jenis kegiatan"')}</div>
          <div class="fld">${lbl(it, 'value', 'f-value')}<input class="inp" id="f-value" inputmode="numeric" data-key="${k('value')}" data-field="value" data-money value="${it.value != null ? esc(Number(it.value).toLocaleString('id-ID')) : ''}" placeholder="Rp"${ro}></div>
          <div class="fld">${lbl(it, 'link', 'f-link')}<div style="display:flex;gap:6px">${input('link', 'url', ' placeholder="https://drive.google.com/…"')}${it.link ? `<a class="btn" href="${esc(it.link)}" target="_blank" rel="noopener noreferrer">Buka</a>` : ''}</div></div>
          <div class="fld">${lbl(it, 'start', 'f-start')}${input('start', 'date')}</div>
          <div class="fld">${lbl(it, 'due', 'f-due')}${input('due', 'date')}</div>
          <div class="fld wide">${lbl(it, 'summary', 'f-summary')}<textarea id="f-summary" data-key="${k('summary')}" data-field="summary" placeholder="Tujuan, ruang lingkup, catatan penting…"${ro}>${esc(it.summary || '')}</textarea></div>
        </div></section>

        <section class="card" style="margin-top:16px"><div class="card-h"><h2>Tahapan</h2><span class="muted" style="font-size:12.5px">Progres dihitung dari tahapan yang selesai</span></div><div class="card-b">
          ${tasks.length ? `<ul class="tasks">${tasks.map(([tid, t]) => {
            const dt = dueText(t.due, t.done);
            const tk = (f) => `${it.id}.t.${tid}.${f}`;
            const tb = (f) => { const pp = editorOf(tk(f)); return pp ? ` title="${esc(pp.name)} sedang mengedit"` : ''; };
            const who = editorOf(tk('title')) || editorOf(tk('pic')) || editorOf(tk('due'));
            return `<li class="${t.done ? 'done' : ''}" data-task="${tid}" data-key="task-${tid}" data-flip data-enter>
              <input type="checkbox" data-key="${tk('done')}" data-tfield="done"${t.done ? ' checked' : ''} aria-label="Selesai"${ro}>
              <input class="inp t-title" data-key="${tk('title')}" data-tfield="title" value="${esc(t.title)}" aria-label="Nama tahapan"${tb('title')}${ro}>
              <input class="inp t-pic" data-pick="people" autocomplete="off" data-key="${tk('pic')}" data-tfield="pic" value="${esc(t.pic || '')}" placeholder="PIC" aria-label="PIC tahapan"${ro}>
              <input class="inp t-due" type="date" data-key="${tk('due')}" data-tfield="due" value="${esc(t.due || '')}" aria-label="Tenggat tahapan"${ro}>
              ${canEdit() ? `<button class="x" type="button" data-act="task-del" aria-label="Hapus tahapan">×</button>` : '<span></span>'}
              <div class="meta">${t.done && t.f?.done ? `Diselesaikan ${esc(t.f.done.by)}, ${esc(ago(t.f.done.at))}` : ''}${dt.txt && !t.done ? `<span style="color:${dt.cls === 'late' ? 'var(--bad)' : dt.cls === 'soon' ? 'var(--warn)' : 'inherit'}">${esc(dt.txt)}</span>` : ''}</div>
            </li>`;
          }).join('')}</ul>` : '<p class="empty">Belum ada tahapan. Contoh: Penyusunan TOR, Pengumpulan data, Laporan akhir.</p>'}
          ${canEdit() ? `<form class="addtask" data-form="task"><input class="inp" name="title" placeholder="Tahapan baru" required data-draft="nt-${it.id}"><input class="inp" name="pic" data-pick="people" autocomplete="off" placeholder="PIC" data-draft="np-${it.id}"><input class="inp" name="due" type="date" aria-label="Tenggat"><button class="btn">Tambah</button></form>` : ''}
        </div></section>

        <section class="card" style="margin-top:16px"><div class="card-h"><h2>Catatan progres</h2></div><div class="card-b">
          ${canEdit() ? `<form data-form="note" style="display:grid;gap:8px"><div class="fld"><textarea name="text" placeholder="Apa yang sudah dikerjakan, kendala, langkah berikutnya…" style="min-height:80px" data-draft="note-${it.id}" required></textarea></div><div><button class="btn primary">Kirim catatan</button></div></form>` : ''}
          ${Object.keys(it.notes || {}).length ? `<ul class="notes">${Object.entries(it.notes).sort((a, b) => b[1].at.localeCompare(a[1].at)).map(([nid, n]) =>
            `<li data-note="${nid}" data-key="note-${nid}" data-enter><div class="h">${av(n.by)}<b>${esc(n.by)}</b> · ${esc(ago(n.at))}${(n.by_id === S.me?.id || isAdmin()) ? `<button class="btn ghost sm" data-act="note-del">Hapus</button>` : ''}</div><p>${esc(n.text)}</p></li>`).join('')}</ul>` : '<p class="empty">Belum ada catatan.</p>'}
        </div></section>
      </div>

      <aside class="side">
        <section class="card"><div class="card-h"><h2>Sedang membuka</h2></div><div class="card-b watchers">
          <div>${av(S.me.name, true)}<span>${esc(S.me.name)} <small>Anda</small></span></div>
          ${watchers.map((w) => `<div>${av(w.name, true)}<span>${esc(w.name)}<small>${w.editing && w.editing.startsWith(it.id + '.') ? 'sedang mengedit ' + esc(fieldName(w.editing.slice(it.id.length + 1))) : 'melihat'}</small></span></div>`).join('')}
        </div></section>
        <section class="card"><div class="card-h"><h2>Riwayat</h2></div>${S.history ? (S.history.length ? scrollBox(`<ul class="feed">${S.history.slice(0, 80).map((l) => `<li data-key="h-${l.id}" data-enter>${av(l.who)}<div><b>${esc(l.who)}</b> ${esc(l.text)}<div class="t">${esc(ago(l.at))}</div></div></li>`).join('')}</ul>`) : '<div class="card-b"><p class="empty">Belum ada riwayat.</p></div>') : '<div class="card-b"><p class="empty">Memuat…</p></div>'}</section>
        <section class="card"><div class="card-b" style="padding-top:18px">
          <p class="muted" style="font-size:12.5px;margin:0 0 10px">Dibuat ${esc(it.created?.by || '')}, ${it.created ? esc(ago(it.created.at)) : ''}</p>
          <div class="danger-zone">${canEdit() ? `<button class="btn sm" data-act="archive">${it.archived ? 'Kembalikan dari arsip' : 'Arsipkan'}</button>` : ''}${isAdmin() ? `<button class="btn sm danger" data-act="delete">Hapus</button>` : ''}</div>
        </div></section>
      </aside>
    </div>`;
  };
  const fieldName = (rest) => {
    if (rest.startsWith('t.')) return 'tahapan';
    return (FIELD_LABEL[rest] || rest).toLowerCase();
  };
  const loadHistory = async (id) => {
    S.history = [];
    const j = await api('history?item=' + encodeURIComponent(id)).catch(() => null);
    if (j && j.ok && S.route.id === id) { S.history = j.log; render(); }
  };

  // ----- team & access -----
  const loadTeam = async () => {
    S.team = { members: null, access: null };
    const [m, a] = await Promise.all([api('members'), isAdmin() ? api('access') : Promise.resolve(null)]).catch(() => [null, null]);
    if (S.route.name !== 'tim') return;
    S.team = { members: m?.members || [], access: a?.entries || null };
    render();
  };
  const device = (ua) => {
    if (!ua) return '—';
    const os = /iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? 'iPad' : 'iPhone') : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Lainnya';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return [br, os].filter(Boolean).join(' · ');
  };
  const EVENT = (k) => {
    if (k === 'login') return '<span class="ev in">Masuk</span>';
    if (k === 'logout') return '<span class="ev out">Keluar</span>';
    if (k === 'wrong-code') return '<span class="ev bad">Kode salah</span>';
    if (k === 'revoked') return '<span class="ev bad">Kode dicabut</span>';
    const [a, n] = k.split(':');
    const t = { 'member-add': 'Menambah anggota', 'member-code': 'Mengganti kode', 'member-edit': 'Mengubah anggota', 'member-revoke': 'Mencabut akses', 'member-restore': 'Memulihkan akses', 'member-signout': 'Mengeluarkan sesi' }[a] || a;
    return `<span class="ev adm">${esc(t)}${n ? ': ' + esc(n) : ''}</span>`;
  };
  const viewTeam = () => {
    const T = S.team;
    const mem = T?.members;
    const live = new Set(S.presence.map((p) => p.id));
    const rows = mem ? mem.map((m) => `<tr class="${m.disabled ? 'off' : ''}" data-member="${esc(m.id)}">
        <td><div style="display:flex;align-items:center;gap:10px">${av(m.name, live.has(m.id) || m.id === S.me.id)}<div><b>${esc(m.name)}</b>${m.title ? `<div class="muted" style="font-size:12.5px">${esc(m.title)}</div>` : ''}${isAdmin() ? `<div class="muted mail-l">${m.email ? esc(m.email) : 'belum ada email'}</div>` : ''}</div></div></td>
        <td><span class="role ${m.role}">${ROLE[m.role]}</span>${m.disabled ? ' <span class="ev bad">Dicabut</span>' : ''}</td>
        <td class="muted" style="font-size:13px">${m.id === S.me.id || live.has(m.id) ? '<span class="live-tag">Online</span>' : m.last_seen ? esc(ago(m.last_seen)) : 'Belum pernah masuk'}</td>
        <td>${isAdmin() && (m.role !== 'owner' || S.me.role === 'owner') ? `<div class="acts">
          <button class="btn sm" data-act="m-code">Ganti kode</button>
          <button class="btn sm" data-act="m-edit">Ubah</button>
          ${m.role !== 'owner' ? (m.disabled ? '<button class="btn sm" data-act="m-restore">Pulihkan</button>' : `<button class="btn sm" data-act="m-signout">Keluarkan</button><button class="btn sm danger" data-act="m-revoke">Cabut akses</button>`) : ''}
        </div>` : ''}</td></tr>`).join('') : '';
    const acc = T?.access;
    return `${hero('Tim &amp; Akses', 'Setiap orang punya kode 6 digit sendiri. Kode tidak pernah disimpan atau ditampilkan; hanya sidik acaknya.', isAdmin() ? '<button class="btn warm" data-act="m-add">+ Tambah anggota</button>' : '')}
      <section class="card"><div class="card-b tscroll">${mem ? `<table class="members"><thead><tr><th>Nama</th><th>Peran</th><th>Terakhir aktif</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty">Memuat…</p>'}
        <p class="muted" style="font-size:12.5px;margin:14px 0 0"><b>Superadmin</b> dan <b>Admin</b>: kelola anggota, hapus pekerjaan, lihat log akses. <b>Editor</b>: tambah dan ubah pekerjaan. <b>Pemantau</b>: hanya melihat.</p></div></section>
      ${isAdmin() ? `<section class="card" style="margin-top:16px"><div class="card-h"><h2>Log akses</h2><span class="muted" style="font-size:12.5px">300 kejadian terakhir</span></div><div class="card-b tscroll">
        ${acc ? (acc.length ? `<table class="members log"><thead><tr><th>Waktu</th><th>Orang</th><th>Kejadian</th><th>Lokasi</th><th>Perangkat</th><th>IP</th></tr></thead><tbody>
          ${acc.map((e) => `<tr><td style="white-space:nowrap">${esc(new Date(e.at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td>${esc(e.name || '—')}</td><td>${EVENT(e.kind)}</td><td>${esc(e.place || '—')}</td><td>${esc(device(e.ua))}</td><td class="muted">${esc(e.ip || '')}</td></tr>`).join('')}
        </tbody></table>` : '<p class="empty">Belum ada kejadian.</p>') : '<p class="empty">Memuat…</p>'}</div></section>` : ''}`;
  };

  // ---------- dialogs ----------
  const form = (html, onSubmit) => {
    const d = $('#dlg');
    d.innerHTML = html;
    const f = $('form', d);
    f.addEventListener('submit', async (e) => {
      const btn = e.submitter;
      if (btn && btn.value === 'cancel') return;
      e.preventDefault();
      if (!btn || btn.getAttribute('aria-busy') === 'true') return;
      const label = btn.textContent;
      btn.setAttribute('aria-busy', 'true'); btn.classList.remove('ok', 'fail');
      roll2(btn, SPIN + 'Menyimpan');
      const ok = await onSubmit(Object.fromEntries(new FormData(f)), f);
      await wait(250);
      btn.setAttribute('aria-busy', 'false');
      if (ok) { btn.classList.add('ok'); roll2(btn, TICK + 'Tersimpan'); await wait(650); d.close(); }
      else { btn.classList.add('fail'); roll2(btn, 'Gagal'); await wait(1600); btn.classList.remove('fail'); roll2(btn, esc(label)); }
    });
    d.showModal();
    $('input:not([type=hidden]), select', d)?.focus();
  };
  const randomCode = () => {
    for (;;) {
      const c = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
      if (!/^(\d)\1{5}$/.test(c) && !'0123456789'.includes(c) && !'9876543210'.includes(c)) return c;
    }
  };
  const ERR = { code: 'Kode harus 6 angka.', weak: 'Kode terlalu mudah ditebak (angka sama atau berurutan).', 'code-used': 'Kode ini sudah dipakai orang lain. Pilih kode lain.', 'name-used': 'Nama ini sudah ada.', name: 'Nama wajib diisi.', owner: 'Hanya Superadmin yang bisa melakukan ini.', email: 'Alamat email tidak valid.', admin: 'Hanya admin yang bisa melakukan ini.' };
  const memberOp = async (body) => {
    const j = await api('members', body);
    if (!j.ok) { toast(ERR[j.error] || 'Gagal menyimpan.', true); return false; }
    S.team.members = j.members; S.members = j.members.filter((m) => !m.disabled); photoMemo.clear(); render(); renderMe(); sync(true); return true;
  };
  const codeField = (label) => `<label class="fld"><span class="lbl">${label}</span><div class="codebox"><input class="inp" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" required autocomplete="off" value="${randomCode()}"><button type="button" class="btn" data-act="regen">Acak</button></div>
    <span class="muted" style="font-size:12.5px">Berikan kode ini langsung ke orangnya (jangan di grup). Setelah disimpan, kode tidak bisa dilihat lagi.</span></label>`;
  const bioSelect = (cur, name) => {
    const pick = cur || (name ? matchBio(name)?.slug : '') || '';
    return `<label class="fld"><span class="lbl">Biodata di ieef.or.id</span><select class="sel" name="person" data-bio><option value="">Belum ditautkan</option>${S.bio.map((p) => `<option value="${esc(p.slug)}"${p.slug === pick ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <span class="muted" style="font-size:12.5px">Foto dan nama di dashboard ikut biodata tim di halaman About Us.</span></label>`;
  };
  const roleSelect = (cur) => `<label class="fld"><span class="lbl">Peran</span><select class="sel" name="role">${['admin', 'editor', 'viewer'].concat(S.me.role === 'owner' && cur === 'owner' ? ['owner'] : []).map((r) => `<option value="${r}"${r === cur ? ' selected' : ''}>${ROLE[r]}</option>`).join('')}</select></label>`;

  const newItemDialog = (layer) => form(`<form method="dialog"><h2>Tambah pekerjaan</h2>
      <label class="fld"><span class="lbl">Jenis</span><select class="sel" name="layer">${Object.entries(LAYER).map(([k, L]) => `<option value="${k}"${k === layer ? ' selected' : ''}>${L.name}</option>`).join('')}</select></label>
      <label class="fld"><span class="lbl">Judul</span><input class="inp" name="title" required maxlength="200" placeholder="mis. Kajian Transisi Energi Jawa Barat"></label>
      <label class="fld"><span class="lbl">Team leader</span><input class="inp" name="leader" list="people-d" placeholder="Nama"></label>
      <label class="fld"><span class="lbl">PIC (pisahkan dengan koma)</span><input class="inp" name="pics" placeholder="mis. Rina, Bagas"></label>
      <label class="fld"><span class="lbl">Tenggat</span><input class="inp" name="due" type="date"></label>
      <datalist id="people-d">${S.members.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
      <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Buat</button></div></form>`,
    async (v) => {
      const j = await op({ op: 'create', layer: v.layer, title: v.title, leader: v.leader, pics: String(v.pics || '').split(',').map((s) => s.trim()).filter(Boolean), due: v.due });
      if (j.ok && j.item) { location.hash = '#/item/' + j.item.id; return true; }
      return false;
    });

  // ---------- events ----------
  // Remember what each field held when the person started editing it: that is the "base" the server checks.
  const bases = new Map();
  main.addEventListener('focusin', (e) => {
    const el = e.target;
    if (S.rendering || !el.dataset || !el.dataset.key) return;
    if (bases.has(el.dataset.key)) return;
    const it = S.items.get(S.route.id);
    if (!it) return;
    if (el.dataset.field) bases.set(el.dataset.key, it[el.dataset.field]);
    else if (el.dataset.tfield) { const tid = el.closest('[data-task]').dataset.task; bases.set(el.dataset.key, it.tasks[tid]?.[el.dataset.tfield]); }
    sync(true);
  });
  const commit = async (el) => {
    const it = S.items.get(S.route.id);
    if (!it || !canEdit()) return;
    const key = el.dataset.key;
    if (el.dataset.field) {
      const f = el.dataset.field;
      let value = el.type === 'checkbox' ? el.checked : el.value;
      if (el.dataset.money !== undefined) value = value.replace(/[^\d]/g, '');
      if (f === 'title' && !String(value).trim()) { el.value = it.title; return; }
      const base = bases.has(key) ? bases.get(key) : it[f];
      bases.delete(key);
      const norm = f === 'value' ? (value === '' ? null : +value) : f === 'progress' ? +value : value;
      if (JSON.stringify(norm ?? null) === JSON.stringify(it[f] ?? null) && JSON.stringify(base ?? null) === JSON.stringify(it[f] ?? null)) return;
      await op({ op: 'set', id: it.id, field: f, value: norm, base }, FIELD_LABEL[f].toLowerCase());
    } else if (el.dataset.tfield) {
      const tid = el.closest('[data-task]').dataset.task;
      const f = el.dataset.tfield;
      const t = it.tasks[tid];
      if (!t) return;
      const value = el.type === 'checkbox' ? el.checked : el.value;
      if (f === 'title' && !value.trim()) { el.value = t.title; return; }
      const base = bases.has(key) ? bases.get(key) : t[f];
      bases.delete(key);
      if (value === t[f] && base === t[f]) return;
      await op({ op: 'task.set', id: it.id, task: tid, field: f, value, base }, `tahapan "${t.title}"`);
    }
  };
  main.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.filter) {
      S.filters[el.dataset.filter] = el.type === 'checkbox' ? el.checked : el.value;
      render(); return;
    }
    if (el.dataset.field || el.dataset.tfield) {
      // text fields save when the person leaves them (blur); selects, dates, checkboxes and the slider save at once
      if (el.type === 'range') { clearTimeout(el._t); el._t = setTimeout(async () => { await commit(el); S.slide = null; $('.bigprog .bar i.live')?.classList.remove('live'); }, 250); }
      else if (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date') commit(el);
    }
  });
  main.addEventListener('focusout', (e) => {
    const el = e.target;
    if (S.rendering) return;
    if ((el.dataset.field || el.dataset.tfield) && el.tagName !== 'SELECT' && el.type !== 'checkbox' && el.type !== 'date' && el.type !== 'range') commit(el);
    if (el.dataset.key) setTimeout(() => sync(true), 0);
  });
  main.addEventListener('input', (e) => {
    const el = e.target;
    if (el.type === 'range' && el.dataset.field === 'progress') {
      const v = +el.value, it = S.items.get(S.route.id);
      if (it) S.slide = { id: it.id, v };
      el.style.setProperty('--v', v + '%');
      const sec = el.closest('.dhead');
      const o = sec?.querySelector('.bigprog [data-odo]'); if (o) { o.dataset.odo = v; o._o ? o._o.set(v, { instant: true }) : (o.textContent = v); }
      const bar = sec?.querySelector('.bigprog .bar i'); if (bar) { bar.classList.add('live'); bar.style.width = v + '%'; }
      const out = sec?.querySelector('.slide-v'); if (out) out.textContent = v + '%';
    }
    if ((el.dataset.field || el.dataset.tfield) && canEdit()) setSave('pending');
    if (el.dataset.filter === 'q') { S.filters.q = el.value; render(); }
    if (el.classList.contains('title-in')) fit(el);
    if (el.dataset.money !== undefined) {
      const digits = el.value.replace(/[^\d]/g, '');
      el.value = digits ? Number(digits).toLocaleString('id-ID') : '';
    }
  });
  main.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Enter' && el.classList.contains('title-in')) { e.preventDefault(); el.blur(); }
    else if (e.key === 'Enter' && el.tagName === 'INPUT' && (el.dataset.field || el.dataset.tfield)) { e.preventDefault(); el.blur(); }
    else if (e.key === 'Escape' && el.dataset.key) {
      const it = S.items.get(S.route.id);
      if (it && el.dataset.field) { bases.delete(el.dataset.key); el.value = el.dataset.money !== undefined ? (it.value != null ? Number(it.value).toLocaleString('id-ID') : '') : it[el.dataset.field] ?? ''; el.blur(); }
    } else if (e.key === 'Enter' && el.dataset.act === 'pic-add') {
      e.preventDefault();
      const it = S.items.get(S.route.id);
      const name = el.value.trim();
      if (!it || !name) return;
      el.value = '';
      if ((it.pics || []).includes(name)) return;
      op({ op: 'set', id: it.id, field: 'pics', value: [...(it.pics || []), name], base: it.pics }, 'PIC');
    }
  });
  main.addEventListener('submit', async (e) => {
    const f = e.target;
    e.preventDefault();
    if (f.dataset.form === 'kadd') {
      const inp = f.elements.title, title = inp.value.trim(), btn = $('button', f);
      if (!title || btn.disabled) return;
      btn.disabled = true;
      const j = await op({ op: 'create', layer: S.route.layer, title, status: f.dataset.status });
      btn.disabled = false;
      if (j.ok) { const nf = $(`[data-key="kadd-${CSS.escape(f.dataset.status)}"] input`, main); if (nf) { nf.value = ''; nf.focus(); } toast(`${title} ditambahkan ke ${f.dataset.status}`); }
      return;
    }
    const it = S.items.get(S.route.id);
    if (!it) return;
    const v = Object.fromEntries(new FormData(f));
    const btn = $('button', f);
    btn.disabled = true;
    if (f.dataset.form === 'task') {
      const j = await op({ op: 'task.add', id: it.id, title: v.title, pic: v.pic, due: v.due });
      if (j.ok) { f.reset(); $$('[data-draft]', f).forEach((x) => (x.value = '')); render(); $('[data-draft^="nt-"]', main)?.focus(); }
    } else if (f.dataset.form === 'note') {
      const j = await op({ op: 'note.add', id: it.id, text: v.text });
      if (j.ok) { const t = $('[data-draft^="note-"]', main); if (t) t.value = ''; toast('Catatan terkirim'); }
    }
    btn.disabled = false;
  });
  document.addEventListener('click', async (e) => {
    const row = e.target.closest('tr[data-go], .kc[data-go]');
    if (row && !e.target.closest('a,button,input') && !S.dragged) { location.hash = '#/item/' + row.dataset.go; return; }
    const hr = e.target.closest('[data-href]');
    if (hr && !e.target.closest('a,button,input,textarea,select')) { location.hash = hr.dataset.href; return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const it = S.items.get(S.route.id);
    if (act === 'post-focus') { const ta = $('textarea[data-key="post-in"]', main); ta?.focus(); ta?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (act === 'new') newItemDialog(b.dataset.layer || 'project');
    else if (act === 'seg') { S.lview = b.dataset.v; try { localStorage.setItem('ieef-lview', S.lview); } catch (x) {} render(); }
    else if (act === 'big') toggleBig();
    else if (act === 'kadd') { S.adding = b.dataset.v; render(); $(`[data-key="kadd-${CSS.escape(b.dataset.v)}"] input`, main)?.focus(); }
    else if (act === 'kadd-x') { S.adding = null; render(); }
    else if (act === 'pdf') printReport();
    else if (act === 'kmove') moveCard(b.dataset.id, +b.dataset.d);
    else if (act === 'tl-go') { if (!S.dragged) location.hash = '#/item/' + b.dataset.id; }
    else if (act === 'fresh-go') { location.hash = '#/item/' + b.dataset.id; hideNotice(); }
    else if (act === 'pic-del' && it) op({ op: 'set', id: it.id, field: 'pics', value: (it.pics || []).filter((x) => x !== b.dataset.name), base: it.pics }, 'PIC');
    else if (act === 'task-del' && it) {
      const tid = b.closest('[data-task]').dataset.task;
      if (await confirmBox(`Hapus tahapan "${it.tasks[tid]?.title}"?`, 'Progres dihitung ulang dari tahapan yang tersisa.')) op({ op: 'task.del', id: it.id, task: tid });
    } else if (act === 'note-del' && it) { const nid = b.closest('[data-note]').dataset.note; if (await confirmBox('Hapus catatan ini?')) op({ op: 'note.del', id: it.id, note: nid }); }
    else if (act === 'archive' && it) op({ op: 'archive', id: it.id, on: !it.archived });
    else if (act === 'delete' && it) {
      form(`<form method="dialog"><h2>Hapus "${esc(it.title)}"?</h2><p>Pekerjaan, tahapan, dan catatannya hilang dari dashboard. Riwayat tetap tercatat. Bila hanya ingin menyembunyikan, pakai Arsipkan.</p>
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn danger-fill">Hapus</button></div></form>`,
      async () => { const j = await op({ op: 'delete', id: it.id }); if (j.ok) { location.hash = '#/' + it.layer; toast('Dihapus'); } return j.ok; });
    } else if (act === 'regen') { const inp = b.parentElement.querySelector('input'); inp.value = randomCode(); }
    else if (act === 'm-add') {
      form(`<form method="dialog"><h2>Tambah anggota</h2>
        ${bioSelect('')}
        <label class="fld"><span class="lbl">Nama</span><input class="inp" name="name" required maxlength="40" placeholder="Nama panggilan"></label>
        <label class="fld"><span class="lbl">Email (untuk undangan kalender, opsional)</span><input class="inp" type="email" name="email" maxlength="120" placeholder="nama@gmail.com"></label>
        <label class="fld"><span class="lbl">Jabatan (opsional)</span><input class="inp" name="title" maxlength="60" placeholder="mis. Peneliti, Direktur Eksekutif"></label>
        ${roleSelect('editor')}${codeField('Kode 6 digit')}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Tambah</button></div></form>`,
      (v) => memberOp({ op: 'add', name: v.name, title: v.title, role: v.role, code: v.code, person: v.person || '', email: v.email || '' }));
    } else if (act.startsWith('m-')) {
      const id = b.closest('[data-member]').dataset.member;
      const m = (S.team?.members || []).find((x) => x.id === id);
      if (!m) return;
      if (act === 'm-code') form(`<form method="dialog"><h2>Ganti kode ${esc(m.name)}</h2><p>Kode lama langsung tidak berlaku${m.id === S.me.id ? '' : ' dan ' + esc(m.name) + ' keluar dari semua perangkat'}.</p>${codeField('Kode baru')}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Simpan kode</button></div></form>`, (v) => memberOp({ op: 'code', id, code: v.code }));
      else if (act === 'm-edit') form(`<form method="dialog"><h2>Ubah ${esc(m.name)}</h2>
        <label class="fld"><span class="lbl">Nama</span><input class="inp" name="name" required maxlength="40" value="${esc(m.name)}"></label>
        <label class="fld"><span class="lbl">Jabatan</span><input class="inp" name="title" maxlength="60" value="${esc(m.title || '')}"></label>
        ${bioSelect(m.person, m.name)}
        <label class="fld"><span class="lbl">Email (untuk undangan kalender)</span><input class="inp" type="email" name="email" maxlength="120" value="${esc(m.email && m.email !== 'ada' ? m.email : '')}" placeholder="nama@gmail.com"></label>
        ${m.role === 'owner' ? '' : roleSelect(m.role)}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Simpan</button></div></form>`, (v) => memberOp({ op: 'edit', id, name: v.name, title: v.title, role: v.role, person: v.person || '', email: v.email || '' }));
      else if (act === 'm-revoke') { if (await confirmBox(`Cabut akses ${m.name}?`, 'Kodenya langsung tidak bisa dipakai dan sesinya di semua perangkat berakhir. Bisa dipulihkan lagi nanti.')) memberOp({ op: 'revoke', id }); }
      else if (act === 'm-restore') memberOp({ op: 'restore', id });
      else if (act === 'm-signout') { if (await memberOp({ op: 'signout', id })) toast(`${m.name} dikeluarkan dari semua perangkat`); }
    }
  });
  // in-page confirmation (never the browser's own dialog)
  const confirmBox = (msg, sub) => new Promise((resolve) => {
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog"><h2>${esc(msg)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}
      <div class="acts"><button class="btn ghost" value="no">Batal</button><button class="btn danger-fill" value="yes">Ya, lanjutkan</button></div></form>`;
    d.onclose = () => { d.onclose = null; resolve(d.returnValue === 'yes'); };
    d.returnValue = '';
    d.showModal();
  });

  // account menu: opens with a soft pop, closes with a short blur-out
  const closeMenu = () => $$('.menu:not(.out)').forEach((el) => {
    el.classList.add('out'); $('#me').setAttribute('aria-expanded', 'false');
    setTimeout(() => el.parentNode && el.parentNode.removeChild(el), 220);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  $('#me').addEventListener('click', (e) => {
    e.stopPropagation();
    if ($('.menu:not(.out)')) { closeMenu(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    document.body.insertAdjacentHTML('beforeend', `<div class="menu" style="top:${r.bottom + 8}px;right:${Math.max(12, innerWidth - r.right)}px">
      <div class="mh"><b>${esc(S.me.name)}</b><small>${esc(ROLE[S.me.role])}${S.me.title ? ' · ' + esc(S.me.title) : ''}</small></div>
      <button data-m="acct">Akun saya</button><button data-m="code">Ganti kode saya</button><button data-m="feed">Langganan kalender</button><button data-m="team">Tim &amp; Akses</button><button data-m="lock">Kunci dashboard</button></div>`);
    $('#me').setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('click', async (e) => {
    const m = e.target.closest('.menu button');
    if (!m) { if (!e.target.closest('.menu')) closeMenu(); return; }
    closeMenu();
    if (m.dataset.m === 'team') location.hash = '#/tim';
    if (m.dataset.m === 'acct') accountDialog('email');
    if (m.dataset.m === 'code') accountDialog('code');
    if (m.dataset.m === 'feed') accountDialog('feed');
    if (m.dataset.m === 'lock') { await fetch('/api/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; }
  });
  addEventListener('beforeunload', () => {
    // nothing is ever lost on close: every edit is saved the moment a field is left
  });

  // ======================================================================
  // Pieces carried over from the SBM ITB 23 engine (adjisena.com), fitted to IEEF:
  // morphing render, rolling numbers, save-status cloud, colleague outlines and avatars,
  // change notices, async buttons, scroll boxes, Papan (drag kanban), Linimasa (draggable
  // deadlines), the large view, and a designed PDF report.
  // ======================================================================
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const DAY = 86400000;
  const isoOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tOf = (iso) => new Date(iso + 'T00:00:00').getTime();
  const shortDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) : '');

  // ---------- DOM morph (keyed, attribute-level) ----------
  const KEEP = ['odo', 'rolling', 'pop-in', 'flash-in', 'over', 'more-y', 'more-x', 'more-up', 'more-l', 'dragging'];
  // Indentation (whitespace with a line break) is dropped; single spaces between inline words stay.
  const parseHtml = (html) => {
    const t = document.createElement('template'); t.innerHTML = html;
    const strip = (n) => { [...n.childNodes].forEach((c) => { if (c.nodeType === 3 && /\n/.test(c.nodeValue) && !c.nodeValue.trim() && !/^(PRE|TEXTAREA)$/.test(n.nodeName)) c.remove(); else if (c.nodeType === 1) strip(c); }); };
    strip(t.content); return t.content;
  };
  const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute('data-key') : null);
  // A field whose value changes under you (someone else saved it) glows once.
  const mark = (a) => { if (!(a.dataset.field || a.dataset.tfield) || reduced()) return; a.classList.remove('flash-in'); void a.offsetWidth; a.classList.add('flash-in'); setTimeout(() => a.classList.remove('flash-in'), 1700); };
  const setVal = (a, v) => { if (document.activeElement === a || a.value === v) return; a.value = v; mark(a); if (a.classList.contains('title-in')) fit(a); };
  const syncAttrs = (a, b) => {
    for (const at of [...b.attributes]) {
      if (at.name === 'class') {
        const keep = [...a.classList].filter((c) => KEEP.includes(c) && !b.classList.contains(c));
        const v = [b.getAttribute('class'), ...keep].filter(Boolean).join(' ');
        if (a.getAttribute('class') !== v) a.setAttribute('class', v);
      } else if (at.name === 'value' && a.tagName === 'INPUT') {
        if (a.type !== 'checkbox') setVal(a, at.value);
        if (a.getAttribute('value') !== at.value) a.setAttribute('value', at.value);
      } else if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
    for (const at of [...a.attributes]) {
      if (b.hasAttribute(at.name)) continue;
      if (at.name === 'class') { const keep = [...a.classList].filter((c) => KEEP.includes(c)); if (keep.length) { a.setAttribute('class', keep.join(' ')); continue; } }
      if (at.name === 'style' && a.style.getPropertyValue('--i')) continue;
      a.removeAttribute(at.name);
      if (at.name === 'value' && a.tagName === 'INPUT' && a.type !== 'checkbox') setVal(a, '');
    }
  };
  const morphNode = (a, b) => {
    if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    if (a.nodeType !== 1) return;
    syncAttrs(a, b);
    if (a.hasAttribute('data-odo')) return; // the odometer owns its digits
    if (a.tagName === 'TEXTAREA') { setVal(a, b.textContent); return; }
    morphChildren(a, b);
    if (a.tagName === 'SELECT') { const o = b.querySelector('option[selected]') || b.querySelector('option'); if (o) setVal(a, o.hasAttribute('value') ? o.getAttribute('value') : o.textContent); }
    if (a.tagName === 'INPUT' && a.type === 'checkbox' && document.activeElement !== a) { const c = b.hasAttribute('checked'); if (a.checked !== c) { a.checked = c; mark(a); } }
  };
  const morphChildren = (A, B) => {
    const nk = [...B.childNodes];
    const oldKeyed = new Map();
    A.childNodes.forEach((c) => { const k = keyOf(c); if (k != null) oldKeyed.set(k, c); });
    nk.forEach((b, i) => {
      const cur = A.childNodes[i];
      const k = keyOf(b);
      let match = null;
      if (k != null) { const m = oldKeyed.get(k); if (m && m.nodeName === b.nodeName) match = m; }
      else if (cur && keyOf(cur) == null && cur.nodeType === b.nodeType && cur.nodeName === b.nodeName) match = cur;
      if (match) { if (match !== cur) A.insertBefore(match, cur || null); morphNode(match, b); oldKeyed.delete(k); }
      else {
        const fresh = document.importNode(b, true);
        A.insertBefore(fresh, cur || null);
        if (fresh.nodeType === 1 && !reduced()) {
          const pop = (x) => { x.classList.add('pop-in'); setTimeout(() => x.classList.remove('pop-in'), 900); };
          if (fresh.hasAttribute('data-enter')) pop(fresh);
        }
      }
    });
    while (A.childNodes.length > nk.length) A.lastChild.remove();
  };

  // ---------- rolling numbers ----------
  const odoIO = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target._seen = true; e.target._o.set(+e.target.dataset.odo); odoIO.unobserve(e.target); } }), { threshold: 0.2 }) : null;
  const wireOdometers = () => {
    if (!window.Odometer) return;
    $$('[data-odo]', main).forEach((el) => {
      const v = +el.dataset.odo;
      if (!el._o) {
        el._o = window.Odometer(el, { sep: '.', duration: 900, value: reduced() || !odoIO ? v : 0 });
        if (odoIO && !reduced()) odoIO.observe(el); else el._seen = true;
        return;
      }
      if (el._seen) el._o.set(v);
    });
  };

  // ---------- scroll boxes: a soft fade only on the side that still has more ----------
  const scrollBox = (inner, cls = '', attrs = '') => `<div class="sview ${cls}"${attrs}><div class="sin" data-box>${inner}</div></div>`;
  const boxEdge = (el) => {
    const v = el.parentElement; if (!v) return;
    v.classList.toggle('more-up', el.scrollTop > 2);
    v.classList.toggle('more-y', el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    v.classList.toggle('more-x', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    v.classList.toggle('more-l', el.scrollLeft > 2);
  };
  const boxRO = 'ResizeObserver' in window ? new ResizeObserver((es) => es.forEach((e) => boxEdge(e.target.closest('[data-box]') || e.target))) : null;
  const wireBoxes = () => $$('[data-box]', main).forEach((el) => {
    if (!el._box) { el._box = 1; el.addEventListener('scroll', () => boxEdge(el), { passive: true }); if (boxRO) { boxRO.observe(el); if (el.firstElementChild) boxRO.observe(el.firstElementChild); } }
    boxEdge(el);
  });

  // ---------- segmented control with a sliding thumb ----------
  const SEG_ICON = {
    table: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
    time: '<path d="M3 6h9M7 12h11M5 18h7"/>',
  };
  const seg = (opts, cur) => {
    const i = Math.max(0, opts.findIndex(([v]) => v === cur));
    return `<div class="seg" role="tablist" aria-label="Tampilan" style="--n:${opts.length};--x:${i}" data-key="seg">${opts.map(([v, l]) => `<button type="button" role="tab" data-act="seg" data-v="${v}" aria-selected="${v === cur}"><svg viewBox="0 0 24 24" aria-hidden="true">${SEG_ICON[v] || ''}</svg><span>${l}</span></button>`).join('')}</div>`;
  };

  // ---------- save status, like Docs: grey cloud, orange while waiting or saving, green tick when stored ----------
  const SAVE_HINT = { idle: 'Semua perubahan tersimpan', pending: 'Menunggu disimpan…', saving: 'Menyimpan…', saved: 'Tersimpan', error: 'Belum tersimpan' };
  const CLOUD = '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z"/>';
  const SAVE_IN = {
    idle: CLOUD,
    pending: CLOUD + '<circle cx="9" cy="14.5" r=".9" fill="currentColor" stroke="none"/><circle cx="12.2" cy="14.5" r=".9" fill="currentColor" stroke="none"/><circle cx="15.4" cy="14.5" r=".9" fill="currentColor" stroke="none"/>',
    error: CLOUD + '<path d="M12 11v3"/><path d="M12 16.5h.01"/>',
    saved: '<path d="m7 12.5 3.2 3.2L17 9"/>',
  };
  SAVE_IN.saving = SAVE_IN.pending;
  let saveSt = 'idle', saveT = 0;
  const renderSave = () => {
    const el = $('#savest'); if (!el) return;
    el.hidden = !canEdit();
    if (el.dataset.st === saveSt) return;
    el.dataset.st = saveSt; el.className = 'savest s-' + saveSt; el.setAttribute('aria-label', SAVE_HINT[saveSt]);
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SAVE_IN[saveSt]}</svg><span class="savest-tip">${SAVE_HINT[saveSt]}</span>`;
  };
  function setSave(st) {
    clearTimeout(saveT); saveSt = st; renderSave();
    if (st === 'saved') saveT = setTimeout(() => { saveSt = 'idle'; renderSave(); }, 3000);
    if (st === 'error') saveT = setTimeout(() => { saveSt = 'idle'; renderSave(); }, 5000);
  }
  main.addEventListener('focusout', () => setTimeout(() => { if (saveSt === 'pending') setSave('idle'); }, 0));

  // ---------- async button: working, done or failed inside the button itself ----------
  const SPIN = '<i class="spin"></i>', TICK = '<svg class="tick" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5"/></svg>';
  const roll2 = (btn, html) => {
    if (!btn.querySelector('.roll2')) btn.innerHTML = `<span class="roll2"><span>${btn.innerHTML}</span></span>`;
    const box = btn.querySelector('.roll2'), old = box.lastElementChild;
    const w0 = btn.offsetWidth;
    const nu = document.createElement('span'); nu.innerHTML = html; nu.className = 'in'; box.append(nu);
    old.style.position = 'absolute'; btn.style.width = ''; const w1 = btn.offsetWidth; old.style.position = '';
    btn.style.width = w0 + 'px'; void btn.offsetWidth; btn.style.width = w1 + 'px';
    void nu.offsetWidth; nu.className = ''; old.className = 'out'; setTimeout(() => old.remove(), 500);
  };

  // ---------- colleagues: outline in their colour around the field they are editing ----------
  const peerLayer = document.createElement('div');
  peerLayer.className = 'peers'; peerLayer.setAttribute('aria-hidden', 'true'); document.body.appendChild(peerLayer);
  const placePeer = (box) => {
    const el = box._el; if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + scrollX - 4 + 'px', top: r.top + scrollY - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
  };
  function renderPeers() {
    const live = S.route.name === 'item' ? S.presence.filter((p) => p.editing && p.view === 'item:' + S.route.id) : [];
    const seen = new Set();
    live.forEach((p) => {
      const el = main.querySelector(`[data-key="${CSS.escape(p.editing)}"]`); if (!el || !el.offsetParent) return;
      seen.add(p.id);
      let box = peerLayer.querySelector(`[data-peer="${CSS.escape(p.id)}"]`);
      if (!box) {
        box = document.createElement('div'); box.className = 'peer'; box.dataset.peer = p.id;
        box.style.setProperty('--pc', colorOf(p.name));
        box.innerHTML = `<span>${esc(p.name)} sedang mengedit</span>`;
        peerLayer.appendChild(box); requestAnimationFrame(() => box.classList.add('show'));
      }
      box._el = el; placePeer(box);
    });
    peerLayer.querySelectorAll('.peer').forEach((b) => { if (!seen.has(b.dataset.peer)) { b.classList.remove('show'); setTimeout(() => { if (!b.classList.contains('show')) b.remove(); }, 350); } });
  }
  addEventListener('scroll', () => peerLayer.querySelectorAll('.peer').forEach(placePeer), { passive: true });
  addEventListener('resize', () => peerLayer.querySelectorAll('.peer').forEach(placePeer));

  // ---------- header avatars: arrive and leave softly; a halo breathes while that person edits; tap to follow ----------
  const viewHash = (v) => (!v ? '#/' : v.startsWith('item:') ? '#/item/' + v.slice(5) : v.startsWith('layer:') ? '#/' + v.slice(6) : v === 'tim' ? '#/tim' : '#/');
  const placeOf = (p) => {
    const v = p.view || '';
    if (v.startsWith('item:')) {
      const it = S.items.get(v.slice(5));
      const f = p.editing && p.editing.startsWith(v.slice(5) + '.') ? fieldName(p.editing.slice(v.length - 4)) : '';
      return (f ? `mengedit ${f} di ` : 'membuka ') + (it ? it.title : 'satu pekerjaan');
    }
    if (v.startsWith('layer:')) return 'di ' + (LAYER[v.slice(6)]?.name || 'daftar');
    if (v === 'tim') return 'di Tim & Akses';
    return 'di Ringkasan';
  };
  let hereKnown = false;
  function renderHere() {
    const hp = $('#here'); if (!hp) return;
    const ids = new Set(S.presence.map((p) => p.id));
    S.presence.forEach((p) => {
      let el = hp.querySelector(`[data-here="${CSS.escape(p.id)}"]`);
      if (!el) {
        el = document.createElement('button'); el.type = 'button';
        el.className = 'here-av arrive'; el.dataset.here = p.id; el.style.cssText = avStyle(p.name);
        el.innerHTML = `<span>${photoOf(p.name) ? '' : esc(initials(p.name))}</span><em></em>`;
        hp.appendChild(el);
        setTimeout(() => el.classList.remove('arrive'), 1300);
        if (hereKnown) toast(p.name + ' online');
      }
      el.classList.remove('leave');
      el.classList.toggle('editing', !!p.editing);
      const tip = `${p.name} · ${placeOf(p)}`;
      el.querySelector('em').textContent = tip; el.setAttribute('aria-label', tip + '. Klik untuk menyusul.');
      el._p = p;
    });
    hp.querySelectorAll('.here-av').forEach((el) => { if (!ids.has(el.dataset.here) && !el.classList.contains('leave')) { el.classList.remove('arrive', 'editing'); el.classList.add('leave'); setTimeout(() => { if (el.classList.contains('leave')) el.remove(); }, 650); } });
    hereKnown = true;
  }
  const flyTo = (key) => {
    const el = key && main.querySelector(`[data-key="${CSS.escape(key)}"]`); if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
    setTimeout(() => { el.classList.remove('flash-in'); void el.offsetWidth; el.classList.add('flash-in'); setTimeout(() => el.classList.remove('flash-in'), 1700); }, 350);
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.here-av'); if (!b || !b._p) return;
    const h = viewHash(b._p.view);
    if (location.hash === h || (h === '#/' && !location.hash)) flyTo(b._p.editing);
    else { S.fly = b._p.editing; location.hash = h; }
  });

  // ---------- change notices: a quiet pill at the bottom, and what changed glows in that person's colour ----------
  const notice = document.createElement('div');
  notice.className = 'fresh'; notice.setAttribute('role', 'status'); document.body.appendChild(notice);
  let noticeT = 0;
  const hideNotice = () => { notice.classList.remove('show'); };
  function noticeLog(lines) {
    const others = lines.filter((l) => S.me && l.who !== S.me.name).sort((a, b) => b.id - a.id);
    if (!others.length) return;
    for (const l of others) if (l.item_id) S.flash.set(l.item_id, colorOf(l.who));
    const l = others[0];
    const who = [...new Set(others.map((x) => x.who))];
    const text = others.length === 1 ? `<b>${esc(l.who)}</b> ${esc(l.text)}${l.item_title ? ` <span class="fresh-in">di ${esc(l.item_title)}</span>` : ''}` : `<b>${others.length} perubahan baru</b> dari ${esc(who.join(' dan '))}`;
    const go = l.item_id && l.action !== 'delete' && !(S.route.name === 'item' && S.route.id === l.item_id);
    notice.innerHTML = `<i style="background:${colorOf(l.who)}"></i><span class="fresh-t">${text}</span>${go ? `<button class="btn sm" data-act="fresh-go" data-id="${esc(l.item_id)}">Lihat</button>` : ''}`;
    notice.classList.add('show');
    clearTimeout(noticeT); noticeT = setTimeout(hideNotice, 6500);
  }
  notice.addEventListener('pointerenter', () => clearTimeout(noticeT));
  notice.addEventListener('pointerleave', () => { noticeT = setTimeout(hideNotice, 2500); });
  function flashChanged() {
    if (!S.flash.size) return;
    if (!reduced()) S.flash.forEach((c, id) => $$(`[data-flash="${CSS.escape(id)}"]`, main).forEach((el) => el.animate([{ backgroundColor: c + '30', boxShadow: `inset 0 0 0 1.5px ${c}` }, { backgroundColor: c + '00', boxShadow: `inset 0 0 0 1.5px ${c}00` }], { duration: 1800, easing: 'cubic-bezier(.16,1,.3,1)' })));
    S.flash.clear();
  }

  // ---------- Perbesar: the list card grows into a large overlay (Esc or a tap outside closes it) ----------
  const bigIcon = (on) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${on ? '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>' : '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>'}</svg>`;
  const dim = document.createElement('div'); dim.className = 'big-dim'; document.body.appendChild(dim);
  dim.addEventListener('click', () => { if (S.big) toggleBig(); });
  function bigDim() {
    const on = !!S.big && S.route.name === 'layer';
    dim.classList.toggle('show', on); document.documentElement.classList.toggle('has-big', on);
  }
  function toggleBig() {
    S.big = !S.big; render();
    const el = $('.listcard', main);
    if (el && !reduced()) el.animate([{ opacity: 0, transform: 'translateY(14px) scale(.975)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'none' }], { duration: 560, easing: 'cubic-bezier(.16,1,.3,1)' });
    if (!S.big && el) { const r = el.getBoundingClientRect(); if (r.top < 80 || r.top > innerHeight) scrollTo(0, r.top + scrollY - 100); }
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.adding && e.target.closest && e.target.closest('.kadd')) { S.adding = null; render(); return; }
    if (e.key === 'Escape' && S.big && !$('#dlg[open]')) toggleBig();
  });

  // ---------- Papan: one column per status; hold and drag a card to change its status ----------
  const card = (i) => {
    const L = LAYER[i.layer], p = progressOf(i), dt = dueText(i.due, isClosed(i));
    const cols = S.layers?.[i.layer] || [], ix = cols.indexOf(i.status);
    return `<div class="kc${canEdit() ? ' can' : ''}${isClosed(i) ? ' closed' : ''}" tabindex="0" role="link" data-go="${i.id}" data-id="${i.id}" data-key="kc-${i.id}" data-flip data-flash="${i.id}" data-enter aria-label="${esc(i.title)}, ${esc(i.status)}">
      <b>${esc(i.title)}</b>${i.partner ? `<small class="kc-p">${esc(i.partner)}</small>` : ''}
      <div class="kc-bar" title="Progres ${p}%"><i style="width:${p}%;background:${L.c}"></i></div>
      <div class="kc-r"><span class="kc-who">${i.leader ? av(i.leader) + `<span>${esc(i.leader)}</span>` : '<span class="muted">Belum ada TL</span>'}</span>${i.due ? `<span class="kc-due ${dt.cls}">${esc(shortDate(i.due))}</span>` : ''}
      ${canEdit() ? `<span class="kmv"><button type="button" data-act="kmove" data-id="${i.id}" data-d="-1" aria-label="Pindah ke ${esc(cols[ix - 1] || '')}"${ix <= 0 ? ' disabled' : ''}>←</button><button type="button" data-act="kmove" data-id="${i.id}" data-d="1" aria-label="Pindah ke ${esc(cols[ix + 1] || '')}"${ix >= cols.length - 1 ? ' disabled' : ''}>→</button></span>` : ''}</div>
    </div>`;
  };
  const board = (k, list) => {
    const cols = S.layers?.[k] || [];
    const by = Object.fromEntries(cols.map((s) => [s, []]));
    for (const i of list) (by[i.status] || (by[i.status] = [])).push(i);
    return scrollBox(`<div class="kans" style="--n:${cols.length}">${cols.map((s) => `<div class="kan" data-key="kan-${esc(s)}" data-status="${esc(s)}">
        <div class="kan-h">${pill(s)}<em>${odo(by[s].length)}</em></div>
        ${by[s].map(card).join('')}${by[s].length || S.adding === s ? '' : '<p class="kan-none">Kosong</p>'}
        ${canEdit() ? (S.adding === s
          ? `<form class="kadd" data-form="kadd" data-status="${esc(s)}" data-key="kadd-${esc(s)}" data-enter><input class="inp" name="title" required maxlength="200" placeholder="Judul ${esc(LAYER[k].one)} baru" data-draft="kadd" aria-label="Judul ${esc(LAYER[k].one)} baru, status ${esc(s)}"><div class="kadd-a"><button class="btn sm primary">Tambah</button><button type="button" class="btn sm ghost" data-act="kadd-x">Batal</button></div></form>`
          : `<button type="button" class="kadd-b" data-act="kadd" data-v="${esc(s)}" data-key="kaddb-${esc(s)}">+ Tambah</button>`) : ''}
      </div>`).join('')}</div>`, 'board', ' data-key="v-board" data-enter');
  };
  async function setStatus(id, status) {
    const it = S.items.get(id); if (!it || it.status === status) { render(); return; }
    const j = await op({ op: 'set', id, field: 'status', value: status, base: it.status }, 'status');
    if (j && j.ok) toast(`${it.title}: ${status}`);
  }
  function moveCard(id, d) {
    const it = S.items.get(id); if (!it || !canEdit()) return;
    const cols = S.layers?.[it.layer] || []; const s = cols[cols.indexOf(it.status) + d];
    if (s) setStatus(id, s).then(() => { const c = main.querySelector(`[data-key="kc-${CSS.escape(id)}"] [data-d="${d}"]`) || main.querySelector(`[data-key="kc-${CSS.escape(id)}"]`); if (c) c.focus({ preventScroll: true }); });
  }
  let drag = null;
  const colOf = (x, y) => {
    const kans = $('.kans', main); if (!kans) return null;
    const v = (kans.closest('.sview') || kans).getBoundingClientRect();
    if (y < v.top - 60 || y > v.bottom + 60) return null;
    return [...kans.querySelectorAll('.kan')].find((k) => { const r = k.getBoundingClientRect(); return x >= r.left - 6 && x <= r.right + 6; }) || null;
  };
  const flipCols = (fn) => {
    const cards = $$('.kan .kc, .kan .kc-slot', main).filter((c) => c.style.display !== 'none');
    const before = new Map(cards.map((c) => [c, c.getBoundingClientRect()]));
    fn();
    if (!reduced()) cards.forEach((c) => { const a = before.get(c), b = c.getBoundingClientRect(); const dy = a.top - b.top, dx = a.left - b.left; if (Math.abs(dy) > 1 || Math.abs(dx) > 1) c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.16,1,.3,1)' }); });
  };
  main.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.kc.can'); if (!c || e.target.closest('button') || e.button > 0) return;
    const start = { x: e.clientX, y: e.clientY };
    drag = { card: c, start, armed: false, id: e.pointerId, touch: e.pointerType === 'touch', last: start };
    if (drag.touch) drag.t = setTimeout(() => arm(start.x, start.y), 260);
  });
  const arm = (x, y) => {
    if (!drag || drag.armed) return;
    const { card: c } = drag; const r = c.getBoundingClientRect();
    drag.armed = true; drag.off = { x: x - r.left, y: y - r.top }; drag.from = c.closest('.kan');
    const fly = c.cloneNode(true); fly.classList.add('kc-fly'); fly.removeAttribute('data-key');
    Object.assign(fly.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    document.body.appendChild(fly); drag.fly = fly;
    requestAnimationFrame(() => { fly.style.transform = 'scale(1.04) rotate(-1.5deg)'; });
    const slot = document.createElement('div'); slot.className = 'kc-slot'; slot.style.height = r.height + 'px';
    c.parentNode.insertBefore(slot, c); c.style.display = 'none'; drag.slot = slot;
    document.documentElement.classList.add('k-dragging');
    if (navigator.vibrate && drag.touch) navigator.vibrate(8);
  };
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.last = { x: e.clientX, y: e.clientY };
    if (!drag.armed) {
      const moved = Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y);
      if (drag.touch) { if (moved > 10) { clearTimeout(drag.t); drag = null; } return; }
      if (moved < 6) return;
      arm(e.clientX, e.clientY);
    }
    placeCard(e.clientX, e.clientY);
  });
  const placeCard = (x, y) => {
    const { fly, slot, off } = drag;
    fly.style.left = x - off.x + 'px'; fly.style.top = y - off.y + 'px';
    const col = colOf(x, y);
    $$('.kan', main).forEach((k) => k.classList.toggle('over', k === col && k !== drag.from));
    edgeX(x);
    if (!col) return;
    const sib = [...col.querySelectorAll('.kc')].filter((c) => c !== drag.card && c.style.display !== 'none');
    const ref = sib.find((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; }) || null;
    if (slot.parentNode === col && slot.nextElementSibling === ref) return;
    if (slot.parentNode === col && !ref && !sib.some((c) => slot.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
    flipCols(() => col.insertBefore(slot, ref || col.querySelector('.kan-none')));
  };
  // Holding a card near the left or right edge of the board scrolls the board.
  const edgeX = (x) => {
    const sc = $('.kans', main)?.closest('[data-box]'); if (!sc || !drag) return;
    const v = sc.getBoundingClientRect();
    const l = v.left + 60 - x, r = x - (v.right - 60);
    drag.speed = l > 0 ? -Math.min(18, l / 3) : r > 0 ? Math.min(18, r / 3) : 0;
    if (drag.speed && !drag.raf) drag.raf = requestAnimationFrame(creep);
  };
  const creep = () => {
    if (!drag) return; drag.raf = 0;
    const sc = $('.kans', main)?.closest('[data-box]'); if (!sc || !drag.speed) return;
    const t = sc.scrollLeft; sc.scrollLeft = t + drag.speed;
    if (sc.scrollLeft !== t) { placeCard(drag.last.x, drag.last.y); } else drag.speed = 0;
  };
  document.addEventListener('selectstart', (e) => { if (drag && drag.armed) e.preventDefault(); });
  document.addEventListener('touchmove', (e) => { if (drag && drag.armed) e.preventDefault(); }, { passive: false });
  const drop = (e) => {
    if (!drag) return;
    clearTimeout(drag.t);
    const d = drag; drag = null;
    if (!d.armed) return;
    S.dragged = true; setTimeout(() => { S.dragged = false; }, 80);
    document.documentElement.classList.remove('k-dragging');
    $$('.kan', main).forEach((k) => k.classList.remove('over'));
    cancelAnimationFrame(d.raf);
    const kan = d.slot.closest('.kan');
    const r = d.slot.getBoundingClientRect();
    d.fly.classList.add('settle');
    Object.assign(d.fly.style, { left: r.left + 'px', top: r.top + 'px', transform: 'none' });
    const status = e.type === 'pointercancel' || !kan ? null : kan.dataset.status;
    setTimeout(() => {
      d.slot.replaceWith(d.card); d.card.style.display = ''; d.fly.remove();
      if (status && status !== S.items.get(d.card.dataset.id)?.status) setStatus(d.card.dataset.id, status);
      else render();
    }, reduced() ? 0 : 520);
  };
  addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
  main.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('kc')) { e.preventDefault(); location.hash = '#/item/' + e.target.dataset.go; }
  });

  // ---------- Linimasa: one bar per item from start to deadline; drag the grip at the end to move the deadline ----------
  const timeline = (list) => {
    const rows = list.filter((i) => i.due || i.start).sort((a, b) => (a.start || a.due).localeCompare(b.start || b.due));
    const none = list.length - rows.length;
    if (!rows.length) return `<div class="card-b" data-key="v-time" data-enter><p class="empty">Belum ada pekerjaan bertanggal. Isi tanggal mulai dan tenggat di halaman detail.</p></div>`;
    const t0 = today().getTime();
    let lo = Math.min(t0, ...rows.map((i) => tOf(i.start || i.due))) - 10 * DAY;
    let hi = Math.max(t0, ...rows.map((i) => tOf(i.due || i.start))) + 14 * DAY;
    const a = new Date(lo); a.setDate(1); lo = a.getTime();
    const z = new Date(hi); z.setMonth(z.getMonth() + 1, 1); hi = z.getTime();
    const min = new Date(lo); min.setMonth(min.getMonth() + 3, 1); hi = Math.max(hi, min.getTime());
    const span = hi - lo, pc = (t) => (((t - lo) / span) * 100).toFixed(3);
    const months = [];
    for (let m = new Date(lo); m.getTime() < hi; m.setMonth(m.getMonth() + 1)) {
      const s = m.getTime(), n = new Date(m); n.setMonth(n.getMonth() + 1);
      months.push({ s, w: (((Math.min(hi, n.getTime()) - s) / span) * 100).toFixed(3), b: m.toLocaleDateString('id-ID', { month: 'short' }), y: m.getMonth() === 0 || !months.length ? m.getFullYear() : '' });
    }
    const lines = months.map((m) => `<i style="left:${pc(m.s)}%"></i>`).join('');
    const heads = months.map((m) => `<span style="left:${pc(m.s)}%;width:${m.w}%"><b>${m.b}</b>${m.y ? ` <small>${m.y}</small>` : ''}</span>`).join('');
    const row = (i) => {
      const L = LAYER[i.layer];
      const s = tOf(i.start || i.due), e = tOf(i.due || i.start) + DAY;
      const pt = !i.start || !i.due;
      const late = i.due && !isClosed(i) && days(i.due) < 0;
      const dates = i.start && i.due ? `${shortDate(i.start)} – ${shortDate(i.due)}` : i.due ? `Tenggat ${shortDate(i.due)}` : `Mulai ${shortDate(i.start)}`;
      const grip = canEdit() && i.due ? `<button type="button" class="tl-grip" data-id="${i.id}" style="left:${pc(e)}%" data-tip="sampai ${esc(shortDate(i.due))}" aria-label="Tenggat ${esc(i.title)}: ${esc(fmtDate(i.due))}. Tarik, atau tekan panah kiri dan kanan."></button>` : '';
      return `<div class="tl-row" data-key="tl-${i.id}" data-flash="${i.id}" data-flip>
        <a class="tl-name" href="#/item/${i.id}"><span>${esc(i.title)}</span><small>${esc(i.leader || '—')} · ${esc(i.status)}</small></a>
        <div class="tl-track"><button type="button" class="tl-bar${pt ? ' pt' : ''}${isClosed(i) ? ' closed' : ''}${late ? ' late' : ''}" data-act="tl-go" data-id="${i.id}" style="left:${pc(s)}%;width:${pt ? '' : `calc(${pc(e)}% - ${pc(s)}%)`};--c:${L.c}" aria-label="${esc(i.title)}, ${esc(dates)}"><i style="width:${progressOf(i)}%"></i></button>${grip}<span class="tl-lab" style="left:calc(${pc(e)}% + 12px)">${esc(dates)}</span></div>
      </div>`;
    };
    return scrollBox(`<div class="tl" data-lo="${lo}" data-span="${span}">
        <div class="tl-lines">${lines}<div class="tl-today" style="left:${pc(t0 + DAY / 2)}%"><span>Hari ini</span></div></div>
        <div class="tl-head"><span></span><div class="tl-months">${heads}</div></div>
        ${rows.map(row).join('')}
      </div>${none ? `<p class="tl-none">${none} pekerjaan belum punya tanggal.</p>` : ''}`, 'time', ' data-key="v-time" data-enter');
  };
  let gd = null;
  main.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.tl-grip'); if (!g || !canEdit() || e.button > 0) return;
    e.preventDefault();
    const it = S.items.get(g.dataset.id); if (!it) return;
    const tl = g.closest('.tl'), track = g.parentElement;
    gd = { g, it, bar: track.querySelector('.tl-bar'), lab: track.querySelector('.tl-lab'), track, lo: +tl.dataset.lo, span: +tl.dataset.span, r: track.getBoundingClientRect(), s: tOf(it.start || it.due), end: tOf(it.due) };
    try { g.setPointerCapture(e.pointerId); } catch (x) {}
    track.classList.add('dragging'); document.documentElement.classList.add('g-dragging');
  });
  const pcOf = (t) => ((t - gd.lo) / gd.span) * 100;
  addEventListener('pointermove', (e) => {
    if (!gd) return;
    const t = gd.lo + ((e.clientX - gd.r.left) / gd.r.width) * gd.span;
    const d = new Date(t - DAY / 2); d.setHours(0, 0, 0, 0);
    const end = Math.max(gd.s, d.getTime());
    if (end === gd.end) return;
    gd.end = end;
    const e1 = end + DAY;
    if (!gd.bar.classList.contains('pt')) gd.bar.style.width = `calc(${pcOf(e1)}% - ${pcOf(gd.s)}%)`; else gd.bar.style.left = pcOf(end) + '%';
    gd.g.style.left = pcOf(e1) + '%'; gd.lab.style.left = `calc(${pcOf(e1)}% + 12px)`;
    gd.g.dataset.tip = 'sampai ' + shortDate(isoOf(end)); gd.lab.textContent = gd.g.dataset.tip;
  });
  const gEnd = (e) => {
    if (!gd) return;
    const d = gd; gd = null;
    S.dragged = true; setTimeout(() => { S.dragged = false; }, 80);
    d.track.classList.remove('dragging'); document.documentElement.classList.remove('g-dragging');
    const iso = isoOf(d.end);
    if (e.type === 'pointercancel' || iso === d.it.due) { render(); return; }
    op({ op: 'set', id: d.it.id, field: 'due', value: iso, base: d.it.due }, 'tenggat').then((j) => { if (j && j.ok) toast(`Tenggat ${d.it.title}: ${fmtDate(iso)}`); });
  };
  addEventListener('pointerup', gEnd); addEventListener('pointercancel', gEnd);
  main.addEventListener('keydown', (e) => {
    const g = e.target.closest && e.target.closest('.tl-grip'); if (!g || !canEdit() || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const it = S.items.get(g.dataset.id); if (!it || !it.due) return;
    const next = isoOf(tOf(it.due) + (e.key === 'ArrowRight' ? DAY : -DAY));
    if (it.start && next < it.start) return;
    op({ op: 'set', id: it.id, field: 'due', value: next, base: it.due }, 'tenggat').then(() => main.querySelector(`.tl-grip[data-id="${CSS.escape(it.id)}"]`)?.focus());
  });

  // ---------- PDF: a designed landscape report built from the live data at print time ----------
  const pdfBtn = '<button class="btn glass" data-act="pdf" title="Unduh laporan PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>PDF</button>';
  // ======================================================================
  // Collaboration: shared calendar, team announcements ("Kabar tim"), my work ("Tugas saya"),
  // and each person's own account (code, email, calendar feed).
  // ======================================================================
  const WD = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  const MON = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const todayIso = () => isoOf(Date.now());
  const evEnd = (ev) => (ev.end_day && ev.end_day >= ev.day ? ev.end_day : ev.day);
  const evOn = (ev, iso) => ev.day <= iso && evEnd(ev) >= iso;
  const evTime = (ev) => (ev.all_day ? 'Sepanjang hari' : `${ev.start}${ev.end ? '–' + ev.end : ''}`);
  const evSort = (a, b) => a.day.localeCompare(b.day) || (a.all_day ? -1 : b.all_day ? 1 : (a.start || '').localeCompare(b.start || ''));
  const longDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const upcoming = (n) => { const t = todayIso(), lim = isoOf(Date.now() + n * DAY); return S.events.filter((e) => evEnd(e) >= t && e.day <= lim).sort(evSort); };
  const whoOf = (ev) => (ev.audience === 'some' ? (ev.attendees || []).map((id) => S.members.find((m) => m.id === id)?.name).filter(Boolean) : null);
  const ICON = {
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5ZM12 14v6"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-6 16-3-7-7-1Z"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    flag: '<svg class="li" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 21V4.5M5.5 4.5h11l-2 4 2 4h-11"/></svg>',
    chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-4.5 3.5v-3.5h0a1 1 0 0 1-1-1Z"/><path d="M8.5 9.5h7M8.5 12.5h4.5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12.5" r="8"/><path d="M12 8v4.8l3 1.8M9.5 2.8h5"/></svg>',
    pulse: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12.5h4l2.5-6 4.5 12 2.5-6H21"/></svg>',
    task: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>',
    case: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17"/></svg>',
  };

  const absorbCollab = (c) => {
    if (!c) return false;
    S.cver = c.cver; S.events = c.events || []; S.posts = c.posts || [];
    return true;
  };

  // ----- overview blocks -----
  const evLine = (ev) => {
    const d = days(ev.day);
    const lab = d <= 0 && evEnd(ev) >= todayIso() ? 'hari ini' : d === 1 ? 'besok' : new Date(ev.day + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
    const who = whoOf(ev);
    return `<li data-key="ev-${ev.id}" data-flip><button class="ev-b" data-act="ev-open" data-id="${ev.id}"><span class="when ${d <= 0 ? 'soon' : ''}">${esc(lab)}</span>
      <span class="what"><b>${esc(ev.title)}</b><small>${esc(evTime(ev))}${ev.place ? ' · ' + esc(ev.place) : ''}${who ? ' · ' + esc(who.length + ' orang') : ' · semua'}</small></span></button></li>`;
  };
  const MINI_W = ['S', 'S', 'R', 'K', 'J', 'S', 'M'];
  const calCard = () => {
    const base = S.calMonth || todayIso().slice(0, 7);
    const [y, m] = base.split('-').map(Number);
    const first = new Date(y, m - 1, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
    const t = todayIso();
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      if (i >= 35 && d.getMonth() !== m - 1) break;
      const iso = isoOf(d.getTime());
      const n = S.events.filter((e) => evOn(e, iso)).length;
      const due = items().some((it) => !it.archived && !isClosed(it) && it.due === iso);
      const can = n || canEdit();
      cells.push(`<button class="mc-d${d.getMonth() !== m - 1 ? ' out' : ''}${iso === t ? ' today' : ''}${n ? ' has' : ''}" data-act="${n ? 'cal-day' : 'ev-new'}" data-day="${iso}"${can ? '' : ' disabled'} title="${esc(longDate(iso))}${n ? ` · ${n} agenda` : ''}${due ? ' · ada tenggat' : ''}"><span>${d.getDate()}</span>${n || due ? `<i class="mc-m">${n ? '<b></b>' : ''}${due ? '<b class="dl"></b>' : ''}</i>` : ''}</button>`);
    }
    const list = upcoming(7);
    return `<section class="card c-cal" data-key="agenda"><div class="card-h"><h2>Kalender</h2><span class="card-a"><a class="more" href="#/kalender">Buka ${arrow}</a>${canEdit() ? '<button class="btn sm" data-act="ev-new">+ Agenda</button>' : ''}</span></div>
      <div class="mc-wrap"><div class="mini"><div class="mc-h"><b>${MON[m - 1]} ${y}</b><span><button class="ib" data-act="cal-go" data-d="-1" aria-label="Bulan sebelumnya">${ICON.left}</button><button class="ib" data-act="cal-go" data-d="1" aria-label="Bulan berikutnya">${ICON.right}</button></span></div>
        <div class="mc-g">${MINI_W.map((w) => `<span class="mc-w">${w}</span>`).join('')}${cells.join('')}</div></div>
        <div class="mc-list"><p class="mc-cap">7 hari ke depan</p>${list.length ? `<ul class="due-list ev-list">${list.slice(0, 5).map(evLine).join('')}</ul>${list.length > 5 ? `<a class="more sm" href="#/kalender">+${list.length - 5} agenda lagi</a>` : ''}`
          : emptyState({ icon: ICON.cal, title: 'Minggu ini kosong', text: 'Agenda baru dikirim sebagai undangan ke email anggota.', cta: canEdit() ? '<button class="btn sm" data-act="ev-new">+ Tambah agenda</button>' : '',
            ghost: '<ul class="due-list"><li><span class="when">Sen</span><div class="what"><span class="gl">Rapat mingguan riset</span><small>09.00–10.00 · semua</small></div></li><li><span class="when">Kam</span><div class="what"><span class="gl">Diskusi draf laporan</span><small>14.00 · 3 orang</small></div></li></ul>' })}</div></div></section>`;
  };
  const agendaCard = calCard;
  // my work: items I lead or am PIC on, and open stages assigned to me
  const myWork = () => {
    const me = (S.me?.name || '').toLowerCase();
    const mine = (n) => !!n && String(n).toLowerCase() === me;
    const out = [];
    for (const i of items()) {
      if (i.archived || isClosed(i)) continue;
      const role = mine(i.leader) ? 'Team leader' : (i.pics || []).some(mine) ? 'PIC' : '';
      if (role) out.push({ key: 'i-' + i.id, id: i.id, layer: i.layer, title: i.title, sub: `${role} · ${i.status}`, due: i.due });
      for (const [tid, t] of Object.entries(i.tasks || {})) if (!t.done && mine(t.pic)) out.push({ key: 't-' + tid, id: i.id, layer: i.layer, title: t.title, sub: `Tahapan di ${i.title}`, due: t.due });
    }
    return out.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  };
  const myCard = () => {
    const list = myWork();
    return `<section class="card c-mine" data-key="mine"><div class="card-h"><h2>Tugas saya</h2><span class="muted" style="font-size:12.5px">TL atau PIC</span></div>
      ${list.length ? scrollBox(`<ul class="due-list">${list.slice(0, 30).map((x) => { const d = x.due ? days(x.due) : null; const cls = d == null ? '' : d < 0 ? 'late' : d <= 7 ? 'soon' : '';
        return `<li data-key="my-${x.key}" data-flip><span class="when ${cls}">${d == null ? 'tanpa tenggat' : dueLabel(d)}</span>
          <div class="what"><a href="#/item/${x.id}">${lic(x.layer)} ${esc(x.title)}</a><small>${esc(x.sub)}${x.due ? ' · ' + esc(fmtDate(x.due)) : ''}</small></div></li>`; }).join('')}</ul>`)
        : emptyState({ icon: ICON.task, title: 'Belum ada tugas untuk Anda', text: `Pekerjaan dengan nama ${esc(S.me?.name || 'Anda')} sebagai team leader, PIC, atau di tahapan muncul di sini.`,
            cta: canEdit() ? '<button class="btn sm" data-act="new">+ Pekerjaan</button>' : '',
            ghost: ghostRows([['5 hari', 'Draf bab 2 kajian', 'Tahapan · PIC', 'project'], ['12 hari', 'Anggaran proposal', 'Team leader', 'proposal']]) })}</section>`;
  };
  const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mentionRe = () => { const names = S.members.map((m) => esc(m.name)).sort((a, b) => b.length - a.length).map(reEsc);
    return new RegExp(`(^|\\s)@(${names.length ? names.join('|') + '|' : ''}[\\p{L}][\\p{L}.]*)`, 'gu'); };
  const postHtml = (p) => {
    const mine = p.by_id === S.me?.id || isAdmin();
    const linkify = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(mentionRe(), (all, pre, n) => `${pre}<b class="at">@${n}</b>`);
    const open = S.openPost === p.id;
    return `<li class="post${p.pinned ? ' pinned' : ''}" data-key="post-${p.id}" data-flip>
      <div class="post-h">${av(p.by)}<div><b>${esc(p.by)}</b><small>${esc(ago(p.at))}${p.pinned ? ' · disematkan' : ''}</small></div>
        ${mine ? `<span class="post-a"><button class="btn ghost sm" data-act="post-pin" data-id="${p.id}" title="${p.pinned ? 'Lepas sematan' : 'Sematkan di atas'}">${ICON.pin}${p.pinned ? 'Lepas' : 'Sematkan'}</button><button class="btn ghost sm" data-act="post-del" data-id="${p.id}">Hapus</button></span>` : ''}</div>
      <p class="post-t">${linkify(p.text)}</p>
      ${(p.replies || []).length ? `<ul class="replies">${p.replies.map((r) => `<li data-key="rep-${r.id}">${av(r.by)}<div><b>${esc(r.by)}</b> ${linkify(r.text)}<small>${esc(ago(r.at))}${r.by_id === S.me?.id || isAdmin() ? ` · <button class="linkb" data-act="post-unreply" data-id="${p.id}" data-reply="${r.id}">hapus</button>` : ''}</small></div></li>`).join('')}</ul>` : ''}
      ${canEdit() ? (open ? `<form class="reply" data-form="reply" data-id="${p.id}"><input class="inp" name="text" maxlength="1000" placeholder="Balas…" autocomplete="off" data-key="reply-in-${p.id}"><button class="btn sm primary">Balas</button></form>`
        : `<button class="linkb" data-act="post-reply" data-id="${p.id}">Balas${(p.replies || []).length ? ` (${p.replies.length})` : ''}</button>`) : ''}</li>`;
  };
  const postsCard = () => {
    const list = [...S.posts].sort((a, b) => (b.pinned - a.pinned) || b.at.localeCompare(a.at));
    return `<section class="card c-posts" data-key="posts"><div class="card-h"><h2>Kabar tim</h2><span class="muted" style="font-size:12.5px">pengumuman dan pertanyaan untuk semua</span></div>
      ${canEdit() ? `<form class="compose" data-form="post"><textarea class="inp" name="text" rows="2" maxlength="2000" placeholder="Tulis kabar untuk tim…" data-key="post-in"></textarea><div class="compose-f"><span class="muted">Sebut seseorang dengan <b>@nama</b></span><button class="btn primary" title="Kirim">${ICON.send}Kirim</button></div></form>` : ''}
      ${list.length ? scrollBox(`<ul class="posts">${list.map(postHtml).join('')}</ul>`) : emptyState({ icon: ICON.chat, title: 'Belum ada kabar', text: 'Bagikan pengumuman, kabar lapangan, atau tanya tim di sini.',
        cta: canEdit() ? '<button class="btn sm" data-act="post-focus">Tulis kabar pertama</button>' : '',
        ghost: `<ul class="posts"><li class="post"><div class="post-h"><span class="av gh"></span><div><b>Dina</b><small>2 jam lalu</small></div></div><p class="post-t">Rapat mingguan pindah ke Kamis pukul 14.00, ruang diskusi lantai 2.</p></li></ul>` })}</section>`;
  };

  // ----- calendar view -----
  const viewCalendar = () => {
    const base = S.calMonth || todayIso().slice(0, 7);
    const [y, m] = base.split('-').map(Number);
    const first = new Date(y, m - 1, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // weeks start Monday
    const t = todayIso();
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const iso = isoOf(d.getTime());
      const evs = S.events.filter((e) => evOn(e, iso)).sort(evSort);
      const dl = items().filter((it) => !it.archived && !isClosed(it) && it.due === iso);
      cells.push(`<div class="cal-d${d.getMonth() !== m - 1 ? ' out' : ''}${iso === t ? ' today' : ''}" data-key="d-${iso}">
        <button class="cal-n" data-act="ev-new" data-day="${iso}" ${canEdit() ? '' : 'disabled'} title="${canEdit() ? 'Tambah agenda ' + esc(longDate(iso)) : ''}">${d.getDate()}</button>
        ${evs.slice(0, 3).map((e) => `<button class="cal-e${e.audience === 'some' ? ' some' : ''}" data-act="ev-open" data-id="${e.id}" title="${esc(e.title)}">${e.all_day || e.day !== iso ? '' : `<i>${esc(e.start)}</i>`}${esc(e.title)}</button>`).join('')}
        ${evs.length > 3 ? `<button class="cal-more" data-act="cal-day" data-day="${iso}">+${evs.length - 3} lagi</button>` : ''}
        ${dl.map((it) => `<a class="cal-dl" href="#/item/${it.id}" title="Tenggat ${esc(it.title)}">${lic(it.layer)}${esc(it.title)}</a>`).join('')}</div>`);
    }
    const list = upcoming(60);
    return `${hero('Kalender tim', 'Agenda bersama. Setiap agenda baru dikirim sebagai undangan ke email anggota, untuk semua orang atau hanya yang dipilih.',
      `<button class="btn glass" data-act="account" data-tab="feed">${ICON.cal}Langganan kalender</button>${canEdit() ? '<button class="btn warm" data-act="ev-new">+ Tambah agenda</button>' : ''}`)}
      <div class="cal-wrap">
        <section class="card cal"><div class="cal-h"><h2>${MON[m - 1]} ${y}</h2>
          <div class="cal-nav"><button class="btn sm" data-act="cal-go" data-d="-1" aria-label="Bulan sebelumnya">${ICON.left}</button><button class="btn sm" data-act="cal-go" data-d="0">Hari ini</button><button class="btn sm" data-act="cal-go" data-d="1" aria-label="Bulan berikutnya">${ICON.right}</button></div></div>
          <div class="cal-g">${['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((w) => `<div class="cal-w">${w}</div>`).join('')}${cells.join('')}</div>
          <p class="cal-key"><span><i class="k-all"></i>Untuk semua</span><span><i class="k-some"></i>Orang tertentu</span><span>${ICON.flag}Tenggat pekerjaan</span></p></section>
        <section class="card"><div class="card-h"><h2>Akan datang</h2><span class="muted" style="font-size:12.5px">60 hari</span></div>
          ${list.length ? scrollBox(`<ul class="due-list ev-list">${list.map(evLine).join('')}</ul>`) : '<p class="empty">Belum ada agenda.</p>'}</section>
      </div>`;
  };

  // ----- event dialogs -----
  const memberChecks = (sel) => `<div class="pick">${S.members.map((mm) => `<label class="pk"><input type="checkbox" name="att" value="${esc(mm.id)}"${sel.includes(mm.id) || mm.id === S.me.id ? ' checked' : ''}${mm.id === S.me.id ? ' disabled' : ''}>${av(mm.name)}<span>${esc(mm.name)}${mm.id === S.me.id ? ' (Anda)' : ''}</span></label>`).join('')}</div>`;
  const mailNote = (mail) => {
    if (!mail) return;
    const parts = [];
    if (mail.sent.length) parts.push(`Undangan terkirim ke ${mail.sent.join(', ')}`);
    if (mail.failed.length) parts.push(`belum bisa dikirim ke ${mail.failed.map((f) => f.name).join(', ')}`);
    if (mail.noEmail.length) parts.push(`${mail.noEmail.join(', ')} belum mengisi email`);
    if (parts.length) toast(parts.join('; ') + '.', !mail.sent.length && (mail.failed.length > 0));
  };
  const eventForm = (ev, preset) => {
    const e = ev || { title: '', day: preset || todayIso(), end_day: '', all_day: false, start: '09:00', end: '10:00', place: '', link: '', notes: '', audience: 'all', attendees: [] };
    form(`<form method="dialog" class="evf"><h2>${ev ? 'Ubah agenda' : 'Agenda baru'}</h2>
      <label class="fld"><span class="lbl">Judul</span><input class="inp" name="title" required maxlength="200" value="${esc(e.title)}" placeholder="mis. Rapat mingguan riset"></label>
      <div class="row2"><label class="fld"><span class="lbl">Tanggal</span><input class="inp" type="date" name="day" required value="${esc(e.day)}"></label>
        <label class="fld"><span class="lbl">Sampai tanggal (opsional)</span><input class="inp" type="date" name="end_day" value="${esc(e.end_day || '')}"></label></div>
      <label class="switch"><input type="checkbox" name="all_day" data-allday${e.all_day ? ' checked' : ''}><span class="sw"></span>Sepanjang hari</label>
      <div class="row2 times"${e.all_day ? ' hidden' : ''}><label class="fld"><span class="lbl">Mulai (WIB)</span><input class="inp" type="time" name="start" value="${esc(e.start || '09:00')}"></label>
        <label class="fld"><span class="lbl">Selesai</span><input class="inp" type="time" name="end" value="${esc(e.end || '')}"></label></div>
      <div class="row2"><label class="fld"><span class="lbl">Tempat</span><input class="inp" name="place" maxlength="160" value="${esc(e.place)}" placeholder="mis. Ruang rapat SBM ITB"></label>
        <label class="fld"><span class="lbl">Tautan rapat</span><input class="inp" name="link" maxlength="500" value="${esc(e.link)}" placeholder="https://meet.google.com/…"></label></div>
      <label class="fld"><span class="lbl">Catatan</span><textarea name="notes" maxlength="2000" rows="3" placeholder="Agenda, bahan yang perlu dibaca, dsb.">${esc(e.notes)}</textarea></label>
      <fieldset class="fld aud"><span class="lbl">Untuk siapa</span>
        <div class="seg2"><label><input type="radio" name="audience" value="all"${e.audience !== 'some' ? ' checked' : ''}><span>Semua anggota</span></label><label><input type="radio" name="audience" value="some"${e.audience === 'some' ? ' checked' : ''}><span>Orang tertentu</span></label></div>
        <div class="who-pick"${e.audience === 'some' ? '' : ' hidden'}>${memberChecks(e.attendees || [])}</div></fieldset>
      <label class="switch"><input type="checkbox" name="invite" checked><span class="sw"></span>${ev ? 'Kirim pembaruan ke email peserta' : 'Kirim undangan ke email peserta'}</label>
      <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">${ev ? 'Simpan' : 'Buat agenda'}</button></div></form>`,
    async (v, f) => {
      const body = { title: v.title, day: v.day, end_day: v.end_day, all_day: !!v.all_day, start: v.start, end: v.end, place: v.place, link: v.link, notes: v.notes,
        audience: v.audience, attendees: [...f.querySelectorAll('input[name=att]:checked')].map((x) => x.value), invite: !!v.invite };
      if (!body.all_day && !body.start) { toast('Isi jam mulai, atau pilih sepanjang hari.', true); return false; }
      if (body.link && !/^https?:\/\//i.test(body.link)) { toast('Tautan harus diawali https://', true); return false; }
      const j = await api('cal', ev ? { op: 'edit', id: ev.id, ...body } : { op: 'create', ...body });
      if (!j.ok) { toast(j.error === 'not-yours' ? 'Hanya pembuat agenda atau admin yang bisa mengubahnya.' : j.error === 'readonly' ? 'Akun Anda hanya bisa melihat.' : 'Periksa isian agenda.', true); return false; }
      S.cver = null; await sync(true);
      setTimeout(() => mailNote(j.mail), 900);
      return true;
    });
  };
  const eventView = (ev) => {
    const who = whoOf(ev);
    const can = canEdit() && (ev.created_by_id === S.me.id || isAdmin());
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog" class="evv"><p class="eyebrow">${who ? 'Agenda untuk orang tertentu' : 'Agenda untuk semua'}</p><h2>${esc(ev.title)}</h2>
      <dl class="evd"><dt>Waktu</dt><dd>${esc(longDate(ev.day))}${evEnd(ev) !== ev.day ? ' sampai ' + esc(longDate(evEnd(ev))) : ''}<br>${esc(evTime(ev))}${ev.all_day ? '' : ' WIB'}</dd>
        ${ev.place ? `<dt>Tempat</dt><dd>${esc(ev.place)}</dd>` : ''}
        ${ev.link ? `<dt>Tautan</dt><dd><a href="${esc(ev.link)}" target="_blank" rel="noopener">${esc(ev.link)}</a></dd>` : ''}
        <dt>Peserta</dt><dd>${who ? esc([ev.created_by, ...who.filter((n) => n !== ev.created_by)].join(', ')) : 'Semua anggota'}</dd>
        ${ev.notes ? `<dt>Catatan</dt><dd class="pre">${esc(ev.notes)}</dd>` : ''}
        <dt>Dibuat</dt><dd>${esc(ev.created_by)} · ${esc(ago(ev.created_at))}${ev.updated_by ? ` · diubah ${esc(ev.updated_by)}` : ''}</dd></dl>
      <div class="acts"><a class="btn ghost" href="${icsHref(ev)}" download="${esc(ev.title.slice(0, 40))}.ics">Simpan ke kalender saya</a>
        ${can ? `<button class="btn ghost" type="button" data-act="ev-del" data-id="${ev.id}">Hapus</button><button class="btn" type="button" data-act="ev-edit" data-id="${ev.id}">Ubah</button>` : ''}
        <button class="btn primary" value="close">Tutup</button></div></form>`;
    d.showModal();
  };
  // a one-event calendar file the person can add to their own calendar by hand
  const icsHref = (ev) => {
    const p = (n) => String(n).padStart(2, '0');
    const utc = (day, time) => { const [y, m, dd] = day.split('-').map(Number); const [h, mi] = time.split(':').map(Number); const t = new Date(Date.UTC(y, m - 1, dd, h - 7, mi)); return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}T${p(t.getUTCHours())}${p(t.getUTCMinutes())}00Z`; };
    const nd = (day) => isoOf(tOf(day) + DAY).replace(/-/g, '');
    const tx = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//IEEF//Dashboard Progres//ID', 'BEGIN:VEVENT', `UID:${ev.id}@progress.ieef.or.id`, `SEQUENCE:${ev.seq || 0}`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`,
      ...(ev.all_day ? [`DTSTART;VALUE=DATE:${ev.day.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nd(evEnd(ev))}`] : [`DTSTART:${utc(ev.day, ev.start)}`, `DTEND:${utc(evEnd(ev), ev.end || ev.start)}`]),
      `SUMMARY:${tx(ev.title)}`, ev.place ? `LOCATION:${tx(ev.place)}` : '', `DESCRIPTION:${tx([ev.notes, ev.link].filter(Boolean).join('\n\n'))}`, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean);
    return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(L.join('\r\n'));
  };
  const dayList = (iso) => {
    const evs = S.events.filter((e) => evOn(e, iso)).sort(evSort);
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog"><h2>${esc(longDate(iso))}</h2><ul class="due-list ev-list">${evs.map(evLine).join('')}</ul>
      <div class="acts">${canEdit() ? `<button class="btn" type="button" data-act="ev-new" data-day="${iso}">+ Agenda</button>` : ''}<button class="btn primary" value="close">Tutup</button></div></form>`;
    d.showModal();
  };

  // ----- my account -----
  const accountDialog = async (tab) => {
    const j = await api('me').catch(() => null);
    if (!j || !j.ok) { toast('Gagal memuat akun.', true); return; }
    const feedUrl = j.feed ? `${location.origin}/cal/${j.feed}.ics` : '';
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog" class="acct"><div class="acct-h">${av(S.me.name)}<div><h2>${esc(S.me.name)}</h2><p>${esc(ROLE[S.me.role])}${S.me.title ? ' · ' + esc(S.me.title) : ''}</p></div></div>
      <div class="seg2 acct-tabs" role="tablist">${[['email', 'Email'], ['code', 'Ganti kode'], ['feed', 'Langganan kalender']].map(([k, l]) => `<label><input type="radio" name="tab" value="${k}"${(tab || 'email') === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <div class="acct-p" data-p="email"><label class="fld"><span class="lbl">Email untuk undangan kalender</span><input class="inp" type="email" name="email" maxlength="120" value="${esc(j.email)}" placeholder="nama@gmail.com" autocomplete="email"></label>
        <p>Undangan agenda tim dikirim ke email ini dan muncul langsung di Google Calendar, Apple Calendar, atau Outlook Anda.</p>
        <div class="acts"><button class="btn primary" type="button" data-act="acct-email">Simpan email</button></div></div>
      <div class="acct-p" data-p="code"><p>Kode baru hanya Anda yang tahu. Perangkat lain tempat Anda masuk akan keluar otomatis.</p>
        <label class="fld"><span class="lbl">Kode sekarang</span><input class="inp code6" name="current" inputmode="numeric" maxlength="6" autocomplete="off" type="password"></label>
        <div class="row2"><label class="fld"><span class="lbl">Kode baru</span><input class="inp code6" name="code" inputmode="numeric" maxlength="6" autocomplete="off" type="password"></label>
          <label class="fld"><span class="lbl">Ulangi kode baru</span><input class="inp code6" name="code2" inputmode="numeric" maxlength="6" autocomplete="off" type="password"></label></div>
        <div class="acts"><button class="btn primary" type="button" data-act="acct-code">Ganti kode</button></div></div>
      <div class="acct-p" data-p="feed"><p>Tambahkan kalender tim ke aplikasi kalender Anda sekali saja; agenda baru dan perubahan masuk sendiri. Tautan ini pribadi: jangan dibagikan.</p>
        ${feedUrl ? `<div class="codebox"><input class="inp feed" readonly value="${esc(feedUrl)}"><button class="btn" type="button" data-act="acct-copy">Salin</button></div>
          <div class="acts" style="justify-content:flex-start"><a class="btn" target="_blank" rel="noopener" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(feedUrl.replace(/^https:/, 'webcal:'))}">Tambah ke Google Calendar</a><a class="btn" href="${esc(feedUrl.replace(/^https:/, 'webcal:'))}">Apple / Outlook</a><button class="btn ghost" type="button" data-act="acct-feed">Buat tautan baru</button></div>`
        : `<div class="acts" style="justify-content:flex-start"><button class="btn primary" type="button" data-act="acct-feed">Buat tautan langganan</button></div>`}</div>
      <div class="acts"><button class="btn ghost" value="close">Tutup</button></div></form>`;
    d.showModal();
    showAcctTab(tab || 'email');
  };
  const showAcctTab = (k) => $$('#dlg .acct-p').forEach((p) => { p.hidden = p.dataset.p !== k; });

  // ----- events -----
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches && t.matches('#dlg input[name=tab]')) showAcctTab(t.value);
    if (t.matches && t.matches('#dlg input[data-allday]')) { const r = t.closest('form').querySelector('.times'); if (r) r.hidden = t.checked; }
    if (t.matches && t.matches('#dlg input[name=audience]')) { const w = t.closest('form').querySelector('.who-pick'); if (w) w.hidden = t.value !== 'some'; }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form="post"], form[data-form="reply"]');
    if (!f) return;
    e.preventDefault();
    const inp = f.elements.text, text = inp.value.trim();
    if (!text) { inp.focus(); return; }
    const btn = f.querySelector('button');
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    const j = await api('post', f.dataset.form === 'post' ? { op: 'create', text } : { op: 'reply', id: f.dataset.id, text }).catch(() => ({ ok: false }));
    btn.setAttribute('aria-busy', 'false');
    if (!j.ok) { toast('Gagal mengirim.', true); return; }
    inp.value = '';
    if (f.dataset.form === 'reply') S.openPost = null;
    if (j.post) { S.posts = [j.post, ...S.posts.filter((p) => p.id !== j.post.id)]; render(); }
    S.cver = null; sync(true);
  });
  document.addEventListener('keydown', (e) => {
    // Ctrl/Cmd+Enter sends a post
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches && e.target.matches('form[data-form="post"] textarea')) e.target.form.requestSubmit();
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'ev-new') { if (!canEdit()) return; if ($('#dlg').open) $('#dlg').close(); eventForm(null, b.dataset.day); }
    else if (act === 'ev-open') { const ev = S.events.find((x) => x.id === b.dataset.id); if (ev) { if ($('#dlg').open) $('#dlg').close(); eventView(ev); } }
    else if (act === 'ev-edit') { const ev = S.events.find((x) => x.id === b.dataset.id); if (ev) { $('#dlg').close(); eventForm(ev); } }
    else if (act === 'ev-del') {
      const ev = S.events.find((x) => x.id === b.dataset.id); if (!ev) return;
      $('#dlg').close();
      if (!(await confirmBox(`Hapus agenda "${ev.title}"?`, 'Peserta yang punya email akan menerima pembatalan.'))) return;
      const j = await api('cal', { op: 'delete', id: ev.id });
      if (!j.ok) { toast('Gagal menghapus agenda.', true); return; }
      S.events = S.events.filter((x) => x.id !== ev.id); render(); S.cver = null; sync(true);
      toast('Agenda dihapus' + (j.mail && j.mail.sent.length ? ' dan pembatalan terkirim' : ''));
    }
    else if (act === 'cal-go') {
      const d = +b.dataset.d;
      if (!d) S.calMonth = null;
      else { const [y, m] = (S.calMonth || todayIso().slice(0, 7)).split('-').map(Number); const t = new Date(y, m - 1 + d, 1); S.calMonth = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; }
      render();
    }
    else if (act === 'cal-day') dayList(b.dataset.day);
    else if (act === 'post-reply') { S.openPost = b.dataset.id; render(); setTimeout(() => $(`form[data-form="reply"][data-id="${CSS.escape(b.dataset.id)}"] input`)?.focus(), 30); }
    else if (act === 'post-pin' || act === 'post-del' || act === 'post-unreply') {
      if (act === 'post-del' && !(await confirmBox('Hapus kabar ini?', 'Kabar dan semua balasannya hilang dari dashboard.'))) return;
      const p = S.posts.find((x) => x.id === b.dataset.id);
      const j = await api('post', act === 'post-pin' ? { op: 'pin', id: b.dataset.id, pinned: !p?.pinned } : act === 'post-del' ? { op: 'delete', id: b.dataset.id } : { op: 'unreply', id: b.dataset.id, reply: b.dataset.reply });
      if (!j.ok) { toast('Gagal.', true); return; }
      if (act === 'post-del') S.posts = S.posts.filter((x) => x.id !== b.dataset.id); else if (j.post) S.posts = S.posts.map((x) => (x.id === j.post.id ? j.post : x));
      render(); S.cver = null; sync(true);
    }
    else if (act === 'account') { closeMenu(); accountDialog(b.dataset.tab); }
    else if (act === 'acct-email') {
      const v = $('#dlg input[name=email]').value.trim();
      const j = await api('me', { op: 'email', email: v });
      if (!j.ok) { toast('Alamat email tidak valid.', true); return; }
      toast(v ? 'Email disimpan. Undangan agenda berikutnya dikirim ke sini.' : 'Email dihapus.');
    }
    else if (act === 'acct-code') {
      const f = $('#dlg form'), cur = f.elements.current.value, c1 = f.elements.code.value, c2 = f.elements.code2.value;
      if (!/^\d{6}$/.test(c1)) { toast('Kode baru harus 6 angka.', true); return; }
      if (c1 !== c2) { toast('Kode baru dan ulangannya tidak sama.', true); return; }
      const j = await api('me', { op: 'code', current: cur, code: c1 });
      if (!j.ok) { toast({ current: 'Kode sekarang salah.', weak: 'Kode terlalu mudah ditebak. Pilih yang lain.', 'code-used': 'Kode itu sudah dipakai orang lain. Pilih yang lain.', wait: 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.' }[j.error] || 'Gagal mengganti kode.', true); return; }
      f.elements.current.value = f.elements.code.value = f.elements.code2.value = '';
      toast('Kode baru aktif. Pakai kode ini saat masuk berikutnya.');
    }
    else if (act === 'acct-feed') {
      const j = await api('me', { op: 'feed' });
      if (!j.ok) { toast('Gagal membuat tautan.', true); return; }
      $('#dlg').close(); accountDialog('feed');
    }
    else if (act === 'acct-copy') { const i = $('#dlg input.feed'); i.select(); try { await navigator.clipboard.writeText(i.value); toast('Tautan disalin'); } catch (er) { document.execCommand('copy'); } }
  });

  // ----- header: icons with names; only the icons once the page is scrolled down -----
  let compact = false;
  const setCompact = () => {
    const c = scrollY > 160 || (compact && scrollY > 90);
    if (c === compact) return;
    compact = c;
    $('.top').classList.toggle('compact', c);
    const t0 = performance.now();
    const follow = () => { moveThumb(); if (performance.now() - t0 < 520) requestAnimationFrame(follow); };
    requestAnimationFrame(follow);
  };
  addEventListener('scroll', setCompact, { passive: true });

  // ----- PDF report: its own clean page in a hidden frame, so nothing from the app's layout can leak in -----
  // PDF report: the data is gathered here, report.js draws a real A4 PDF and downloads it (no print dialog)
  let reportBusy = false;
  async function printReport() {
    if (reportBusy) return;
    reportBusy = true;
    const btn = $('[data-act="pdf"]'); btn?.classList.add('busy'); if (btn) btn.disabled = true;
    try {
      if (!window.IEEFReport) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/assets/report.js?v=13'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
      const r = S.route;
      const keys = r.name === 'layer' ? [r.layer] : Object.keys(LAYER);
      const all = items().filter((i) => !i.archived);
      const KC = { idle: ['#46525e', '#eceae3'], go: ['#24477e', '#e3ecf8'], wait: ['#8a5a00', '#fbefd2'], done: ['#1f7a4d', '#e2f2e8'], bad: ['#a3261f', '#fbe3e0'] };
      const CL = { project: '#2d4aa0', hibah: '#189080', proposal: '#b4602a' };
      const layers = keys.map((k) => {
        const list = all.filter((i) => i.layer === k).sort((a, b) => (isClosed(a) - isClosed(b)) || byDue(a, b));
        const act = list.filter((i) => !isClosed(i));
        const next = act.filter((i) => i.due).sort((a, b) => a.due.localeCompare(b.due))[0];
        return { key: k, name: LAYER[k].name, total: list.length, active: act.length,
          avg: act.length ? Math.round(act.reduce((s, i) => s + progressOf(i), 0) / act.length) : 0,
          late: act.filter((i) => i.due && days(i.due) < 0).length, next: next ? fmtDate(next.due) : '',
          items: list.map((i) => { const dt = dueText(i.due, isClosed(i)); return { title: i.title, sub: [i.partner, i.value != null ? rupiah(i.value) : ''].filter(Boolean).join(' · '),
            pics: (i.pics || []).join(', '), leader: i.leader || '', status: i.status, kind: KC[STATUS_KIND[i.status] || 'idle'], progress: progressOf(i), closed: isClosed(i),
            due: i.due ? fmtDate(i.due) : '', dueTxt: dt.txt || '', dueCls: dt.cls || '' }; }) };
      });
      const deadlines = [];
      for (const i of all) {
        if (isClosed(i) || !keys.includes(i.layer)) continue;
        if (i.due && days(i.due) <= 30) deadlines.push({ due: i.due, layer: i.layer, title: i.title, sub: `${LAYER[i.layer].name} · ${fmtDate(i.due)}${i.leader ? ' · TL ' + i.leader : ''}` });
        for (const t of Object.values(i.tasks || {})) if (!t.done && t.due && days(t.due) <= 30) deadlines.push({ due: t.due, layer: i.layer, title: t.title, sub: `Tahapan di ${i.title} · ${fmtDate(t.due)}${t.pic ? ' · PIC ' + t.pic : ''}` });
      }
      deadlines.sort((a, b) => a.due.localeCompare(b.due));
      for (const d of deadlines) { const n = days(d.due); d.label = n < 0 ? `lewat ${-n} hari` : n === 0 ? 'hari ini' : `${n} hari lagi`; d.cls = n < 0 ? 'late' : n <= 7 ? 'soon' : 'plain'; }
      const agenda = upcoming(14).map((e) => ({ day: new Date(e.day + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' }),
        title: e.title, sub: [evTime(e) + (e.all_day ? '' : ' WIB'), e.place, whoOf(e) ? whoOf(e).join(', ') : 'Untuk semua'].filter(Boolean).join(' · ') }));
      const now = new Date();
      const scope = r.name === 'layer' ? LAYER[r.layer].name : 'Project, Hibah, dan Proposal';
      const icons = {};
      for (const k of Object.keys(LAYER)) icons[k] = { paths: LIP[k], color: CL[k] };
      icons.clock = { paths: '<circle cx="12" cy="12.5" r="8"/><path d="M12 8v4.8l3 1.8M9.5 2.8h5"/>', color: '#a35215' };
      icons.cal = { paths: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>', color: '#0f7466' };
      await window.IEEFReport.download({
        scope, layers, deadlines, agenda, icons, who: S.me?.name || '',
        title: `Laporan Progres IEEF · ${scope}`,
        stamp: now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB',
        filename: `Laporan Progres IEEF ${r.name === 'layer' ? LAYER[r.layer].name + ' ' : ''}${isoOf(Date.now())}.pdf`,
      });
      toast('PDF diunduh');
    } catch (e) {
      console.error(e); toast('PDF gagal dibuat. Coba lagi.', true);
    } finally { reportBusy = false; btn?.classList.remove('busy'); if (btn) btn.disabled = false; }
  }

  // ----- @mention picker: typing @ in a post or reply lists the members (photo, name), arrows and Enter to pick -----
  const MN = { el: null, box: null, list: [], i: 0, start: 0 };
  const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const mentionable = (el) => el && (el.matches('textarea[data-key="post-in"]') || el.matches('form[data-form="reply"] input'));
  const mnClose = () => { MN.box?.remove(); MN.box = null; MN.el = null; MN.list = []; };
  const mnPaint = () => {
    if (!MN.box) return;
    MN.box.innerHTML = MN.list.map((m, k) => `<button type="button" role="option" class="mn-o${k === MN.i ? ' on' : ''}" aria-selected="${k === MN.i}" data-k="${k}">${av(m.name)}<span><b>${esc(m.name)}</b>${m.title ? `<small>${esc(m.title)}</small>` : ''}</span></button>`).join('');
    MN.box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const mnPlace = () => {
    if (!MN.box || !MN.el) return;
    const r = MN.el.getBoundingClientRect();
    const below = innerHeight - r.bottom > 240;
    MN.box.style.left = Math.max(8, Math.min(r.left, innerWidth - 300)) + 'px';
    MN.box.style.top = below ? r.bottom + 6 + 'px' : '';
    MN.box.style.bottom = below ? '' : innerHeight - r.top + 6 + 'px';
  };
  const mnCheck = (el) => {
    const pos = el.selectionStart, before = el.value.slice(0, pos);
    const m = before.match(/(^|\s)@([^\s@]{0,30})$/u);
    if (!m) return mnClose();
    const q = fold(m[2]);
    const list = S.members.filter((x) => x.id !== S.me?.id || q).filter((x) => !q || fold(x.name).includes(q) || x.name.toLowerCase().split(/\s+/).some((w) => fold(w).startsWith(q)))
      .sort((a, b) => (fold(a.name).startsWith(q) ? 0 : 1) - (fold(b.name).startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name)).slice(0, 8);
    if (!list.length) return mnClose();
    if (MN.el !== el || !MN.box) { mnClose(); MN.el = el; MN.box = document.createElement('div'); MN.box.className = 'mention'; MN.box.setAttribute('role', 'listbox'); MN.box.setAttribute('aria-label', 'Sebut anggota'); document.body.appendChild(MN.box);
      MN.box.addEventListener('mousedown', (e) => { e.preventDefault(); const b = e.target.closest('[data-k]'); if (b) mnPick(+b.dataset.k); }); }
    MN.list = list; MN.i = Math.min(MN.i, list.length - 1); MN.start = pos - m[2].length - 1;
    mnPaint(); mnPlace();
  };
  const mnPick = (k) => {
    const el = MN.el, m = MN.list[k];
    if (!el || !m) return mnClose();
    const pos = el.selectionStart, ins = '@' + m.name + ' ';
    el.value = el.value.slice(0, MN.start) + ins + el.value.slice(pos);
    const c = MN.start + ins.length; el.setSelectionRange(c, c); el.focus();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    mnClose();
  };
  document.addEventListener('input', (e) => { if (mentionable(e.target)) { if (!MN.box) MN.i = 0; mnCheck(e.target); } }, true);
  document.addEventListener('keydown', (e) => {
    if (!MN.box || e.target !== MN.el) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); MN.i = (MN.i + (e.key === 'ArrowDown' ? 1 : -1) + MN.list.length) % MN.list.length; mnPaint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); mnPick(MN.i); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mnClose(); }
  }, true);
  document.addEventListener('focusout', (e) => { if (e.target === MN.el) setTimeout(() => { if (document.activeElement !== MN.el) mnClose(); }, 120); }, true);
  document.addEventListener('click', (e) => { if (MN.el && mentionable(e.target) && e.target === MN.el) mnCheck(MN.el); }, true);
  addEventListener('scroll', mnPlace, { passive: true }); addEventListener('resize', mnPlace);


  // ----- people picker: team leader and PIC fields list the members (photo, name, title); typing filters, a name outside the team still works -----
  const PK = { el: null, box: null, list: [], i: 0 };
  const pkClose = () => { PK.box?.remove(); PK.box = null; PK.el = null; PK.list = []; };
  const pkPaint = () => {
    if (!PK.box) return;
    PK.box.innerHTML = PK.list.map((m, k) => `<button type="button" role="option" class="mn-o${k === PK.i ? ' on' : ''}" aria-selected="${k === PK.i}" data-k="${k}">${av(m.name)}<span><b>${esc(m.name)}</b>${m.title ? `<small>${esc(m.title)}</small>` : ''}</span></button>`).join('');
    PK.box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const pkPlace = () => {
    if (!PK.box || !PK.el) return;
    const r = PK.el.getBoundingClientRect(), below = innerHeight - r.bottom > 250;
    PK.box.style.left = Math.max(8, Math.min(r.left, innerWidth - 300)) + 'px';
    PK.box.style.width = Math.max(240, Math.min(r.width, 340)) + 'px';
    PK.box.style.top = below ? r.bottom + 6 + 'px' : ''; PK.box.style.bottom = below ? '' : innerHeight - r.top + 6 + 'px';
  };
  const pkOpen = (el, all) => {
    if (el.readOnly || el.disabled) return;
    const q = all ? '' : fold(el.value);
    const taken = el.dataset.act === 'pic-add' ? (S.items.get(S.route.id)?.pics || []) : [];
    const list = S.members.filter((x) => !taken.includes(x.name)).filter((x) => !q || fold(x.name).includes(q))
      .sort((a, b) => (fold(a.name).startsWith(q) ? 0 : 1) - (fold(b.name).startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name)).slice(0, 8);
    if (!list.length || (!all && list.length === 1 && list[0].name === el.value)) return pkClose();
    if (PK.el !== el || !PK.box) { pkClose(); PK.el = el; PK.i = 0; PK.box = document.createElement('div'); PK.box.className = 'mention mpick'; PK.box.setAttribute('role', 'listbox'); document.body.appendChild(PK.box);
      PK.box.addEventListener('mousedown', (e) => { e.preventDefault(); const b = e.target.closest('[data-k]'); if (b) pkPick(+b.dataset.k); }); }
    if (all) PK.i = Math.max(0, list.findIndex((m) => m.name === el.value));
    PK.list = list; PK.i = Math.min(PK.i, list.length - 1); pkPaint(); pkPlace();
  };
  const pkPick = (k) => {
    const el = PK.el, m = PK.list[k];
    if (!el || !m) return pkClose();
    el.value = m.name; pkClose();
    if (el.dataset.act === 'pic-add') el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    else if (el.dataset.field || el.dataset.tfield) el.blur();
  };
  document.addEventListener('focusin', (e) => { if (e.target.matches?.('input[data-pick]')) pkOpen(e.target, true); }, true);
  document.addEventListener('input', (e) => { if (e.target.matches?.('input[data-pick]')) { PK.i = 0; pkOpen(e.target); } }, true);
  document.addEventListener('keydown', (e) => {
    if (!PK.box || e.target !== PK.el) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); PK.i = (PK.i + (e.key === 'ArrowDown' ? 1 : -1) + PK.list.length) % PK.list.length; pkPaint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { if (e.key === 'Tab' && !PK.el.value) return pkClose(); e.preventDefault(); e.stopPropagation(); pkPick(PK.i); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pkClose(); }
  }, true);
  document.addEventListener('focusout', (e) => { if (e.target === PK.el) setTimeout(() => { if (document.activeElement !== PK.el) pkClose(); }, 120); }, true);
  addEventListener('scroll', pkPlace, { passive: true }); addEventListener('resize', pkPlace);

  S.route = parse();
  sync(true);
})();
