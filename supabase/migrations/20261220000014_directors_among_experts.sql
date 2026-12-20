-- Dr Dzikri asked (20 Dec 2026) that he and Bu Nitha also appear among the Experts, not only on the Board of Directors,
-- and that every caption in Experts names the person's expertise only (no job titles).
-- A director with also_expert = true is listed at the top of Experts too, in Board order, with the expertise caption.
-- Their place on the board is still people.layer / layer_pos; this does not create a second row.
alter table public.people add column if not exists also_expert boolean not null default false;
alter table public.people add column if not exists expertise_en text;
alter table public.people add column if not exists expertise_id text;

update public.people set also_expert = true,
  expertise_en = 'Energy Economics, Finance and Electricity Policy',
  expertise_id = 'Ekonomi Energi, Keuangan, dan Kebijakan Ketenagalistrikan'
 where slug = 'ir-dzikri-firmansyah-hakam-st-pgdip-msc-phd-cfpr';

update public.people set also_expert = true,
  role_en = 'Director of Operations, IEEF', role_id = 'Direktur Operasional, IEEF',
  expertise_en = 'Risk Management, Governance and Sustainability',
  expertise_id = 'Manajemen Risiko, Tata Kelola, dan Keberlanjutan'
 where slug = 'nitha-pricillia-se-mm-phd-cand';

-- experts' captions: expertise only
update public.people set role_en = 'Public Policy, Energy Transition and Sustainable Investment',
  role_id = 'Kebijakan Publik, Transisi Energi, dan Investasi Berkelanjutan'
 where slug = 'yudo-anggoro-stmsmphd';
update public.people set role_en = 'Finance and Islamic Finance', role_id = 'Keuangan dan Keuangan Syariah'
 where slug = 'atika-irawan-smn-msc-phd-cand';
