export type Peran = 'PRAKTIKAN' | 'ASISTEN' | 'ASLAB';
export * from './aslab';

export type StatusSesi =
  | 'BELUM_DIBUKA'
  | 'DIBUKA'
  | 'DITUTUP';

export type StatusKeanggotaan =
  | 'AKTIF'
  | 'NONAKTIF';

export type StatusIzin =
  | 'MENUNGGU'
  | 'DISETUJUI'
  | 'DITOLAK';

export type StatusAi =
  | 'BELUM'
  | 'SUKSES'
  | 'GAGAL';

export type KategoriIzin =
  | 'SAKIT'
  | 'IZIN'
  | 'ALPHA';

export type StatusRekap =
  | 'HADIR'
  | 'SAKIT'
  | 'IZIN'
  | 'ALPHA'
  | 'BELUM_HADIR';

export type AlasanGagal =
  | 'BELUM_DIBUKA'
  | 'SUDAH_DITUTUP'
  | 'SUDAH_PRESENSI'
  | 'QR_TIDAK_VALID'
  | 'BUKAN_ANGGOTA'
  | 'ADA_IZIN'
  | 'SUDAH_HADIR'
  | 'SUDAH_ADA_IZIN'
  | 'SUDAH_DIPUTUSKAN'
  | 'DATA_TIDAK_DITEMUKAN'
  | 'TIDAK_BERWENANG'
  | 'INPUT_TIDAK_VALID'
  | 'PESERTA_SUDAH_AKTIF'
  | 'DATA_DIARSIPKAN'
  | 'PROFIL_BELUM_LENGKAP'
  | 'AUTENTIKASI_GAGAL'
  | 'JARINGAN'
  | 'TIMEOUT'
  | 'KUOTA_HABIS'
  | 'RESPONS_TIDAK_VALID'
  | 'TIDAK_DIKENAL';

export type Hasil<T = void> =
  | { ok: true; data: T }
  | { ok: false; alasan: AlasanGagal; pesan: string };

export interface Pengguna {
  uid: string;
  nama: string;
  nim: string;
  email: string;
  peran: Peran;
  kodePeserta: string;
  dibuatPada: Date | null;
}

export interface Kelas {
  idKelas: string;
  namaPraktikum: string;
  asistenUid: string;
  labId?: string | null;
  gracePeriodMenit: number;
  nominalDenda: number;
  diarsipkan: boolean;
  dibuatPada: Date | null;
  diperbaruiPada?: Date | null;
}

export interface Laboratorium {
  idLab: string;
  kodeLab: string;
  nama: string;
  lokasiGedung: string;
  latitude: number;
  longitude: number;
  radiusPresensi: number;
  aktif: boolean;
}

export interface Keanggotaan {
  idKeanggotaan: string;
  kelasId: string;
  uid: string;
  nama: string;
  nim: string;
  status: StatusKeanggotaan;
}

export interface Sesi {
  idSesi: string;
  kelasId: string;
  namaPraktikum?: string;
  judul: string;
  labId?: string | null;
  lokasi?: string;
  waktuMulai: Date;
  waktuSelesai: Date | null;
  statusSesi: StatusSesi;
  diarsipkan: boolean;
  dibuatPada?: Date | null;
  diperbaruiPada?: Date | null;
}

export interface Presensi {
  idPresensi: string;
  sesiId: string;
  kelasId: string;
  uid: string;
  waktuHadir: Date | null;
}

export interface Izin {
  idIzin: string;
  sesiId: string;
  kelasId: string;
  uid: string;
  alasan: string;
  statusIzin: StatusIzin;
  diperiksaOleh: string | null;
  waktuPeriksa: Date | null;
  kategoriAi: KategoriIzin | null;
  versiKategoriAi?: string | null;
  statusAi: StatusAi;
  modelAi: string | null;
  waktuAi: Date | null;
  dibuatPada: Date | null;
}
