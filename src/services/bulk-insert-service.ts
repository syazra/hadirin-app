import {
  collection,
  doc,
  getDoc,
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
} from '@/utils/bulk-parser';

const MAKS_OPERASI_BATCH = 450;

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

    const detailGagal: HasilSimpanBulk['detailGagal'] = [];
    const antreanBatch: Array<{
      nomorBaris: number;
      payload: Record<string, unknown>;
    }> = [];
    const namaPraktikumAntrean = new Set<string>();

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

      if (namaPraktikumAntrean.has(namaPraktikum)) {
        detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Duplikat kelas "${namaPraktikum}" dalam batch yang sama.`,
        });
        continue;
      }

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
        namaPraktikumAntrean.add(namaPraktikum);

        antreanBatch.push({
          nomorBaris: baris.nomorBaris,
          payload: {
            namaPraktikum,
            mataKuliah: inputLengkap.mataKuliah,
            kodeKelas: inputLengkap.kodeKelas,
            tahun: inputLengkap.tahun,
            asistenUid: '',
            labId,
            kodeLab: inputLengkap.kodeLab,
            gracePeriodMenit: inputLengkap.gracePeriodMenit,
            nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
            diarsipkan: false,
            dibuatPada: serverTimestamp(),
            diperbaruiPada: serverTimestamp(),
          },
        });
      } catch (errBaris) {
        detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: errBaris instanceof Error ? errBaris.message : 'Gagal menyiapkan baris kelas.',
        });
      }
    }

    let berhasil = 0;

    for (let i = 0; i < antreanBatch.length; i += MAKS_OPERASI_BATCH) {
      const chunk = antreanBatch.slice(i, i + MAKS_OPERASI_BATCH);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const idDokumenBaru = `kelas_${Date.now()}_${item.nomorBaris}_${Math.random()
          .toString(36)
          .slice(2, 8)}`;
        const docRefBaru = doc(db, 'kelas', idDokumenBaru);
        batch.set(docRefBaru, item.payload);
      }

      try {
        await batch.commit();
        berhasil += chunk.length;
      } catch (errBatch) {
        const pesanBatch =
          errBatch instanceof Error ? errBatch.message : 'Gagal menyimpan batch kelas.';
        for (const item of chunk) {
          detailGagal.push({
            nomorBaris: item.nomorBaris,
            pesan: pesanBatch,
          });
        }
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

interface PayloadItemPenggunaServer {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
  mataKuliah?: string;
  kodeKelas?: string;
  tahun?: number;
}

async function kirimImportPenggunaKeServer(
  peranTarget: 'PRAKTIKAN' | 'ASISTEN',
  kelasId: string | undefined,
  daftarBaris: (BarisBulkPraktikan | BarisBulkAsisten)[],
): Promise<Hasil<HasilSimpanBulk>> {
  const labelPeran = peranTarget === 'ASISTEN' ? 'asisten' : 'praktikan';
  const kelasIdBersih = (kelasId ?? '').trim();

  if (peranTarget === 'PRAKTIKAN' && !kelasIdBersih) {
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
      pesan: `Tidak ada baris ${labelPeran} berstatus ACCEPTED untuk disimpan.`,
    };
  }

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

    const detailGagalAwal: HasilSimpanBulk['detailGagal'] = [];
    const payloadPengguna: PayloadItemPenggunaServer[] = [];

    for (const baris of barisDiterima) {
      const hasilValidasi =
        peranTarget === 'ASISTEN'
          ? validasiBarisAsisten(baris.data)
          : validasiBarisPraktikan(baris.data);

      if (hasilValidasi.pesanError.length > 0) {
        detailGagalAwal.push({
          nomorBaris: baris.nomorBaris,
          pesan: hasilValidasi.pesanError.join(' '),
        });
        continue;
      }

      const itemPayload: PayloadItemPenggunaServer = {
        nomorBaris: baris.nomorBaris,
        nim: String(baris.data.nim).trim(),
        nama: String(baris.data.nama).trim(),
        email: String(baris.data.email).trim().toLowerCase(),
      };

      if (peranTarget === 'ASISTEN') {
        const dataAsisten = baris.data as Partial<InputBulkAsisten>;
        if (dataAsisten.mataKuliah) {
          itemPayload.mataKuliah = String(dataAsisten.mataKuliah).trim();
        }
        if (dataAsisten.kodeKelas) {
          itemPayload.kodeKelas = String(dataAsisten.kodeKelas).trim().toUpperCase();
        }
        if (dataAsisten.tahun !== undefined) {
          itemPayload.tahun = Number(dataAsisten.tahun);
        }
      }

      payloadPengguna.push(itemPayload);
    }

    if (payloadPengguna.length === 0) {
      return {
        ok: true,
        data: {
          totalDiproses: barisDiterima.length,
          berhasil: 0,
          gagal: detailGagalAwal.length,
          detailGagal: detailGagalAwal,
          akunDiproses: [],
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
        peranTarget,
        ...(kelasIdBersih ? { kelasId: kelasIdBersih } : {}),
        daftarPengguna: payloadPengguna,
      }),
    });

    const json = (await response.json()) as {
      ok?: boolean;
      alasan?: AlasanGagal;
      pesan?: string;
      data?: HasilSimpanBulk & { akunDiproses?: AkunDiprosesBulk[] };
    };

    if (!response.ok || !json.ok || !json.data) {
      return {
        ok: false,
        alasan: json.alasan ?? 'TIDAK_DIKENAL',
        pesan: json.pesan ?? `Gagal mengimpor ${labelPeran} ke server.`,
      };
    }

    return {
      ok: true,
      data: {
        totalDiproses: barisDiterima.length,
        berhasil: json.data.berhasil,
        gagal: detailGagalAwal.length + json.data.gagal,
        detailGagal: [...detailGagalAwal, ...json.data.detailGagal],
        akunDiproses: json.data.akunDiproses ?? [],
      },
    };
  } catch (error) {
    return gagal(error);
  }
}

/**
 * S4-03: Simpan bulk praktikan ke kelas praktikum tertentu melalui endpoint Admin SDK.
 * Membuat akun Auth + profil /pengguna (jika belum ada) sekaligus mendaftarkan keanggotaan.
 */
export async function simpanBulkPraktikan(
  kelasId: string,
  daftarBaris: BarisBulkPraktikan[],
): Promise<Hasil<HasilSimpanBulk>> {
  return kirimImportPenggunaKeServer('PRAKTIKAN', kelasId, daftarBaris);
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
 * S4-04: Simpan bulk asisten (Asprak) ke kelas masing-masing berdasarkan mataKuliah, kodeKelas, dan tahun.
 * Membuat akun Auth + profil /pengguna (jika belum ada) dan mengisi asistenUid pada dokumen kelas.
 */
export async function simpanBulkAsisten(
  daftarBaris: BarisBulkAsisten[],
  kelasIdOpsional?: string,
): Promise<Hasil<HasilSimpanBulk>> {
  return kirimImportPenggunaKeServer('ASISTEN', kelasIdOpsional, daftarBaris);
}

export async function simpanSingleAsisten(
  input: InputBulkAsisten,
  kelasIdOpsional?: string,
): Promise<Hasil<HasilSimpanBulk>> {
  const barisTunggal: BarisBulkAsisten = {
    idBaris: 'single-asisten',
    nomorBaris: 1,
    data: input,
    status: 'ACCEPTED',
    pesanError: [],
    lengkap: true,
  };
  return simpanBulkAsisten([barisTunggal], kelasIdOpsional);
}