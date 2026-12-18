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
  const ROLE = { owner: 'Pemilik', admin: 'Admin', editor: 'Editor', viewer: 'Pemantau' };
  const RANK = { viewer: 0, editor: 1, admin: 2, owner: 3 };
  const FIELD_LABEL = { title: 'Judul', status: 'Status', leader: 'Team leader', pics: 'PIC', partner: 'Mitra / pemberi dana', scheme: 'Skema',
    value: 'Nilai', start: 'Mulai', due: 'Tenggat', summary: 'Ringkasan', link: 'Tautan dokumen', progress: 'Progres', priority: 'Prioritas' };
  const AV_COLORS = ['#2d4aa0', '#189080', '#b4602a', '#6a4fa0', '#a0446a', '#3d7a2f', '#0d6c8f', '#8a6a1a'];

  const S = {
    version: 0, items: new Map(), log: [], members: [], presence: [], me: null, layers: null,
    route: { name: 'overview' }, filters: { q: '', status: '', person: '', archived: false }, history: null,
    active: true, timer: null, online: true, ready: false,
  };

  // ---------- helpers ----------
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const colorOf = (n) => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; };
  const av = (n, live) => `<span class="av${live ? ' live' : ''}" style="background:${colorOf(n)}" title="${esc(n)}">${esc(initials(n))}</span>`;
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
  const progBar = (p, c) => `<div class="prog" style="--c:${c}"><div class="bar"><i style="width:${p}%"></i></div><b>${p}%</b></div>`;
  const items = () => [...S.items.values()];
  const watchersOf = (id) => S.presence.filter((p) => p.view === 'item:' + id);
  const editorOf = (key) => S.presence.find((p) => p.editing === key);

  let toastT;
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
    const view = S.route.name === 'item' ? 'item:' + S.route.id : S.route.name;
    const ed = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key || null : null;
    try {
      const j = await api('sync', { since: S.version, view, editing: ed, active: S.active, members: S.route.name === 'tim' });
      S.active = false;
      if (!j.ok) throw new Error('sync');
      if (!S.online) { S.online = true; $('.offline')?.remove(); }
      let changed = false;
      if (j.full) { S.items.clear(); S.log = []; }
      for (const it of j.items) { absorb(it); changed = true; }
      if (j.log.length) { S.log = [...j.log, ...S.log].filter((l, i, a) => a.findIndex((x) => x.id === l.id) === i).sort((a, b) => b.id - a.id).slice(0, 300); changed = true; }
      if (j.members) { S.members = j.members; changed = true; }
      if (j.layers) S.layers = j.layers;
      const pres = JSON.stringify(j.presence.map((p) => [p.id, p.view, p.editing]));
      if (pres !== S._pres) { S._pres = pres; changed = true; }
      S.presence = j.presence;
      S.me = j.me;
      S.version = j.version;
      if (S.route.name === 'item' && S.history && j.log.some((l) => l.item_id === S.route.id)) S.history = null;
      if (!S.ready) { S.ready = true; changed = true; }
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
    try {
      const j = await api('op', body);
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
    } catch (e) { if (e.message !== 'locked') toast('Gagal menyimpan. Periksa koneksi.', true); return { ok: false }; }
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
    return { name: 'overview' };
  };
  addEventListener('hashchange', () => {
    const prev = S.route;
    S.route = parse();
    if (S.route.name !== prev.name || S.route.layer !== prev.layer) S.filters = { q: '', status: '', person: '', archived: false };
    S.history = null; S.team = null;
    render(); window.scrollTo(0, 0); main.focus({ preventScroll: true });
    sync(true);
  });

  // ---------- render ----------
  // Rebuilding the view keeps whatever the person is typing: the focused field keeps its draft and cursor.
  const render = () => {
    if (!S.ready) return;
    const a = document.activeElement;
    const keep = a && main.contains(a) && a.dataset.key ? { key: a.dataset.key, value: a.value, s: a.selectionStart, e: a.selectionEnd, tag: a.tagName } : null;
    const drafts = $$('[data-draft]', main).map((el) => [el.dataset.draft, el.value]);
    header();
    const r = S.route;
    const fresh = S.drawn !== routeKey();
    S.drawn = routeKey();
    main.className = 'main enter' + (fresh ? '' : ' no-anim');
    document.body.classList.toggle('compact', r.name === 'item' || r.name === 'tim');
    // Replacing the focused field fires blur/focus in some browsers: those are not the person's actions,
    // so the save-on-leave and the remembered starting value ignore them while this runs.
    S.rendering = true;
    try {
      if (r.name === 'layer') main.innerHTML = viewLayer(r.layer);
      else if (r.name === 'item') main.innerHTML = viewItem(r.id);
      else if (r.name === 'tim') main.innerHTML = viewTeam();
      else main.innerHTML = viewOverview();
    [...main.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
    for (const [k, v] of drafts) { const el = $(`[data-draft="${k}"]`, main); if (el) el.value = v; }
    if (keep) {
      const el = $(`[data-key="${CSS.escape(keep.key)}"]`, main);
      if (el) {
        if (el.type !== 'checkbox' && el.tagName !== 'SELECT') el.value = keep.value;
        el.focus({ preventScroll: true });
        try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch (e) {}
      }
    }
    } finally { S.rendering = false; }
    $$('textarea.title-in', main).forEach(fit);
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
    const seen = new Map(S.presence.map((p) => [p.id, p]));
    $('#here').innerHTML = [...seen.values()].slice(0, 6).map((p) => av(p.name, true)).join('');
    $('#here').title = seen.size ? 'Sedang membuka: ' + [...seen.values()].map((p) => p.name).join(', ') : '';
    if (S.me) $('#me').innerHTML = `${av(S.me.name)}<span>${esc(S.me.name)} <small>· ${esc(ROLE[S.me.role])}</small></span>`;
  };

  // view header: the dusk painting in a rounded card, text on navy glass (as the research door on ieef.or.id)
  const hero = (title, sub, act) => `<section class="hero"><div class="hero-tx"><p class="eyebrow">Dashboard Progres IEEF</p><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${act ? `<div class="hero-act">${act}</div>` : ''}</section>`;
  const arrow = '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>';

  // ----- overview -----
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
      return `<a class="card tile" href="#/${k}" style="--c:${L.c}">
        <div class="row1"><h3><i class="dot ${k}"></i>${L.name}</h3><span class="more">Lihat semua ${arrow}</span></div>
        <div class="big"><b>${act.length}</b><span>aktif dari ${list.length}</span></div>
        <div class="stat"><span><b>${act.length ? avg + '%' : '—'}</b>rata-rata progres</span><span><b>${next ? esc(fmtDate(next.due)) : '—'}</b>tenggat terdekat</span></div>
        ${list.length ? `<div class="mix" role="img" aria-label="${order.map((s) => `${s} ${byStatus[s]}`).join(', ')}">${order.map((s) => `<i style="flex:${byStatus[s]};background:${MIX_COLOR[STATUS_KIND[s] || 'idle']}" title="${esc(s)}: ${byStatus[s]}"></i>`).join('')}</div>
        <div class="mixlegend">${order.map((s) => `<span><i style="background:${MIX_COLOR[STATUS_KIND[s] || 'idle']}"></i>${esc(s)} ${byStatus[s]}</span>`).join('')}</div>` : '<p class="empty" style="margin-top:10px">Belum ada data.</p>'}
      </a>`;
    }).join('');

    // deadlines: items and their open stages, next 30 days and overdue
    const dl = [];
    for (const i of open) {
      if (i.due && days(i.due) <= 30) dl.push({ due: i.due, id: i.id, title: i.title, layer: i.layer, sub: [i.leader && 'TL: ' + i.leader].filter(Boolean).join('') });
      for (const t of Object.values(i.tasks || {})) if (!t.done && t.due && days(t.due) <= 30) dl.push({ due: t.due, id: i.id, title: t.title, layer: i.layer, sub: `Tahapan di ${i.title}${t.pic ? ' · PIC ' + t.pic : ''}` });
    }
    dl.sort((a, b) => a.due.localeCompare(b.due));
    const dlHtml = dl.length ? `<ul class="due-list">${dl.slice(0, 8).map((x) => {
      const d = days(x.due);
      const cls = d < 0 ? 'late' : d <= 7 ? 'soon' : '';
      return `<li><span class="when ${cls}">${d < 0 ? `lewat ${-d} h` : d === 0 ? 'hari ini' : `${d} hari`}</span>
        <div class="what"><a href="#/item/${x.id}"><i class="dot ${x.layer}"></i> ${esc(x.title)}</a><small>${esc(fmtDate(x.due))}${x.sub ? ' · ' + esc(x.sub) : ''}</small></div></li>`;
    }).join('')}</ul>` : '<p class="empty">Tidak ada tenggat dalam 30 hari ke depan.</p>';

    const feed = S.log.slice(0, 10);
    const feedHtml = feed.length ? `<ul class="feed">${feed.map(logLine).join('')}</ul>` : '<p class="empty">Belum ada aktivitas.</p>';

    return `${hero(`${greet}, <em>${esc(S.me?.name || '')}</em>.`,
      `${open.length} pekerjaan berjalan${late ? ` · <span class="late-n">${late} lewat tenggat</span>` : ''}${S.presence.length ? ` · ${S.presence.length} orang lain sedang membuka dashboard` : ''}`,
      canEdit() ? `<button class="btn warm" data-act="new">+ Tambah pekerjaan</button>` : '')}
      <div class="grid3">${tiles}</div>
      <div class="grid2">
        <section class="card"><div class="card-h"><h2>Tenggat terdekat</h2><span class="muted" style="font-size:12.5px">30 hari ke depan</span></div><div class="card-b">${dlHtml}</div></section>
        <section class="card"><div class="card-h"><h2>Aktivitas terbaru</h2></div><div class="card-b">${feedHtml}</div></section>
      </div>
      <section class="card" style="margin-top:16px"><div class="card-h"><h2>Semua pekerjaan berjalan</h2></div><div class="card-b tscroll">${table(open.sort(byDue), true)}</div></section>`;
  };
  const logLine = (l) => `<li>${av(l.who)}<div><b>${esc(l.who)}</b> ${esc(l.text)}${l.action === 'delete' ? ` <b>${esc(l.item_title)}</b>` : ` di <a href="#/item/${esc(l.item_id)}"><i class="dot ${esc(l.layer)}"></i> ${esc(l.item_title)}</a>`}<div class="t">${esc(ago(l.at))}</div></div></li>`;
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title);

  const table = (list, showLayer) => {
    if (!list.length) return '<p class="empty">Belum ada pekerjaan di sini.</p>';
    return `<table class="list"><thead><tr><th>Pekerjaan</th><th>Team leader</th><th>PIC</th><th>Status</th><th>Progres</th><th>Tenggat</th></tr></thead><tbody>
      ${list.map((i) => {
        const L = LAYER[i.layer];
        const dt = dueText(i.due, isClosed(i));
        const w = watchersOf(i.id);
        return `<tr data-go="${i.id}">
          <td><a class="ttl" href="#/item/${i.id}">${showLayer ? `<i class="dot ${i.layer}" title="${L.name}"></i>` : ''}${esc(i.title)}${i.archived ? ' <span class="archived-tag">Arsip</span>' : ''}</a>
            <div class="sub">${esc([i.partner, i.value != null ? rupiah(i.value) : ''].filter(Boolean).join(' · '))}${w.length ? ` <span class="live-tag">${esc(w.map((p) => p.name).join(', '))}</span>` : ''}</div></td>
          <td data-l="Team leader" class="lead">${esc(i.leader || '—')}</td>
          <td data-l="PIC"><div class="people">${(i.pics || []).map((p) => `<span>${esc(p)}</span>`).join('') || '<span class="muted" style="background:none">—</span>'}</div></td>
          <td data-l="Status">${pill(i.status)}</td>
          <td data-l="Progres">${progBar(progressOf(i), L.c)}</td>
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
    return `${hero(L.name, 'Klik baris untuk melihat detail dan progresnya.', canEdit() ? `<button class="btn warm" data-act="new" data-layer="${k}">+ Tambah ${L.one}</button>` : '')}
      <section class="card">
        <div class="toolbar">
          <label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" placeholder="Cari judul, mitra, orang…" value="${esc(f.q)}" data-filter="q" data-key="filter-q" aria-label="Cari"></label>
          <select class="sel" data-filter="status" aria-label="Status"><option value="">Semua status</option><option value="_open"${f.status === '_open' ? ' selected' : ''}>Masih berjalan</option>
            ${statuses.map((s) => `<option${f.status === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <select class="sel" data-filter="person" aria-label="Orang"><option value="">Semua orang</option>${people.map((p) => `<option${f.person === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>
          <label class="switch"><input type="checkbox" role="switch" data-filter="archived"${f.archived ? ' checked' : ''}><span class="sw" aria-hidden="true"></span>Tampilkan arsip</label>
          <span class="count">${list.length} ${L.one}</span>
        </div>
        <div class="card-b tscroll">${table(list, false)}</div></section>`;
  };

  // ----- item detail -----
  const stampOf = (it, field) => (it.f && it.f[field] ? `<span class="stamp">${esc(it.f[field].by)}, ${esc(ago(it.f[field].at))}</span>` : '');
  const busy = (it, field) => { const p = editorOf(`${it.id}.${field}`); return p ? `<span class="editing-by">${esc(p.name)} sedang mengedit</span>` : ''; };
  const lbl = (it, field, forId) => `<label${forId ? ` for="${forId}"` : ''}>${FIELD_LABEL[field]} ${busy(it, field)} ${stampOf(it, field)}</label>`;
  const peopleList = () => `<datalist id="people">${S.members.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>`;

  const viewItem = (id) => {
    const it = S.items.get(id);
    if (!it) return `<div class="crumb"><a href="#/">Ringkasan</a></div><section class="card"><div class="card-b"><p class="empty">Pekerjaan ini tidak ditemukan atau sudah dihapus.</p></div></section>`;
    const L = LAYER[it.layer];
    const ro = canEdit() ? '' : ' disabled';
    const tasks = Object.entries(it.tasks || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const p = progressOf(it);
    const k = (f) => `${it.id}.${f}`;
    const input = (f, type = 'text', extra = '') => `<input class="inp" id="f-${f}" type="${type}" data-key="${k(f)}" data-field="${f}" value="${esc(it[f] ?? '')}"${extra}${ro}>`;
    const watchers = watchersOf(it.id);
    return `${peopleList()}<div class="crumb"><a href="#/">Ringkasan</a> / <a href="#/${it.layer}">${L.name}</a></div>
    <div class="detail">
      <div>
        <section class="card dhead" style="--c:${L.c}">
          <span class="layer"><i class="dot ${it.layer}"></i>${L.name}${it.archived ? ' · <span class="archived-tag">Arsip</span>' : ''}</span>
          <textarea class="title-in" rows="1" data-key="${k('title')}" data-field="title" aria-label="Judul"${ro}>${esc(it.title)}</textarea>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:12.5px">${busy(it, 'title')}${stampOf(it, 'title')}</div>
          <div class="bigprog"><b>${p}%</b><div style="flex:1"><div class="bar"><i style="width:${p}%"></i></div>
            <div class="how">${tasks.length ? `${tasks.filter(([, t]) => t.done).length} dari ${tasks.length} tahapan selesai` : 'Progres diisi manual. Tambahkan tahapan agar terhitung otomatis.'}</div></div></div>
          ${!tasks.length ? `<div class="manual"><span>Atur progres</span><input type="range" min="0" max="100" step="5" value="${it.progress || 0}" data-key="${k('progress')}" data-field="progress" aria-label="Progres"${ro}> ${busy(it, 'progress')}</div>` : ''}
        </section>

        <section class="card" style="margin-top:16px"><div class="card-h"><h2>Detail</h2></div><div class="card-b fields">
          <div class="fld">${lbl(it, 'status', 'f-status')}<select class="sel" id="f-status" data-key="${k('status')}" data-field="status"${ro}>${(S.layers?.[it.layer] || []).map((s) => `<option${s === it.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
          <div class="fld">${lbl(it, 'priority', 'f-priority')}<select class="sel" id="f-priority" data-key="${k('priority')}" data-field="priority"${ro}>${['', 'Tinggi', 'Sedang', 'Rendah'].map((s) => `<option value="${s}"${s === (it.priority || '') ? ' selected' : ''}>${s || '—'}</option>`).join('')}</select></div>
          <div class="fld">${lbl(it, 'leader', 'f-leader')}${input('leader', 'text', ' list="people" placeholder="Nama team leader"')}</div>
          <div class="fld">${lbl(it, 'pics')}<div class="chips">${(it.pics || []).map((n) => `<span class="chip">${esc(n)}${canEdit() ? `<button type="button" data-act="pic-del" data-name="${esc(n)}" aria-label="Hapus ${esc(n)}">×</button>` : ''}</span>`).join('')}
            ${canEdit() ? `<input list="people" placeholder="Tambah PIC, tekan Enter" data-act="pic-add" data-draft="pic-${it.id}" aria-label="Tambah PIC">` : ''}</div></div>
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
            return `<li class="${t.done ? 'done' : ''}" data-task="${tid}">
              <input type="checkbox" data-key="${tk('done')}" data-tfield="done"${t.done ? ' checked' : ''} aria-label="Selesai"${ro}>
              <input class="inp t-title" data-key="${tk('title')}" data-tfield="title" value="${esc(t.title)}" aria-label="Nama tahapan"${tb('title')}${ro}>
              <input class="inp t-pic" list="people" data-key="${tk('pic')}" data-tfield="pic" value="${esc(t.pic || '')}" placeholder="PIC" aria-label="PIC tahapan"${ro}>
              <input class="inp t-due" type="date" data-key="${tk('due')}" data-tfield="due" value="${esc(t.due || '')}" aria-label="Tenggat tahapan"${ro}>
              ${canEdit() ? `<button class="x" type="button" data-act="task-del" aria-label="Hapus tahapan">×</button>` : '<span></span>'}
              <div class="meta">${who ? `<span class="editing-by">${esc(who.name)} sedang mengedit</span> ` : ''}${t.done && t.f?.done ? `Diselesaikan ${esc(t.f.done.by)}, ${esc(ago(t.f.done.at))}` : ''}${dt.txt && !t.done ? `<span style="color:${dt.cls === 'late' ? 'var(--bad)' : dt.cls === 'soon' ? 'var(--warn)' : 'inherit'}">${esc(dt.txt)}</span>` : ''}</div>
            </li>`;
          }).join('')}</ul>` : '<p class="empty">Belum ada tahapan. Contoh: Penyusunan TOR, Pengumpulan data, Laporan akhir.</p>'}
          ${canEdit() ? `<form class="addtask" data-form="task"><input class="inp" name="title" placeholder="Tahapan baru" required data-draft="nt-${it.id}"><input class="inp" name="pic" list="people" placeholder="PIC" data-draft="np-${it.id}"><input class="inp" name="due" type="date" aria-label="Tenggat"><button class="btn">Tambah</button></form>` : ''}
        </div></section>

        <section class="card" style="margin-top:16px"><div class="card-h"><h2>Catatan progres</h2></div><div class="card-b">
          ${canEdit() ? `<form data-form="note" style="display:grid;gap:8px"><div class="fld"><textarea name="text" placeholder="Apa yang sudah dikerjakan, kendala, langkah berikutnya…" style="min-height:80px" data-draft="note-${it.id}" required></textarea></div><div><button class="btn primary">Kirim catatan</button></div></form>` : ''}
          ${Object.keys(it.notes || {}).length ? `<ul class="notes">${Object.entries(it.notes).sort((a, b) => b[1].at.localeCompare(a[1].at)).map(([nid, n]) =>
            `<li data-note="${nid}"><div class="h">${av(n.by)}<b>${esc(n.by)}</b> · ${esc(ago(n.at))}${(n.by_id === S.me?.id || isAdmin()) ? `<button class="btn ghost sm" data-act="note-del">Hapus</button>` : ''}</div><p>${esc(n.text)}</p></li>`).join('')}</ul>` : '<p class="empty">Belum ada catatan.</p>'}
        </div></section>
      </div>

      <aside class="side">
        <section class="card"><div class="card-h"><h2>Sedang membuka</h2></div><div class="card-b watchers">
          <div>${av(S.me.name, true)}<span>${esc(S.me.name)} <small>Anda</small></span></div>
          ${watchers.map((w) => `<div>${av(w.name, true)}<span>${esc(w.name)}<small>${w.editing && w.editing.startsWith(it.id + '.') ? 'sedang mengedit ' + esc(fieldName(w.editing.slice(it.id.length + 1))) : 'melihat'}</small></span></div>`).join('')}
        </div></section>
        <section class="card"><div class="card-h"><h2>Riwayat</h2></div><div class="card-b">${S.history ? (S.history.length ? `<ul class="feed">${S.history.slice(0, 40).map((l) => `<li>${av(l.who)}<div><b>${esc(l.who)}</b> ${esc(l.text)}<div class="t">${esc(ago(l.at))}</div></div></li>`).join('')}</ul>` : '<p class="empty">Belum ada riwayat.</p>') : '<p class="empty">Memuat…</p>'}</div></section>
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
        <td><div style="display:flex;align-items:center;gap:10px">${av(m.name, live.has(m.id) || m.id === S.me.id)}<div><b>${esc(m.name)}</b>${m.title ? `<div class="muted" style="font-size:12.5px">${esc(m.title)}</div>` : ''}</div></div></td>
        <td><span class="role ${m.role}">${ROLE[m.role]}</span>${m.disabled ? ' <span class="ev bad">Dicabut</span>' : ''}</td>
        <td class="muted" style="font-size:13px">${m.id === S.me.id || live.has(m.id) ? '<span class="live-tag">Online</span>' : m.last_seen ? esc(ago(m.last_seen)) : 'Belum pernah masuk'}</td>
        <td>${isAdmin() && (m.role !== 'owner' || S.me.role === 'owner') ? `<div class="acts">
          <button class="btn sm" data-act="m-code">Ganti kode</button>
          <button class="btn sm" data-act="m-edit">Ubah</button>
          ${m.role !== 'owner' ? (m.disabled ? '<button class="btn sm" data-act="m-restore">Pulihkan</button>' : `<button class="btn sm" data-act="m-signout">Keluarkan</button><button class="btn sm danger" data-act="m-revoke">Cabut akses</button>`) : ''}
        </div>` : ''}</td></tr>`).join('') : '';
    const acc = T?.access;
    return `${hero('Tim &amp; <em>Akses</em>', 'Setiap orang punya kode 6 digit sendiri. Kode tidak pernah disimpan atau ditampilkan; hanya sidik acaknya.', isAdmin() ? '<button class="btn warm" data-act="m-add">+ Tambah anggota</button>' : '')}
      <section class="card"><div class="card-b tscroll">${mem ? `<table class="members"><thead><tr><th>Nama</th><th>Peran</th><th>Terakhir aktif</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty">Memuat…</p>'}
        <p class="muted" style="font-size:12.5px;margin:14px 0 0"><b>Pemilik</b> dan <b>Admin</b>: kelola anggota, hapus pekerjaan, lihat log akses. <b>Editor</b>: tambah dan ubah pekerjaan. <b>Pemantau</b>: hanya melihat.</p></div></section>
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
      if (btn) btn.disabled = true;
      const ok = await onSubmit(Object.fromEntries(new FormData(f)), f);
      if (btn) btn.disabled = false;
      if (ok) d.close();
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
  const ERR = { code: 'Kode harus 6 angka.', weak: 'Kode terlalu mudah ditebak (angka sama atau berurutan).', 'code-used': 'Kode ini sudah dipakai orang lain. Pilih kode lain.', 'name-used': 'Nama ini sudah ada.', name: 'Nama wajib diisi.', owner: 'Hanya pemilik yang bisa melakukan ini.', admin: 'Hanya admin yang bisa melakukan ini.' };
  const memberOp = async (body) => {
    const j = await api('members', body);
    if (!j.ok) { toast(ERR[j.error] || 'Gagal menyimpan.', true); return false; }
    S.team.members = j.members; render(); sync(true); return true;
  };
  const codeField = (label) => `<label class="fld"><span class="lbl">${label}</span><div class="codebox"><input class="inp" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" required autocomplete="off" value="${randomCode()}"><button type="button" class="btn" data-act="regen">Acak</button></div>
    <span class="muted" style="font-size:12.5px">Berikan kode ini langsung ke orangnya (jangan di grup). Setelah disimpan, kode tidak bisa dilihat lagi.</span></label>`;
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
      if (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date' || el.type === 'range') commit(el);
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
    const row = e.target.closest('tr[data-go]');
    if (row && !e.target.closest('a,button,input')) { location.hash = '#/item/' + row.dataset.go; return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const it = S.items.get(S.route.id);
    if (act === 'new') newItemDialog(b.dataset.layer || 'project');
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
        <label class="fld"><span class="lbl">Nama</span><input class="inp" name="name" required maxlength="40" placeholder="Nama panggilan"></label>
        <label class="fld"><span class="lbl">Jabatan (opsional)</span><input class="inp" name="title" maxlength="60" placeholder="mis. Peneliti, Direktur Eksekutif"></label>
        ${roleSelect('editor')}${codeField('Kode 6 digit')}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Tambah</button></div></form>`,
      (v) => memberOp({ op: 'add', name: v.name, title: v.title, role: v.role, code: v.code }));
    } else if (act.startsWith('m-')) {
      const id = b.closest('[data-member]').dataset.member;
      const m = (S.team?.members || []).find((x) => x.id === id);
      if (!m) return;
      if (act === 'm-code') form(`<form method="dialog"><h2>Ganti kode ${esc(m.name)}</h2><p>Kode lama langsung tidak berlaku${m.id === S.me.id ? '' : ' dan ' + esc(m.name) + ' keluar dari semua perangkat'}.</p>${codeField('Kode baru')}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Simpan kode</button></div></form>`, (v) => memberOp({ op: 'code', id, code: v.code }));
      else if (act === 'm-edit') form(`<form method="dialog"><h2>Ubah ${esc(m.name)}</h2>
        <label class="fld"><span class="lbl">Nama</span><input class="inp" name="name" required maxlength="40" value="${esc(m.name)}"></label>
        <label class="fld"><span class="lbl">Jabatan</span><input class="inp" name="title" maxlength="60" value="${esc(m.title || '')}"></label>
        ${m.role === 'owner' ? '' : roleSelect(m.role)}
        <div class="acts"><button class="btn ghost" value="cancel" formnovalidate>Batal</button><button class="btn primary">Simpan</button></div></form>`, (v) => memberOp({ op: 'edit', id, name: v.name, title: v.title, role: v.role }));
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
      <button data-m="team">Tim &amp; Akses</button><button data-m="lock">Kunci dashboard</button></div>`);
    $('#me').setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('click', async (e) => {
    const m = e.target.closest('.menu button');
    if (!m) { if (!e.target.closest('.menu')) closeMenu(); return; }
    closeMenu();
    if (m.dataset.m === 'team') location.hash = '#/tim';
    if (m.dataset.m === 'lock') { await fetch('/api/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; }
  });
  addEventListener('beforeunload', () => {
    // nothing is ever lost on close: every edit is saved the moment a field is left
  });

  S.route = parse();
  sync(true);
})();
