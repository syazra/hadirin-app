import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';

import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
  AkunDiprosesBulk,
  AlasanGagal,
  BarisBulkAsisten,
  BarisBulkKelasLab,
  BarisBulkPraktikan,
  Hasil,
  HasilSimpanBulk,
  InputBulkAsisten,
  InputBulkKelasLab,
  InputBulkPraktikan,
  KodeLab,
} from '@/types';
import {
  formatNamaPraktikum,
  isKodeLabValid,
  validasiBarisAsisten,
  validasiBarisKelasLab,
  validasiBarisPraktikan,
  type SlotJadwalKelas,
} from '@/utils/bulk-parser';
import { hitungJamSelesaiOtomatis } from '@/utils/validasi-form';

const KOLEKSI_KELAS = 'kelas';
const KOLEKSI_LABORATORIUM = 'laboratorium';
const MAKS_OPERASI_BATCH = 450;
const TAHUN_SEKARANG = new Date().getFullYear();

export type OpsiSimpanBulk = {
  onProgress?: (diproses: number, total: number) => void;
};

type ItemBatchKelas = {
  nomorBaris: number;
  payload: Record<string, unknown>;
};

type ResponsImportPengguna = {
  ok?: boolean;
  pesan?: string;
  data?: {
    totalDiproses?: number;
    berhasil?: number;
    gagal?: number;
    detailGagal?: { nomorBaris: number; pesan: string }[];
    akunDiproses?: AkunDiprosesBulk[];
  };
};

type InfoLabAktif = {
  petaKodeKeId: Map<KodeLab, string>;
  petaIdKeKode: Map<string, KodeLab>;
};
type SetString = Set<string>;
type FirestoreInstance = ReturnType<typeof getFirebaseServices>['db'];

function gagalBulk(
  alasan: AlasanGagal,
  pesan: string,
): Hasil<HasilSimpanBulk> {
  return { ok: false, alasan, pesan };
}

function cekTahunMinimalSekarang(tahunRaw: unknown): string | null {
  const tahun = Number(tahunRaw);
  if (!Number.isInteger(tahun)) {
    return `Tahun wajib berupa angka bulat minimal ${TAHUN_SEKARANG}.`;
  }
  if (tahun < TAHUN_SEKARANG) {
    return `Tahun minimal adalah ${TAHUN_SEKARANG} (tahun ${tahun} tidak diperbolehkan).`;
  }
  return null;
}

function ambilUrlEndpointImportPengguna(): string {
  const endpointKustom = process.env.EXPO_PUBLIC_IMPORT_PENGGUNA_URL?.trim();
  if (endpointKustom) {
    return endpointKustom.replace(/\/$/, '');
  }

  const proxyBase = process.env.EXPO_PUBLIC_GEMINI_PROXY_URL?.trim();
  if (!proxyBase) {
    throw new Error(
      'EXPO_PUBLIC_GEMINI_PROXY_URL belum diatur untuk memanggil API import pengguna.',
    );
  }

  const bersih = proxyBase.replace(/\/$/, '');
  if (bersih.endsWith('/api/import-pengguna')) {
    return bersih;
  }
  if (bersih.endsWith('/api/kategori-izin')) {
    return bersih.replace(/\/api\/kategori-izin$/, '/api/import-pengguna');
  }
  return `${bersih}/api/import-pengguna`;
}

async function muatInfoLabAktif(db: FirestoreInstance): Promise<InfoLabAktif> {
  const snap = await getDocs(
    query(collection(db, KOLEKSI_LABORATORIUM), where('aktif', '==', true)),
  );
  const petaKodeKeId: Map<KodeLab, string> = new Map();
  const petaIdKeKode: Map<string, KodeLab> = new Map();

  snap.forEach((dok) => {
    const data = dok.data();
    const kodeRaw = String(data.kodeLab ?? data.kode ?? '')
      .trim()
      .toUpperCase();
    if (isKodeLabValid(kodeRaw)) {
      if (!petaKodeKeId.has(kodeRaw)) {
        petaKodeKeId.set(kodeRaw, dok.id);
      }
      petaIdKeKode.set(dok.id, kodeRaw);
    }
  });

  return { petaKodeKeId, petaIdKeKode };
}

