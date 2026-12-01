import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
} from '@react-native-firebase/firestore';

import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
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
} from '@/utils/bulk-parser';

function ambilBaseUrlApi(): string {
  const raw =
    process.env.EXPO_PUBLIC_API_BASE_URL ??
    process.env.EXPO_PUBLIC_GEMINI_PROXY_URL ??
    '';
  return raw.trim().replace(/\/+$/, '').replace(/\/api\/.*$/, '');
}

function gagal(error: unknown): Hasil<never> {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const kode = String((error as { code?: unknown }).code).replace(/^firestore\//, '');
    const map: Record<string, { alasan: AlasanGagal; pesan: string }> = {
      'permission-denied': {
        alasan: 'TIDAK_BERWENANG',
        pesan: 'Hanya asisten laboratorium (Aslab) yang memiliki izin untuk melakukan import data.',
      },
      unauthenticated: {
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      },
      unavailable: {
        alasan: 'JARINGAN',
        pesan: 'Koneksi ke server terganggu. Periksa jaringan Anda lalu coba lagi.',
      },
      'network-request-failed': {
        alasan: 'JARINGAN',
        pesan: 'Koneksi ke server terganggu. Periksa jaringan Anda lalu coba lagi.',
      },
      'deadline-exceeded': {
        alasan: 'TIMEOUT',
        pesan: 'Permintaan melebihi batas waktu. Silakan coba lagi.',
      },
    };
    if (kode in map) {
      return { ok: false, ...map[kode] };
    }
  }

  return {
    ok: false,
    alasan: 'TIDAK_DIKENAL',
    pesan: error instanceof Error ? error.message : 'Terjadi kesalahan saat menyimpan data.',
  };
}

async function pastikanPenggunaAslab(): Promise<Hasil<never> | null> {
  const { auth, db } = getFirebaseServices();
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      ok: false,
      alasan: 'AUTENTIKASI_GAGAL',
      pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
    };
  }

  const profil = await getDoc(doc(db, 'pengguna', uid));
  if (!profil.exists() || profil.data()?.peran !== 'ASLAB') {
    return {
      ok: false,
      alasan: 'TIDAK_BERWENANG',
      pesan: 'Hanya Asisten Laboratorium (Aslab) yang dapat melakukan bulk insert.',
    };
  }

  return null;
}

async function cariAtauBuatLabId(input: InputBulkKelasLab): Promise<string> {
  const { db } = getFirebaseServices();
  const kodeLab: KodeLab = input.kodeLab;

  const snapLab = await getDocs(
    query(collection(db, 'laboratorium'), where('kodeLab', '==', kodeLab)),
  );

  const labAktif = snapLab.docs.find((item) => item.data()?.aktif !== false);
  if (labAktif) {
    return labAktif.id;
  }
  throw new Error(
    `Master ruang lab "${kodeLab}" belum terdaftar atau belum aktif. Buat atau aktifkan laboratorium melalui menu Laboratorium Aslab.`,
  );
}

/**
 * S4-02: Simpan bulk kelas praktikum berdasarkan mata kuliah (hanya baris berstatus ACCEPTED).
 */
