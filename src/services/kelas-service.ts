import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type { AlasanGagal, Hasil, Kelas } from '@/types';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from '@react-native-firebase/firestore';

const PANJANG_MAKS_NAMA = 100;
const GRACE_PERIOD_MAKS_MENIT = 120;

export interface InputKelasAslab {
  namaPraktikum: string;
  mataKuliah?: string;
  kodeKelas?: string;
  tahun?: number;
  asistenUid: string;
  labId: string;
  gracePeriodMenit: number;
}

function gagal(alasan: AlasanGagal, pesan: string): Hasil {
  return { ok: false, alasan, pesan };
}

function keDate(nilai: unknown): Date | null {
  if (nilai instanceof Timestamp) {
    return nilai.toDate();
  }
  if (
    nilai !== null &&
    typeof nilai === 'object' &&
    'toDate' in nilai &&
    typeof (nilai as { toDate: unknown }).toDate === 'function'
  ) {
    return (nilai as { toDate: () => Date }).toDate();
  }
  return null;
}

function normalisasiTeks(teks: string): string {
  return teks.trim().replace(/\s+/g, ' ').toLowerCase();
}

function ekstrakKomponenNamaPraktikum(
  namaPraktikum: string,
  mataKuliahInput?: string,
  kodeKelasInput?: string,
  tahunInput?: number,
): {
  mataKuliah: string;
  kodeKelas: string;
  tahun: number | null;
} {
  const match = /^(.+?)\s+([A-Za-z0-9]{2})\s*-\s*(\d{4})$/.exec(
    namaPraktikum.trim(),
  );

  const mataKuliah =
    mataKuliahInput?.trim() || (match ? match[1].trim() : namaPraktikum.trim());
  const kodeKelas =
    kodeKelasInput?.trim().toUpperCase() ||
    (match ? match[2].toUpperCase() : '');
  const tahun =
    typeof tahunInput === 'number' && Number.isInteger(tahunInput)
      ? tahunInput
      : match
        ? Number(match[3])
        : null;

  return { mataKuliah, kodeKelas, tahun };
}

function validasiRentangAngka(
  nilai: unknown,
  label: string,
  maks: number,
): string | null {
  if (
    typeof nilai !== 'number' ||
    !Number.isInteger(nilai) ||
    nilai < 0 ||
    nilai > maks
  ) {
    return `${label} harus berupa bilangan bulat antara 0 hingga ${maks.toLocaleString('id-ID')}.`;
  }
  return null;
}

