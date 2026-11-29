export type JenisBulkInsert = 'KELAS_LAB' | 'PRAKTIKAN' | 'ASISTEN';

export type StatusBarisBulk = 'PENDING' | 'ACCEPTED' | 'DENIED';

export type FilterPeriodeDashboard = 'HARI' | 'MINGGU' | 'BULAN';

export interface BarisBulkBase<T> {
  idBaris: string;
  nomorBaris: number;
  data: Partial<T>;
  status: StatusBarisBulk;
  pesanError: string[];
  lengkap: boolean;
}

export interface InputBulkKelasLab {
  namaPraktikum: string;
  kodeKelas: string;
  kodeLab: string;
  namaLab: string;
  lokasiGedung: string;
  latitude: number;
  longitude: number;
  radiusPresensi: number;
  gracePeriodMenit: number;
  nominalDenda: number;
}

export interface InputBulkPraktikan {
  nim: string;
  nama: string;
  email: string;
  kodePeserta?: string;
}

export interface InputBulkAsisten {
  nim: string;
  nama: string;
  email: string;
}

export type BarisBulkKelasLab = BarisBulkBase<InputBulkKelasLab>;
export type BarisBulkPraktikan = BarisBulkBase<InputBulkPraktikan>;
export type BarisBulkAsisten = BarisBulkBase<InputBulkAsisten>;

export interface HasilSimpanBulk {
  totalDiproses: number;
  berhasil: number;
  gagal: number;
  detailGagal: {
    nomorBaris: number;
    pesan: string;
  }[];
}

export interface InputPindahPeserta {
  idKeanggotaan: string;
  uidPengguna: string;
  peran: 'PRAKTIKAN' | 'ASISTEN';
  kelasIdAsal: string;
  kelasIdTujuan: string;
}

export interface StatusKegiatanLab {
  idLab: string;
  kodeLab: string;
  namaLab: string;
  lokasiGedung: string;
  statusSaatIni: 'BERLANGSUNG' | 'AKAN_DATANG' | 'KOSONG';
  sesiAktifJudul: string | null;
  sesiBerikutnyaJudul: string | null;
  waktuPelaksanaan: string | null;
  jumlahPraktikan: number;
}

export interface RiwayatKegiatanLab {
  idSesi: string;
  idLab: string;
  kodeLab: string;
  namaLab: string;
  namaPraktikum: string;
  judulSesi: string;
  waktuMulai: Date;
  waktuSelesai: Date | null;
  jumlahHadir: number;
  jumlahTotal: number;
}

export interface ItemRiwayatDenda {
  idTagihan: string;
  uidPraktikan: string;
  namaPraktikan: string;
  nimPraktikan: string;
  idLab: string;
  kodeLab: string;
  namaPraktikum: string;
  judulSesi: string;
  nominal: number;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  waktuTagihan: Date;
  waktuBayar: Date | null;
}

export interface RingkasanDashboardAslab {
  totalLaboratorium: number;
  laboratoriumAktif: number;
  totalPraktikan: number;
  sesiBerlangsung: number;
  sesiAkanDatang: number;
  totalNominalDenda: number;
  totalDendaLunas: number;
  totalDendaPending: number;
}