import {
  DAFTAR_HARI_PRAKTIKUM,
  MAKS_ASISTEN_PER_KELAS,
} from '@/constants/kelas';
import { BATAS_LABORATORIUM } from '@/constants/laboratorium';
import {
  DAFTAR_KODE_LAB,
  type BarisBulkAsisten,
  type BarisBulkKelasLab,
  type BarisBulkPraktikan,
  type InputBulkAsisten,
  type InputBulkKelasLab,
  type InputBulkPraktikan,
  type JenisBulkInsert,
  type KodeLab,
} from '@/types';
import {
  hitungJamSelesaiOtomatis,
  validasiJadwalKelas,
} from '@/utils/validasi-form';
import { JEDA_ANTAR_SESI_MENIT } from '@/utils/validasi-sesi';

const POLA_EMAIL_PRAKTIKAN = /^praktikan[a-z0-9._-]+@hadirin\.test$/;
const POLA_EMAIL_ASISTEN = /^asisten[a-z0-9._-]+@hadirin\.test$/;
const POLA_NIM = /^\d{6,32}$/;

export interface SlotJadwalKelas {
  idKelas?: string;
  namaPraktikum: string;
  tahun?: number;
  kodeLab: string;
  hari: string;
  jamMulai: string;
  jamSelesai: string;
}

export const TEMPLATE_CSV_BULK: Record<
  JenisBulkInsert,
  { namaFile: string; konten: string }
> = {
  KELAS_LAB: {
    namaFile: 'template-bulk-kelas-lab.csv',
    konten: [
      'mataKuliah,kodeKelas,tahun,hari,jamMulai,jamSelesai,kodeLab,gracePeriodMenit',
      'Jaringan Komputer,C1,2026,Senin,08:00,10:00,B,15',
      'Jaringan Komputer,C2,2026,Selasa,13:00,15:00,C,15',
    ].join('\n'),
  },
  PRAKTIKAN: {
    namaFile: 'template-bulk-praktikan.csv',
    konten: [
      'nim,nama,email',
      '24060124130088,Syafira Azka Ramadhani,praktikan01@hadirin.test',
      '24060124120024,Ruth Septriana Sipangkar,praktikan02@hadirin.test',
    ].join('\n'),
  },
  ASISTEN: {
    namaFile: 'template-bulk-asisten.csv',
    konten: [
      'nim,nama,email,mataKuliah,kodeKelas,tahun',
      '24060123140011,Binar Pratama,asisten01@hadirin.test,Jaringan Komputer,C1,2026',
      '24060123140012,Qilla Ananda,asisten02@hadirin.test,Jaringan Komputer,C1,2026',
    ].join('\n'),
  },
};

const tahunSekarang = new Date().getFullYear();

export function formatNamaPraktikum(
  mataKuliah: string,
  kodeKelas: string,
  tahun: number,
): string {
  return `${mataKuliah.trim()} ${kodeKelas.trim().toUpperCase()} - ${tahun}`;
}

export function isKodeLabValid(nilai: string): nilai is KodeLab {
  return (DAFTAR_KODE_LAB as readonly string[]).includes(nilai);
}