function normalisasiLabId(labId: string | null | undefined): string | null {
  if (typeof labId !== 'string') return null;
  const trimmed = labId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function pastikanAslabAktif(
  db: ReturnType<typeof getFirebaseServices>['db'],
  uid: string,
): Promise<Hasil | null> {
  const profil = await getDoc(doc(db, 'pengguna', uid));
  if (!profil.exists() || profil.data()?.peran !== 'ASLAB') {
    return gagal(
      'TIDAK_BERWENANG',
      'Hanya Asisten Laboratorium (Aslab) yang dapat mengelola kelas.',
    );
  }
  return null;
}

async function pastikanAsistenTidakBentrokRombel(
  db: ReturnType<typeof getFirebaseServices>['db'],
  asistenUid: string,
  mataKuliah: string,
  tahun: number | null,
  kecualikanKelasId?: string,
): Promise<Hasil | null> {
  if (!mataKuliah.trim() || tahun === null) return null;

  const snapKelasAsisten = await getDocs(
    query(
      collection(db, 'kelas'),
      where('asistenUid', '==', asistenUid),
      where('diarsipkan', '==', false),
    ),
  );

  const targetMatkulNorm = normalisasiTeks(mataKuliah);

  for (const dok of snapKelasAsisten.docs) {
    if (kecualikanKelasId && dok.id === kecualikanKelasId) continue;
    const raw = dok.data() ?? {};
    const komponen = ekstrakKomponenNamaPraktikum(
      String(raw.namaPraktikum ?? ''),
      typeof raw.mataKuliah === 'string' ? raw.mataKuliah : undefined,
      typeof raw.kodeKelas === 'string' ? raw.kodeKelas : undefined,
      typeof raw.tahun === 'number' ? raw.tahun : undefined,
    );

    if (
      normalisasiTeks(komponen.mataKuliah) === targetMatkulNorm &&
      komponen.tahun === tahun
    ) {
      return gagal(
        'INPUT_TIDAK_VALID',
        `Asisten tersebut sudah mengampu ${String(raw.namaPraktikum ?? 'kelas lain')}. Satu asisten tidak boleh mengampu dua rombel mata kuliah yang sama pada tahun ${tahun}.`,
      );
    }
  }

  return null;
}

function petakanDokumenKelas(idKelas: string, d: Record<string, unknown>): Kelas {
  return {
    idKelas,
    namaPraktikum: String(d.namaPraktikum ?? ''),
    mataKuliah: typeof d.mataKuliah === 'string' ? d.mataKuliah : undefined,
    kodeKelas: typeof d.kodeKelas === 'string' ? d.kodeKelas : undefined,
    tahun: typeof d.tahun === 'number' ? d.tahun : undefined,
    asistenUid: String(d.asistenUid ?? ''),
    labId: typeof d.labId === 'string' && d.labId.trim() ? d.labId : null,
    gracePeriodMenit:
      typeof d.gracePeriodMenit === 'number' ? d.gracePeriodMenit : 0,
    nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
    diarsipkan: Boolean(d.diarsipkan),
    dibuatPada: keDate(d.dibuatPada),
    diperbaruiPada: keDate(d.diperbaruiPada),
  };
}

function petakanError(error: unknown): Hasil {
  const rawKode =
    error !== null && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const kode = rawKode.replace(/^firestore\//, '');

  switch (kode) {
    case 'permission-denied':
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak memiliki izin untuk mengelola kelas ini.',
      );
    case 'unauthenticated':
      return gagal(
        'AUTENTIKASI_GAGAL',
        'Sesi login tidak valid. Silakan masuk kembali.',
      );
    case 'not-found':
      return gagal('DATA_TIDAK_DITEMUKAN', 'Data kelas tidak ditemukan.');
    case 'unavailable':
    case 'network-request-failed':
      return gagal(
        'JARINGAN',
        'Koneksi bermasalah. Periksa internet Anda lalu coba lagi.',
      );
    case 'deadline-exceeded':
      return gagal(
        'TIMEOUT',
        'Permintaan melebihi batas waktu. Silakan coba lagi.',
      );
    default:
      return gagal(
        'TIDAK_DIKENAL',
        'Terjadi kesalahan saat memproses data kelas.',
      );
  }
}

async function pastikanTidakAdaSesiDibuka(idKelas: string): Promise<Hasil | null> {
  const { db } = getFirebaseServices();
  const sesiSnap = await getDocs(
    query(collection(db, 'sesi'), where('kelasId', '==', idKelas)),
  );
  const adaSesiDibuka = sesiSnap.docs.some(
    (d) => d.data()?.diarsipkan !== true && d.data()?.statusSesi === 'DIBUKA',
  );
  if (adaSesiDibuka) {
    return gagal(
      'INPUT_TIDAK_VALID',
      'Tutup sesi praktikum yang sedang berlangsung sebelum mengarsipkan kelas.',
    );
  }
  return null;
}

/**
 * Menambahkan kelas baru oleh ASLAB dengan nominal denda standar.
 */
export async function tambahKelasAslab(input: InputKelasAslab): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk menambah kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const nama = input.namaPraktikum.trim();
  if (nama.length === 0) {
    return gagal('INPUT_TIDAK_VALID', 'Nama praktikum wajib diisi.');
  }
  if (nama.length > PANJANG_MAKS_NAMA) {
    return gagal(
      'INPUT_TIDAK_VALID',
      `Nama praktikum maksimal ${PANJANG_MAKS_NAMA} karakter.`,
    );
  }

  const asistenUid = input.asistenUid.trim();
  if (!asistenUid) {
    return gagal('INPUT_TIDAK_VALID', 'Asisten pengampu wajib dipilih.');
  }

  const labId = normalisasiLabId(input.labId);
  if (!labId) {
    return gagal('INPUT_TIDAK_VALID', 'Laboratorium wajib dipilih.');
  }

  const errGrace = validasiRentangAngka(
    input.gracePeriodMenit,
    'Grace period (menit)',
    GRACE_PERIOD_MAKS_MENIT,
  );
  if (errGrace) {
    return gagal('INPUT_TIDAK_VALID', errGrace);
  }

  const komponen = ekstrakKomponenNamaPraktikum(
    nama,
    input.mataKuliah,
    input.kodeKelas,
    input.tahun,
  );

  try {
    const gagalBentrok = await pastikanAsistenTidakBentrokRombel(
      db,
      asistenUid,
      komponen.mataKuliah,
      komponen.tahun,
    );
    if (gagalBentrok) return gagalBentrok;

    await addDoc(collection(db, 'kelas'), {
      namaPraktikum: nama,
      mataKuliah: komponen.mataKuliah,
      ...(komponen.kodeKelas ? { kodeKelas: komponen.kodeKelas } : {}),
      ...(komponen.tahun !== null ? { tahun: komponen.tahun } : {}),
      asistenUid,
      labId,
      gracePeriodMenit: input.gracePeriodMenit,
      nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Mengubah data kelas oleh ASLAB (lintas asisten).
 */
export async function ubahKelasAslab(
  idKelas: string,
  data: Partial<
    Pick<
      Kelas,
      | 'namaPraktikum'
      | 'mataKuliah'
      | 'kodeKelas'
      | 'tahun'
      | 'asistenUid'
      | 'labId'
      | 'gracePeriodMenit'
      | 'diarsipkan'
    >
  >,
): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk mengubah kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  const payload: Record<string, unknown> = {};

  if (data.namaPraktikum !== undefined) {
    const nama = data.namaPraktikum.trim();
    if (nama.length === 0) {
      return gagal('INPUT_TIDAK_VALID', 'Nama praktikum wajib diisi.');
    }
    if (nama.length > PANJANG_MAKS_NAMA) {
      return gagal(
        'INPUT_TIDAK_VALID',
        `Nama praktikum maksimal ${PANJANG_MAKS_NAMA} karakter.`,
      );
    }
    const komponen = ekstrakKomponenNamaPraktikum(
      nama,
      data.mataKuliah,
      data.kodeKelas,
      data.tahun,
    );
    payload.namaPraktikum = nama;
    payload.mataKuliah = komponen.mataKuliah;
    if (komponen.kodeKelas) payload.kodeKelas = komponen.kodeKelas;
    if (komponen.tahun !== null) payload.tahun = komponen.tahun;
  }

  if (data.asistenUid !== undefined) {
    const asistenUid = data.asistenUid.trim();
    if (!asistenUid) {
      return gagal('INPUT_TIDAK_VALID', 'Asisten pengampu wajib dipilih.');
    }
    payload.asistenUid = asistenUid;
  }

  if (data.labId !== undefined) {
    const labId = normalisasiLabId(data.labId);
    if (!labId) {
      return gagal('INPUT_TIDAK_VALID', 'Laboratorium wajib dipilih.');
    }
    payload.labId = labId;
  }

  if (data.gracePeriodMenit !== undefined) {
    const errGrace = validasiRentangAngka(
      data.gracePeriodMenit,
      'Grace period (menit)',
      GRACE_PERIOD_MAKS_MENIT,
    );
    if (errGrace) {
      return gagal('INPUT_TIDAK_VALID', errGrace);
    }
    payload.gracePeriodMenit = data.gracePeriodMenit;
  }

  if (data.diarsipkan !== undefined) {
    if (!data.diarsipkan) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas yang sudah diarsipkan tidak dapat diaktifkan kembali.',
      );
    }
    payload.diarsipkan = true;
  }

  if (Object.keys(payload).length === 0) {
    return gagal('INPUT_TIDAK_VALID', 'Tidak ada perubahan data kelas.');
  }

  payload.nominalDenda = NOMINAL_DENDA_TETAP_RUPIAH;
  payload.diperbaruiPada = serverTimestamp();

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const kelasSaatIni = snap.data();
    if (kelasSaatIni?.diarsipkan === true) {
      return gagal(
        'DATA_DIARSIPKAN',
        'Kelas yang sudah diarsipkan tidak dapat diubah.',
      );
    }

    if (payload.diarsipkan === true) {
      const gagalSesi = await pastikanTidakAdaSesiDibuka(id);
      if (gagalSesi) return gagalSesi;
    }

    const asistenFinal = String(
      payload.asistenUid ?? kelasSaatIni?.asistenUid ?? '',
    ).trim();
    const komponenFinal = ekstrakKomponenNamaPraktikum(
      String(payload.namaPraktikum ?? kelasSaatIni?.namaPraktikum ?? ''),
      typeof (payload.mataKuliah ?? kelasSaatIni?.mataKuliah) === 'string'
        ? String(payload.mataKuliah ?? kelasSaatIni?.mataKuliah)
        : undefined,
      typeof (payload.kodeKelas ?? kelasSaatIni?.kodeKelas) === 'string'
        ? String(payload.kodeKelas ?? kelasSaatIni?.kodeKelas)
        : undefined,
      typeof (payload.tahun ?? kelasSaatIni?.tahun) === 'number'
        ? Number(payload.tahun ?? kelasSaatIni?.tahun)
        : undefined,
    );

    if (asistenFinal && payload.diarsipkan !== true) {
      const gagalBentrok = await pastikanAsistenTidakBentrokRombel(
        db,
        asistenFinal,
        komponenFinal.mataKuliah,
        komponenFinal.tahun,
        id,
      );
      if (gagalBentrok) return gagalBentrok;
    }

    await updateDoc(kelasRef, payload);
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export async function arsipkanKelasAslab(idKelas: string): Promise<Hasil> {
  return ubahKelasAslab(idKelas, { diarsipkan: true });
}

export async function pulihkanKelasAslab(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  if (!auth.currentUser) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk memulihkan kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, auth.currentUser.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);
    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }
    const data = snap.data() ?? {};
    if (data.diarsipkan !== true) {
      return gagal('INPUT_TIDAK_VALID', 'Kelas ini tidak sedang diarsipkan.');
    }

    const asistenUid = String(data.asistenUid ?? '').trim();
    if (asistenUid) {
      const komponen = ekstrakKomponenNamaPraktikum(
        String(data.namaPraktikum ?? ''),
        typeof data.mataKuliah === 'string' ? data.mataKuliah : undefined,
        typeof data.kodeKelas === 'string' ? data.kodeKelas : undefined,
        typeof data.tahun === 'number' ? data.tahun : undefined,
      );
      const gagalBentrok = await pastikanAsistenTidakBentrokRombel(
        db,
        asistenUid,
        komponen.mataKuliah,
        komponen.tahun,
        id,
      );
      if (gagalBentrok) return gagalBentrok;
    }

    await updateDoc(kelasRef, {
      diarsipkan: false,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Memulihkan kelas milik asisten pengampu.
 * Otoritas Firestore tetap menjadi otoritas akhir.
 */
export async function pulihkanKelasAsisten(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk memulihkan kelas.',
    );
  }

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);
    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const data = snap.data();
    if (data?.diarsipkan !== true) {
      return gagal('INPUT_TIDAK_VALID', 'Kelas ini tidak sedang diarsipkan.');
    }

    if (data.asistenUid !== user.uid) {
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak berwenang memulihkan kelas ini.',
      );
    }

    const komponen = ekstrakKomponenNamaPraktikum(
      String(data.namaPraktikum ?? ''),
      typeof data.mataKuliah === 'string' ? data.mataKuliah : undefined,
      typeof data.kodeKelas === 'string' ? data.kodeKelas : undefined,
      typeof data.tahun === 'number' ? data.tahun : undefined,
    );
    const gagalBentrok = await pastikanAsistenTidakBentrokRombel(
      db,
      user.uid,
      komponen.mataKuliah,
      komponen.tahun,
      id,
    );
    if (gagalBentrok) return gagalBentrok;

    await updateDoc(kelasRef, {
      diarsipkan: false,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Menghapus permanen kelas oleh ASLAB jika belum memiliki sesi, anggota, presensi, maupun izin.
 */
export async function hapusKelasAslab(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk menghapus kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const [sesiSnap, anggotaSnap, presensiSnap, izinSnap] = await Promise.all([
      getDocs(query(collection(db, 'sesi'), where('kelasId', '==', id), limit(1))),
      getDocs(
        query(
          collection(db, 'keanggotaan'),
          where('kelasId', '==', id),
          where('status', '==', 'AKTIF'),
        ),
      ),
      getDocs(query(collection(db, 'presensi'), where('kelasId', '==', id), limit(1))),
      getDocs(query(collection(db, 'izin'), where('kelasId', '==', id), limit(1))),
    ]);

    if (!sesiSnap.empty) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas sudah memiliki riwayat sesi praktikum sehingga tidak dapat dihapus. Gunakan fitur Arsipkan.',
      );
    }

    const adaPraktikanAktif = anggotaSnap.docs.some((d) => {
      const data = d.data();
      const peran = String(data?.peran ?? 'PRAKTIKAN').toUpperCase();
      return data?.status === 'AKTIF' && peran === 'PRAKTIKAN';
    });

    if (adaPraktikanAktif) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas masih memiliki praktikan aktif sehingga tidak dapat dihapus permanen. Gunakan fitur Arsipkan.',
      );
    }

    if (!presensiSnap.empty || !izinSnap.empty) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas sudah memiliki riwayat presensi atau izin sehingga tidak dapat dihapus. Gunakan fitur Arsipkan.',
      );
    }

    await deleteDoc(kelasRef);
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Mengarsipkan kelas milik asisten pengampu (satu arah: false -> true).
 */
