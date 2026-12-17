// The five layers of the IEEF team, top to bottom. Keys match people.layer; a person is in one layer only.
export const LAYERS = [
  { key: 'directors', en: 'Board of Directors', id: 'Dewan Direksi' },
  { key: 'expert', en: 'Experts', id: 'Pakar' },
  { key: 'researcher', en: 'Researchers', id: 'Peneliti' },
  { key: 'management', en: 'Management and Administration', id: 'Manajemen dan Administrasi' },
  { key: 'advisory', en: 'Advisory Board', id: 'Dewan Penasihat' },
] as const;
export type LayerKey = (typeof LAYERS)[number]['key'];
