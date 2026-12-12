// Site-wide search index, built with the site and fetched by the nav search the first time it opens.
// Internal links are stored without the language prefix; the nav adds "/id" for Indonesian pages.
import type { APIRoute } from 'astro';
import { NAV, DASHBOARDS, t, type Lang } from '../i18n/ui';
import { getNews, getBriefs, getResearch, getPeople, getCareers } from '../lib/content';

export const prerender = true;

type Entry = {
  k: 'page' | 'news' | 'brief' | 'research' | 'person' | 'career' | 'dashboard';
  t: Record<Lang, string>;      // title per language
  p?: string;                    // internal path (English form)
  u?: string;                    // external link
  q?: string;                    // extra text matched but not shown
  d?: string;                    // date, newest first among equals
};

const clip = (s: string | null | undefined, n = 240) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const both = (en: string | null | undefined, id: string | null | undefined) => ({ en: en || id || '', id: id || en || '' });

export const GET: APIRoute = async () => {
  const [news, briefs, research, people, careers] = await Promise.all([getNews(), getBriefs(), getResearch(), getPeople(), getCareers()]);
  const out: Entry[] = [];

  for (const item of NAV) {
    for (const n of [item, ...(item.children ?? [])]) out.push({ k: 'page', t: { en: t('en', n.key), id: t('id', n.key) }, p: n.path });
  }
  out.push({ k: 'page', t: { en: t('en', 'nav.contact'), id: t('id', 'nav.contact') }, p: '/contact-us', q: 'email address ieef@ieef.or.id kontak alamat' });

  for (const n of news) out.push({
    k: 'news', t: both(n.title_en, n.title_id), p: `/news/${n.slug}`, d: n.date,
    q: clip([n.summary_en, n.summary_id, n.place].filter(Boolean).join(' ')),
  });
  for (const b of briefs) out.push({
    k: 'brief', t: { en: b.title, id: b.title }, u: b.pdf_url ?? b.journal_url ?? undefined, p: b.pdf_url || b.journal_url ? undefined : '/policy-brief',
    d: b.published_on ?? (b.year ? String(b.year) : undefined), q: clip([b.summary_en, b.summary_id, b.theme].filter(Boolean).join(' ')),
  });
  for (const r of research) out.push({
    k: 'research', t: { en: r.title, id: r.title }, u: r.journal_url ?? r.pdf_url ?? undefined, p: r.journal_url || r.pdf_url ? undefined : '/research-publication',
    d: r.year ? String(r.year) : undefined, q: clip([r.summary_en, r.summary_id].filter(Boolean).join(' ')),
  });
  for (const m of people) out.push({ k: 'person', t: { en: m.name, id: m.name }, p: `/team/${m.slug}`, q: clip([m.role_en, m.role_id].filter(Boolean).join(' '), 160) });
  for (const c of careers) out.push({ k: 'career', t: both(c.title_en, c.title_id), p: `/career/${c.slug}`, q: clip([c.intro_en, c.intro_id].filter(Boolean).join(' ')) });
  for (const d of DASHBOARDS) out.push({ k: 'dashboard', t: { en: d.title.en, id: d.title.id }, u: d.url, q: `${d.tag.en} ${d.tag.id}` });

  return new Response(JSON.stringify(out.filter((e) => e.t.en)), { headers: { 'content-type': 'application/json; charset=utf-8' } });
};