function keMenit(jam: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jam.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function normalisasiTahun(tahun: unknown): number | undefined {
  if (typeof tahun !== 'number' || !Number.isInteger(tahun)) return undefined;
  return tahun;
}

export function cariBentrokJadwal(
  kandidat: SlotJadwalKelas,
  daftarPembanding: SlotJadwalKelas[],
): SlotJadwalKelas | null {
  const mulaiA = keMenit(kandidat.jamMulai);
  const selesaiA = keMenit(kandidat.jamSelesai);
  if (mulaiA === null || selesaiA === null) return null;

  const labA = kandidat.kodeLab.trim().toUpperCase();
  const hariA = kandidat.hari.trim().toLowerCase();
  const tahunA = normalisasiTahun(kandidat.tahun);
  if (!labA || !hariA) return null;

  for (const existing of daftarPembanding) {
    if (kandidat.idKelas && existing.idKelas === kandidat.idKelas) continue;

    const tahunB = normalisasiTahun(existing.tahun);
    // Jika kedua slot punya tahun dan tahun berbeda, boleh pakai ruangan/hari/jam yang sama
    if (tahunA !== undefined && tahunB !== undefined && tahunA !== tahunB) {
      continue;
    }

    if (existing.kodeLab.trim().toUpperCase() !== labA) continue;
    if (existing.hari.trim().toLowerCase() !== hariA) continue;

    const mulaiB = keMenit(existing.jamMulai);
    const selesaiB = keMenit(existing.jamSelesai);
    if (mulaiB === null || selesaiB === null) continue;

    if (
      mulaiA < selesaiB + JEDA_ANTAR_SESI_MENIT &&
      selesaiA + JEDA_ANTAR_SESI_MENIT > mulaiB
    ) {
      return existing;
    }
  }

  return null;
}

function normalisasiHari(nilai: string): string {
  const bersih = nilai.trim().toLowerCase();
  const cocok = DAFTAR_HARI_PRAKTIKUM.find((h) => h.toLowerCase() === bersih);
  return cocok ?? nilai.trim();
}

function deteksiPemisahCsv(barisHeader: string): string {
  const jumlahTitikKoma = (barisHeader.match(/;/g) ?? []).length;
  const jumlahKoma = (barisHeader.match(/,/g) ?? []).length;
  return jumlahTitikKoma > jumlahKoma ? ';' : ',';
}

function pecahBarisCsv(baris: string, pemisah: string): string[] {
  const hasil: string[] = [];
  let nilaiSaatIni = '';
  let dalamKutip = false;

  for (let i = 0; i < baris.length; i += 1) {
    const karakter = baris[i];
    const berikut = baris[i + 1];

    if (karakter === '"') {
      if (dalamKutip && berikut === '"') {
        nilaiSaatIni += '"';
        i += 1;
      } else {
        dalamKutip = !dalamKutip;
      }
    } else if (karakter === pemisah && !dalamKutip) {
      hasil.push(nilaiSaatIni.trim());
      nilaiSaatIni = '';
    } else {
      nilaiSaatIni += karakter;
    }
  }

  hasil.push(nilaiSaatIni.trim());
  return hasil;
}

export function parseCsvKeObjek(kontenCsv: string): Record<string, string>[] {
  const teksBersih = kontenCsv.replace(/^\uFEFF/, '').trim();
  if (!teksBersih) return [];

  const barisMentah = teksBersih
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);

  if (barisMentah.length < 2) return [];

  const pemisah = deteksiPemisahCsv(barisMentah[0]);
  const headers = pecahBarisCsv(barisMentah[0], pemisah).map((h) => h.trim());

  const daftarObjek: Record<string, string>[] = [];
  for (let i = 1; i < barisMentah.length; i += 1) {
    const sel = pecahBarisCsv(barisMentah[i], pemisah);
    const semuaKosong = sel.every((nilai) => nilai.trim() === '');
    if (semuaKosong) continue;

    const objek: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (header) {
        objek[header] = (sel[idx] ?? '').trim();
      }
    });
    daftarObjek.push(objek);
  }

  return daftarObjek;
}

function parseAngkaOpsional(teks: string | undefined): number | undefined {
  if (!teks || teks.trim() === '') return undefined;
  const angka = Number(teks.trim().replace(',', '.'));
  return Number.isFinite(angka) ? angka : Number.NaN;
}

