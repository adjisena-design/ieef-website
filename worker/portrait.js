// Background removal for team portraits (console -> Team -> Portrait).
// Cloudflare Images does the cutout (segment: foreground, BiRefNet). Counts as one Images transformation per photo.
// Only signed-in console staff can call it: the caller's Supabase session is checked with console_me().
export const PORTRAIT_PATH = '/api/portrait-cutout';
const MAX_BYTES = 8 * 1024 * 1024;
const fail = (status, message) => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handlePortrait(request, env) {
  if (request.method !== 'POST') return fail(405, 'Use POST.');
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail(403, 'Not allowed from this site.');
  if (!/^image\/(jpeg|png|webp)$/.test(request.headers.get('Content-Type') || '')) return fail(415, 'Send a JPG, PNG or WebP photo.');
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BYTES) return fail(413, 'The photo is too large.');
  if (!(await isStaff(request, env))) return fail(401, 'Your session ended. Sign in to the console again.');
  if (!env.IMAGES) return fail(503, 'Background removal is not set up on this site yet.');

  const photo = await request.arrayBuffer();
  if (!photo.byteLength) return fail(400, 'The photo is empty.');
  if (photo.byteLength > MAX_BYTES) return fail(413, 'The photo is too large.');
  try {
    const out = await env.IMAGES.input(new Blob([photo]).stream())
      .transform({ segment: 'foreground' })
      .output({ format: 'image/png' });
    return out.response({ headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('portrait cutout failed', e?.code, e?.message);
    // 9422: the month's free transformations are used up
    if (String(e?.code ?? e?.message).includes('9422')) return fail(429, "This month's free background removals are used up.");
    return fail(502, 'The background could not be removed from this photo.');
  }
}

async function isStaff(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer \S+$/.test(auth)) return false;
  const res = await fetch(`${env.PUBLIC_SUPABASE_URL}/rest/v1/rpc/console_me`, {
    method: 'POST', body: '{}',
    headers: { apikey: env.PUBLIC_SUPABASE_ANON_KEY, Authorization: auth, 'Content-Type': 'application/json' },
  });
  if (!res.ok) return false;
  const me = await res.json().catch(() => null);
  return !!me?.id;
}
