#!/usr/bin/env node
// Stand-in for Supabase, used only to film the team console for the portfolio.
// Serves dummy staff, drafts, messages and activity, plus the public content snapshot,
// so recordings never touch the real database. No real keys or people in here.
//   node .portfolio/fake-supabase.mjs [port]   (default 54321)
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 54321);
const snap = (n) => JSON.parse(readFileSync(join(ROOT, 'src/data/snapshot', n + '.json'), 'utf8')).map((r, i) => ({ id: `${n}-${i + 1}`, ...r }));
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

const STAFF = [
  { id: 's1', name: 'Sinta Maharani', role: 'owner', code_hint: '7Q2K', active: true, note: 'Executive office', last_login_at: iso(60 * 26) },
  { id: 's2', name: 'Dimas Pratama', role: 'admin', code_hint: 'M4XT', active: true, note: 'Web team', last_login_at: iso(2) },
  { id: 's3', name: 'Laras Anindita', role: 'editor', code_hint: 'P8LD', active: true, note: 'Research team', last_login_at: iso(95) },
  { id: 's4', name: 'Yoga Saputra', role: 'editor', code_hint: 'W2RN', active: true, note: 'Communications', last_login_at: iso(60 * 30) },
  { id: 's5', name: 'Nadia Putri', role: 'contributor', code_hint: 'H6VA', active: true, note: 'Research assistant', last_login_at: iso(40) },
  { id: 's6', name: 'Fajar Ramadhan', role: 'contributor', code_hint: 'C3TB', active: false, note: 'Intern, 2026 cohort', last_login_at: iso(60 * 24 * 20) },
];
const ME = 's2';

let db, sessions = new Map();
function reset() {
  const publications = snap('publications');
  const brief = publications.find((p) => p.kind === 'policy_brief' && p.cover_scene === 'city') || publications[0];
  db = {
    publications, news: snap('news'), careers: snap('careers'), people: snap('people'), partners: snap('partners'), pitch_decks: snap('pitch_decks'),
    contact_messages: [
      { id: 'm1', name: 'Arief Kurniawan', email: 'demo1@example.org', organization: 'Provincial planning office', subject: 'Data request: regional growth dashboard', message: 'Could we get access to the restricted regional dashboard for a planning workshop next month?', status: 'new', created_at: iso(35) },
      { id: 'm2', name: 'Maya Santoso', email: 'demo2@example.org', organization: 'University partner', subject: 'Guest lecture on energy finance', message: 'We would like to invite an IEEF researcher to give a guest lecture.', status: 'new', created_at: iso(60 * 5) },
      { id: 'm3', name: 'Rudi Hartono', email: 'demo3@example.org', organization: null, subject: 'Policy brief PDF', message: 'The PDF link of a brief opens slowly on my phone.', status: 'read', created_at: iso(60 * 30) },
    ],
    drafts: [
      { id: 'd1', entity: 'news', row_id: null, status: 'pending', created_by: 's5', created_by_name: 'Nadia Putri', created_at: iso(18),
        note: 'Photos follow tomorrow. Please check the Indonesian title.',
        data: { title_en: 'IEEF convenes a roundtable on geothermal financing in West Java', title_id: 'IEEF gelar diskusi meja bundar pembiayaan panas bumi di Jawa Barat',
          slug: 'roundtable-geothermal-financing-west-java', date: new Date().toISOString().slice(0, 10), place: 'Bandung', published: true, featured: false } },
      { id: 'd2', entity: 'publications', row_id: brief.id, status: 'pending', created_by: 's5', created_by_name: 'Nadia Putri', created_at: iso(52),
        note: 'Shorter summary for the home page card.',
        data: { ...brief, summary_en: 'West Java grows fast, but not for everyone. This brief maps where growth leaves people behind and what the province can change first.' } },
      { id: 'd3', entity: 'careers', row_id: null, status: 'approved', created_by: 's5', created_by_name: 'Nadia Putri', created_at: iso(60 * 50), reviewed_by_name: 'Laras Anindita', data: { title_en: 'Research intern (energy finance)' } },
    ],
    publish: { configured: true, abort_configured: true, pending_changes: 3, pending_drafts: 2, last_at: iso(60 * 47), last_by: 'Laras Anindita', last_response: { status: 200 } },
    activity: [
      ['Nadia Putri', 'draft_submitted', 'news', 'Roundtable on geothermal financing', 18], ['Laras Anindita', 'update', 'publications', 'When Growth Is Not Enough', 95],
      ['Nadia Putri', 'draft_submitted', 'publications', 'When Growth Is Not Enough', 52], ['Laras Anindita', 'sign_in', 'staff', null, 96],
      ['Yoga Saputra', 'insert', 'news', '2027 State Budget Sets Rp4,106.26 Trillion', 60 * 30], ['Yoga Saputra', 'update', 'news', 'Pinned as headline', 60 * 30 + 3],
      ['Laras Anindita', 'publish', 'site', null, 60 * 47], ['Dimas Pratama', 'code_created', 'staff', 'Nadia Putri', 60 * 48],
      ['Sinta Maharani', 'deploy_hook_set', 'site', null, 60 * 72], ['Dimas Pratama', 'code_revoked', 'staff', 'Fajar Ramadhan', 60 * 24 * 3],
      ['Laras Anindita', 'draft_approved', 'careers', 'Research intern (energy finance)', 60 * 49], ['Yoga Saputra', 'update', 'partners', 'Partner logos reordered', 60 * 24 * 4],
    ].map(([staff, action, entity, label, m]) => ({ staff, action, entity, detail: label ? { label } : null, at: iso(m) })),
    staff: structuredClone(STAFF),
  };
}
reset();

