-- Adjisena, 25 Dec 2026: Prof. Sudarso is not to be described as a co-founder of SBM ITB.
update public.people set
  role_en = 'Former Dean, SBM ITB',
  role_id = 'Mantan Dekan, SBM ITB',
  bio_en = replace(bio_en, 'is one of the founders of the School of Business and Management, Institut Teknologi Bandung (SBM ITB), and served as its Dean from 2010 to 2020.', 'served as Dean of the School of Business and Management, Institut Teknologi Bandung (SBM ITB), from 2010 to 2020.'),
  bio_id = replace(bio_id, 'adalah salah satu pendiri Sekolah Bisnis dan Manajemen Institut Teknologi Bandung (SBM ITB), serta menjabat Dekan pada 2010–2020.', 'adalah Dekan Sekolah Bisnis dan Manajemen Institut Teknologi Bandung (SBM ITB) periode 2010–2020.')
where slug = 'sudarso-kaderi-wiryono';
