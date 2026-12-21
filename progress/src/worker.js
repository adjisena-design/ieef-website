// IEEF Progress: shared progress board for Projects, Hibah (grants) and Proposals.
//
// Who can get in: every person has their own 6-digit code, entered on a keypad. A code is
// never stored, only SHA-256 of "<salt>:<code>". Each sign-in (and each wrong try) is written
// to the access log with the person, time, IP, city and device, so IEEF can see who opened it.
//
// Many people at once: all data lives in one Durable Object (class Board). It handles one
// request at a time, so two saves can never interleave. Every change is a small operation on
// one field, one task or one note, never a whole-page save, so people editing different things
// never touch each other's work. If two people change the very same field, the second save is
// refused with the newer value and who wrote it, and that person decides (keep theirs or mine).
//
// Routes: /api/* -> Board. Any page -> app.html when signed in, otherwise lock.html (keypad).
// /assets/* and the favicons are public (they hold no data).

import { DurableObject } from 'cloudflare:workers';
import { calendarFile, mailInvites, isDay, isTime, isEmail, eventEndDay } from './collab.js';

const IDLE_MIN_DEFAULT = 30; // minutes without activity before the board locks again
const MAX_TRIES = 8; // wrong codes per IP...
const TRY_WINDOW = 15 * 60 * 1000; // ...per 15 minutes
const PRESENCE_TTL = 15000;

export const LAYERS = {
  project: ['Perencanaan', 'Berjalan', 'Review', 'Tertunda', 'Selesai', 'Batal'],
  hibah: ['Persiapan', 'Diajukan', 'Evaluasi', 'Didanai', 'Berjalan', 'Pelaporan', 'Selesai', 'Ditolak'],
  proposal: ['Draft', 'Review internal', 'Diajukan', 'Negosiasi', 'Diterima', 'Ditolak'],
};
const ROLES = ['owner', 'admin', 'editor', 'viewer'];
const RANK = { viewer: 0, editor: 1, admin: 2, owner: 3 };

const enc = new TextEncoder();
const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const cookieOf = (request, name) =>
  (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1);
const COOKIE = 'ieef_s';
const sessionCookie = (tok) => `${COOKIE}=${tok}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`;
const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

const stable = (v) =>
  JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, key) => ((o[key] = x[key]), o), {}) : x));
const same = (a, b) => stable(a ?? null) === stable(b ?? null);
const str = (v, max) => String(v ?? '').replace(/\s+$/g, '').slice(0, max);
const TEAM_URL = 'https://ieef.or.id/team.json';
const slugOf = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 120);
const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDate = (v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v);
const newId = () => Date.now().toString(36) + randomHex(3);