export function validasiBarisKelasLab(
  data: Partial<InputBulkKelasLab>,
  kunciDuplikatTerpakai?: Set<string>,
  slotJadwalTerpakai?: SlotJadwalKelas[],
): { pesanError: string[]; lengkap: boolean } {
  const pesanError: string[] = [];

  const mataKuliah = (data.mataKuliah ?? '').trim();
  const kodeKelas = (data.kodeKelas ?? '').trim().toUpperCase();
  const kodeLabRaw = (data.kodeLab ?? '').trim().toUpperCase();
  const hari = (data.hari ?? '').trim();
  const jamMulai = (data.jamMulai ?? '').trim();
  const jamSelesai =
    (data.jamSelesai ?? '').trim() || hitungJamSelesaiOtomatis(jamMulai);

  if (!mataKuliah) {
    pesanError.push('Mata kuliah wajib diisi.');
  }
  if (!kodeKelas) {
    pesanError.push('Kode kelas wajib diisi (contoh: C1).');
  }
  if (
    typeof data.tahun !== 'number' ||
    !Number.isInteger(data.tahun) ||
    data.tahun < tahunSekarang ||
    data.tahun > 2100
  ) {
    pesanError.push('Tahun minimal ${tahunSekarang}.');
  }

  const errJadwal = validasiJadwalKelas(hari, jamMulai, jamSelesai);
  if (errJadwal) {
    pesanError.push(errJadwal);
  }

  if (!kodeLabRaw || !isKodeLabValid(kodeLabRaw)) {
    pesanError.push(
      `Kode lab wajib salah satu dari: ${DAFTAR_KODE_LAB.join(', ')}.`,
    );
  }

  if (
    typeof data.gracePeriodMenit !== 'number' ||
    !Number.isFinite(data.gracePeriodMenit) ||
    data.gracePeriodMenit < 0 ||
    data.gracePeriodMenit > 180
  ) {
    pesanError.push('Grace period harus antara 0 dan 180 menit.');
  }

  if (data.latitude !== undefined) {
    if (
      !Number.isFinite(data.latitude) ||
      data.latitude < BATAS_LABORATORIUM.LATITUDE_MIN ||
      data.latitude > BATAS_LABORATORIUM.LATITUDE_MAKS
    ) {
      pesanError.push('Latitude tidak valid.');
    }
  }

  if (data.longitude !== undefined) {
    if (
      !Number.isFinite(data.longitude) ||
      data.longitude < BATAS_LABORATORIUM.LONGITUDE_MIN ||
      data.longitude > BATAS_LABORATORIUM.LONGITUDE_MAKS
    ) {
      pesanError.push('Longitude tidak valid.');
    }
  }

  if (data.radiusPresensi !== undefined) {
    if (
      !Number.isFinite(data.radiusPresensi) ||
      data.radiusPresensi < BATAS_LABORATORIUM.RADIUS_MIN_METER ||
      data.radiusPresensi > BATAS_LABORATORIUM.RADIUS_MAKS_METER
    ) {
      pesanError.push(
        `Radius presensi harus antara ${BATAS_LABORATORIUM.RADIUS_MIN_METER} dan ${BATAS_LABORATORIUM.RADIUS_MAKS_METER} meter.`,
      );
    }
  }

  const tahunValid =
    typeof data.tahun === 'number' && Number.isInteger(data.tahun);

  const namaKelasLengkap =
    mataKuliah && kodeKelas && tahunValid
      ? formatNamaPraktikum(mataKuliah, kodeKelas, Number(data.tahun))
      : `${mataKuliah || 'Kelas'} ${kodeKelas}`.trim();

  if (mataKuliah && kodeKelas && tahunValid) {
    const kunci = namaKelasLengkap.toLowerCase();
    if (kunciDuplikatTerpakai) {
      if (kunciDuplikatTerpakai.has(kunci)) {
        pesanError.push(`Duplikat kelas "${namaKelasLengkap}" dalam file.`);
      } else {
        kunciDuplikatTerpakai.add(kunci);
      }
    }
  }

  if (!errJadwal && kodeLabRaw && isKodeLabValid(kodeLabRaw) && slotJadwalTerpakai) {
    const kandidatSlot: SlotJadwalKelas = {
      namaPraktikum: namaKelasLengkap,
      tahun: tahunValid ? Number(data.tahun) : undefined,
      kodeLab: kodeLabRaw,
      hari,
      jamMulai,
      jamSelesai,
    };
    const bentrok = cariBentrokJadwal(kandidatSlot, slotJadwalTerpakai);
    if (bentrok) {
      const infoTahun = bentrok.tahun ? ` (${bentrok.tahun})` : '';
      pesanError.push(
        `Bentrok jadwal atau jeda kurang dari ${JEDA_ANTAR_SESI_MENIT} menit dengan "${bentrok.namaPraktikum}"${infoTahun} di Lab ${bentrok.kodeLab} (${bentrok.hari}, ${bentrok.jamMulai}–${bentrok.jamSelesai}).`,
      );
    } else if (pesanError.length === 0) {
      slotJadwalTerpakai.push(kandidatSlot);
    }
  }

  return {
    pesanError,
    lengkap: pesanError.length === 0,
  };
}

