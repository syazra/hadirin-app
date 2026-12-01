import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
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

interface DokumenPengguna {
  uid: string;
  nama: string;
  nim: string;
  email: string;
  peran: string;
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

async function cariPenggunaByNimAtauEmail(
  nim: string,
  email: string,
  peranTarget: 'PRAKTIKAN' | 'ASISTEN',
): Promise<DokumenPengguna | null> {
  const { db } = getFirebaseServices();

  const snapNim = await getDocs(
    query(
      collection(db, 'pengguna'),
      where('peran', '==', peranTarget),
      where('nim', '==', nim),
    ),
  );
  if (!snapNim.empty) {
    const dok = snapNim.docs[0];
    const raw = dok.data();
    return {
      uid: dok.id,
      nama: String(raw.nama ?? ''),
      nim: String(raw.nim ?? nim),
      email: String(raw.email ?? email),
      peran: String(raw.peran ?? peranTarget),
    };
  }

  if (email) {
    const snapEmail = await getDocs(
      query(
        collection(db, 'pengguna'),
        where('peran', '==', peranTarget),
        where('email', '==', email.toLowerCase()),
      ),
    );
    if (!snapEmail.empty) {
      const dok = snapEmail.docs[0];
      const raw = dok.data();
      return {
        uid: dok.id,
        nama: String(raw.nama ?? ''),
        nim: String(raw.nim ?? nim),
        email: String(raw.email ?? email),
        peran: String(raw.peran ?? peranTarget),
      };
    }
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

/**
 * S4-03: Simpan bulk praktikan ke kelas praktikum tertentu melalui endpoint Admin SDK.
 * Membuat akun Auth + profil /pengguna (jika belum ada) sekaligus mendaftarkan keanggotaan.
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
    const payloadPraktikan: {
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

      payloadPraktikan.push({
        nomorBaris: baris.nomorBaris,
        nim: String(baris.data.nim).trim(),
        nama: String(baris.data.nama).trim(),
        email: String(baris.data.email).trim().toLowerCase(),
      });
    }

    if (payloadPraktikan.length === 0) {
      return {
        ok: true,
        data: {
          totalDiproses: barisDiterima.length,
          berhasil: 0,
          gagal: detailGagalAwal.length,
          detailGagal: detailGagalAwal,
        },
      };
    }

    const idToken = await currentUser.getIdToken();
    const response = await fetch(`${baseUrl}/api/import-praktikan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        kelasId: kelasId.trim(),
        daftarPraktikan: payloadPraktikan,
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
        pesan: json.pesan ?? 'Gagal mengimpor praktikan ke server.',
      };
    }

    return {
      ok: true,
      data: {
        totalDiproses: barisDiterima.length,
        berhasil: json.data.berhasil,
        gagal: detailGagalAwal.length + json.data.gagal,
        detailGagal: [...detailGagalAwal, ...json.data.detailGagal],
      },
    };
  } catch (error) {
    return gagal(error);
  }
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
 * S4-04: Simpan bulk asisten (Asprak) ke kelas praktikum tertentu.
 */
export async function simpanBulkAsisten(
  kelasId: string,
  daftarBaris: BarisBulkAsisten[],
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
      pesan: 'Tidak ada baris asisten berstatus ACCEPTED untuk disimpan.',
    };
  }

  try {
    const akses = await pastikanPenggunaAslab();
    if (akses) return akses;
    const { db } = getFirebaseServices();
    const refKelas = doc(db, 'kelas', kelasId);
    const snapKelas = await getDoc(refKelas);
    if (!snapKelas.exists()) {
      return {
        ok: false,
        alasan: 'DATA_TIDAK_DITEMUKAN',
        pesan: 'Kelas praktikum tujuan tidak ditemukan.',
      };
    }

    const dataKelas = snapKelas.data() ?? {};
    if (dataKelas.diarsipkan === true) {
      return {
        ok: false,
        alasan: 'DATA_DIARSIPKAN',
        pesan: 'Kelas sudah diarsipkan dan tidak menerima Asisten baru.',
      };
    }
    let asistenUtamaSaatIni = String(dataKelas.asistenUid ?? '').trim();

    let berhasil = 0;
    const detailGagal: HasilSimpanBulk['detailGagal'] = [];

    for (const baris of barisDiterima) {
      const { pesanError } = validasiBarisAsisten(baris.data);
      if (pesanError.length > 0) {
        detailGagal.push({ nomorBaris: baris.nomorBaris, pesan: pesanError.join(' ') });
        continue;
      }

      const nim = String(baris.data.nim).trim();
      const nama = String(baris.data.nama).trim();
      const email = String(baris.data.email).trim().toLowerCase();

      try {
        const pengguna = await cariPenggunaByNimAtauEmail(nim, email, 'ASISTEN');
        if (!pengguna) {
          detailGagal.push({
            nomorBaris: baris.nomorBaris,
            pesan: `Akun Asisten dengan NIM ${nim} / email ${email} belum terdaftar.`,
          });
          continue;
        }

        const anggotaAktif = await getDocs(
          query(
            collection(db, 'keanggotaan'),
            where('kelasId', '==', kelasId),
            where('uid', '==', pengguna.uid),
            where('status', '==', 'AKTIF'),
          ),
        );
        if (!anggotaAktif.empty) {
          detailGagal.push({
            nomorBaris: baris.nomorBaris,
            pesan: `Asisten ${nama} (${nim}) sudah ditugaskan pada kelas ini.`,
          });
          continue;
        }

        const refAnggota = doc(
          db,
          'keanggotaan',
          `${kelasId}_${pengguna.uid}`,
        );
        const snapAnggota = await getDoc(refAnggota);
        if (snapAnggota.exists()) {
          await updateDoc(refAnggota, { status: 'AKTIF' });
        } else {
          await setDoc(refAnggota, {
            kelasId,
            uid: pengguna.uid,
            nama: pengguna.nama || nama,
            nim: pengguna.nim || nim,
            peran: 'ASISTEN',
            status: 'AKTIF',
          });
        }

        if (!asistenUtamaSaatIni) {
          asistenUtamaSaatIni = pengguna.uid;
          await updateDoc(refKelas, {
            asistenUid: pengguna.uid,
            asistenUids: arrayUnion(pengguna.uid),
            diperbaruiPada: serverTimestamp(),
          });
        } else {
          await updateDoc(refKelas, {
            asistenUids: arrayUnion(asistenUtamaSaatIni, pengguna.uid),
            diperbaruiPada: serverTimestamp(),
          });
        }

        berhasil += 1;
      } catch (errBaris) {
        detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: errBaris instanceof Error ? errBaris.message : 'Gagal menambahkan asisten.',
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

export async function simpanSingleAsisten(
  kelasId: string,
  input: InputBulkAsisten,
): Promise<Hasil<HasilSimpanBulk>> {
  const barisTunggal: BarisBulkAsisten = {
    idBaris: 'single-asisten',
    nomorBaris: 1,
    data: input,
    status: 'ACCEPTED',
    pesanError: [],
    lengkap: true,
  };
  return simpanBulkAsisten(kelasId, [barisTunggal]);
}