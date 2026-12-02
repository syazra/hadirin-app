import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  updateDoc,
  where,
} from '@react-native-firebase/firestore';

import { BATAS_LABORATORIUM } from '@/constants/laboratorium';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
  AlasanGagal,
  Hasil,
  KodeLab,
  Laboratorium,
} from '@/types';

export type InputLab = Omit<Laboratorium, 'idLab'>;
export type InputTambahLab = Omit<Laboratorium, 'idLab' | 'kodeLab'> & {
  kodeLab?: string;
};

const KOLEKSI = 'laboratorium';

export function buatKodeLabOtomatis(nama: string): string {
  const dibersihkan = nama
    .trim()
    .replace(/^(?:laboratorium|lab)\s+/i, '')
    .trim();
  const sumber = dibersihkan || nama.trim();
  const slug = sumber
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const kode = slug.slice(0, BATAS_LABORATORIUM.PANJANG_MAKS_KODE).replace(/-+$/g, '');
  return kode || 'LAB';
}

function normalisasiKodeLab(kodeLab: string): KodeLab {
  return kodeLab.trim().toUpperCase();
}

function gagal(error: unknown): Hasil<never> {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const kode = String((error as { code?: unknown }).code).replace(/^firestore\//, '');
    const map: Record<string, { alasan: AlasanGagal; pesan: string }> = {
      'permission-denied': {
        alasan: 'TIDAK_BERWENANG',
        pesan: 'Hanya asisten laboratorium (Aslab) yang memiliki izin untuk mengelola data laboratorium.',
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
    pesan: error instanceof Error ? error.message : 'Terjadi kesalahan.',
  };
}

export function validasiLaboratorium(data: InputTambahLab): string | null {
  const nama = data.nama.trim();
  const lokasiGedung = data.lokasiGedung.trim();

  if (!nama || !lokasiGedung) {
    return 'Nama dan lokasi laboratorium wajib diisi.';
  }
  if (data.kodeLab !== undefined) {
    const kodeLab = data.kodeLab.trim().toUpperCase();
    if (!kodeLab) {
      return 'Kode, nama, dan lokasi wajib diisi.';
    }
    if (kodeLab.length > BATAS_LABORATORIUM.PANJANG_MAKS_KODE) {
      return `Kode laboratorium maksimal ${BATAS_LABORATORIUM.PANJANG_MAKS_KODE} karakter.`;
    }
  }
  if (nama.length > BATAS_LABORATORIUM.PANJANG_MAKS_NAMA) {
    return `Nama laboratorium maksimal ${BATAS_LABORATORIUM.PANJANG_MAKS_NAMA} karakter.`;
  }
  if (lokasiGedung.length > BATAS_LABORATORIUM.PANJANG_MAKS_GEDUNG) {
    return `Lokasi gedung maksimal ${BATAS_LABORATORIUM.PANJANG_MAKS_GEDUNG} karakter.`;
  }
  if (
    !Number.isFinite(data.latitude) ||
    data.latitude < BATAS_LABORATORIUM.LATITUDE_MIN ||
    data.latitude > BATAS_LABORATORIUM.LATITUDE_MAKS
  ) {
    return 'Latitude tidak valid.';
  }
  if (
    !Number.isFinite(data.longitude) ||
    data.longitude < BATAS_LABORATORIUM.LONGITUDE_MIN ||
    data.longitude > BATAS_LABORATORIUM.LONGITUDE_MAKS
  ) {
    return 'Longitude tidak valid.';
  }
  if (
    !Number.isFinite(data.radiusPresensi) ||
    data.radiusPresensi < BATAS_LABORATORIUM.RADIUS_MIN_METER ||
    data.radiusPresensi > BATAS_LABORATORIUM.RADIUS_MAKS_METER
  ) {
    return `Radius harus antara ${BATAS_LABORATORIUM.RADIUS_MIN_METER} dan ${BATAS_LABORATORIUM.RADIUS_MAKS_METER} meter.`;
  }
  if (typeof data.aktif !== 'boolean') {
    return 'Status aktif laboratorium tidak valid.';
  }
  return null;
}

function payloadDokumen(data: InputTambahLab, kodeLab: KodeLab): InputLab {
  return {
    kodeLab,
    nama: data.nama.trim(),
    lokasiGedung: data.lokasiGedung.trim(),
    latitude: data.latitude,
    longitude: data.longitude,
    radiusPresensi: data.radiusPresensi,
    aktif: data.aktif,
  };
}

async function pastikanAslabAktif(): Promise<Hasil<never> | null> {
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
      pesan: 'Hanya Asisten Laboratorium (Aslab) yang dapat mengelola laboratorium.',
    };
  }

  return null;
}

async function cekDuplikatKode(kodeLab: KodeLab, kecualiIdLab?: string): Promise<boolean> {
  const { db } = getFirebaseServices();
  const snap = await getDocs(
    query(collection(db, KOLEKSI), where('kodeLab', '==', kodeLab)),
  );
  return snap.docs.some((d) => (kecualiIdLab ? d.id !== kecualiIdLab : true));
}

