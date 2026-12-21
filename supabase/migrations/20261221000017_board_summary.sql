-- The short text beside each Board of Directors card on About, editable in the console (Khai, 21 Dec 2026).
-- Empty = the first two sentences of the biography, as before. Bu Nitha's is filled with the text IEEF sent.
alter table public.people add column if not exists summary_en text;
alter table public.people add column if not exists summary_id text;
update public.people set
  summary_en = 'Nitha Pricillia, S.E., M.M., Ph.D. (Cand.) is the Director of Operations at the Institute for Energy, Economics, and Finance (IEEF) and a lecturer at BINUS University. Her expertise encompasses risk management, governance, compliance, sustainability, and organizational management, with extensive experience in professional development, capacity building, and academic research.',
  summary_id = 'Nitha Pricillia, S.E., M.M., Ph.D. (Cand.) adalah Direktur Operasional di Institute for Energy, Economics, and Finance (IEEF) dan dosen di BINUS University. Keahliannya mencakup manajemen risiko, tata kelola, kepatuhan, keberlanjutan, dan manajemen organisasi, dengan pengalaman luas dalam pengembangan profesional, peningkatan kapasitas, dan penelitian akademik.'
 where slug = 'nitha-pricillia-se-mm-phd-cand' and summary_en is null;