export async function arsipkanKelas(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk mengarsipkan kelas.',
    );
  }

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const kelasSaatIni = snap.data();
    if (!kelasSaatIni || kelasSaatIni.asistenUid !== user.uid) {
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak berwenang mengarsipkan kelas ini.',
      );
    }

    if (kelasSaatIni.diarsipkan === true) {
      return gagal(
        'DATA_DIARSIPKAN',
        'Kelas yang sudah diarsipkan tidak dapat diubah.',
      );
    }

    const gagalSesi = await pastikanTidakAdaSesiDibuka(id);
    if (gagalSesi) return gagalSesi;

    await updateDoc(kelasRef, {
      diarsipkan: true,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Mendengarkan seluruh daftar kelas lintas asisten secara realtime untuk ASLAB.
 */
export function listenSemuaKelas(
  callback: (kelas: Kelas[]) => void,
  onError: (error: Error) => void,
  sertakanArsip = false,
): () => void {
  if (!isFirebaseAvailable) {
    onError(
      new Error('Firebase Hadir.in saat ini hanya tersedia di Android.'),
    );
    return () => {};
  }

  const { db } = getFirebaseServices();
  const q = sertakanArsip
    ? query(collection(db, 'kelas'))
    : query(collection(db, 'kelas'), where('diarsipkan', '==', false));

  return onSnapshot(
    q,
    (snapshot) => {
      const daftarKelas: Kelas[] = snapshot.docs.map((docSnap) =>
        petakanDokumenKelas(docSnap.id, docSnap.data()),
      );

      daftarKelas.sort((a, b) => {
        const waktuA = a.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const waktuB = b.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return waktuB - waktuA;
      });

      callback(daftarKelas);
    },
    (error) => {
      onError(error);
    },
  );
}

/**
 * Mendengarkan daftar kelas aktif milik asisten secara realtime.
 */
export function listenKelasAsisten(
  uid: string,
  callback: (kelas: Kelas[]) => void,
  onError: (error: Error) => void,
  sertakanArsip = false,
): () => void {
  const uidBersih = uid.trim();
  if (!uidBersih) {
    callback([]);
    return () => {};
  }

  if (!isFirebaseAvailable) {
    onError(
      new Error('Firebase Hadir.in saat ini hanya tersedia di Android.'),
    );
    return () => {};
  }

  const { db } = getFirebaseServices();
  const syaratArsip = sertakanArsip
    ? []
    : [where('diarsipkan', '==', false)];
  const kueriUtama = query(
    collection(db, 'kelas'),
    where('asistenUid', '==', uidBersih),
    ...syaratArsip,
  );

  return onSnapshot(
    kueriUtama,
    (snapshot) => {
      const daftarKelas = snapshot.docs.map((docSnap) =>
        petakanDokumenKelas(docSnap.id, docSnap.data()),
      );
      daftarKelas.sort((a, b) => {
        const waktuA = a.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const waktuB = b.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return waktuB - waktuA;
      });
      callback(daftarKelas);
    },
    (error) => {
      onError(error);
    },
  );
}