async function muatKelasEksisting(
  db: FirestoreInstance,
  petaIdKeKode: Map<string, KodeLab>,
): Promise<{
  namaKelasTerpakai: SetString;
  slotJadwalEksisting: SlotJadwalKelas[];
}> {
  const snap = await getDocs(collection(db, KOLEKSI_KELAS));
  const namaKelasTerpakai: SetString = new Set();
  const slotJadwalEksisting: SlotJadwalKelas[] = [];

  snap.forEach((dok) => {
    const data = dok.data();
    if (data.diarsipkan === true) return;

    const nama = String(data.namaPraktikum ?? '').trim();
    if (nama) {
      namaKelasTerpakai.add(nama.toLowerCase());
    }

    const tahunRaw = Number(data.tahun);
    const tahun = Number.isInteger(tahunRaw) ? tahunRaw : undefined;

    const kodeLabDariDok = String(data.kodeLab ?? '')
      .trim()
      .toUpperCase();
    const kodeLab = isKodeLabValid(kodeLabDariDok)
      ? kodeLabDariDok
      : petaIdKeKode.get(String(data.labId ?? '').trim());

    const hari = String(data.hari ?? '').trim();
    const jamMulai = String(data.jamMulai ?? '').trim();
    const jamSelesai = String(data.jamSelesai ?? '').trim();

    if (kodeLab && hari && jamMulai && jamSelesai) {
      slotJadwalEksisting.push({
        idKelas: dok.id,
        namaPraktikum: nama || dok.id,
        tahun,
        kodeLab,
        hari,
        jamMulai,
        jamSelesai,
      });
    }
  });

  return { namaKelasTerpakai, slotJadwalEksisting };
}

