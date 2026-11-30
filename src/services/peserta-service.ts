import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
    AlasanGagal,
    Hasil,
    Keanggotaan,
    StatusKeanggotaan,
} from '@/types';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    query,
    runTransaction,
    where,
} from '@react-native-firebase/firestore';

const KODE_PESERTA_REGEX = /^[A-Z0-9]{8}$/;
const KOLEKSI_GUARD_SESI_ANGGOTA = 'sessionMembershipGuards';
const MAKS_ULANG_GUARD = 5;
type HasilTransaksiGuard = { ulang: true } | { ulang: false; hasil: Hasil };

async function kelasMemilikiSesiDibuka(
    db: ReturnType<typeof getFirebaseServices>['db'],
    kelasId: string,
): Promise<boolean> {
    const sesiTerbuka = await getDocs(query(
        collection(db, 'sesi'),
        where('kelasId', '==', kelasId),
        where('statusSesi', '==', 'DIBUKA'),
    ));
    return !sesiTerbuka.empty;
}

function revisionGuard(snapshot: { exists: () => boolean; data: () => Record<string, unknown> | undefined }): number {
    if (!snapshot.exists()) return 0;
    const nilai = snapshot.data()?.revision;
    return typeof nilai === 'number' && Number.isInteger(nilai) && nilai >= 1 ? nilai : -1;
}

function sesiAktifGuard(snapshot: { exists: () => boolean; data: () => Record<string, unknown> | undefined }): string | null | undefined {
    if (!snapshot.exists()) return null;
    const nilai = snapshot.data()?.activeSesiId;
    return nilai === null || typeof nilai === 'string' ? nilai : undefined;
}

function gagal(alasan: AlasanGagal, pesan: string): Hasil {
    return { ok: false, alasan, pesan };
}

async function bolehKelolaPeserta(
    db: ReturnType<typeof getFirebaseServices>['db'],
    uid: string,
    kelasData: Record<string, unknown>,
): Promise<boolean> {
    const profil = await getDoc(doc(db, 'pengguna', uid));
    const peran = profil.data()?.peran;
    if (peran === 'ASLAB') return true;
    if (peran !== 'ASISTEN') return false;

    const asistenUids = Array.isArray(kelasData.asistenUids)
        ? kelasData.asistenUids
        : [];
    return kelasData.asistenUid === uid || asistenUids.includes(uid);
}

/**
 * Memetakan error Firebase/jaringan ke tipe Hasil sesuai Kontrak Data v1.1.
 */
function petakanError(error: unknown): Hasil {
    const rawKode =
        error !== null && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
    const kode = rawKode.replace(/^firestore\//, '');

    switch (kode) {
        case 'permission-denied':
            return gagal(
                'TIDAK_BERWENANG',
                'Anda tidak memiliki izin untuk mengelola peserta kelas ini.',
            );
        case 'unauthenticated':
            return gagal(
                'AUTENTIKASI_GAGAL',
                'Sesi login tidak valid. Silakan masuk kembali.',
            );
        case 'not-found':
            return gagal('DATA_TIDAK_DITEMUKAN', 'Data peserta tidak ditemukan.');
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
                'Terjadi kesalahan saat memproses data peserta.',
            );
    }
}

/**
 * Menambahkan praktikan ke kelas menggunakan 8 karakter kode peserta.
 * - ID dokumen deterministik: {kelasId}_{uid}
 * - Jika sudah ada dan NONAKTIF -> diaktifkan kembali (snapshot tetap dipertahankan)
 * - Jika sudah ada dan AKTIF -> ditolak dengan PESERTA_SUDAH_AKTIF
 */