async function hasilkanKodeLabUnik(nama: string): Promise<string> {
  const base = buatKodeLabOtomatis(nama);
  if (!(await cekDuplikatKode(base))) {
    return base;
  }
  for (let n = 2; n <= 99; n += 1) {
    const suffix = `-${n}`;
    const maxPrefixLen = BATAS_LABORATORIUM.PANJANG_MAKS_KODE - suffix.length;
    const prefix = base.slice(0, maxPrefixLen).replace(/-+$/g, '') || 'LAB';
    const kandidat = `${prefix}${suffix}`;
    if (!(await cekDuplikatKode(kandidat))) {
      return kandidat;
    }
  }
  const timestampSuffix = `-${Date.now().toString(36).toUpperCase()}`;
  const maxPrefixLen = BATAS_LABORATORIUM.PANJANG_MAKS_KODE - timestampSuffix.length;
  const prefix = base.slice(0, maxPrefixLen).replace(/-+$/g, '') || 'LAB';
  return `${prefix}${timestampSuffix}`;
}

export async function ambilLaboratorium(): Promise<Hasil<Laboratorium[]>> {
  try {
    if (!isFirebaseAvailable) {
      return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
    }
    const { db } = getFirebaseServices();
    const snapshot = await getDocs(query(collection(db, KOLEKSI), orderBy('kodeLab')));
    return {
      ok: true,
      data: snapshot.docs.map((item) => {
        const raw = item.data();
        const namaLab =
          typeof raw.namaLab === 'string' && raw.namaLab.trim()
            ? raw.namaLab.trim()
            : typeof raw.nama === 'string'
              ? raw.nama.trim()
              : '';
        return {
          ...(raw as Omit<Laboratorium, 'idLab' | 'aktif' | 'kodeLab'>),
          idLab: item.id,
          kodeLab: normalisasiKodeLab(String(raw.kodeLab ?? '')),
          nama: namaLab,
          namaLab,
          aktif: raw.aktif === true,
        };
      }),
    };
  } catch (error) {
    return gagal(error);
  }
}

export async function tambahLaboratorium(data: InputTambahLab): Promise<Hasil<string>> {
  const pesan = validasiLaboratorium(data);
  if (pesan) return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan };
  try {
    if (!isFirebaseAvailable) {
      return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
    }
    const akses = await pastikanAslabAktif();
    if (akses) return akses;
    let kodeLab: string;
    if (data.kodeLab !== undefined) {
      kodeLab = normalisasiKodeLab(data.kodeLab);
      if (await cekDuplikatKode(kodeLab)) {
        return {
          ok: false,
          alasan: 'INPUT_TIDAK_VALID',
          pesan: `Kode laboratorium "${kodeLab}" sudah terdaftar.`,
        };
      }
    } else {
      kodeLab = await hasilkanKodeLabUnik(data.nama);
    }
    const payload = payloadDokumen(data, kodeLab);
    const { db } = getFirebaseServices();
    const ref = await addDoc(collection(db, KOLEKSI), payload);
    return { ok: true, data: ref.id };
  } catch (error) {
    return gagal(error);
  }
}

export async function ubahLaboratorium(idLab: string, data: InputLab): Promise<Hasil<void>> {
  if (!idLab.trim()) {
    return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan: 'ID laboratorium tidak valid.' };
  }
  const pesan = validasiLaboratorium(data);
  if (pesan) return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan };
  try {
    if (!isFirebaseAvailable) {
      return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
    }
    const akses = await pastikanAslabAktif();
    if (akses) return akses;
    const kodeLab = normalisasiKodeLab(data.kodeLab);
    if (await cekDuplikatKode(kodeLab, idLab)) {
      return {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: `Kode laboratorium "${kodeLab}" sudah digunakan laboratorium lain.`,
      };
    }
    const payload = payloadDokumen(data, kodeLab);
    const { db } = getFirebaseServices();
    await updateDoc(doc(db, KOLEKSI, idLab), payload);
    return { ok: true, data: undefined };
  } catch (error) {
    return gagal(error);
  }
}

export async function cekRelasiLaboratorium(idLab: string): Promise<{
  adaRelasi: boolean;
  jumlahKelas: number;
  jumlahSesi: number;
}> {
  const { db } = getFirebaseServices();

  const kelasQuery = query(
    collection(db, 'kelas'),
    where('labId', '==', idLab),
  );

  const sesiQuery = query(
    collection(db, 'sesi'),
    where('labId', '==', idLab),
  );

  const [kelasSnap, sesiSnap] = await Promise.all([
    getDocs(kelasQuery),
    getDocs(sesiQuery),
  ]);

  const jumlahKelas = kelasSnap.docs.length;
  const jumlahSesi = sesiSnap.docs.length;

  return {
    adaRelasi: jumlahKelas > 0 || jumlahSesi > 0,
    jumlahKelas,
    jumlahSesi,
  };
}

export async function hapusLaboratorium(idLab: string): Promise<Hasil<void>> {
  if (!idLab.trim()) {
    return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan: 'ID laboratorium tidak valid.' };
  }
  try {
    if (!isFirebaseAvailable) {
      return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
    }
    const { auth, db } = getFirebaseServices();
    const uid = auth.currentUser?.uid;
    if (!uid) {
      return {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      };
    }
    const akses = await pastikanAslabAktif();
    if (akses) return akses;

    const relasi = await cekRelasiLaboratorium(idLab);
    if (relasi.adaRelasi) {
      return {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: `Laboratorium tidak dapat dihapus karena masih terhubung dengan ${relasi.jumlahKelas} kelas dan ${relasi.jumlahSesi} riwayat/jadwal sesi. Nonaktifkan laboratorium jika tidak ingin dipakai lagi.`,
      };
    }
    await deleteDoc(doc(db, KOLEKSI, idLab));
    return { ok: true, data: undefined };
  } catch (error) {
    return gagal(error);
  }
}