export async function simpanBulkKelasLab(
  daftarBaris: BarisBulkKelasLab[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  if (!isFirebaseAvailable) {
    return gagalBulk(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  try {
    const { db } = getFirebaseServices();
    const infoLab = await muatInfoLabAktif(db);
    const { namaKelasTerpakai, slotJadwalEksisting } =
      await muatKelasEksisting(db, infoLab.petaIdKeKode);

    const kunciDalamBatch: SetString = new Set();
    const slotTerakumulasi: SlotJadwalKelas[] = [...slotJadwalEksisting];
    const antreanBatch: ItemBatchKelas[] = [];
    let diprosesValidasi = 0;

    for (const baris of daftarBaris) {
      const raw = baris.data ?? {};
      const errTahun = cekTahunMinimalSekarang(raw.tahun);
      const cekValidasi = validasiBarisKelasLab(
        raw,
        kunciDalamBatch,
        slotTerakumulasi,
      );

      const semuaError = [
        ...(errTahun ? [errTahun] : []),
        ...cekValidasi.pesanError,
      ];

      if (semuaError.length > 0 || !cekValidasi.lengkap) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: semuaError.join(' '),
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      const kodeLabUpper = String(raw.kodeLab).trim().toUpperCase() as KodeLab;
      const labId = infoLab.petaKodeKeId.get(kodeLabUpper);

      if (!labId) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Laboratorium aktif dengan kode "${kodeLabUpper}" tidak ditemukan.`,
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      const jamMulaiBersih = String(raw.jamMulai ?? '').trim();
      const jamSelesaiBersih =
        String(raw.jamSelesai ?? '').trim() ||
        hitungJamSelesaiOtomatis(jamMulaiBersih);

      const inputLengkap: InputBulkKelasLab = {
        mataKuliah: String(raw.mataKuliah).trim(),
        kodeKelas: String(raw.kodeKelas).trim().toUpperCase(),
        tahun: Number(raw.tahun),
        hari: String(raw.hari ?? '').trim(),
        jamMulai: jamMulaiBersih,
        jamSelesai: jamSelesaiBersih,
        kodeLab: kodeLabUpper,
        namaLab: raw.namaLab,
        lokasiGedung: raw.lokasiGedung,
        latitude: raw.latitude,
        longitude: raw.longitude,
        radiusPresensi: raw.radiusPresensi,
        gracePeriodMenit: Number(raw.gracePeriodMenit),
      };

      const namaPraktikum = formatNamaPraktikum(
        inputLengkap.mataKuliah,
        inputLengkap.kodeKelas,
        inputLengkap.tahun,
      );
      const kunciNama = namaPraktikum.toLowerCase();

      if (namaKelasTerpakai.has(kunciNama)) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Kelas "${namaPraktikum}" sudah terdaftar di sistem.`,
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      namaKelasTerpakai.add(kunciNama);

      antreanBatch.push({
        nomorBaris: baris.nomorBaris,
        payload: {
          namaPraktikum,
          mataKuliah: inputLengkap.mataKuliah,
          kodeKelas: inputLengkap.kodeKelas,
          tahun: inputLengkap.tahun,
          hari: inputLengkap.hari,
          jamMulai: inputLengkap.jamMulai,
          jamSelesai: inputLengkap.jamSelesai,
          asistenUid: '',
          asistenUids: [],
          labId,
          kodeLab: inputLengkap.kodeLab,
          gracePeriodMenit: inputLengkap.gracePeriodMenit,
          nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
          diarsipkan: false,
          dibuatPada: serverTimestamp(),
          diperbaruiPada: serverTimestamp(),
        },
      });
    }

    const koleksiKelasRef = collection(db, KOLEKSI_KELAS);

    for (let i = 0; i < antreanBatch.length; i += MAKS_OPERASI_BATCH) {
      const potongan = antreanBatch.slice(i, i + MAKS_OPERASI_BATCH);
      const batch = writeBatch(db);

      for (const item of potongan) {
        const dokBaruRef = doc(koleksiKelasRef);
        batch.set(dokBaruRef, item.payload);
      }

      try {
        await batch.commit();
        hasil.berhasil += potongan.length;
      } catch (error) {
        const pesan =
          error instanceof Error
            ? error.message
            : 'Gagal menyimpan batch data kelas ke Firestore.';
        hasil.gagal += potongan.length;
        for (const item of potongan) {
          hasil.detailGagal.push({
            nomorBaris: item.nomorBaris,
            pesan,
          });
        }
      }

      diprosesValidasi += potongan.length;
      opsi?.onProgress?.(
        Math.min(diprosesValidasi, daftarBaris.length),
        daftarBaris.length,
      );
    }

    return { ok: true, data: hasil };
  } catch (error) {
    return gagalBulk(
      'TIDAK_DIKENAL',
      error instanceof Error
        ? error.message
        : 'Gagal memproses simpan bulk kelas.',
    );
  }
}

type PayloadImportPengguna = {
  peranTarget: 'PRAKTIKAN' | 'ASISTEN';
  kelasId?: string;
  daftarPengguna: Record<string, unknown>[];
};

async function panggilApiImportPengguna(
  payload: PayloadImportPengguna,
): Promise<ResponsImportPengguna> {
  if (!isFirebaseAvailable) {
    throw new Error('Firebase Hadir.in saat ini hanya tersedia di Android.');
  }

  const { auth } = getFirebaseServices();
  const userAktif = auth.currentUser;
  if (!userAktif) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk ulang.');
  }

  const idToken = await userAktif.getIdToken();
  const url = ambilUrlEndpointImportPengguna();

  const respons = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await respons
    .json()
    .catch(() => null)) as ResponsImportPengguna | null;

  if (!respons.ok || !data?.ok) {
    throw new Error(
      data?.pesan ?? `Gagal memproses import pengguna (HTTP ${respons.status}).`,
    );
  }

  return data;
}

type ItemPayloadPraktikan = {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
};

export async function simpanBulkPraktikan(
  kelasId: string,
  daftarBaris: BarisBulkPraktikan[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
    akunDiproses: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  const nimTerpakai: SetString = new Set();
  const payloadValid: ItemPayloadPraktikan[] = [];

  for (const baris of daftarBaris) {
    const raw = baris.data ?? {};
    const cek = validasiBarisPraktikan(raw, nimTerpakai);

    if (!cek.lengkap) {
      hasil.gagal += 1;
      hasil.detailGagal.push({
        nomorBaris: baris.nomorBaris,
        pesan: cek.pesanError.join(' '),
      });
      continue;
    }

    payloadValid.push({
      nomorBaris: baris.nomorBaris,
      nim: String(raw.nim).trim(),
      nama: String(raw.nama).trim(),
      email: String(raw.email).trim().toLowerCase(),
    });
  }

  if (payloadValid.length === 0) {
    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  }

  try {
    const respons = await panggilApiImportPengguna({
      peranTarget: 'PRAKTIKAN',
      kelasId: kelasId.trim(),
      daftarPengguna: payloadValid,
    });

    const dataHasil = respons.data;
    hasil.berhasil = Number(dataHasil?.berhasil ?? 0);
    hasil.gagal += Number(dataHasil?.gagal ?? 0);
    if (Array.isArray(dataHasil?.detailGagal)) {
      hasil.detailGagal.push(...dataHasil.detailGagal);
    }
    if (Array.isArray(dataHasil?.akunDiproses)) {
      hasil.akunDiproses = dataHasil.akunDiproses;
    }

    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  } catch (error) {
    return gagalBulk(
      'JARINGAN',
      error instanceof Error
        ? error.message
        : 'Gagal menyimpan bulk praktikan.',
    );
  }
}

type ItemPayloadAsisten = {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
  mataKuliah: string;
  kodeKelas: string;
  tahun: number;
};

export async function simpanBulkAsisten(
  daftarBaris: BarisBulkAsisten[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
    akunDiproses: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  const jumlahPerKelas: Map<string, number> = new Map();
  const asistenKelasTerpakai: SetString = new Set();
  const kunciTerpakai = {
    jumlahPerKelas,
    asistenKelasTerpakai,
  };

  const payloadValid: ItemPayloadAsisten[] = [];

  for (const baris of daftarBaris) {
    const raw = baris.data ?? {};
    const errTahun = cekTahunMinimalSekarang(raw.tahun);
    const cek = validasiBarisAsisten(raw, kunciTerpakai);

    const semuaError = [
      ...(errTahun ? [errTahun] : []),
      ...cek.pesanError,
    ];

    if (semuaError.length > 0 || !cek.lengkap) {
      hasil.gagal += 1;
      hasil.detailGagal.push({
        nomorBaris: baris.nomorBaris,
        pesan: semuaError.join(' '),
      });
      continue;
    }

    payloadValid.push({
      nomorBaris: baris.nomorBaris,
      nim: String(raw.nim).trim(),
      nama: String(raw.nama).trim(),
      email: String(raw.email).trim().toLowerCase(),
      mataKuliah: String(raw.mataKuliah).trim(),
      kodeKelas: String(raw.kodeKelas).trim().toUpperCase(),
      tahun: Number(raw.tahun),
    });
  }

  if (payloadValid.length === 0) {
    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  }

  try {
    const respons = await panggilApiImportPengguna({
      peranTarget: 'ASISTEN',
      daftarPengguna: payloadValid,
    });

    const dataHasil = respons.data;
    hasil.berhasil = Number(dataHasil?.berhasil ?? 0);
    hasil.gagal += Number(dataHasil?.gagal ?? 0);
    if (Array.isArray(dataHasil?.detailGagal)) {
      hasil.detailGagal.push(...dataHasil.detailGagal);
    }
    if (Array.isArray(dataHasil?.akunDiproses)) {
      hasil.akunDiproses = dataHasil.akunDiproses;
    }

    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  } catch (error) {
    return gagalBulk(
      'JARINGAN',
      error instanceof Error
        ? error.message
        : 'Gagal menyimpan bulk asisten.',
    );
  }
}

export async function simpanSingleKelasLab(
  input: Partial<InputBulkKelasLab>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkKelasLab([
    {
      idBaris: 'kelas-lab-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export async function simpanSinglePraktikan(
  kelasId: string,
  input: Partial<InputBulkPraktikan>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkPraktikan(kelasId, [
    {
      idBaris: 'praktikan-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export async function simpanSingleAsisten(
  input: Partial<InputBulkAsisten>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkAsisten([
    {
      idBaris: 'asisten-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export const simpanSatuKelasLab = simpanSingleKelasLab;
export const simpanSatuPraktikan = simpanSinglePraktikan;
export const simpanSatuAsisten = simpanSingleAsisten;
export type HasilBulkInsert = HasilSimpanBulk;