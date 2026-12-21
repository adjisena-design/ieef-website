// Content access for every page. Reads Supabase at build time when PUBLIC_SUPABASE_URL and
// PUBLIC_SUPABASE_ANON_KEY are set (Cloudflare build); otherwise reads the snapshot in src/data/snapshot
// (local development, or before the database is connected).
import type { Lang } from '../i18n/ui';
import { LAYERS, type LayerKey } from '../data/layers';
import snapPeople from '../data/snapshot/people.json';
import snapPublications from '../data/snapshot/publications.json';
import snapNews from '../data/snapshot/news.json';
import snapCareers from '../data/snapshot/careers.json';
import snapPartners from '../data/snapshot/partners.json';
import snapDecks from '../data/snapshot/pitch_decks.json';

export type Person = {
  slug: string; name: string; layer?: LayerKey | null; layer_pos?: number;
  role_en: string | null; role_id: string | null; bio_en: string | null; bio_id: string | null;
  photo: string | null; social_url: string | null; sort: number; published: boolean;
  /** A director also listed among the Experts (top of that layer, in Board order). */
  also_expert?: boolean; expertise_en?: string | null; expertise_id?: string | null;
  /** Board of Directors: the short text beside the card on About (falls back to the bio's first sentences). */
  summary_en?: string | null; summary_id?: string | null;
};
export type Publication = {
  kind: 'policy_brief' | 'research'; slug: string; title: string;
  summary_en: string | null; summary_id: string | null; year: number | null; published_on: string | null;
  theme: 'energy' | 'social' | 'economy' | null; cover_scene: string | null; pdf_url: string | null; journal_url: string | null;
  cover: string | null; featured: boolean; sort: number; published: boolean;
};
export type News = {
  slug: string; date: string; place: string | null;
  title_en: string | null; title_id: string | null; tagline_en: string | null; tagline_id: string | null;
  summary_en: string | null; summary_id: string | null; body_en: string | null; body_id: string | null;
  image: string | null; source_label: string | null; source_url: string | null; published: boolean;
  legacy_slug?: string | null; featured?: boolean;
  /** Chosen for the home page strip under the hero (up to three). */
  on_home?: boolean;
};
export type Career = {
  slug: string; title_en: string | null; title_id: string | null; intro_en: string | null; intro_id: string | null;
  qualifications_en: string[]; qualifications_id: string[]; responsibilities_en: string[]; responsibilities_id: string[];
  notes_en: string[]; notes_id: string[]; apply_url: string | null; poster: string | null;
  is_open: boolean; sort: number; published: boolean;
};
export type PitchDeck = { title: string; released_on: string; pdf: string; pages: number | null; featured: boolean; published: boolean };
export type Partner = { name: string; logo: string | null; website_url: string | null; sort: number; published: boolean };

const URL_ = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;
export const source: 'supabase' | 'snapshot' = URL_ && KEY ? 'supabase' : 'snapshot';

// On Cloudflare (WORKERS_CI) a database error fails the build, so stale content is never published.
// Elsewhere (local machines without network access to Supabase) it falls back to the snapshot.
const IN_CI = typeof process !== 'undefined' && !!process.env.WORKERS_CI;
const cache = new Map<string, Promise<unknown[]>>();
function table<T>(name: string, order: string, snapshot: unknown[]): Promise<T[]> {
  const fromSnapshot = () => (snapshot as T[]).filter((r: any) => r.published !== false);
  if (!cache.has(name)) {
    cache.set(name, (async () => {
      if (source === 'snapshot') return fromSnapshot();
      try {
        const res = await fetch(`${URL_}/rest/v1/${name}?select=*&published=is.true&order=${order}`, {
          headers: { apikey: KEY! },
        });
        if (!res.ok) {
          const body = await res.text();
          // a table added by a newer migration that is not applied yet: keep building with the snapshot
          if (res.status === 404 && body.includes('PGRST205')) {
            console.warn(`[content] ${name}: table not in the database yet, using snapshot`);
            return fromSnapshot();
          }
          throw new Error(`Supabase ${name}: ${res.status} ${body}`);
        }
        return res.json();
      } catch (err) {
        if (IN_CI) throw err;
        console.warn(`[content] ${name}: Supabase unreachable, using snapshot (${(err as Error).message})`);
        return fromSnapshot();
      }
    })());
  }
  return cache.get(name) as Promise<T[]>;
}

/** Everyone published, in hierarchy order (layer, then place in it); people without a layer come last. */
export const getPeople = async () => {
  const rank = (p: Person) => { const i = LAYERS.findIndex((l) => l.key === p.layer); return i < 0 ? 1e6 : i * 1e3 + (p.layer_pos ?? 0); };
  return (await table<Person>('people', 'sort.asc', snapPeople)).slice().sort((a, b) => rank(a) - rank(b));
};
const byPos = (a: Person, b: Person) => (a.layer_pos ?? 0) - (b.layer_pos ?? 0);
/** People in a layer, in order. Experts also lists the directors marked also_expert, first, in Board order. */
export const inLayer = (people: Person[], key: LayerKey) => {
  const own = people.filter((p) => p.layer === key).sort(byPos);
  return key === 'expert' ? [...people.filter((p) => p.layer === 'directors' && p.also_expert).sort(byPos), ...own] : own;
};
export const getPublications = () => table<Publication>('publications', 'sort.asc', snapPublications);
export const getNews = async () =>
  (await table<News>('news', 'date.desc', snapNews)).slice().sort((a, b) => b.date.localeCompare(a.date));
/** The pinned headline article, or the newest one when none is pinned. */
export const headlineNews = (items: News[]) => items.find((n) => n.featured) ?? items[0];
/** The home page strip: the articles the team chose (up to three, newest first), topped up with the newest ones. */
export const homeNews = (items: News[], count = 3) => {
  const chosen = items.filter((n) => n.on_home).slice(0, count);
  return [...chosen, ...items.filter((n) => !chosen.includes(n))].slice(0, count);
};
export const getCareers = () => table<Career>('careers', 'sort.asc', snapCareers);
/** The live pitch deck: the version marked live, or the newest published one. */
export const getPitchDeck = async () => {
  const decks = await table<PitchDeck>('pitch_decks', 'released_on.desc', snapDecks);
  return decks.find((d) => d.featured) ?? decks[0] ?? null;
};
export const getPartners = () => table<Partner>('partners', 'sort.asc', snapPartners);

export async function getBriefs() {
  return (await getPublications()).filter((p) => p.kind === 'policy_brief').sort((a, b) => a.sort - b.sort);
}
export async function getResearch() {
  return (await getPublications()).filter((p) => p.kind === 'research')
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.sort - b.sort);
}

/** Pick the field for the current language, falling back to the other language. */
export function pick<T extends Record<string, any>>(row: T, field: string, lang: Lang): any {
  const own = row[`${field}_${lang}`];
  const other = row[`${field}_${lang === 'en' ? 'id' : 'en'}`];
  const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);
  return empty(own) ? other : own;
}

/** Split stored text into paragraphs. */
export const paragraphs = (text: string | null | undefined) =>
  (text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

export function formatDate(iso: string | null, lang: Lang, style: 'short' | 'long' = 'short') {
  if (!iso) return '';
  return new Date(iso + 'T00:00:00').toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB',
    { day: 'numeric', month: style === 'short' ? 'short' : 'long', year: 'numeric' });
}