export async function tambahPesertaByKode(
    idKelas: string,
    kode: string,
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
            'Anda harus login terlebih dahulu untuk menambahkan peserta.',
        );
    }

    const idKelasBersih = idKelas.trim();
    if (!idKelasBersih) {
        return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
    }

    const kodeBersih = kode.trim().toUpperCase();
    if (!KODE_PESERTA_REGEX.test(kodeBersih)) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Kode peserta harus 8 karakter huruf kapital atau angka.',
        );
    }

    try {
        const kelasSnap = await getDoc(doc(db, 'kelas', idKelasBersih));
        if (!kelasSnap.exists()) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        const kelasData = kelasSnap.data();
        if (!kelasData || !(await bolehKelolaPeserta(db, user.uid, kelasData))) {
            return gagal(
                'TIDAK_BERWENANG',
                'Anda tidak berwenang menambahkan peserta ke kelas ini.',
            );
        }
        if (kelasData.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan dan tidak dapat menerima peserta baru.',
            );
        }
        if (await kelasMemilikiSesiDibuka(db, idKelasBersih)) {
            return gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum menambahkan atau mengaktifkan praktikan.');
        }

        const kodeSnap = await getDoc(doc(db, 'kodePeserta', kodeBersih));
        if (!kodeSnap.exists()) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Kode peserta tidak ditemukan. Periksa kembali kode dari profil praktikan.',
            );
        }

        const kodeData = kodeSnap.data();
        const targetUid = String(kodeData?.uid ?? '').trim();
        const nama = String(kodeData?.nama ?? '').trim();
        const nim = String(kodeData?.nim ?? '').trim();

        if (!targetUid || !nama || !nim) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Data profil untuk kode peserta ini belum lengkap.',
            );
        }

        const profilTarget = await getDoc(doc(db, 'pengguna', targetUid));
        if (
            !profilTarget.exists()
            || profilTarget.data()?.peran !== 'PRAKTIKAN'
        ) {
            return gagal(
                'PERAN_TIDAK_SESUAI',
                'Kode ini bukan milik akun praktikan aktif.',
            );
        }

        const idKeanggotaan = `${idKelasBersih}_${targetUid}`;
        const kelasRef = doc(db, 'kelas', idKelasBersih);
        const keanggotaanRef = doc(db, 'keanggotaan', idKeanggotaan);
        const guardRef = doc(db, KOLEKSI_GUARD_SESI_ANGGOTA, idKelasBersih);
        const lockAsistenRef = doc(db, 'activeSessionLocks', user.uid);
        const lockPraktikanRef = doc(db, 'activeSessionLocks', targetUid);

        for (let percobaan = 0; percobaan < MAKS_ULANG_GUARD; percobaan += 1) {
            const guardSebelum = await getDoc(guardRef);
            const revisiDiharapkan = revisionGuard(guardSebelum);
            if (revisiDiharapkan < 0 || sesiAktifGuard(guardSebelum) === undefined) {
                return gagal('INPUT_TIDAK_VALID', 'Data pengamanan sesi kelas tidak valid.');
            }

            let hasil: HasilTransaksiGuard;
            try {
                hasil = await runTransaction(db, async (tx) => {
                    const [kelasSaatIni, guardSaatIni, keanggotaanSaatIni, lockAsisten, lockPraktikan] = await Promise.all([
                        tx.get(kelasRef),
                        tx.get(guardRef),
                        tx.get(keanggotaanRef),
                        tx.get(lockAsistenRef),
                        tx.get(lockPraktikanRef),
                    ]);
                    if (revisionGuard(guardSaatIni) !== revisiDiharapkan) {
                        return { ulang: true as const };
                    }

                    const dataKelas = kelasSaatIni.data();
                    if (!dataKelas) return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.') };
                    if (!(await bolehKelolaPeserta(db, user.uid, dataKelas))) {
                        return { ulang: false as const, hasil: gagal('TIDAK_BERWENANG', 'Anda tidak berwenang menambahkan peserta ke kelas ini.') };
                    }
                    if (dataKelas.diarsipkan === true) {
                        return { ulang: false as const, hasil: gagal('DATA_DIARSIPKAN', 'Kelas sudah diarsipkan dan tidak dapat menerima peserta baru.') };
                    }
                    if (sesiAktifGuard(guardSaatIni) !== null) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum menambahkan atau mengaktifkan praktikan.') };
                    }
                    if (lockAsisten.exists()) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum menambahkan atau mengaktifkan praktikan.') };
                    }
                    if (lockPraktikan.exists()) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Praktikan ini masih memiliki sesi aktif. Tutup sesi tersebut terlebih dahulu sebelum menambahkannya ke kelas.') };
                    }
                    if (keanggotaanSaatIni.exists() && keanggotaanSaatIni.data()?.status === 'AKTIF') {
                        return { ulang: false as const, hasil: gagal('PESERTA_SUDAH_AKTIF', 'Peserta sudah terdaftar aktif di kelas ini.') };
                    }

                    if (keanggotaanSaatIni.exists()) {
                        tx.update(keanggotaanRef, { status: 'AKTIF' });
                    } else {
                        tx.set(keanggotaanRef, {
                            kelasId: idKelasBersih,
                            uid: targetUid,
                            nama,
                            nim,
                            status: 'AKTIF',
                        });
                    }
                    tx.set(guardRef, {
                        kelasId: idKelasBersih,
                        revision: revisiDiharapkan + 1,
                        activeSesiId: null,
                    });
                    return { ulang: false as const, hasil: { ok: true, data: undefined } satisfies Hasil };
                });
            } catch (error) {
                const guardTerbaru = await getDoc(guardRef);
                if (revisionGuard(guardTerbaru) !== revisiDiharapkan) {
                    if (sesiAktifGuard(guardTerbaru) !== null) {
                        return gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum menambahkan atau mengaktifkan praktikan.');
                    }
                    continue;
                }
                throw error;
            }

            if (!hasil.ulang) return hasil.hasil;
        }

        return gagal('INPUT_TIDAK_VALID', 'Data kelas sedang berubah. Coba tambahkan praktikan kembali.');
    } catch (error) {
        return petakanError(error);
    }
}