export function validasiBarisPraktikan(
  data: Partial<InputBulkPraktikan>,
  nimTerpakai?: Set<string>,
): { pesanError: string[]; lengkap: boolean } {
  const pesanError: string[] = [];
  const nim = (data.nim ?? '').trim();
  const nama = (data.nama ?? '').trim();
  const email = (data.email ?? '').trim().toLowerCase();

  if (!nim) {
    pesanError.push('NIM praktikan wajib diisi.');
  } else if (!POLA_NIM.test(nim)) {
    pesanError.push('Format NIM harus berupa angka 6–32 digit.');
  }

  if (!nama) {
    pesanError.push('Nama praktikan wajib diisi.');
  }

  if (!email) {
    pesanError.push('Email praktikan wajib diisi.');
  } else if (!POLA_EMAIL_PRAKTIKAN.test(email)) {
    pesanError.push('Email praktikan wajib berpola praktikan{no}@hadirin.test.');
  }

  if (nim && nimTerpakai) {
    if (nimTerpakai.has(nim)) {
      pesanError.push(`Duplikat NIM ${nim} dalam file.`);
    } else {
      nimTerpakai.add(nim);
    }
  }

  return {
    pesanError,
    lengkap: pesanError.length === 0,
  };
}

export function validasiBarisAsisten(
  data: Partial<InputBulkAsisten>,
  kunciTerpakai?: {
    jumlahPerKelas: Map<string, number>;
    asistenKelasTerpakai: Set<string>;
  },
): { pesanError: string[]; lengkap: boolean } {
  const pesanError: string[] = [];
  const nim = (data.nim ?? '').trim();
  const nama = (data.nama ?? '').trim();
  const email = (data.email ?? '').trim().toLowerCase();
  const mataKuliah = (data.mataKuliah ?? '').trim();
  const kodeKelas = (data.kodeKelas ?? '').trim().toUpperCase();
  const tahun = data.tahun;

  if (!nim) {
    pesanError.push('NIM asisten wajib diisi.');
  } else if (!POLA_NIM.test(nim)) {
    pesanError.push('Format NIM harus berupa angka 6–32 digit.');
  }

  if (!nama) {
    pesanError.push('Nama asisten wajib diisi.');
  }

  if (!email) {
    pesanError.push('Email asisten wajib diisi.');
  } else if (!POLA_EMAIL_ASISTEN.test(email)) {
    pesanError.push('Email asisten wajib berpola asisten{no}@hadirin.test.');
  }

  if (!mataKuliah) {
    pesanError.push('Mata kuliah wajib diisi.');
  }

  if (!kodeKelas) {
    pesanError.push('Kode kelas wajib diisi (contoh: C1).');
  }

  if (
    typeof tahun !== 'number' ||
    !Number.isInteger(tahun) ||
    tahun < tahunSekarang ||
    tahun > 2100
  ) {
    pesanError.push('Tahun kelas minimal ${tahunSekarang}.');
  }

  if (
    kunciTerpakai &&
    mataKuliah &&
    kodeKelas &&
    typeof tahun === 'number' &&
    Number.isInteger(tahun)
  ) {
    const matkulBersih = mataKuliah.replace(/\s+/g, ' ').toLowerCase();
    const kunciKelas = `${matkulBersih}|${kodeKelas}|${tahun}`;
    const jumlahSaatIni = kunciTerpakai.jumlahPerKelas.get(kunciKelas) ?? 0;

    if (nim) {
      const kunciAsistenKelas = `${nim}|${kunciKelas}`;
      if (kunciTerpakai.asistenKelasTerpakai.has(kunciAsistenKelas)) {
        pesanError.push(
          `Duplikat asisten NIM ${nim} pada kelas "${formatNamaPraktikum(mataKuliah, kodeKelas, tahun)}" dalam file.`,
        );
      } else {
        kunciTerpakai.asistenKelasTerpakai.add(kunciAsistenKelas);
      }
    }

    if (jumlahSaatIni >= MAKS_ASISTEN_PER_KELAS) {
      pesanError.push(
        `Kelas "${formatNamaPraktikum(mataKuliah, kodeKelas, tahun)}" sudah mencapai batas maksimal ${MAKS_ASISTEN_PER_KELAS} asisten dalam file.`,
      );
    } else {
      kunciTerpakai.jumlahPerKelas.set(kunciKelas, jumlahSaatIni + 1);
    }
  }

  return {
    pesanError,
    lengkap: pesanError.length === 0,
  };
}

