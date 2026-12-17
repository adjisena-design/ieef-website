// Cloudflare Worker in front of the static site (dist/).
import { REDIRECTS } from './redirects.js';
import { NOTIFY_PATH, handleNotify } from './notify.js';
import { PORTRAIT_PATH, handlePortrait } from './portrait.js';
// Team preview: if the PREVIEW_PASSWORD variable is set in Cloudflare, visitors must enter it.
// At public launch, delete PREVIEW_PASSWORD in Cloudflare (Settings -> Variables and Secrets).
export default {
  // Keep the free Supabase project awake: it pauses after 7 days without requests.
  async scheduled(_event, env, ctx) {
    if (!env.PUBLIC_SUPABASE_URL || !env.PUBLIC_SUPABASE_ANON_KEY) return;
    ctx.waitUntil(fetch(`${env.PUBLIC_SUPABASE_URL}/rest/v1/partners?select=name&limit=1`, {
      headers: { apikey: env.PUBLIC_SUPABASE_ANON_KEY },
    }));
  },

  async fetch(request, env) {
    // email alert for new contact-form messages (called by Supabase; protected by its own secret)
    if (new URL(request.url).pathname === NOTIFY_PATH) return handleNotify(request, env);
    const password = env.PREVIEW_PASSWORD;
    if (password && !isAuthorised(request, password)) {
      return new Response('IEEF website preview - team access only.', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Basic realm="IEEF preview", charset="UTF-8"', 'Cache-Control': 'no-store' },
      });
    }
    { const t = new URL(request.url).pathname.match(/^\/cutout-test-run\/([0-3])$/);   // throwaway test branch only
      if (t) { const a = await env.ASSETS.fetch(new URL(`/cutout-test/${t[1]}.jpg`, request.url)); const o = await env.IMAGES.input(a.body).transform({ segment: 'foreground' }).output({ format: 'image/png' }); return o.response(); } }
    // background removal for team portraits (console staff only)
    if (new URL(request.url).pathname === PORTRAIT_PATH) return handlePortrait(request, env);
    // permanent redirects from the old site's addresses (also /id/ versions), ignoring case and trailing slash
    const url = new URL(request.url);
    const isId = url.pathname === '/id' || url.pathname.startsWith('/id/');
    const bare = (isId ? url.pathname.slice(3) : url.pathname).toLowerCase().replace(/\/+$/, '') || '/';
    const target = REDIRECTS[bare];
    if (target) return Response.redirect(new URL((isId ? '/id' : '') + target, url.origin).toString(), 301);
    return env.ASSETS.fetch(request);
  },
};

function isAuthorised(request, password) {
  const [scheme, encoded] = (request.headers.get('Authorization') || '').split(' ');
  if (scheme !== 'Basic' || !encoded) return false;
  try {
    const decoded = atob(encoded);
    return decoded.slice(decoded.indexOf(':') + 1) === password;
  } catch {
    return false;
  }
}