/**
 * Mengubah status keanggotaan peserta ('AKTIF' | 'NONAKTIF').
 * Hanya diizinkan jika kelas belum diarsipkan dan dimiliki oleh asisten aktif atau ASLAB.
 */
export async function ubahStatusPeserta(
    idKeanggotaan: string,
    status: StatusKeanggotaan,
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
            'Anda harus login terlebih dahulu untuk mengubah status peserta.',
        );
    }

    const idBersih = idKeanggotaan.trim();
    if (!idBersih) {
        return gagal('INPUT_TIDAK_VALID', 'ID keanggotaan tidak valid.');
    }

    if (status !== 'AKTIF' && status !== 'NONAKTIF') {
        return gagal('INPUT_TIDAK_VALID', 'Status keanggotaan tidak valid.');
    }

    try {
        const keanggotaanRef = doc(db, 'keanggotaan', idBersih);
        const keanggotaanSnap = await getDoc(keanggotaanRef);

        if (!keanggotaanSnap.exists()) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Data keanggotaan peserta tidak ditemukan.',
            );
        }

        const keanggotaanData = keanggotaanSnap.data();
        const kelasId = String(keanggotaanData?.kelasId ?? '').trim();
        if (!kelasId) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Data kelas peserta tidak valid.');
        }

        const kelasRef = doc(db, 'kelas', kelasId);
        const guardRef = doc(db, KOLEKSI_GUARD_SESI_ANGGOTA, kelasId);
        const lockAsistenRef = doc(db, 'activeSessionLocks', user.uid);
        const lockPraktikanRef = doc(db, 'activeSessionLocks', String(keanggotaanData?.uid ?? ''));

        if (
            status === 'AKTIF'
            && keanggotaanData.status !== 'AKTIF'
            && await kelasMemilikiSesiDibuka(db, kelasId)
        ) {
            return gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum mengaktifkan kembali praktikan.');
        }

        for (let percobaan = 0; percobaan < MAKS_ULANG_GUARD; percobaan += 1) {
            const guardSebelum = await getDoc(guardRef);
            const revisiDiharapkan = revisionGuard(guardSebelum);
            if (revisiDiharapkan < 0 || sesiAktifGuard(guardSebelum) === undefined) {
                return gagal('INPUT_TIDAK_VALID', 'Data pengamanan sesi kelas tidak valid.');
            }

            let hasil: HasilTransaksiGuard;
            try {
                hasil = await runTransaction(db, async (tx) => {
                    const [anggotaSaatIni, kelasSaatIni, guardSaatIni, lockAsisten, lockPraktikan] = await Promise.all([
                        tx.get(keanggotaanRef),
                        tx.get(kelasRef),
                        tx.get(guardRef),
                        tx.get(lockAsistenRef),
                        tx.get(lockPraktikanRef),
                    ]);
                    if (revisionGuard(guardSaatIni) !== revisiDiharapkan) {
                        return { ulang: true as const };
                    }

                    const anggotaData = anggotaSaatIni.data();
                    const kelasData = kelasSaatIni.data();
                    if (!anggotaData) return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Data keanggotaan peserta tidak ditemukan.') };
                    if (!kelasData) return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.') };
                    if (anggotaData.kelasId !== kelasId || anggotaData.uid !== keanggotaanData.uid) {
                        return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Data keanggotaan peserta berubah.') };
                    }
                    if (!(await bolehKelolaPeserta(db, user.uid, kelasData))) {
                        return { ulang: false as const, hasil: gagal('TIDAK_BERWENANG', 'Anda tidak berwenang mengubah status peserta di kelas ini.') };
                    }
                    if (kelasData.diarsipkan === true) {
                        return { ulang: false as const, hasil: gagal('DATA_DIARSIPKAN', 'Kelas sudah diarsipkan sehingga status peserta tidak dapat diubah.') };
                    }
                    if (anggotaData.status === status) {
                        return { ulang: false as const, hasil: { ok: true, data: undefined } satisfies Hasil };
                    }
                    if (status === 'AKTIF' && sesiAktifGuard(guardSaatIni) !== null) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum mengaktifkan kembali praktikan.') };
                    }
                    if (status === 'AKTIF' && lockAsisten.exists()) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum mengaktifkan kembali praktikan.') };
                    }
                    if (status === 'AKTIF' && lockPraktikan.exists()) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Praktikan ini masih memiliki sesi aktif. Tutup sesi tersebut terlebih dahulu sebelum mengaktifkannya.') };
                    }

                    tx.update(keanggotaanRef, { status });
                    tx.set(guardRef, {
                        kelasId,
                        revision: revisiDiharapkan + 1,
                        activeSesiId: sesiAktifGuard(guardSaatIni) ?? null,
                    });
                    return { ulang: false as const, hasil: { ok: true, data: undefined } satisfies Hasil };
                });
            } catch (error) {
                const guardTerbaru = await getDoc(guardRef);
                if (revisionGuard(guardTerbaru) !== revisiDiharapkan) {
                    if (status === 'AKTIF' && sesiAktifGuard(guardTerbaru) !== null) {
                        return gagal('INPUT_TIDAK_VALID', 'Tutup sesi aktif terlebih dahulu sebelum mengaktifkan kembali praktikan.');
                    }
                    continue;
                }
                throw error;
            }

            if (!hasil.ulang) return hasil.hasil;
        }

        return gagal('INPUT_TIDAK_VALID', 'Data kelas sedang berubah. Coba ubah status praktikan kembali.');
    } catch (error) {
        return petakanError(error);
    }
}

