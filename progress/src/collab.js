// Shared calendar (events, email invitations, per-person calendar feed) and team announcements.
// Times are Jakarta time (WIB, UTC+7, no daylight saving); calendar files carry them in UTC.

export const MAIL_FROM = { email: 'alerts@notify.ieef.or.id', name: 'IEEF Dashboard' };
export const SITE = 'https://progress.ieef.or.id';
const WIB = 7;

const pad = (n) => String(n).padStart(2, '0');
export const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
export const isEmail = (v) => /^[^@\s<>"']+@[^@\s<>"']+\.[^@\s<>"']+$/.test(v || '');

// "2026-12-22" + "09:30" (WIB) -> "20261222T023000Z"
const utcStamp = (day, time) => {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hh - WIB, mm));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00Z`;
};
const dayStamp = (day) => day.replace(/-/g, '');
const nextDay = (day) => { const [y, m, d] = day.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + 1)); return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`; };
const nowStamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// lines longer than 75 octets are folded
const fold = (l) => { const out = []; let s = l; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };

export function eventEndDay(ev) { return ev.end_day && ev.end_day >= ev.day ? ev.end_day : ev.day; }

// One VEVENT. `people` = [{name, email}] invited (only for invitations).
function vevent(ev, { people = [], organizer = null, cancel = false } = {}) {
  const L = ['BEGIN:VEVENT', `UID:${ev.id}@progress.ieef.or.id`, `DTSTAMP:${nowStamp()}`, `SEQUENCE:${ev.seq || 0}`];
  if (ev.all_day) { L.push(`DTSTART;VALUE=DATE:${dayStamp(ev.day)}`, `DTEND;VALUE=DATE:${nextDay(eventEndDay(ev))}`); }
  else { L.push(`DTSTART:${utcStamp(ev.day, ev.start)}`, `DTEND:${utcStamp(eventEndDay(ev), ev.end || ev.start)}`); }
  L.push(`SUMMARY:${icsText(ev.title)}`);
  const desc = [ev.notes, ev.link ? 'Tautan: ' + ev.link : '', `Dibuat oleh ${ev.created_by} di ${SITE}/#/kalender`].filter(Boolean).join('\n\n');
  L.push(`DESCRIPTION:${icsText(desc)}`);
  if (ev.place) L.push(`LOCATION:${icsText(ev.place)}`);
  if (ev.link) L.push(`URL:${icsText(ev.link)}`);
  if (organizer) L.push(`ORGANIZER;CN=${icsText(organizer.name)}:mailto:${organizer.email}`);
  for (const p of people) L.push(`ATTENDEE;CN=${icsText(p.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${p.email}`);
  L.push(`STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE', 'END:VEVENT');
  return L;
}

export function calendarFile(events, { method = 'PUBLISH', name = 'Kalender IEEF', people, organizer, cancel } = {}) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//IEEF//Dashboard Progres//ID', 'CALSCALE:GREGORIAN', `METHOD:${method}`];
  // a subscribed feed names itself and asks to be refreshed hourly; an invitation does not
  if (method === 'PUBLISH') L.push(`X-WR-CALNAME:${icsText(name)}`, 'X-WR-TIMEZONE:Asia/Jakarta', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H');
  for (const ev of events) L.push(...vevent(ev, { people, organizer, cancel }));
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export function whenText(ev) {
  const [y, m, d] = ev.day.split('-').map(Number);
  const wd = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  let s = `${wd}, ${d} ${MONTHS[m - 1]} ${y}`;
  const end = eventEndDay(ev);
  if (end !== ev.day) { const [y2, m2, d2] = end.split('-').map(Number); s += ` sampai ${d2} ${MONTHS[m2 - 1]} ${y2}`; }
  return ev.all_day ? s + ' (sepanjang hari)' : `${s}, ${ev.start}${ev.end ? '–' + ev.end : ''} WIB`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Email one invitation (or cancellation) per person, so one unverified address never blocks the others.
// -> [{ id, name, ok, error }]
export async function mailInvites(env, ev, people, { cancel = false, organizer = null, changed = false } = {}) {
  if (!env.EMAIL || !people.length) return people.map((p) => ({ id: p.id, name: p.name, ok: false, error: env.EMAIL ? 'none' : 'no-mail' }));
  const method = cancel ? 'CANCEL' : 'REQUEST';
  const ics = calendarFile([ev], { method, people: people.map(({ name, email }) => ({ name, email })), organizer: organizer || { name: MAIL_FROM.name, email: MAIL_FROM.email }, cancel });
  const when = whenText(ev);
  const head = cancel ? 'Dibatalkan' : changed ? 'Diperbarui' : 'Undangan';
  const subject = `${head}: ${ev.title} · ${when}`.slice(0, 200);
  const rows = [['Waktu', when], ev.place ? ['Tempat', ev.place] : null, ev.link ? ['Tautan', ev.link] : null, ['Dari', ev.created_by]].filter(Boolean);
  const text = [cancel ? `Agenda ini dibatalkan.` : changed ? 'Agenda ini diperbarui.' : 'Anda diundang ke agenda tim IEEF.', '', ev.title, ...rows.map(([k, v]) => `${k}: ${v}`),
    ev.notes ? '\n' + ev.notes : '', '', `Kalender tim: ${SITE}/#/kalender`].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#13283f">
<p style="margin:0 0 4px;color:#0f7466;font-size:12px;font-weight:bold;letter-spacing:.1em;text-transform:uppercase">${esc(head)} · Kalender IEEF</p>
<h2 style="margin:0 0 12px;color:#083868;font-size:20px">${esc(ev.title)}</h2>
<table style="border-collapse:collapse;margin:0 0 14px">${rows.map(([k, v]) => `<tr><td style="padding:2px 16px 2px 0;color:#55606a">${k}</td><td style="padding:2px 0">${k === 'Tautan' ? `<a href="${esc(v)}" style="color:#083868">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}</table>
${ev.notes ? `<div style="white-space:pre-wrap;margin:0 0 14px">${esc(ev.notes)}</div>` : ''}
<p style="margin:0"><a href="${SITE}/#/kalender" style="color:#083868">Buka kalender tim</a></p></div>`;
  const content = new TextEncoder().encode(ics);
  return Promise.all(people.map(async (p) => {
    try {
      await env.EMAIL.send({
        from: MAIL_FROM, to: { email: p.email, name: p.name }, subject, text, html,
        attachments: [{ content, filename: cancel ? 'batal.ics' : 'undangan.ics', type: `text/calendar; charset=utf-8; method=${method}`, disposition: 'attachment' }],
      });
      return { id: p.id, name: p.name, ok: true };
    } catch (e) {
      console.error('invite send failed', p.email, e?.code, e?.message);
      return { id: p.id, name: p.name, ok: false, error: String(e?.code || e?.message || 'error') };
    }
  }));
}
