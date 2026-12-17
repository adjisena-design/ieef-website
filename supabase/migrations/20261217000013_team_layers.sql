-- Team hierarchy: five layers on the About page. Each person is in one layer only (or none yet), at one place in it.
-- The old "group" column stays for older builds but is no longer used by the site or the console.
alter table public.people add column if not exists layer text
  check (layer in ('directors', 'expert', 'researcher', 'management', 'advisory'));
alter table public.people add column if not exists layer_pos int not null default 0;

-- first arrangement, as given by IEEF (17 Dec 2026)
with place(slug, layer, pos) as (values
  ('ir-dzikri-firmansyah-hakam-st-pgdip-msc-phd-cfpr', 'directors', 1),
  ('nitha-pricillia-se-mm-phd-cand',                   'directors', 2),
  ('yudo-anggoro-stmsmphd',                            'expert', 1),
  ('dr-erman-a-sumirat-se-mbuss-csa-crp-cibcwm-ak',    'expert', 2),
  ('atika-irawan-smn-msc-phd-cand',                    'expert', 3),
  ('achmad-billy-zulqiyami-st-sh-mh-phd-cand',         'expert', 4),
  ('alif-hijriah-ssi-msi',                             'expert', 5),
  ('sophia-roosma-hardeny-st-mba',                     'expert', 6),
  ('khairil-insan-bintang-spd-mpd',                    'researcher', 1),
  ('ihda-farhatun-nisak-spd-mm',                       'researcher', 2),
  ('fadhil-nurilman-muhammad-sm-mba',                  'researcher', 3),
  ('anisya-nurfitri-k-spd-msm',                        'management', 1),
  ('raden-vivi-noviyanti-s-ak-m-ak',                   'management', 2))
update public.people p set layer = place.layer, layer_pos = place.pos from place where p.slug = place.slug;

-- Saves the whole arrangement in one step. p = {"directors": [ids in order], "expert": [...], ...}
-- Owner, admin and editor only; only people whose place changed are written (and logged).
create or replace function public.console_team_layout(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare st cms.staff := cms.require(array['owner', 'admin', 'editor']); n int;
begin
  if p is null or jsonb_typeof(p) <> 'object' or exists (
    select 1 from jsonb_each(p) e where e.key not in ('directors', 'expert', 'researcher', 'management', 'advisory') or jsonb_typeof(e.value) <> 'array')
  then raise exception 'Unknown team layer.'; end if;
  if exists (select 1 from jsonb_each(p) e cross join lateral jsonb_array_elements_text(e.value) x(id) group by x.id having count(*) > 1)
  then raise exception 'A person can only be in one layer.'; end if;
  with spots as (
    select x.id::uuid as id, e.key as layer, x.ord::int as pos
      from jsonb_each(p) e cross join lateral jsonb_array_elements_text(e.value) with ordinality as x(id, ord)),
  wanted as (
    select pe.id, s.layer, coalesce(s.pos, 0) as pos from public.people pe left join spots s on s.id = pe.id)
  update public.people pe set layer = w.layer, layer_pos = w.pos from wanted w
   where w.id = pe.id and (pe.layer, pe.layer_pos) is distinct from (w.layer, w.pos);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'changed', n);
end $$;
revoke execute on function public.console_team_layout(jsonb) from public, anon;
grant execute on function public.console_team_layout(jsonb) to authenticated;
