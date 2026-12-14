// New contact-form message -> email alert to the external-relations team.
// Called by the Supabase trigger cms.notify_contact_message() (pg_net) right after a row is
// inserted into public.contact_messages. The caller must send the shared secret NOTIFY_SECRET.
// Recipients and sender are fixed here; the send_email binding in wrangler.jsonc allows only them.

export const NOTIFY_PATH = '/api/notify/contact-message';

// Each address must be a verified destination in IEEF's Cloudflare Email Routing.
// The IEEF inbox uses the +ieefalerts alias: Cloudflare refused the plain account-owner address.
// One email per address, so a recipient who has not verified yet doesn't block the others.
const RECIPIENTS = ['ganeshaeconomics+ieefalerts@gmail.com', 'khairilinsanbintang@gmail.com', 'ihdafarhatunnisak@gmail.com'];
// notify.ieef.or.id is an Email Routing subdomain; the root ieef.or.id mail stays on Hostinger.
const FROM = { email: 'alerts@notify.ieef.or.id', name: 'IEEF Website' };
const CONSOLE_URL = 'https://ieef.or.id/console/';

export async function handleNotify(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = env.NOTIFY_SECRET;
  if (!secret || !env.EMAIL || !safeEqual(request.headers.get('x-notify-secret') || '', secret)) {
    return new Response('Forbidden', { status: 403 });
  }
  let m;
  try { m = await request.json(); } catch { return new Response('Bad request', { status: 400 }); }
  if (!m || typeof m.name !== 'string' || typeof m.message !== 'string') return new Response('Bad request', { status: 400 });

  const name = clip(m.name, 120);
  const org = clip(m.organization, 200);
  const category = clip(m.subject, 200) || 'General';
  const email = clip(m.email, 200);
  const when = formatWib(m.created_at);
  const text = [
    `New message on the IEEF website contact form.`,
    ``,
    `Category: ${category}`,
    `From: ${name}${org ? ` (${org})` : ''}`,
    `Email: ${email}`,
    `Received: ${when}`,
    ``,
    clip(m.message, 5000),
    ``,
    `Open the console: ${CONSOLE_URL}`,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#14213d">
<p style="margin:0 0 12px">New message on the IEEF website contact form.</p>
<table style="border-collapse:collapse;margin:0 0 16px">
${row('Category', category)}${row('From', name + (org ? ` (${org})` : ''))}${row('Email', email)}${row('Received', when)}
</table>
<div style="white-space:pre-wrap;border-left:3px solid #1f3a68;padding:4px 0 4px 12px;margin:0 0 16px">${esc(clip(m.message, 5000))}</div>
<p style="margin:0"><a href="${CONSOLE_URL}" style="color:#1f3a68">Open the IEEF Console</a></p>
</div>`;

  const msg = {
    from: FROM,
    subject: `[IEEF Website] ${category}: ${name}${org ? ` · ${org}` : ''}`.slice(0, 200),
    text,
    html,
  };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) msg.replyTo = { email, name };
  const results = await Promise.all(RECIPIENTS.map(async (to) => {
    try {
      await env.EMAIL.send({ ...msg, to });
      return { to, ok: true };
    } catch (e) {
      console.error('notify send failed', to, e?.code, e?.message);
      return { to, ok: false, error: String(e?.code || e?.message || e) };
    }
  }));
  const sent = results.filter((r) => r.ok).length;
  return Response.json({ sent, results }, { status: sent ? 200 : 502 });
}

function row(k, v) {
  return `<tr><td style="padding:2px 16px 2px 0;color:#5b6475">${k}</td><td style="padding:2px 0">${esc(v)}</td></tr>`;
}
function clip(v, n) { return typeof v === 'string' ? v.trim().slice(0, n) : ''; }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function formatWib(iso) {
  const d = new Date(iso || Date.now());
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
