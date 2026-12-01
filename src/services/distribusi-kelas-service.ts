import {
    arrayRemove,
    arrayUnion,
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    runTransaction,
    serverTimestamp,
    where,
} from '@react-native-firebase/firestore';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
    AlasanGagal,
    Hasil,
    InputPindahPeserta,
    Keanggotaan,
    PeranKeanggotaan,
} from '@/types';

function gagal(error: unknown): Hasil<never> {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const kode = String((error as { code?: unknown }).code).replace(/^firestore\//, '');
    const map: Record<string, { alasan: AlasanGagal; pesan: string }> = {
      'permission-denied': {
        alasan: 'TIDAK_BERWENANG',
        pesan: 'Hanya asisten laboratorium (Aslab) yang memiliki izin untuk memindahkan peserta atau asisten.',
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
    pesan: error instanceof Error ? error.message : 'Terjadi kesalahan saat memproses distribusi kelas.',
  };
}

export async function ambilAnggotaAktifKelas(
  kelasId: string,
): Promise<Hasil<Keanggotaan[]>> {
  if (!kelasId.trim()) {
    return { ok: true, data: [] };
  }
  if (!isFirebaseAvailable) {
    return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
  }

  try {
    const { db } = getFirebaseServices();
    const snap = await getDocs(
      query(
        collection(db, 'keanggotaan'),
        where('kelasId', '==', kelasId),
        where('status', '==', 'AKTIF'),
      ),
    );

    const daftar: Keanggotaan[] = snap.docs.map((item) => {
      const raw = item.data();
      const peranRaw = String(raw.peran ?? 'PRAKTIKAN').toUpperCase();
      const peran: PeranKeanggotaan =
        peranRaw === 'ASISTEN' ? 'ASISTEN' : 'PRAKTIKAN';

      return {
        idKeanggotaan: item.id,
        kelasId: String(raw.kelasId ?? kelasId),
        uid: String(raw.uid ?? ''),
        nama: String(raw.nama ?? ''),
        nim: String(raw.nim ?? ''),
        peran,
        status: 'AKTIF',
      };
    });

    daftar.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    return { ok: true, data: daftar };
  } catch (error) {
    return gagal(error);
  }
}

/**
 * S4-05: Memindahkan PRAKTIKAN atau ASISTEN dari satu kelas ke kelas lain
 * secara atomic tanpa mengubah jadwal ataupun dokumen sesi praktikum.
 */
export async function pindahkanAnggotaKelas(
  input: InputPindahPeserta,
): Promise<Hasil<{ idKeanggotaanBaru: string }>> {
  if (
    !input.idKeanggotaan.trim() ||
    !input.uidPengguna.trim() ||
    !input.kelasIdAsal.trim() ||
    !input.kelasIdTujuan.trim()
  ) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Data anggota, kelas asal, dan kelas tujuan wajib diisi.',
    };
  }

  if (input.kelasIdAsal === input.kelasIdTujuan) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Kelas tujuan harus berbeda dari kelas asal.',
    };
  }

  if (!isFirebaseAvailable) {
    return { ok: false, alasan: 'TIDAK_DIKENAL', pesan: 'Firebase hanya tersedia di Android.' };
  }

  try {
    const { auth, db } = getFirebaseServices();
    if (!auth.currentUser?.uid) {
      return {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      };
    }

    const profil = await getDoc(doc(db, 'pengguna', auth.currentUser.uid));
    if (!profil.exists() || profil.data()?.peran !== 'ASLAB') {
      return {
        ok: false,
        alasan: 'TIDAK_BERWENANG',
        pesan: 'Hanya Asisten Laboratorium (Aslab) yang dapat memindahkan anggota antar-kelas.',
      };
    }

    // Cek terlebih dahulu apakah pengguna sudah aktif di kelas tujuan
    const snapDuplikatTujuan = await getDocs(
      query(
        collection(db, 'keanggotaan'),
        where('kelasId', '==', input.kelasIdTujuan),
        where('uid', '==', input.uidPengguna),
        where('status', '==', 'AKTIF'),
      ),
    );

    if (!snapDuplikatTujuan.empty) {
      return {
        ok: false,
        alasan: 'PESERTA_SUDAH_AKTIF',
        pesan: 'Pengguna tersebut sudah terdaftar aktif pada kelas tujuan.',
      };
    }

    const refKeanggotaanLama = doc(db, 'keanggotaan', input.idKeanggotaan);
    const refKeanggotaanBaru = doc(
      db,
      'keanggotaan',
      `${input.kelasIdTujuan}_${input.uidPengguna}`,
    );
    const refKelasAsal = doc(db, 'kelas', input.kelasIdAsal);
    const refKelasTujuan = doc(db, 'kelas', input.kelasIdTujuan);

    await runTransaction(db, async (tx) => {
      const [
        snapAnggotaLama,
        snapKelasAsal,
        snapKelasTujuan,
        snapAnggotaTujuan,
      ] = await Promise.all([
        tx.get(refKeanggotaanLama),
        tx.get(refKelasAsal),
        tx.get(refKelasTujuan),
        tx.get(refKeanggotaanBaru),
      ]);

      if (!snapAnggotaLama.exists()) {
        throw new Error('Data keanggotaan asal tidak ditemukan.');
      }

      const dataAnggotaLama = snapAnggotaLama.data() ?? {};
      if (dataAnggotaLama.status !== 'AKTIF') {
        throw new Error('Keanggotaan pada kelas asal sudah tidak aktif.');
      }
      if (String(dataAnggotaLama.kelasId ?? '') !== input.kelasIdAsal) {
        throw new Error('Keanggotaan tidak sesuai dengan kelas asal yang dipilih.');
      }

      if (!snapKelasAsal.exists() || !snapKelasTujuan.exists()) {
        throw new Error('Kelas asal atau kelas tujuan tidak ditemukan.');
      }

      const dataKelasTujuan = snapKelasTujuan.data() ?? {};
      if (dataKelasTujuan.diarsipkan === true) {
        throw new Error('Kelas tujuan sudah diarsipkan dan tidak menerima perpindahan.');
      }
      if (snapAnggotaTujuan.exists()) {
        const dataTujuan = snapAnggotaTujuan.data() ?? {};
        if (dataTujuan.status === 'AKTIF') {
          throw new Error('Pengguna tersebut sudah terdaftar aktif pada kelas tujuan.');
        }
        if (dataTujuan.peran && dataTujuan.peran !== input.peran) {
          throw new Error('Peran anggota pada kelas tujuan tidak sesuai.');
        }
      }

      // 1. Nonaktifkan keanggotaan lama (menjaga integritas histori presensi/sesi lama)
      tx.update(refKeanggotaanLama, {
        status: 'NONAKTIF',
      });

      // 2. Buat keanggotaan baru pada kelas tujuan
      if (snapAnggotaTujuan.exists()) {
        tx.update(refKeanggotaanBaru, { status: 'AKTIF' });
      } else {
        tx.set(refKeanggotaanBaru, {
          kelasId: input.kelasIdTujuan,
          uid: input.uidPengguna,
          nama: String(dataAnggotaLama.nama ?? ''),
          nim: String(dataAnggotaLama.nim ?? ''),
          peran: input.peran,
          status: 'AKTIF',
        });
      }

      // 3. Jika peran ASISTEN, perbarui daftar asisten pada kelas asal & tujuan
      if (input.peran === 'ASISTEN') {
        const dataKelasAsal = snapKelasAsal.data() ?? {};
        const daftarAsistenAsal = Array.isArray(dataKelasAsal.asistenUids)
          ? (dataKelasAsal.asistenUids as string[]).filter(
              (uid) => uid !== input.uidPengguna,
            )
          : [];

        const asistenUtamaAsal =
          String(dataKelasAsal.asistenUid ?? '') === input.uidPengguna
            ? (daftarAsistenAsal[0] ?? '')
            : String(dataKelasAsal.asistenUid ?? '');

        tx.update(refKelasAsal, {
          asistenUid: asistenUtamaAsal,
          asistenUids: arrayRemove(input.uidPengguna),
          diperbaruiPada: serverTimestamp(),
        });

        const asistenUtamaTujuan = String(dataKelasTujuan.asistenUid ?? '').trim();
        tx.update(refKelasTujuan, {
          asistenUid: asistenUtamaTujuan || input.uidPengguna,
          asistenUids: arrayUnion(input.uidPengguna),
          diperbaruiPada: serverTimestamp(),
        });
      }
    });

    return {
      ok: true,
      data: { idKeanggotaanBaru: refKeanggotaanBaru.id },
    };
  } catch (error) {
    if (error instanceof Error) {
      const pesan = error.message;
      if (pesan.includes('diarsipkan')) {
        return { ok: false, alasan: 'DATA_DIARSIPKAN', pesan };
      }
      if (pesan.includes('tidak ditemukan')) {
        return { ok: false, alasan: 'DATA_TIDAK_DITEMUKAN', pesan };
      }
      if (pesan.includes('sudah tidak aktif') || pesan.includes('tidak sesuai')) {
        return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan };
      }
    }
    return gagal(error);
  }
}