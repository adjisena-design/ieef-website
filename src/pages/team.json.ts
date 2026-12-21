// Team list for the IEEF progress board (progress.ieef.or.id): name and a small square portrait per person,
// so each board member can be linked to their biodata here and shows the same photo. Built with the site.
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import { getPeople } from '../lib/content';
import { media } from '../lib/media';

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const base = (site?.origin ?? 'https://ieef.or.id').replace(/\/$/, '');
  const people = await getPeople();
  const out = [];
  for (const p of people) {
    let photo: string | null = null;
    const src = media(p.photo);
    try {
      if (src && typeof src !== 'string') photo = base + (await getImage({ src, width: 200, format: 'webp' })).src;
      else if (typeof src === 'string') photo = src;
    } catch { photo = typeof src === 'string' ? src : null; }
    out.push({ slug: p.slug, name: p.name, photo });
  }
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json; charset=utf-8' } });
};