/**
 * Menonaktifkan peserta (mengubah status menjadi NONAKTIF, snapshot & riwayat tetap disimpan).
 */
export async function nonaktifkanPeserta(
    idKeanggotaan: string,
): Promise<Hasil> {
    return ubahStatusPeserta(idKeanggotaan, 'NONAKTIF');
}

/**
 * Mengaktifkan kembali praktikan yang sebelumnya dinonaktifkan.
 * Dokumen keanggotaan lama dan riwayat presensi tidak dihapus.
 */
export async function aktifkanPeserta(
    idKeanggotaan: string,
): Promise<Hasil> {
    return ubahStatusPeserta(idKeanggotaan, 'AKTIF');
}

/**
 * Mendengarkan seluruh daftar keanggotaan dalam suatu kelas (AKTIF & NONAKTIF) secara realtime.
 */
export function listenPesertaKelas(
    idKelas: string,
    callback: (peserta: Keanggotaan[]) => void,
    onError: (error: Error) => void,
): () => void {
    const idKelasBersih = idKelas.trim();
    if (!idKelasBersih) {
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
    const q = query(
        collection(db, 'keanggotaan'),
        where('kelasId', '==', idKelasBersih),
    );

    return onSnapshot(
        q,
        (snapshot) => {
            const daftarPeserta: Keanggotaan[] = snapshot.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                    idKeanggotaan: docSnap.id,
                    kelasId: String(d.kelasId ?? ''),
                    uid: String(d.uid ?? ''),
                    nama: String(d.nama ?? ''),
                    nim: String(d.nim ?? ''),
                    status: d.status === 'AKTIF' ? 'AKTIF' : 'NONAKTIF',
                };
            });

            daftarPeserta.sort((a, b) => {
                if (a.status !== b.status) {
                    return a.status === 'AKTIF' ? -1 : 1;
                }
                return a.nama.localeCompare(b.nama, 'id');
            });

            callback(daftarPeserta);
        },
        (error) => {
            onError(error);
        },
    );
}