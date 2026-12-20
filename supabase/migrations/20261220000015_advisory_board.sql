-- Advisory Board, as given by Dr Dzikri (20 Dec 2026). Prof. Kama Abdul Hakam follows once his portrait is in.
insert into public.people (slug, name, role_en, role_id, bio_en, bio_id, photo, social_url, sort, published, layer, layer_pos)
values (
  'iman-harymawan-se-mba-phd',
  'Prof. Iman Harymawan, S.E., MBA., Ph.D.',
  'Professor of Accounting, Universitas Airlangga',
  'Guru Besar Akuntansi, Universitas Airlangga',
  E'Iman Harymawan is a Professor in the Department of Accounting, Faculty of Economics and Business, Universitas Airlangga. He heads the Center for Environmental, Social, and Governance Studies (CESGS) and serves as Director of Airlangga Global Engagement. He is Editor-in-Chief of the Asian Journal of Accounting Research and a Senior Fellow of the Centre for Governance and Sustainability at the National University of Singapore.\n\nHis research covers corporate governance, auditing, financial reporting and sustainability (ESG) accounting. He holds a Ph.D. from City University of Hong Kong, an MBA from National Cheng Kung University, and a bachelor''s degree in accounting from Universitas Airlangga.',
  E'Iman Harymawan adalah Guru Besar di Departemen Akuntansi, Fakultas Ekonomi dan Bisnis, Universitas Airlangga. Ia memimpin Center for Environmental, Social, and Governance Studies (CESGS) dan menjabat Direktur Airlangga Global Engagement. Ia juga Editor-in-Chief Asian Journal of Accounting Research serta Senior Fellow di Centre for Governance and Sustainability, National University of Singapore.\n\nPenelitiannya mencakup tata kelola perusahaan, audit, pelaporan keuangan, dan akuntansi keberlanjutan (ESG). Ia meraih gelar Ph.D. dari City University of Hong Kong, MBA dari National Cheng Kung University, dan sarjana akuntansi dari Universitas Airlangga.',
  'repo:migrated/people/iman-harymawan-se-mba-phd.webp',
  'https://www.linkedin.com/in/iman-harymawan/',
  14, true, 'advisory', 2)
on conflict (slug) do nothing;
