-- Advisory Board place 3 (Adjisena, 25 Dec 2026).
-- He retired from SBM ITB in 2026, so the role names what he founded and led, not a current post.
-- Sources: his SBM ITB faculty profile (since taken offline), SBM ITB's January 2026 article on his retirement, and AACSB (August 2020).
insert into public.people (slug, name, role_en, role_id, bio_en, bio_id, photo, social_url, sort, published, layer, layer_pos)
values (
  'sudarso-kaderi-wiryono',
  'Prof. Dr. Sudarso Kaderi Wiryono',
  'Co-founder and Former Dean, SBM ITB',
  'Salah Satu Pendiri dan Mantan Dekan, SBM ITB',
  E'Sudarso Kaderi Wiryono is one of the founders of the School of Business and Management, Institut Teknologi Bandung (SBM ITB), and served as its Dean from 2010 to 2020. An educator since 1979, he taught financial management in ITB''s MBA programme from 1990 and led the school''s Business Risk and Finance expertise group. Earlier in his career he served on the Board of Directors of Garuda Indonesia (1996–1998).\n\nHis research covers risk management, financial management, and Islamic finance and banking. He holds a doctorate (1985) and a master''s degree (1982) in business administration from Université d''Aix-Marseille III, France, and a bachelor''s degree in industrial engineering from Institut Teknologi Bandung (1979).',
  E'Sudarso Kaderi Wiryono adalah salah satu pendiri Sekolah Bisnis dan Manajemen Institut Teknologi Bandung (SBM ITB), serta menjabat Dekan pada 2010–2020. Menjadi pendidik sejak 1979, ia mengajar manajemen keuangan di program MBA ITB mulai 1990 dan pernah memimpin kelompok keahlian Risiko Bisnis dan Keuangan. Sebelumnya, ia pernah menjadi anggota Direksi Garuda Indonesia (1996–1998).\n\nPenelitiannya mencakup manajemen risiko, manajemen keuangan, serta keuangan dan perbankan syariah. Ia meraih gelar doktor (1985) dan magister (1982) administrasi bisnis dari Université d''Aix-Marseille III, Prancis, serta sarjana teknik industri dari Institut Teknologi Bandung (1979).',
  'repo:migrated/people/sudarso-kaderi-wiryono.webp',
  'https://id.linkedin.com/in/sudarso-kaderi-05417225',
  16, true, 'advisory', 3)
on conflict (slug) do nothing;
