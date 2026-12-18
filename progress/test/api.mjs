// Runs against `npm run dev` with OWNER_CODE=482915 in .dev.vars and an empty local database.
const B = process.env.BASE || 'http://localhost:8787';
const login = async (code) => {
  const r = await fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const j = await r.json(); const c = (r.headers.get('set-cookie') || '').split(';')[0];
  return { r: r.status, j, c };
};
const call = (c) => async (path, body) => {
  const r = await fetch(B + '/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify(body) } : { headers: { cookie: c } });
  return { s: r.status, ...(await r.json()) };
};
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };

const bad = await login('111111'); ok(bad.r === 401, 'wrong code refused');
const own = await login('482915'); ok(own.r === 200 && own.j.user.role === 'owner', 'owner signs in: ' + own.j.user?.name);
const O = call(own.c);
// page gate
let pg = await fetch(B + '/'); ok(pg.status === 401 && (await pg.text()).includes('Masukkan kode'), 'page without session shows keypad');
pg = await fetch(B + '/', { headers: { cookie: own.c } }); ok(pg.status === 200 && (await pg.text()).includes('app.js'), 'page with session shows app');
ok((await fetch(B + '/app.html')).status === 401, 'app.html direct is gated');
// members
let m = await O('members', { op: 'add', name: 'Dina', title: 'Peneliti', role: 'editor', code: '730264' }); ok(m.ok, 'add Dina');
m = await O('members', { op: 'add', name: 'Bagas', role: 'editor', code: '730264' }); ok(m.error === 'code-used', 'duplicate code refused');
m = await O('members', { op: 'add', name: 'Bagas', role: 'editor', code: '123456' }); ok(m.error === 'weak', 'weak code refused');
m = await O('members', { op: 'add', name: 'Bagas', role: 'editor', code: '590183' }); ok(m.ok, 'add Bagas');
m = await O('members', { op: 'add', name: 'Pak Viewer', role: 'viewer', code: '615028' }); ok(m.ok, 'add viewer');
const D = call((await login('730264')).c), G = call((await login('590183')).c), V = call((await login('615028')).c);
// create
const cr = await D('op', { op: 'create', layer: 'hibah', title: 'Hibah LPDP RISPRO 2027', leader: 'Dina', pics: ['Bagas'] });
ok(cr.ok && cr.item.status === 'Persiapan', 'Dina creates hibah');
const id = cr.item.id;
// simultaneous edits on different fields: both kept
const [a, b] = await Promise.all([
  D('op', { op: 'set', id, field: 'partner', value: 'LPDP', base: '' }),
  G('op', { op: 'set', id, field: 'value', value: 750000000, base: null }),
]);
ok(a.ok && b.ok, 'parallel edits on different fields both saved');
let s = await O('sync', { since: 0 }); let it = s.items.find((x) => x.id === id);
ok(it.partner === 'LPDP' && it.value === 750000000, 'both values present after parallel save');
// same field clash
const c1 = await D('op', { op: 'set', id, field: 'status', value: 'Diajukan', base: 'Persiapan' });
const c2 = await G('op', { op: 'set', id, field: 'status', value: 'Evaluasi', base: 'Persiapan' });
ok(c1.ok && c2.s === 409 && c2.current === 'Diajukan' && c2.by === 'Dina', 'same-field clash refused, reports Dina + her value');
const c3 = await G('op', { op: 'set', id, field: 'status', value: 'Evaluasi', base: 'Diajukan', force: true }); ok(c3.ok, 'Bagas chooses to keep his');
// tasks in parallel
const tasks = await Promise.all(['TOR', 'Data', 'Draft', 'Submit'].map((t, i) => (i % 2 ? D : G)('op', { op: 'task.add', id, title: t })));
ok(tasks.every((x) => x.ok), '4 tasks added at once by two people');
s = await O('sync', { since: 0 }); it = s.items.find((x) => x.id === id);
ok(Object.keys(it.tasks).length === 4, 'all 4 tasks kept: ' + Object.values(it.tasks).map((t) => t.title).join(','));
const tids = Object.keys(it.tasks);
await Promise.all([D('op', { op: 'task.set', id, task: tids[0], field: 'done', value: true, base: false }), G('op', { op: 'task.set', id, task: tids[1], field: 'done', value: true, base: false }), D('op', { op: 'note.add', id, text: 'Draf TOR dikirim ke Dr. Dzikri' })]);
s = await O('sync', { since: 0 }); it = s.items.find((x) => x.id === id);
ok(Object.values(it.tasks).filter((t) => t.done).length === 2 && Object.keys(it.notes).length === 1, 'two ticks + a note at once all kept');
// viewer
const vv = await V('op', { op: 'set', id, field: 'partner', value: 'X', base: 'LPDP' }); ok(vv.s === 403, 'viewer cannot edit');
ok((await V('access')).s === 403, 'viewer cannot read access log');
ok((await D('op', { op: 'delete', id })).s === 403, 'editor cannot delete');
// access log
const acc = await O('access'); ok(acc.entries.some((e) => e.kind === 'wrong-code') && acc.entries.filter((e) => e.kind === 'login').length >= 4, 'access log has logins and the wrong try');
// revoke
await O('members', { op: 'revoke', id: 'bagas' });
ok((await G('sync', { since: 0 })).s === 401, 'revoked Bagas is signed out at once');
ok((await login('590183')).r === 401, 'revoked code refused');
// history
const h = await O('history?item=' + id); ok(h.log.length >= 8, 'item history has ' + h.log.length + ' lines');
console.log(h.log.slice(0, 5).map((l) => l.who + ' ' + l.text).join('\n'));
// presence
await D('sync', { since: 0, view: 'item:' + id, editing: id + '.summary' });
s = await O('sync', { since: 0 }); ok(s.presence.some((p) => p.name === 'Dina' && p.editing === id + '.summary'), 'owner sees Dina editing the summary');
// rate limit
for (let i = 0; i < 8; i++) await login('000001');
ok((await login('482915')).r === 429, 'after 8 wrong tries even a right code waits');
