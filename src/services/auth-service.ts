import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from '@react-native-firebase/auth';
import { doc, getDoc } from '@react-native-firebase/firestore';

import {
  getFirebaseServices,
  isFirebaseAvailable,
} from '@/lib/firebase';
import { hentikanSemuaPantauanLokasi } from '@/services/location-service';
import {
  restoreNotificationsAfterLogoutFailure,
  unregisterNotificationsBeforeLogout,
} from '@/services/notification-service';
import { hapusRememberMe } from '@/services/remember-me-service';
import type {
  AlasanGagal,
  Hasil,
  Pengguna,
} from '@/types';
import { hasilErrorFirebase } from '@/utils/error-firebase';
import {
  normalisasiEmail,
  validasiEmail,
  validasiPassword,
} from '@/utils/validasi-form';

export type InputDaftar = {
  nama: string;
  nim: string;
  email: string;
  password: string;
};

export type InputLengkapiProfil = {
  nama: string;
  nim: string;
};

function gagal<T = never>(
  alasan: AlasanGagal,
  pesan: string,
): Hasil<T> {
  return { ok: false, alasan, pesan };
}

function firebaseTidakTersedia<T = never>(): Hasil<T> {
  return gagal(
    'TIDAK_BERWENANG',
    'Firebase Hadir.in saat ini hanya tersedia di Android.',
  );
}

function adalahObjek(
  nilai: unknown,
): nilai is Record<string, unknown> {
  return (
    typeof nilai === 'object' &&
    nilai !== null &&
    !Array.isArray(nilai)
  );
}

function konversiTanggal(nilai: unknown): Date | null {
  if (nilai instanceof Date) {
    return nilai;
  }

  if (
    adalahObjek(nilai) &&
    typeof nilai.toDate === 'function'
  ) {
    const tanggal = (nilai.toDate as () => unknown)();

    return tanggal instanceof Date ? tanggal : null;
  }

  return null;
}

function konversiPengguna(
  data: unknown,
  uid: string,
): Pengguna | null {
  if (!adalahObjek(data)) return null;

  const {
    nama,
    nim,
    email,
    peran,
    kodePeserta,
    dibuatPada,
  } = data;

  if (
    typeof nama !== 'string' ||
    typeof nim !== 'string' ||
    typeof email !== 'string' ||
    (peran !== 'PRAKTIKAN' && peran !== 'ASISTEN' && peran !== 'ASLAB')
  ) {
    return null;
  }

  return {
    uid,
    nama,
    nim,
    email,
    peran,
    kodePeserta: typeof kodePeserta === 'string' ? kodePeserta : '',
    dibuatPada: konversiTanggal(dibuatPada),
  };
}

async function bacaProfil(
  uid: string,
): Promise<Hasil<Pengguna>> {
  const { db } = getFirebaseServices();

  const referensiProfil = doc(db, 'pengguna', uid);
  const snapshot = await getDoc(referensiProfil);

  if (!snapshot.exists()) {
    return gagal(
      'PROFIL_BELUM_LENGKAP',
      'Profil akun belum tersedia. Hubungi Asisten Laboratorium (Aslab).',
    );
  }

  const pengguna = konversiPengguna(snapshot.data(), uid);

  if (!pengguna) {
    return gagal(
      'PROFIL_BELUM_LENGKAP',
      'Data profil belum lengkap atau tidak valid.',
    );
  }

  return { ok: true, data: pengguna };
}

/**
 * Mengambil profil pengguna berdasarkan UID Firebase Auth.
 */
export async function ambilProfil(
  uid: string,
): Promise<Hasil<Pengguna>> {
  if (!isFirebaseAvailable) {
    return firebaseTidakTersedia();
  }

  try {
    return await bacaProfil(uid);
  } catch (error) {
    return hasilErrorFirebase<Pengguna>(error);
  }
}

/**
 * Masuk dengan Firebase Authentication dan mengambil profil
 * berdasarkan UID akun Auth yang berhasil masuk.
 */
export async function masuk(
  email: string,
  password: string,
): Promise<Hasil<Pengguna>> {
  if (!isFirebaseAvailable) {
    return firebaseTidakTersedia<Pengguna>();
  }

  const kesalahanEmail = validasiEmail(email);
  if (kesalahanEmail) {
    return gagal('INPUT_TIDAK_VALID', kesalahanEmail);
  }
  if (!password) {
    return gagal('INPUT_TIDAK_VALID', 'Kata sandi wajib diisi.');
  }

  const emailNormal = normalisasiEmail(email);

  try {
    const { auth } = getFirebaseServices();

    const credential = await signInWithEmailAndPassword(
      auth,
      emailNormal,
      password,
    );

    return await bacaProfil(credential.user.uid);
  } catch (error) {
    return hasilErrorFirebase<Pengguna>(error);
  }
}

/**
 * Mengubah password akun pengguna yang sedang login.
 */
export async function ubahPasswordPengguna(
  passwordLama: string,
  passwordBaru: string,
): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return firebaseTidakTersedia();
  }

  if (!passwordLama) {
    return gagal('INPUT_TIDAK_VALID', 'Kata sandi lama wajib diisi.');
  }

  const kesalahanPassword = validasiPassword(passwordBaru);
  if (kesalahanPassword) {
    return gagal('INPUT_TIDAK_VALID', kesalahanPassword);
  }

  try {
    const { auth } = getFirebaseServices();
    const user = auth.currentUser;

    if (!user || !user.email) {
      return gagal(
        'AUTENTIKASI_GAGAL',
        'Sesi login tidak valid. Silakan masuk kembali.',
      );
    }

    const credential = EmailAuthProvider.credential(user.email, passwordLama);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, passwordBaru);

    return { ok: true, data: undefined };
  } catch (error) {
    return hasilErrorFirebase(error);
  }
}

/**
 * Keluar dari akun Firebase Authentication.
 */
export async function keluar(): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return firebaseTidakTersedia();
  }

  try {
    const { auth } = getFirebaseServices();

    hentikanSemuaPantauanLokasi();
    await unregisterNotificationsBeforeLogout();
    try {
      await signOut(auth);
    } catch (error) {
      restoreNotificationsAfterLogoutFailure();
      throw error;
    }

    await hapusRememberMe().catch(() => undefined);

    return {
      ok: true,
      data: undefined,
    };
  } catch (error) {
    return hasilErrorFirebase(error);
  }
}