export async function simpanBulkKelasLab(
  daftarBaris: BarisBulkKelasLab[],
): Promise<Hasil<HasilSimpanBulk>> {
  if (!isFirebaseAvailable) {
    return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
  }

  const barisDiterima = daftarBaris.filter((b) => b.status === 'ACCEPTED');
  if (barisDiterima.length === 0) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Tidak ada baris berstatus ACCEPTED untuk disimpan.',
    };
  }

  try {
    const akses = await pastikanPenggunaAslab();
    if (akses) return akses;
    const { auth, db } = getFirebaseServices();
    const uidAslab = auth.currentUser?.uid;
    if (!uidAslab) {
      return {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      };
    }

    let berhasil = 0;
    const detailGagal: HasilSimpanBulk['detailGagal'] = [];

    for (const baris of barisDiterima) {
      const { pesanError } = validasiBarisKelasLab(baris.data);
      if (pesanError.length > 0) {
        detailGagal.push({ nomorBaris: baris.nomorBaris, pesan: pesanError.join(' ') });
        continue;
      }

      const raw = baris.data;
      const kodeLabUpper = String(raw.kodeLab ?? '').trim().toUpperCase();
      if (!isKodeLabValid(kodeLabUpper)) {
        detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Kode lab "${kodeLabUpper}" tidak valid.`,
        });
        continue;
      }

      const inputLengkap: InputBulkKelasLab = {
        mataKuliah: String(raw.mataKuliah).trim(),
        kodeKelas: String(raw.kodeKelas).trim().toUpperCase(),
        tahun: Number(raw.tahun),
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

      try {
        const snapDuplikat = await getDocs(
          query(
            collection(db, 'kelas'),
            where('namaPraktikum', '==', namaPraktikum),
            where('diarsipkan', '==', false),
          ),
        );

        if (!snapDuplikat.empty) {
          detailGagal.push({
            nomorBaris: baris.nomorBaris,
            pesan: `Kelas "${namaPraktikum}" sudah terdaftar dan aktif.`,
          });
          continue;
        }

        const labId = await cariAtauBuatLabId(inputLengkap);

        await addDoc(collection(db, 'kelas'), {
          namaPraktikum,
          mataKuliah: inputLengkap.mataKuliah,
          kodeKelas: inputLengkap.kodeKelas,
          tahun: inputLengkap.tahun,
          asistenUid: '',
          asistenUids: [],
          labId,
          kodeLab: inputLengkap.kodeLab,
          gracePeriodMenit: inputLengkap.gracePeriodMenit,
          nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
          diarsipkan: false,
          dibuatPada: serverTimestamp(),
          diperbaruiPada: serverTimestamp(),
        });

        berhasil += 1;
      } catch (errBaris) {
        detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: errBaris instanceof Error ? errBaris.message : 'Gagal menyimpan baris kelas.',
        });
      }
    }

    return {
      ok: true,
      data: {
        totalDiproses: barisDiterima.length,
        berhasil,
        gagal: detailGagal.length,
        detailGagal,
      },
    };
  } catch (error) {
    return gagal(error);
  }
}

export async function simpanSingleKelasLab(
  input: InputBulkKelasLab,
): Promise<Hasil<HasilSimpanBulk>> {
  const barisTunggal: BarisBulkKelasLab = {
    idBaris: 'single-kelas-lab',
    nomorBaris: 1,
    data: input,
    status: 'ACCEPTED',
    pesanError: [],
    lengkap: true,
  };
  return simpanBulkKelasLab([barisTunggal]);
}

async function kirimImportPenggunaKeBackend(payload: {
  peranTarget: 'PRAKTIKAN' | 'ASISTEN';
  kelasId?: string;
  daftarPengguna: {
    nomorBaris: number;
    nim: string;
    nama: string;
    email: string;
    namaPraktikum?: string;
  }[];
  totalBarisDiterima: number;
  detailGagalAwal: HasilSimpanBulk['detailGagal'];
}): Promise<Hasil<HasilSimpanBulk>> {
  const baseUrl = ambilBaseUrlApi();
  if (!baseUrl) {
    return {
      ok: false,
      alasan: 'TIDAK_DIKENAL',
      pesan: 'URL server API belum dikonfigurasi pada environment aplikasi.',
    };
  }

  try {
    const akses = await pastikanPenggunaAslab();
    if (akses) return akses;

    const { auth } = getFirebaseServices();
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      };
    }

    if (payload.daftarPengguna.length === 0) {
      return {
        ok: true,
        data: {
          totalDiproses: payload.totalBarisDiterima,
          berhasil: 0,
          gagal: payload.detailGagalAwal.length,
          detailGagal: payload.detailGagalAwal,
        },
      };
    }

    const idToken = await currentUser.getIdToken();
    const response = await fetch(`${baseUrl}/api/import-pengguna`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        peranTarget: payload.peranTarget,
        ...(payload.kelasId ? { kelasId: payload.kelasId } : {}),
        daftarPengguna: payload.daftarPengguna,
      }),
    });

    const json = (await response.json()) as {
      ok?: boolean;
      alasan?: AlasanGagal;
      pesan?: string;
      data?: HasilSimpanBulk;
    };

    if (!response.ok || !json.ok || !json.data) {
      return {
        ok: false,
        alasan: json.alasan ?? 'TIDAK_DIKENAL',
        pesan: json.pesan ?? 'Gagal mengimpor pengguna ke server.',
      };
    }

    return {
      ok: true,
      data: {
        totalDiproses: payload.totalBarisDiterima,
        berhasil: json.data.berhasil,
        gagal: payload.detailGagalAwal.length + json.data.gagal,
        detailGagal: [...payload.detailGagalAwal, ...json.data.detailGagal],
      },
    };
  } catch (error) {
    return gagal(error);
  }
}

/**
 * S4-03: Simpan bulk praktikan ke kelas praktikum tertentu melalui /api/import-pengguna.
 */
export async function simpanBulkPraktikan(
  kelasId: string,
  daftarBaris: BarisBulkPraktikan[],
): Promise<Hasil<HasilSimpanBulk>> {
  if (!kelasId.trim()) {
    return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan: 'Kelas tujuan wajib dipilih.' };
  }
  if (!isFirebaseAvailable) {
    return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
  }

  const barisDiterima = daftarBaris.filter((b) => b.status === 'ACCEPTED');
  if (barisDiterima.length === 0) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Tidak ada baris praktikan berstatus ACCEPTED untuk disimpan.',
    };
  }

  const detailGagalAwal: HasilSimpanBulk['detailGagal'] = [];
  const daftarPengguna: {
    nomorBaris: number;
    nim: string;
    nama: string;
    email: string;
  }[] = [];

  for (const baris of barisDiterima) {
    const { pesanError } = validasiBarisPraktikan(baris.data);
    if (pesanError.length > 0) {
      detailGagalAwal.push({
        nomorBaris: baris.nomorBaris,
        pesan: pesanError.join(' '),
      });
      continue;
    }

    daftarPengguna.push({
      nomorBaris: baris.nomorBaris,
      nim: String(baris.data.nim).trim(),
      nama: String(baris.data.nama).trim(),
      email: String(baris.data.email).trim().toLowerCase(),
    });
  }

  return kirimImportPenggunaKeBackend({
    peranTarget: 'PRAKTIKAN',
    kelasId: kelasId.trim(),
    daftarPengguna,
    totalBarisDiterima: barisDiterima.length,
    detailGagalAwal,
  });
}

export async function simpanSinglePraktikan(
  kelasId: string,
  input: InputBulkPraktikan,
): Promise<Hasil<HasilSimpanBulk>> {
  const barisTunggal: BarisBulkPraktikan = {
    idBaris: 'single-praktikan',
    nomorBaris: 1,
    data: input,
    status: 'ACCEPTED',
    pesanError: [],
    lengkap: true,
  };
  return simpanBulkPraktikan(kelasId, [barisTunggal]);
}

/**
 * S4-04: Simpan bulk asisten (Asprak) berdasarkan kolom `namaPraktikum` melalui /api/import-pengguna.
 * Otomatis membuat akun Firebase Auth + profil ASISTEN jika belum terdaftar.
 */
export async function simpanBulkAsisten(
  daftarBaris: BarisBulkAsisten[],
): Promise<Hasil<HasilSimpanBulk>> {
  if (!isFirebaseAvailable) {
    return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
  }

  const barisDiterima = daftarBaris.filter((b) => b.status === 'ACCEPTED');
  if (barisDiterima.length === 0) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Tidak ada baris asisten berstatus ACCEPTED untuk disimpan.',
    };
  }

  const detailGagalAwal: HasilSimpanBulk['detailGagal'] = [];
  const daftarPengguna: {
    nomorBaris: number;
    nim: string;
    nama: string;
    email: string;
    namaPraktikum: string;
  }[] = [];

  for (const baris of barisDiterima) {
    const { pesanError } = validasiBarisAsisten(baris.data);
    if (pesanError.length > 0) {
      detailGagalAwal.push({
        nomorBaris: baris.nomorBaris,
        pesan: pesanError.join(' '),
      });
      continue;
    }

    daftarPengguna.push({
      nomorBaris: baris.nomorBaris,
      nim: String(baris.data.nim).trim(),
      nama: String(baris.data.nama).trim(),
      email: String(baris.data.email).trim().toLowerCase(),
      namaPraktikum: String(baris.data.namaPraktikum).trim(),
    });
  }

  return kirimImportPenggunaKeBackend({
    peranTarget: 'ASISTEN',
    daftarPengguna,
    totalBarisDiterima: barisDiterima.length,
    detailGagalAwal,
  });
}

export async function simpanSingleAsisten(
  namaPraktikum: string,
  input: Omit<InputBulkAsisten, 'namaPraktikum'>,
): Promise<Hasil<HasilSimpanBulk>> {
  const barisTunggal: BarisBulkAsisten = {
    idBaris: 'single-asisten',
    nomorBaris: 1,
    data: {
      ...input,
      namaPraktikum,
    },
    status: 'ACCEPTED',
    pesanError: [],
    lengkap: true,
  };
  return simpanBulkAsisten([barisTunggal]);
}