const me = () => db.staff.find((s) => s.id === ME);
const RPC = {
  console_me: (a, tok) => { reset(); return sessions.get(tok) ? me() : null; },
  console_login: (a, tok) => { if (!/^IEEF-/i.test(a.p_code || '')) return { ok: false, message: 'Access code not recognised.' }; sessions.set(tok, true); return { ok: true, staff: me() }; },
  console_logout: (a, tok) => { sessions.delete(tok); return null; },
  console_publish_status: () => db.publish,
  console_publish: () => { db.publish = { ...db.publish, last_at: iso(0.6), last_by: me().name, pending_changes: 0 }; db.activity.unshift({ staff: me().name, action: 'publish', entity: 'site', at: iso(0) }); return { ok: true }; },
  console_drafts: (a) => db.drafts.filter((d) => a.p_status === 'all' || d.status === a.p_status),
  console_draft_review: (a) => {
    const d = db.drafts.find((x) => x.id === a.p_id); d.status = a.p_decision === 'approve' ? 'approved' : 'rejected'; d.reviewed_by_name = me().name;
    if (d.status === 'approved') { db.publish.pending_changes++; db.publish.pending_drafts--; }
    db.activity.unshift({ staff: me().name, action: d.status === 'approved' ? 'draft_approved' : 'draft_rejected', entity: d.entity, detail: { label: d.data.title_en || d.data.title }, at: iso(0) });
    return { ok: true };
  },
  console_activity: () => db.activity,
  console_staff_list: () => db.staff,
  console_staff_create: (a) => { const s = { id: 's' + (db.staff.length + 1), name: a.p.name, role: a.p.role, note: a.p.note, code_hint: 'K7Q4', active: true }; db.staff.splice(2, 0, s); return { code: 'IEEF-DEMO-K7Q4', staff: s }; },
  console_staff_new_code: () => ({ code: 'IEEF-DEMO-R2N8' }),
  console_staff_update: (a) => { Object.assign(db.staff.find((s) => s.id === a.p_id), a.p); return { ok: true }; },
};

function rows(table, q) {
  let r = [...(db[table] || [])];
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v); if (m) r = r.filter((x) => String(x[k]) === m[1]);
  }
  const order = q.get('order');
  if (order) {
    const keys = order.split(',').map((s) => s.split('.'));
    r.sort((a, b) => { for (const [c, dir] of keys) { const x = a[c] ?? '', y = b[c] ?? ''; if (x < y) return dir === 'desc' ? 1 : -1; if (x > y) return dir === 'desc' ? -1 : 1; } return 0; });
  }
  if (q.get('limit')) r = r.slice(0, Number(q.get('limit')));
  return r;
}

createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,HEAD,OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'content-range');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
    const json = (code, data, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const args = body ? JSON.parse(body) : {};
    const p = u.pathname;
    if (p === '/auth/v1/signup' || p === '/auth/v1/token') {
      const exp = Math.floor(Date.now() / 1000) + 43200;
      const user = { id: 'u-' + Math.random().toString(36).slice(2, 10), aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: iso(0) };
      const access_token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, role: 'authenticated', exp, is_anonymous: true })}.demo`;
      return json(200, { access_token, token_type: 'bearer', expires_in: 43200, expires_at: exp, refresh_token: 'demo-refresh', user });
    }
    if (p === '/auth/v1/user') return json(200, { id: 'u-demo', aud: 'authenticated', role: 'authenticated', is_anonymous: true });
    if (p.startsWith('/rest/v1/rpc/')) {
      const fn = p.slice(13);
      if (!RPC[fn]) return json(404, { message: `function ${fn} not in demo` });
      return json(200, RPC[fn](args, tok) ?? null);
    }
    if (p.startsWith('/rest/v1/')) {
      const table = p.slice(9), q = u.searchParams;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const r = rows(table, q);
        if (req.method === 'HEAD') return json(200, undefined, { 'Content-Range': `*/${r.length}` });
        return json(200, r, { 'Content-Range': `0-${Math.max(0, r.length - 1)}/${r.length}` });
      }
      if (req.method === 'PATCH') { for (const r of rows(table, q)) Object.assign(r, args); db.publish.pending_changes++; return json(204); }
      if (req.method === 'POST') { (db[table] ||= []).unshift({ id: 'n' + Date.now(), ...args }); return json(201); }
      if (req.method === 'DELETE') { const ids = new Set(rows(table, q).map((r) => r.id)); db[table] = db[table].filter((r) => !ids.has(r.id)); return json(204); }
    }
    json(404, { message: 'not in demo' });
  });
}).listen(PORT, () => console.log(`fake supabase on http://localhost:${PORT}`));
