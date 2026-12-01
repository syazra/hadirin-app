import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type { AlasanGagal, Hasil, Kelas } from '@/types';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';

const PANJANG_MAKS_NAMA = 100;
const GRACE_PERIOD_MAKS_MENIT = 120;

export interface InputKelasAslab {
  namaPraktikum: string;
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

function petakanDokumenKelas(idKelas: string, d: Record<string, unknown>): Kelas {
  return {
    idKelas,
    namaPraktikum: String(d.namaPraktikum ?? ''),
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

  try {
    const profilAsisten = await getDoc(doc(db, 'pengguna', asistenUid));
    const dataAsisten = profilAsisten.data();
    if (
      !profilAsisten.exists()
      || dataAsisten?.peran !== 'ASISTEN'
      || typeof dataAsisten.nama !== 'string'
      || typeof dataAsisten.nim !== 'string'
    ) {
      return gagal('INPUT_TIDAK_VALID', 'Profil asisten yang dipilih tidak valid.');
    }

    const kelasRef = doc(collection(db, 'kelas'));
    const anggotaRef = doc(db, 'keanggotaan', `${kelasRef.id}_${asistenUid}`);
    const batch = writeBatch(db);
    batch.set(kelasRef, {
      namaPraktikum: nama,
      asistenUid,
      labId,
      gracePeriodMenit: input.gracePeriodMenit,
      nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
      diperbaruiPada: serverTimestamp(),
    });
    batch.set(anggotaRef, {
      kelasId: kelasRef.id,
      uid: asistenUid,
      nama: dataAsisten.nama,
      nim: dataAsisten.nim,
      peran: 'ASISTEN',
      status: 'AKTIF',
    });
    await batch.commit();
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
    payload.namaPraktikum = nama;
  }

  if (data.asistenUid !== undefined) {
    const asistenUid = data.asistenUid.trim();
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

    if (typeof payload.asistenUid === 'string') {
      const asistenUidBaru = payload.asistenUid;
      return await runTransaction(db, async (transaction) => {
        const kelasAktifSnap = await transaction.get(kelasRef);
        if (!kelasAktifSnap.exists()) {
          return gagal('DATA_TIDAK_DITEMUKAN', 'Data kelas tidak ditemukan.');
        }

        const kelasAktifData = kelasAktifSnap.data();
        if (kelasAktifData?.diarsipkan === true) {
          return gagal(
            'DATA_DIARSIPKAN',
            'Kelas yang sudah diarsipkan tidak dapat diubah.',
          );
        }

        const asistenUidLama = String(kelasAktifData?.asistenUid ?? '').trim();
        const anggotaLamaRef = asistenUidLama && asistenUidLama !== asistenUidBaru
          ? doc(db, 'keanggotaan', `${id}_${asistenUidLama}`)
          : null;
        const anggotaBaruRef = asistenUidBaru
          ? doc(db, 'keanggotaan', `${id}_${asistenUidBaru}`)
          : null;
        const profilBaruRef = asistenUidBaru
          ? doc(db, 'pengguna', asistenUidBaru)
          : null;

        const [anggotaLamaSnap, profilBaruSnap] = await Promise.all([
          anggotaLamaRef ? transaction.get(anggotaLamaRef) : Promise.resolve(null),
          profilBaruRef ? transaction.get(profilBaruRef) : Promise.resolve(null),
        ]);
        const dataProfilBaru = profilBaruSnap?.data();

        if (
          asistenUidBaru
          && (
            !profilBaruSnap?.exists()
            || dataProfilBaru?.peran !== 'ASISTEN'
            || typeof dataProfilBaru.nama !== 'string'
            || typeof dataProfilBaru.nim !== 'string'
          )
        ) {
          return gagal('INPUT_TIDAK_VALID', 'Profil asisten yang dipilih tidak valid.');
        }

        transaction.update(kelasRef, payload);
        if (anggotaLamaRef && anggotaLamaSnap?.exists()) {
          transaction.update(anggotaLamaRef, { status: 'NONAKTIF' });
        }
        if (anggotaBaruRef && dataProfilBaru) {
          transaction.set(anggotaBaruRef, {
            kelasId: id,
            uid: asistenUidBaru,
            nama: dataProfilBaru.nama,
            nim: dataProfilBaru.nim,
            peran: 'ASISTEN',
            status: 'AKTIF',
          });
        }

        return { ok: true, data: undefined };
      });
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
    if (snap.data()?.diarsipkan !== true) {
      return gagal('INPUT_TIDAK_VALID', 'Kelas ini tidak sedang diarsipkan.');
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
    if (
      !kelasSaatIni ||
      kelasSaatIni.asistenUid !== user.uid
    ) {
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
  const kueri = query(
    collection(db, 'kelas'),
    where('asistenUid', '==', uidBersih),
    ...syaratArsip,
  );

  return onSnapshot(
    kueri,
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
    onError,
  );
}