// What each item field accepts. Returns the cleaned value, or undefined when the value is not allowed.
const FIELDS = {
  title: (v) => (line(v, 200) || undefined),
  status: (v, item) => (LAYERS[item.layer].includes(v) ? v : undefined),
  leader: (v) => line(v, 80),
  pics: (v) => (Array.isArray(v) ? [...new Set(v.map((x) => line(x, 80)).filter(Boolean))].slice(0, 15) : undefined),
  partner: (v) => line(v, 160),
  scheme: (v) => line(v, 160),
  value: (v) => (v === '' || v === null ? null : Number.isFinite(+v) && +v >= 0 && +v < 1e15 ? Math.round(+v) : undefined),
  start: (v) => (isDate(v) ? v : undefined),
  due: (v) => (isDate(v) ? v : undefined),
  summary: (v) => str(v, 4000),
  link: (v) => { const s = line(v, 500); return s === '' || /^https?:\/\//i.test(s) ? s : undefined; },
  progress: (v) => (Number.isFinite(+v) ? Math.max(0, Math.min(100, Math.round(+v))) : undefined),
  priority: (v) => (['', 'Tinggi', 'Sedang', 'Rendah'].includes(v) ? v : undefined),
};
const FIELD_NAMES = {
  title: 'judul', status: 'status', leader: 'team leader', pics: 'PIC', partner: 'mitra / pemberi dana', scheme: 'skema',
  value: 'nilai', start: 'tanggal mulai', due: 'tenggat', summary: 'ringkasan', link: 'tautan dokumen', progress: 'progres', priority: 'prioritas',
};
const TASK_FIELDS = {
  title: (v) => (line(v, 200) || undefined),
  done: (v) => !!v,
  pic: (v) => line(v, 80),
  due: (v) => (isDate(v) ? v : undefined),
  order: (v) => (Number.isFinite(+v) ? +v : undefined),
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const showField = (field, v) => {
  if (v === null || v === undefined || v === '') return '—';
  if ((field === 'start' || field === 'due') && isDate(v)) { const [y, m, d] = v.split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; }
  if (field === 'value') return 'Rp ' + Number(v).toLocaleString('id-ID');
  if (field === 'progress') return v + '%';
  return show(v);
};
const show = (v) => {
  if (v === null || v === undefined || v === '') return '—';
  if (Array.isArray(v)) return v.length ? v.join(', ') : '—';
  if (typeof v === 'boolean') return v ? 'selesai' : 'belum';
  const s = String(v);
  return s.length > 80 ? s.slice(0, 77) + '…' : s;
};

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.sql = ctx.storage.sql;
    this.presence = new Map();
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, title TEXT DEFAULT '',
        hash TEXT UNIQUE, disabled INTEGER DEFAULT 0, created_at TEXT, created_by TEXT, last_seen TEXT);
      CREATE TABLE IF NOT EXISTS sessions (tok TEXT PRIMARY KEY, member_id TEXT NOT NULL, created_at INTEGER, last_active INTEGER,
        ip TEXT, place TEXT, ua TEXT);
      CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, member_id TEXT, name TEXT,
        ip TEXT, place TEXT, ua TEXT);
      CREATE TABLE IF NOT EXISTS tries (ip TEXT PRIMARY KEY, n INTEGER, first_at INTEGER);
      CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, layer TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL,
        deleted INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS items_rev ON items(rev);
      CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER, at TEXT, member_id TEXT, who TEXT,
        item_id TEXT, layer TEXT, item_title TEXT, action TEXT, text TEXT);
      CREATE INDEX IF NOT EXISTS log_item ON log(item_id);
    `);
    // link to a person's biodata on ieef.or.id (team slug), for their photo
    try { this.sql.exec("ALTER TABLE members ADD COLUMN person TEXT DEFAULT ''"); } catch {}
    // email for calendar invitations, and the secret token of each person's calendar feed
    try { this.sql.exec("ALTER TABLE members ADD COLUMN email TEXT DEFAULT ''"); } catch {}
    try { this.sql.exec("ALTER TABLE members ADD COLUMN feed TEXT DEFAULT ''"); } catch {}
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, data TEXT NOT NULL, deleted INTEGER DEFAULT 0, day TEXT);
      CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, data TEXT NOT NULL, deleted INTEGER DEFAULT 0, at TEXT);
    `);
    this.codeTries = new Map();
    if (!this.meta('salt')) this.setMeta('salt', randomHex(16));
    if (!this.meta('version')) this.setMeta('version', '0');
  }

  meta(k) { return this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v ?? null; }
  setMeta(k, v) { this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v)); }
  bump() { const v = (+this.meta('version') || 0) + 1; this.setMeta('version', v); return v; }
  idleMs() { return (+this.env.SESSION_IDLE_MIN || IDLE_MIN_DEFAULT) * 60000; }
  hashCode(code) { return sha256(`${this.meta('salt')}:${code}`); }

  // The first owner comes from the OWNER_CODE secret, so no code ever sits in the repository.
  async ensureOwner() {
    if (this.sql.exec("SELECT 1 FROM members WHERE role = 'owner' AND disabled = 0").toArray().length) return;
    const code = String(this.env.OWNER_CODE || '');
    if (!/^\d{6}$/.test(code)) return;
    const hash = await this.hashCode(code);
    this.sql.exec('DELETE FROM members WHERE hash = ?', hash);
    this.sql.exec('INSERT INTO members (id, name, role, title, hash, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'owner', line(this.env.OWNER_NAME || 'Adjisena', 40), 'owner', 'Pengelola dashboard', hash, new Date().toISOString(), 'setup');
  }

  client(request) {
    const cf = request.cf || {};
    return {
      ip: request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'local',
      place: [cf.city, cf.country].filter(Boolean).join(', '),
      ua: (request.headers.get('user-agent') || '').slice(0, 300),
    };
  }
  record(kind, member, c) {
    this.sql.exec('INSERT INTO entries (at, kind, member_id, name, ip, place, ua) VALUES (?, ?, ?, ?, ?, ?, ?)',
      new Date().toISOString(), kind, member?.id || null, member?.name || null, c.ip, c.place, c.ua);
  }

  // -> member row for this request's session, or null. Slides the idle window when `active`.
  async who(request, active) {
    const tok = cookieOf(request, COOKIE);
    if (!tok || !/^[a-f0-9]{64}$/.test(tok)) return null;
    const h = await sha256(tok);
    const s = this.sql.exec('SELECT * FROM sessions WHERE tok = ?', h).toArray()[0];
    if (!s) return null;
    const now = Date.now();
    if (now - s.last_active > this.idleMs()) { this.sql.exec('DELETE FROM sessions WHERE tok = ?', h); return null; }
    const m = this.sql.exec('SELECT id, name, role, title, disabled FROM members WHERE id = ?', s.member_id).toArray()[0];
    if (!m || m.disabled) { this.sql.exec('DELETE FROM sessions WHERE tok = ?', h); return null; }
    if (active) {
      this.sql.exec('UPDATE sessions SET last_active = ? WHERE tok = ?', now, h);
      this.sql.exec('UPDATE members SET last_seen = ? WHERE id = ?', new Date(now).toISOString(), m.id);
    }
    return { id: m.id, name: m.name, role: m.role, title: m.title, tokHash: h, idleLeft: this.idleMs() - (active ? 0 : now - s.last_active) };
  }

  async fetch(request) {
    await this.ensureOwner();
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\//, '');
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

    if (path === 'login' && request.method === 'POST') return this.login(request, body);
    if (url.pathname.startsWith('/cal/')) return this.feedIcs(url.pathname.slice(5).replace(/\.ics$/, ''));

    const me = await this.who(request, ['op', 'members', 'cal', 'post', 'me'].includes(path) || (path === 'sync' && body.active));
    if (path === 'check') return json({ ok: !!me });
    if (!me) return json({ ok: false, error: 'locked' }, 401);

    if (path === 'logout') {
      this.sql.exec('DELETE FROM sessions WHERE tok = ?', me.tokHash);
      this.presence.delete(me.id);
      this.record('logout', me, this.client(request));
      return json({ ok: true }, 200, { 'set-cookie': clearCookie });
    }
    if (path === 'sync') return this.sync(me, body);
    if (path === 'op' && request.method === 'POST') {
      if (RANK[me.role] < RANK.editor) return json({ ok: false, error: 'readonly' }, 403);
      return this.op(me, body);
    }
    if (path === 'history') return this.history(url.searchParams.get('item'));
    if (path === 'team') return this.team();
    if (path === 'cal' && request.method === 'POST') return this.cal(me, body);
    if (path === 'post' && request.method === 'POST') return this.post(me, body);
    if (path === 'me') return this.account(me, request, body);
    if (path === 'members') return this.members(me, request, body);
    if (path === 'access') {
      if (RANK[me.role] < RANK.admin) return json({ ok: false, error: 'admin' }, 403);
      const rows = this.sql.exec('SELECT * FROM entries ORDER BY id DESC LIMIT 300').toArray();
      return json({ ok: true, entries: rows });
    }
    return json({ ok: false, error: 'not-found' }, 404);
  }

  async login(request, body) {
    const c = this.client(request);
    const now = Date.now();
    const t = this.sql.exec('SELECT * FROM tries WHERE ip = ?', c.ip).toArray()[0];
    if (t && now - t.first_at < TRY_WINDOW && t.n >= MAX_TRIES) {
      return json({ ok: false, error: 'wait', retry: Math.ceil((TRY_WINDOW - (now - t.first_at)) / 60000) }, 429);
    }
    const code = String(body.code || '');
    await new Promise((r) => setTimeout(r, 300));
    const m = /^\d{6}$/.test(code)
      ? this.sql.exec('SELECT id, name, role, disabled FROM members WHERE hash = ?', await this.hashCode(code)).toArray()[0]
      : null;
    if (!m || m.disabled) {
      if (!t || now - t.first_at >= TRY_WINDOW) this.sql.exec('INSERT OR REPLACE INTO tries (ip, n, first_at) VALUES (?, 1, ?)', c.ip, now);
      else this.sql.exec('UPDATE tries SET n = n + 1 WHERE ip = ?', c.ip);
      this.record(m ? 'revoked' : 'wrong-code', m, c);
      const left = MAX_TRIES - ((t && now - t.first_at < TRY_WINDOW ? t.n : 0) + 1);
      return json({ ok: false, error: 'wrong', left }, 401);
    }
    this.sql.exec('DELETE FROM tries WHERE ip = ?', c.ip);
    const tok = randomHex(32);
    this.sql.exec('INSERT INTO sessions (tok, member_id, created_at, last_active, ip, place, ua) VALUES (?, ?, ?, ?, ?, ?, ?)',
      await sha256(tok), m.id, now, now, c.ip, c.place, c.ua);
    this.sql.exec('UPDATE members SET last_seen = ? WHERE id = ?', new Date(now).toISOString(), m.id);
    this.sql.exec('DELETE FROM sessions WHERE last_active < ?', now - this.idleMs());
    this.record('login', m, c);
    return json({ ok: true, user: { id: m.id, name: m.name, role: m.role } }, 200, { 'set-cookie': sessionCookie(tok) });
  }

  // One call every few seconds per open tab: changed items since `since`, new log lines,
  // who else is here and what they are looking at or editing.
  sync(me, body) {
    const since = Math.max(0, +body.since || 0);
    const now = Date.now();
    const view = body.view ? line(body.view, 80) : null;
    const editing = body.editing ? line(body.editing, 120) : null;
    this.presence.set(me.id, { id: me.id, name: me.name, view, editing, at: now });
    for (const [k, p] of this.presence) if (now - p.at > PRESENCE_TTL) this.presence.delete(k);
    const version = +this.meta('version') || 0;
    const items = this.sql.exec('SELECT id, layer, data, rev, deleted FROM items WHERE rev > ?', since).toArray()
      .map((r) => (r.deleted ? { id: r.id, deleted: true, rev: r.rev } : { ...JSON.parse(r.data), id: r.id, layer: r.layer, rev: r.rev }));
    const log = this.sql.exec(since ? 'SELECT * FROM log WHERE rev > ? ORDER BY id DESC LIMIT 200' : 'SELECT * FROM log WHERE rev > ? ORDER BY id DESC LIMIT 120', since).toArray();
    const out = {
      ok: true, version, items, log, full: !since,
      presence: [...this.presence.values()].filter((p) => p.id !== me.id),
      me: { id: me.id, name: me.name, role: me.role, title: me.title, idleLeft: me.idleLeft },
    };
    if (!since || body.members) out.members = this.sql.exec('SELECT id, name, role, title, person, disabled FROM members ORDER BY created_at').toArray()
      .filter((m) => !m.disabled).map(({ id, name, role, title, person }) => ({ id, name, role, title, person }));
    if (!since) out.layers = LAYERS;
    const cver = this.meta('cver') || '0';
    if (String(body.cver ?? '') !== cver) out.collab = { cver, ...this.collabFor(me) };
    return json(out);
  }

  history(itemId) {
    const rows = this.sql.exec('SELECT * FROM log WHERE item_id = ? ORDER BY id DESC LIMIT 300', String(itemId || '')).toArray();
    return json({ ok: true, log: rows });
  }

  getItem(id) {
    const r = this.sql.exec('SELECT * FROM items WHERE id = ? AND deleted = 0', String(id || '')).toArray()[0];
    return r ? { ...JSON.parse(r.data), id: r.id, layer: r.layer } : null;
  }
  putItem(item, rev) {
    const { id, layer, rev: _r, ...data } = item;
    this.sql.exec('INSERT INTO items (id, layer, data, rev, deleted) VALUES (?, ?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET data = excluded.data, rev = excluded.rev, layer = excluded.layer',
      id, layer, JSON.stringify(data), rev);
  }
  addLog(me, item, action, text, rev) {
    this.sql.exec('INSERT INTO log (rev, at, member_id, who, item_id, layer, item_title, action, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      rev, new Date().toISOString(), me.id, me.name, item.id, item.layer, item.title || '', action, text);
  }

  op(me, b) {
    const at = new Date().toISOString();
    const stamp = { by: me.name, at };
    const conflict = (current, mark) => json({ ok: false, error: 'conflict', current, by: mark?.by || null, at: mark?.at || null }, 409);

    if (b.op === 'create') {
      if (!LAYERS[b.layer]) return json({ ok: false, error: 'input' }, 400);
      const title = line(b.title, 200);
      if (!title) return json({ ok: false, error: 'input' }, 400);
      const item = {
        id: newId(), layer: b.layer, title, status: LAYERS[b.layer].includes(b.status) ? b.status : LAYERS[b.layer][0], leader: line(b.leader, 80), pics: FIELDS.pics(b.pics || []),
        partner: '', scheme: '', value: null, start: '', due: isDate(b.due || '') ? b.due || '' : '', summary: '', link: '', progress: 0, priority: '',
        archived: false, tasks: {}, notes: {}, f: {}, created: stamp,
      };
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'create', `membuat ${b.layer === 'hibah' ? 'hibah' : b.layer} baru`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }

    const item = this.getItem(b.id);
    if (!item) return json({ ok: false, error: 'gone' }, 404);
    item.f ||= {}; item.tasks ||= {}; item.notes ||= {};

    if (b.op === 'set') {
      const clean = FIELDS[b.field];
      if (!clean) return json({ ok: false, error: 'input' }, 400);
      const value = clean(b.value, item);
      if (value === undefined) return json({ ok: false, error: 'input' }, 400);
      // Someone else changed this field after this person started editing it: refuse, show theirs.
      if ('base' in b && !b.force && !same(item[b.field], b.base)) return conflict(item[b.field], item.f[b.field]);
      if (same(item[b.field], value)) return json({ ok: true, item, unchanged: true });
      const before = item[b.field];
      item[b.field] = value;
      item.f[b.field] = stamp;
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'set', b.field === 'summary' ? 'memperbarui ringkasan'
        : `mengubah ${FIELD_NAMES[b.field]}: ${showField(b.field, before)} → ${showField(b.field, value)}`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    if (b.op === 'archive') {
      item.archived = !!b.on;
      item.f.archived = stamp;
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'archive', item.archived ? 'mengarsipkan' : 'mengembalikan dari arsip', rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    if (b.op === 'delete') {
      if (RANK[me.role] < RANK.admin) return json({ ok: false, error: 'admin' }, 403);
      const rev = this.bump();
      this.sql.exec('UPDATE items SET deleted = 1, rev = ? WHERE id = ?', rev, item.id);
      this.addLog(me, item, 'delete', 'menghapus', rev);
      return json({ ok: true, version: rev });
    }
    if (b.op === 'task.add') {
      const title = line(b.title, 200);
      if (!title) return json({ ok: false, error: 'input' }, 400);
      const tid = newId();
      const orders = Object.values(item.tasks).map((t) => t.order || 0);
      item.tasks[tid] = { title, done: false, pic: line(b.pic, 80), due: isDate(b.due || '') ? b.due || '' : '', order: (orders.length ? Math.max(...orders) : 0) + 1, f: {}, created: stamp };
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'task', `menambah tahapan: ${show(title)}`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev, task: tid });
    }
    if (b.op === 'task.set') {
      const t = item.tasks[b.task];
      const clean = TASK_FIELDS[b.field];
      if (!t || !clean) return json({ ok: false, error: t ? 'input' : 'gone' }, t ? 400 : 404);
      const value = clean(b.value);
      if (value === undefined) return json({ ok: false, error: 'input' }, 400);
      t.f ||= {};
      if ('base' in b && !b.force && !same(t[b.field], b.base)) return conflict(t[b.field], t.f[b.field]);
      if (same(t[b.field], value)) return json({ ok: true, item, unchanged: true });
      const before = t[b.field];
      t[b.field] = value;
      t.f[b.field] = stamp;
      const rev = this.bump();
      this.putItem(item, rev);
      if (b.field !== 'order') this.addLog(me, item, 'task', b.field === 'done'
        ? `${value ? 'menyelesaikan' : 'membuka lagi'} tahapan: ${show(t.title)}`
        : `mengubah ${b.field === 'pic' ? 'PIC' : b.field === 'due' ? 'tenggat' : 'nama'} tahapan "${show(t.title)}": ${showField(b.field, before)} → ${showField(b.field, value)}`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    if (b.op === 'task.del') {
      const t = item.tasks[b.task];
      if (!t) return json({ ok: true, item });
      delete item.tasks[b.task];
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'task', `menghapus tahapan: ${show(t.title)}`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    if (b.op === 'note.add') {
      const text = str(b.text, 3000).trim();
      if (!text) return json({ ok: false, error: 'input' }, 400);
      item.notes[newId()] = { text, by: me.name, by_id: me.id, at };
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'note', `menulis catatan: ${show(text)}`, rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    if (b.op === 'note.del') {
      const n = item.notes[b.note];
      if (!n) return json({ ok: true, item });
      if (n.by_id !== me.id && RANK[me.role] < RANK.admin) return json({ ok: false, error: 'own' }, 403);
      delete item.notes[b.note];
      const rev = this.bump();
      this.putItem(item, rev);
      this.addLog(me, item, 'note', 'menghapus catatan', rev);
      return json({ ok: true, item: { ...item, rev }, version: rev });
    }
    return json({ ok: false, error: 'op' }, 400);
  }

  // Team and codes. Everyone can read the team list; admins add people, set codes and revoke.
  // Nobody but the owner can touch the owner or make another owner.
  // The IEEF team (name + portrait) from ieef.or.id/team.json, built with the public site. Kept for 10 minutes.
  async team() {
    const now = Date.now();
    if (!this.teamCache || now - this.teamCache.at > 600000) {
      try {
        const res = await fetch(this.env.TEAM_URL || TEAM_URL, { cf: { cacheTtl: 600 } });
        const list = res.ok ? await res.json() : null;
        if (Array.isArray(list)) this.teamCache = { at: now, list: list.map((p) => ({ slug: slugOf(p.slug), name: line(p.name, 120),
          photo: /^https:\/\//.test(p.photo || '') ? String(p.photo) : null })) };
      } catch {}
    }
    return json({ ok: true, team: this.teamCache?.list || [] });
  }

  // ---------- shared calendar and team announcements ----------
  bumpCollab() { this.setMeta('cver', Date.now().toString(36) + randomHex(2)); }
  canSee(ev, me) { return ev.audience !== 'some' || ev.created_by_id === me.id || (ev.attendees || []).includes(me.id); }
  collabFor(me) {
    const events = this.sql.exec('SELECT data FROM events WHERE deleted = 0 ORDER BY day').toArray().map((r) => JSON.parse(r.data)).filter((ev) => this.canSee(ev, me));
    const posts = this.sql.exec('SELECT data FROM posts WHERE deleted = 0 ORDER BY at DESC LIMIT 80').toArray().map((r) => JSON.parse(r.data));
    return { events, posts };
  }
  activeMembers() { return this.sql.exec('SELECT id, name, email FROM members WHERE disabled = 0').toArray(); }
  // people an event goes to: everyone, or the chosen people plus whoever made it
  recipientsOf(ev) {
    const all = this.activeMembers();
    return ev.audience === 'some' ? all.filter((m) => m.id === ev.created_by_id || (ev.attendees || []).includes(m.id)) : all;
  }
  async sendInvites(ev, people, opts) {
    const withMail = people.filter((p) => isEmail(p.email));
    const res = await mailInvites(this.env, ev, withMail, opts);
    return { sent: res.filter((r) => r.ok).map((r) => r.name), failed: res.filter((r) => !r.ok).map((r) => ({ name: r.name, error: r.error })),
      noEmail: people.filter((p) => !isEmail(p.email)).map((p) => p.name) };
  }

  async cal(me, b) {
    if (RANK[me.role] < RANK.editor) return json({ ok: false, error: 'readonly' }, 403);
    const memberIds = new Set(this.activeMembers().map((m) => m.id));
    const clean = (src, base = {}) => {
      const ev = { ...base };
      ev.title = line(src.title, 200); if (!ev.title) return null;
      ev.day = isDay(src.day) ? src.day : null; if (!ev.day) return null;
      ev.end_day = isDay(src.end_day) && src.end_day >= ev.day ? src.end_day : '';
      ev.all_day = !!src.all_day;
      ev.start = ev.all_day ? '' : isTime(src.start) ? src.start : null;
      if (ev.start === null) return null;
      ev.end = ev.all_day ? '' : isTime(src.end) ? src.end : '';
      if (!ev.all_day && ev.end && !ev.end_day && ev.end <= ev.start) ev.end = '';
      ev.place = line(src.place, 160);
      const link = line(src.link, 500); ev.link = /^https?:\/\//i.test(link) ? link : '';
      ev.notes = str(src.notes, 2000);
      ev.audience = src.audience === 'some' ? 'some' : 'all';
      ev.attendees = ev.audience === 'some' ? [...new Set((Array.isArray(src.attendees) ? src.attendees : []).map(String).filter((id) => memberIds.has(id)))].slice(0, 60) : [];
      return ev;
    };
    const at = new Date().toISOString();
    const save = (ev, deleted = 0) => this.sql.exec('INSERT INTO events (id, data, deleted, day) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, day = excluded.day',
      ev.id, JSON.stringify(ev), deleted, ev.day);
    if (b.op === 'create') {
      const ev = clean(b);
      if (!ev) return json({ ok: false, error: 'input' }, 400);
      Object.assign(ev, { id: newId(), seq: 0, created_by: me.name, created_by_id: me.id, created_at: at, updated_at: at });
      save(ev); this.bumpCollab();
      const mail = b.invite === false ? null : await this.sendInvites(ev, this.recipientsOf(ev), {});
      return json({ ok: true, event: ev, mail });
    }
    const row = this.sql.exec('SELECT data FROM events WHERE id = ? AND deleted = 0', String(b.id || '')).toArray()[0];
    if (!row) return json({ ok: false, error: 'not-found' }, 404);
    const old = JSON.parse(row.data);
    if (old.created_by_id !== me.id && RANK[me.role] < RANK.admin) return json({ ok: false, error: 'not-yours' }, 403);
    if (b.op === 'edit') {
      const ev = clean(b, old);
      if (!ev) return json({ ok: false, error: 'input' }, 400);
      ev.seq = (old.seq || 0) + 1; ev.updated_at = at; ev.updated_by = me.name;
      save(ev); this.bumpCollab();
      let mail = null;
      if (b.invite !== false) {
        const now = this.recipientsOf(ev), ids = new Set(now.map((p) => p.id));
        mail = await this.sendInvites(ev, now, { changed: true });
        const gone = this.recipientsOf(old).filter((p) => !ids.has(p.id));
        if (gone.length) await this.sendInvites(ev, gone, { cancel: true });
      }
      return json({ ok: true, event: ev, mail });
    }
    if (b.op === 'delete') {
      old.seq = (old.seq || 0) + 1;
      save(old, 1); this.bumpCollab();
      const mail = b.invite === false ? null : await this.sendInvites(old, this.recipientsOf(old), { cancel: true });
      return json({ ok: true, mail });
    }
    return json({ ok: false, error: 'op' }, 400);
  }

  post(me, b) {
    if (RANK[me.role] < RANK.editor) return json({ ok: false, error: 'readonly' }, 403);
    const at = new Date().toISOString();
    const save = (p, deleted = 0) => this.sql.exec('INSERT INTO posts (id, data, deleted, at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, deleted = excluded.deleted',
      p.id, JSON.stringify(p), deleted, p.at);
    if (b.op === 'create') {
      const text = str(b.text, 2000).trim();
      if (!text) return json({ ok: false, error: 'input' }, 400);
      const p = { id: newId(), text, by: me.name, by_id: me.id, at, pinned: false, replies: [], seen: [me.id] };
      save(p); this.bumpCollab();
      return json({ ok: true, post: p });
    }
    const row = this.sql.exec('SELECT data FROM posts WHERE id = ? AND deleted = 0', String(b.id || '')).toArray()[0];
    if (!row) return json({ ok: false, error: 'not-found' }, 404);
    const p = JSON.parse(row.data);
    const mine = p.by_id === me.id || RANK[me.role] >= RANK.admin;
    if (b.op === 'reply') {
      const text = str(b.text, 1000).trim();
      if (!text) return json({ ok: false, error: 'input' }, 400);
      p.replies = [...(p.replies || []), { id: newId(), text, by: me.name, by_id: me.id, at }].slice(-100);
    } else if (b.op === 'unreply') {
      const r = (p.replies || []).find((x) => x.id === b.reply);
      if (!r || (r.by_id !== me.id && RANK[me.role] < RANK.admin)) return json({ ok: false, error: 'not-yours' }, 403);
      p.replies = p.replies.filter((x) => x.id !== b.reply);
    } else if (b.op === 'pin') {
      if (!mine) return json({ ok: false, error: 'not-yours' }, 403);
      p.pinned = !!b.pinned;
    } else if (b.op === 'seen') {
      if ((p.seen || []).includes(me.id)) return json({ ok: true });
      p.seen = [...(p.seen || []), me.id];
    } else if (b.op === 'delete') {
      if (!mine) return json({ ok: false, error: 'not-yours' }, 403);
      save(p, 1); this.bumpCollab();
      return json({ ok: true });
    } else return json({ ok: false, error: 'op' }, 400);
    save(p); this.bumpCollab();
    return json({ ok: true, post: p });
  }

  // a new 6-digit code: not weak, not someone else's -> { hash } or { error }
  async checkNewCode(code, selfId) {
    code = String(code || '');
    if (!/^\d{6}$/.test(code)) return { error: 'code' };
    if (/^(\d)\1{5}$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code)) return { error: 'weak' };
    const hash = await this.hashCode(code);
    const used = this.sql.exec('SELECT id FROM members WHERE hash = ?', hash).toArray()[0];
    if (used && used.id !== selfId) return { error: 'code-used' };
    return { hash };
  }

  // "Akun saya": each person changes their own code and email, and gets their calendar feed
  async account(me, request, b) {
    const row = this.sql.exec('SELECT id, name, email, feed, hash FROM members WHERE id = ?', me.id).toArray()[0];
    const view = () => { const r = this.sql.exec('SELECT email, feed FROM members WHERE id = ?', me.id).toArray()[0]; return { email: r.email || '', feed: r.feed || '' }; };
    if (request.method === 'GET') return json({ ok: true, ...view() });
    if (b.op === 'code') {
      const t = this.codeTries.get(me.id);
      const now = Date.now();
      if (t && now - t.at < TRY_WINDOW && t.n >= 5) return json({ ok: false, error: 'wait' }, 429);
      if (!/^\d{6}$/.test(String(b.current || '')) || (await this.hashCode(String(b.current))) !== row.hash) {
        this.codeTries.set(me.id, t && now - t.at < TRY_WINDOW ? { n: t.n + 1, at: t.at } : { n: 1, at: now });
        this.record('self-code-wrong', me, this.client(request));
        return json({ ok: false, error: 'current' }, 400);
      }
      this.codeTries.delete(me.id);
      const h = await this.checkNewCode(b.code, me.id);
      if (h.error) return json({ ok: false, error: h.error }, 400);
      this.sql.exec('UPDATE members SET hash = ? WHERE id = ?', h.hash, me.id);
      // other devices of this person sign out; this one stays in
      this.sql.exec('DELETE FROM sessions WHERE member_id = ? AND tok != ?', me.id, me.tokHash);
      this.record('self-code', me, this.client(request));
      return json({ ok: true, ...view() });
    }
    if (b.op === 'email') {
      const e = line(b.email, 120).toLowerCase();
      if (e && !isEmail(e)) return json({ ok: false, error: 'email' }, 400);
      this.sql.exec('UPDATE members SET email = ? WHERE id = ?', e, me.id);
      return json({ ok: true, ...view() });
    }
    if (b.op === 'feed') {
      this.sql.exec('UPDATE members SET feed = ? WHERE id = ?', randomHex(20), me.id);
      return json({ ok: true, ...view() });
    }
    return json({ ok: false, error: 'op' }, 400);
  }

  // A person's calendar feed (subscribe once in Google, Apple or Outlook Calendar). The token is the key.
  feedIcs(token) {
    if (!/^[a-f0-9]{40}$/.test(token || '')) return new Response('Not found', { status: 404 });
    const m = this.sql.exec('SELECT id, name, role, disabled FROM members WHERE feed = ?', token).toArray()[0];
    if (!m || m.disabled) return new Response('Not found', { status: 404 });
    const events = this.sql.exec('SELECT data FROM events WHERE deleted = 0').toArray().map((r) => JSON.parse(r.data)).filter((ev) => this.canSee(ev, m));
    return new Response(calendarFile(events, { name: 'Kalender IEEF' }), {
      headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': 'inline; filename="kalender-ieef.ics"' },
    });
  }

  async members(me, request, b) {
    const list = () => this.sql.exec('SELECT id, name, role, title, person, email, disabled, created_at, created_by, last_seen FROM members ORDER BY created_at').toArray()
      .map((m) => (RANK[me.role] >= RANK.admin || m.id === me.id ? m : { ...m, email: m.email ? 'ada' : '' }));
    if (request.method === 'GET') return json({ ok: true, me, members: list() });
    if (RANK[me.role] < RANK.admin) return json({ ok: false, error: 'admin' }, 403);
    const target = b.id ? this.sql.exec('SELECT * FROM members WHERE id = ?', String(b.id)).toArray()[0] : null;
    if (target && target.role === 'owner' && me.role !== 'owner') return json({ ok: false, error: 'owner' }, 403);
    const role = b.role && ROLES.includes(b.role) ? b.role : null;
    if (role === 'owner' && me.role !== 'owner') return json({ ok: false, error: 'owner' }, 403);
    const codeHash = async () => {
      const code = String(b.code || '');
      if (!/^\d{6}$/.test(code)) return { error: 'code' };
      if (/^(\d)\1{5}$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code)) return { error: 'weak' };
      const hash = await this.hashCode(code);
      const used = this.sql.exec('SELECT id FROM members WHERE hash = ?', hash).toArray()[0];
      if (used && used.id !== target?.id) return { error: 'code-used' };
      return { hash };
    };
    const kill = (id) => { this.sql.exec('DELETE FROM sessions WHERE member_id = ?', id); this.presence.delete(id); };
    const note = (text) => this.record(text, me, this.client(request));

    if (b.op === 'add') {
      const name = line(b.name, 40);
      if (!name) return json({ ok: false, error: 'name' }, 400);
      if (this.sql.exec('SELECT 1 FROM members WHERE lower(name) = lower(?)', name).toArray().length) return json({ ok: false, error: 'name-used' }, 409);
      const h = await codeHash();
      if (h.error) return json({ ok: false, error: h.error }, 400);
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'anggota';
      while (this.sql.exec('SELECT 1 FROM members WHERE id = ?', id).toArray().length) id += '-2';
      this.sql.exec('INSERT INTO members (id, name, role, title, person, hash, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, name, role && role !== 'owner' ? role : 'editor', line(b.title, 60), slugOf(b.person), h.hash, new Date().toISOString(), me.name);
      if (isEmail(line(b.email, 120))) this.sql.exec('UPDATE members SET email = ? WHERE id = ?', line(b.email, 120).toLowerCase(), id);
      note(`member-add:${name}`);
    } else if (!target) {
      return json({ ok: false, error: 'input' }, 400);
    } else if (b.op === 'code') {
      const h = await codeHash();
      if (h.error) return json({ ok: false, error: h.error }, 400);
      this.sql.exec('UPDATE members SET hash = ? WHERE id = ?', h.hash, target.id);
      // a new code signs that person out everywhere, except the owner changing their own code here
      this.sql.exec('DELETE FROM sessions WHERE member_id = ? AND tok != ?', target.id, target.id === me.id ? me.tokHash : '');
      note(`member-code:${target.name}`);
    } else if (b.op === 'edit') {
      const name = b.name !== undefined ? line(b.name, 40) : target.name;
      if (!name) return json({ ok: false, error: 'name' }, 400);
      if (this.sql.exec('SELECT 1 FROM members WHERE lower(name) = lower(?) AND id != ?', name, target.id).toArray().length) return json({ ok: false, error: 'name-used' }, 409);
      const newRole = target.role === 'owner' ? 'owner' : role || target.role;
      this.sql.exec('UPDATE members SET name = ?, role = ?, title = ?, person = ? WHERE id = ?', name, newRole,
        b.title !== undefined ? line(b.title, 60) : target.title, b.person !== undefined ? slugOf(b.person) : (target.person || ''), target.id);
      if (b.email !== undefined) { const e = line(b.email, 120).toLowerCase(); if (e && !isEmail(e)) return json({ ok: false, error: 'email' }, 400); this.sql.exec('UPDATE members SET email = ? WHERE id = ?', e, target.id); }
      note(`member-edit:${name}`);
    } else if (b.op === 'revoke' || b.op === 'restore') {
      if (target.role === 'owner' || target.id === me.id) return json({ ok: false, error: 'self' }, 400);
      this.sql.exec('UPDATE members SET disabled = ? WHERE id = ?', b.op === 'revoke' ? 1 : 0, target.id);
      if (b.op === 'revoke') kill(target.id);
      note(`member-${b.op}:${target.name}`);
    } else if (b.op === 'signout') {
      kill(target.id);
      note(`member-signout:${target.name}`);
    } else return json({ ok: false, error: 'op' }, 400);
    return json({ ok: true, me, members: list() });
  }
}

const SECURITY = {
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const withHeaders = (res, extra = {}) => {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY, ...extra })) out.headers.set(k, v);
  return out;
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const board = env.BOARD.get(env.BOARD.idFromName('ieef'));

    if (url.pathname.startsWith('/cal/') && request.method === 'GET') return withHeaders(await board.fetch(request));
    if (url.pathname.startsWith('/api/')) {
      // The API only answers its own pages, never a form or script on another site.
      if (request.method === 'POST') {
        const origin = request.headers.get('origin');
        if (origin && origin !== url.origin) return json({ ok: false, error: 'origin' }, 403);
      }
      return withHeaders(await board.fetch(request));
    }
    if (url.pathname.startsWith('/assets/') || /^\/(favicon\.(svg|png)|robots\.txt)$/.test(url.pathname)) {
      if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
      return withHeaders(await env.ASSETS.fetch(request), { 'cache-control': 'public, max-age=3600' });
    }
    // Every other address is the board itself: the app when signed in, the keypad otherwise.
    const check = await board.fetch(new Request(new URL('/api/check', url), { headers: request.headers }));
    const ok = (await check.json()).ok;
    const page = await env.ASSETS.fetch(new Request(new URL(ok ? '/app.html' : '/lock.html', url)));
    return withHeaders(new Response(page.body, { status: ok ? 200 : 401, headers: page.headers }), { 'cache-control': 'no-store' });
  },
};