export function parseBulkKelasLab(
  kontenCsv: string,
  defaultHeader?: {
    mataKuliah?: string;
    tahun?: number;
    slotJadwalEksisting?: SlotJadwalKelas[];
  },
): BarisBulkKelasLab[] {
  const rows = parseCsvKeObjek(kontenCsv);
  const kunciTerpakai = new Set<string>();
  const slotJadwalTerpakai: SlotJadwalKelas[] = [
    ...(defaultHeader?.slotJadwalEksisting ?? []),
  ];

  return rows.map((row, index) => {
    const nomorBaris = index + 2;
    const mataKuliah = (
      row.mataKuliah ||
      defaultHeader?.mataKuliah ||
      ''
    ).trim();
    const kodeKelas = (row.kodeKelas || '').trim().toUpperCase();
    const tahunAngka = parseAngkaOpsional(row.tahun) ?? defaultHeader?.tahun;
    const kodeLabRaw = (row.kodeLab || '').trim().toUpperCase();
    const hari = normalisasiHari(row.hari ?? '');
    const jamMulai = (row.jamMulai ?? '').trim();
    const jamSelesai =
      (row.jamSelesai ?? '').trim() || hitungJamSelesaiOtomatis(jamMulai);

    const data: Partial<InputBulkKelasLab> = {
      mataKuliah,
      kodeKelas,
      tahun: tahunAngka,
      namaPraktikum:
        mataKuliah &&
        kodeKelas &&
        typeof tahunAngka === 'number' &&
        Number.isInteger(tahunAngka)
          ? formatNamaPraktikum(mataKuliah, kodeKelas, tahunAngka)
          : undefined,
      hari,
      jamMulai,
      jamSelesai,
      kodeLab: isKodeLabValid(kodeLabRaw) ? kodeLabRaw : undefined,
      namaLab: row.namaLab ? row.namaLab.trim() : undefined,
      lokasiGedung: row.lokasiGedung ? row.lokasiGedung.trim() : undefined,
      latitude: parseAngkaOpsional(row.latitude),
      longitude: parseAngkaOpsional(row.longitude),
      radiusPresensi: parseAngkaOpsional(row.radiusPresensi),
      gracePeriodMenit: parseAngkaOpsional(row.gracePeriodMenit),
    };

    const { pesanError, lengkap } = validasiBarisKelasLab(
      data,
      kunciTerpakai,
      slotJadwalTerpakai,
    );

    return {
      idBaris: `kelas-lab-${nomorBaris}`,
      nomorBaris,
      data,
      status: 'PENDING',
      pesanError,
      lengkap,
    };
  });
}

export function parseBulkPraktikan(kontenCsv: string): BarisBulkPraktikan[] {
  const rows = parseCsvKeObjek(kontenCsv);
  const nimTerpakai = new Set<string>();

  return rows.map((row, index) => {
    const nomorBaris = index + 2;
    const data: Partial<InputBulkPraktikan> = {
      nim: (row.nim ?? '').trim(),
      nama: (row.nama ?? '').trim(),
      email: (row.email ?? '').trim().toLowerCase(),
    };

    const { pesanError, lengkap } = validasiBarisPraktikan(data, nimTerpakai);

    return {
      idBaris: `praktikan-${nomorBaris}`,
      nomorBaris,
      data,
      status: 'PENDING',
      pesanError,
      lengkap,
    };
  });
}

export function parseBulkAsisten(kontenCsv: string): BarisBulkAsisten[] {
  const rows = parseCsvKeObjek(kontenCsv);
  const kunciTerpakai = {
    jumlahPerKelas: new Map<string, number>(),
    asistenKelasTerpakai: new Set<string>(),
  };

  return rows.map((row, index) => {
    const nomorBaris = index + 2;
    const data: Partial<InputBulkAsisten> = {
      nim: (row.nim ?? '').trim(),
      nama: (row.nama ?? '').trim(),
      email: (row.email ?? '').trim().toLowerCase(),
      mataKuliah: (row.mataKuliah ?? row.namaPraktikum ?? '').trim(),
      kodeKelas: (row.kodeKelas ?? '').trim().toUpperCase(),
      tahun: parseAngkaOpsional(row.tahun),
    };

    const { pesanError, lengkap } = validasiBarisAsisten(data, kunciTerpakai);

    return {
      idBaris: `asisten-${nomorBaris}`,
      nomorBaris,
      data,
      status: 'PENDING',
      pesanError,
      lengkap,
    };
  });
}