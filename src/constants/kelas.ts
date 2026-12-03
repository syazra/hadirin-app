export const NOMINAL_DENDA_TETAP_RUPIAH = 5_000;

export const MAKS_ASISTEN_PER_KELAS = 2;

export const DURASI_DEFAULT_PRAKTIKUM_MENIT = 120;

export const DAFTAR_HARI_PRAKTIKUM = [
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
] as const;

export type HariPraktikum = (typeof DAFTAR_HARI_PRAKTIKUM)[number];