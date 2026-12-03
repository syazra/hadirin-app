import type { HariPraktikum } from '../constants/kelas';
import type { KodeLab } from './aslab';

export type Peran = 'PRAKTIKAN' | 'ASISTEN' | 'ASLAB';
export * from './aslab';

export type StatusSesi =
  | 'BELUM_DIBUKA'
  | 'DIBUKA'
  | 'DITUTUP';

export type StatusKeanggotaan =
  | 'AKTIF'
  | 'NONAKTIF';

export type PeranKeanggotaan =
  | 'PRAKTIKAN'
  | 'ASISTEN';

export type StatusIzin =
  | 'MENUNGGU'
  | 'DISETUJUI'
  | 'DITOLAK';

export type StatusAi =
  | 'BELUM'
  | 'SUKSES'
  | 'GAGAL';

export type SentimenLokal = 'POSITIF' | 'NETRAL' | 'NEGATIF';

export type StatusSentimenLokal = 'SUKSES' | 'GAGAL' | 'TIDAK_DIKENAL';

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

export type StatusPembayaranTagihan =
  | 'UNPAID'
  | 'PENDING'
  | 'PAID'
  | 'FAILED';

export type StatusTransaksiMidtrans =
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED';

export type AlasanGagal =
  | 'BELUM_DIBUKA'
  | 'BELUM_DIMULAI'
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
  | 'DUPLIKAT_DATA'
  | 'JADWAL_BENTROK'
  | 'PERAN_TIDAK_SESUAI'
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
  /** Format gabungan: "<mataKuliah> <kodeKelas> - <tahun>", contoh: "Jaringan Komputer C1 - 2026" */
  namaPraktikum: string;
  mataKuliah?: string;
  kodeKelas?: string;
  tahun?: number;
  /** Hari rutin pelaksanaan kelas, contoh: "Senin" */
  hari?: HariPraktikum | string;
  /** Jam mulai rutin format HH:mm, contoh: "08:00" */
  jamMulai?: string;
  /** Jam selesai rutin format HH:mm (default +2 jam dari jamMulai), contoh: "10:00" */
  jamSelesai?: string;
  /** UID asisten utama (kompatibilitas mundur; selalu sinkron dengan asistenUids[0]) */
  asistenUid: string;
  /** Daftar UID asisten yang bertugas pada kelas ini (maksimal 2 asisten) */
  asistenUids?: string[];
  labId?: string | null;
  kodeLab?: KodeLab | null;
  gracePeriodMenit: number;
  nominalDenda: number;
  diarsipkan: boolean;
  dibuatPada: Date | null;
  diperbaruiPada?: Date | null;
}

export interface Laboratorium {
  idLab: string;
  kodeLab: KodeLab;
  nama: string;
  /** Nama lengkap ruangan. Dipakai untuk data baru; fallback tetap ke nama. */
  namaLab?: string;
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
  /** Default 'PRAKTIKAN' untuk dokumen lama yang belum memiliki field peran */
  peran?: PeranKeanggotaan;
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
  openedAt?: Date | null;
  closedAt?: Date | null;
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
  denda?: {
    idTagihan: string;
    nominal: number;
    keterlambatanMenit: number;
  } | null;
}

export interface TagihanDenda {
  idTagihan: string;
  presensiId: string;
  sesiId: string;
  kelasId: string;
  uid: string;
  asistenUid: string | null;
  namaMahasiswa: string | null;
  nim: string | null;
  namaKelas: string | null;
  kodeKelas: string | null;
  judulSesi: string | null;
  nominal: number;
  statusPembayaran: StatusPembayaranTagihan;
  keterlambatanMenit: number;
  gracePeriodMenit: number;
  waktuMulaiSesi: Date | null;
  batasWaktuHadir: Date | null;
  waktuHadir: Date | null;
  latestOrderId: string | null;
  latestPaymentStatus: string | null;
  dibuatPada: Date | null;
  diperbaruiPada: Date | null;
  lunasPada: Date | null;
}

export interface PembayaranDenda {
  orderId: string;
  tagihanId: string;
  presensiId: string;
  sesiId: string;
  kelasId: string;
  uid: string;
  asistenUid: string | null;
  namaMahasiswa: string | null;
  nim: string | null;
  namaKelas: string | null;
  judulSesi: string | null;
  nominal: number;
  status: StatusTransaksiMidtrans;
  midtransTransactionStatus: string;
  snapToken: string | null;
  snapRedirectUrl: string | null;
  paymentType: string | null;
  midtransTransactionId: string | null;
  dibuatPada: Date | null;
  diperbaruiPada: Date | null;
  selesaiPada: Date | null;
}

export interface RingkasanKeuangan {
  totalTertagih: number;
  totalLunas: number;
  totalPending: number;
  totalBelumDibayar: number;
  totalGagal: number;
  jumlahTertagih: number;
  jumlahLunas: number;
  jumlahPending: number;
  jumlahBelumDibayar: number;
  jumlahGagal: number;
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
  sentimenLokal: SentimenLokal | null;
  statusSentimenLokal: StatusSentimenLokal | null;
  versiSentimenLokal: string | null;
  modelSentimenLokal: string | null;
  waktuSentimenLokal: Date | null;
  dibuatPada: Date | null;
}