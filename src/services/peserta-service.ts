import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
    AlasanGagal,
    Hasil,
    Kelas,
    Keanggotaan,
    StatusKeanggotaan,
} from '@/types';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot,
    query,
    setDoc,
    updateDoc,
    where,
} from '@react-native-firebase/firestore';
import { cekBentrokJadwalKelas } from '@/utils/validasi-form';
import { cekBentrokPraktikanDiKelasTujuan } from './sesi-service';

const NIM_REGEX = /^[0-9]{6,32}$/;

async function kelasMemilikiSesiDibuka(
    db: ReturnType<typeof getFirebaseServices>['db'],
    kelasId: string,
): Promise<boolean> {
    const sesiTerbuka = await getDocs(
        query(
            collection(db, 'sesi'),
            where('kelasId', '==', kelasId),
            where('statusSesi', '==', 'DIBUKA'),
        ),
    );
    return !sesiTerbuka.empty;
}

function gagal(alasan: AlasanGagal, pesan: string): Hasil {
    return { ok: false, alasan, pesan };
}

async function adalahAslabAktif(
    db: ReturnType<typeof getFirebaseServices>['db'],
    uid: string,
): Promise<boolean> {
    const profil = await getDoc(doc(db, 'pengguna', uid));
    return profil.data()?.peran === 'ASLAB';
}

async function cekBentrokJadwalRutinPraktikan(
    db: ReturnType<typeof getFirebaseServices>['db'],
    uidPraktikan: string,
    kelasIdTujuan: string,
): Promise<Hasil | null> {
    const kelasTujuanSnap = await getDoc(doc(db, 'kelas', kelasIdTujuan));
    const kelasTujuan = kelasTujuanSnap.data() ?? {};
    const hari = typeof kelasTujuan.hari === 'string' ? kelasTujuan.hari : '';
    const jamMulai =
        typeof kelasTujuan.jamMulai === 'string' ? kelasTujuan.jamMulai : '';
    const jamSelesai =
        typeof kelasTujuan.jamSelesai === 'string' ? kelasTujuan.jamSelesai : '';
    if (!hari || !jamMulai || !jamSelesai) return null;

    const anggotaSnap = await getDocs(
        query(
            collection(db, 'keanggotaan'),
            where('uid', '==', uidPraktikan),
            where('status', '==', 'AKTIF'),
        ),
    );
    const kelasDiikuti: Array<
        Pick<
            Kelas,
            | 'idKelas'
            | 'namaPraktikum'
            | 'hari'
            | 'jamMulai'
            | 'jamSelesai'
            | 'diarsipkan'
        >
    > = [];

    for (const anggota of anggotaSnap.docs) {
        const dataAnggota = anggota.data();
        const peran =
            typeof dataAnggota.peran === 'string'
                ? dataAnggota.peran
                : 'PRAKTIKAN';
        if (peran !== 'PRAKTIKAN') continue;

        const kelasId = String(dataAnggota.kelasId ?? '').trim();
        if (!kelasId || kelasId === kelasIdTujuan) continue;

        const kelasSnap = await getDoc(doc(db, 'kelas', kelasId));
        if (!kelasSnap.exists()) continue;
        const kelas = kelasSnap.data() ?? {};
        if (kelas.diarsipkan === true) continue;

        kelasDiikuti.push({
            idKelas: kelasId,
            namaPraktikum: String(kelas.namaPraktikum ?? kelasId),
            hari: typeof kelas.hari === 'string' ? kelas.hari : undefined,
            jamMulai:
                typeof kelas.jamMulai === 'string' ? kelas.jamMulai : undefined,
            jamSelesai:
                typeof kelas.jamSelesai === 'string'
                    ? kelas.jamSelesai
                    : undefined,
            diarsipkan: false,
        });
    }

    const bentrok = cekBentrokJadwalKelas(
        {
            idKelas: kelasIdTujuan,
            hari,
            jamMulai,
            jamSelesai,
        },
        kelasDiikuti,
    );
    if (!bentrok) return null;

    const profilSnap = await getDoc(doc(db, 'pengguna', uidPraktikan));
    const profil = profilSnap.data();
    const namaPraktikan =
        typeof profil?.nama === 'string' && profil.nama.trim()
            ? profil.nama.trim()
            : uidPraktikan;
    const idPraktikan =
        typeof profil?.nim === 'string' && profil.nim.trim()
            ? profil.nim.trim()
            : uidPraktikan;
    const identitasPraktikan =
        namaPraktikan === uidPraktikan
            ? uidPraktikan
            : `${namaPraktikan} (${idPraktikan})`;

    return gagal(
        'JADWAL_BENTROK',
        `Jadwal praktikan bentrok untuk Praktikan ${identitasPraktikan} dengan kelas ${bentrok.namaPraktikum} (${bentrok.hari} ${bentrok.jamMulai} - ${bentrok.jamSelesai}).`,
    );
}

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
                'Hanya Aslab yang memiliki izin untuk mengelola peserta kelas ini.',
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
 * Menambahkan praktikan ke kelas menggunakan NIM (khusus Aslab).
 * - ID dokumen deterministik: {kelasId}_{uid}
 * - Jika sudah ada dan NONAKTIF -> dicek bentrok jadwal mendatang lalu diaktifkan kembali
 * - Jika sudah ada dan AKTIF -> ditolak dengan PESERTA_SUDAH_AKTIF
 * - Menolak jika ada sesi mendatang yang bertabrakan (±10 menit) dengan kelas lain milik praktikan
 */
export async function tambahPesertaByNim(
    idKelas: string,
    nimInput: string,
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

    const nimBersih = nimInput.trim();
    if (!NIM_REGEX.test(nimBersih)) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'NIM harus berupa angka yang valid (6–32 digit).',
        );
    }

    try {
        if (!(await adalahAslabAktif(db, user.uid))) {
            return gagal(
                'TIDAK_BERWENANG',
                'Hanya Aslab yang berwenang menambahkan peserta ke kelas.',
            );
        }

        const kelasSnap = await getDoc(doc(db, 'kelas', idKelasBersih));
        if (!kelasSnap.exists()) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        const kelasData = kelasSnap.data();
        if (!kelasData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }
        if (kelasData.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan dan tidak dapat menerima peserta baru.',
            );
        }
        if (await kelasMemilikiSesiDibuka(db, idKelasBersih)) {
            return gagal(
                'INPUT_TIDAK_VALID',
                'Tutup sesi aktif terlebih dahulu sebelum menambahkan atau mengaktifkan praktikan.',
            );
        }

        const penggunaSnap = await getDocs(
            query(
                collection(db, 'pengguna'),
                where('peran', '==', 'PRAKTIKAN'),
                where('nim', '==', nimBersih),
                limit(2),
            ),
        );

        if (penggunaSnap.empty) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Akun praktikan dengan NIM tersebut belum terdaftar di aplikasi.',
            );
        }

        const targetDoc = penggunaSnap.docs[0];
        const targetUid = targetDoc.id;
        const targetData = targetDoc.data();
        const nama = String(targetData?.nama ?? '').trim();
        const nim = String(targetData?.nim ?? '').trim();

        if (!targetUid || !nama || !nim) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Data profil praktikan untuk NIM ini belum lengkap.',
            );
        }

        const idKeanggotaan = `${idKelasBersih}_${targetUid}`;
        const keanggotaanRef = doc(db, 'keanggotaan', idKeanggotaan);
        const keanggotaanSnap = await getDoc(keanggotaanRef);

        if (keanggotaanSnap.exists() && keanggotaanSnap.data()?.status === 'AKTIF') {
            return gagal(
                'PESERTA_SUDAH_AKTIF',
                'Praktikan dengan NIM ini sudah terdaftar aktif di kelas.',
            );
        }

        const bentrokRutin = await cekBentrokJadwalRutinPraktikan(
            db,
            targetUid,
            idKelasBersih,
        );
        if (bentrokRutin) return bentrokRutin;

        // Cek bentrok sesi mendatang praktikan di kelas lain (±10 menit)
        const cekBentrok = await cekBentrokPraktikanDiKelasTujuan(
            db,
            targetUid,
            idKelasBersih,
        );
        if (!cekBentrok.ok) {
            return cekBentrok;
        }

        if (keanggotaanSnap.exists()) {
            await updateDoc(keanggotaanRef, { status: 'AKTIF' });
            return { ok: true, data: undefined };
        }

        await setDoc(keanggotaanRef, {
            kelasId: idKelasBersih,
            uid: targetUid,
            nama,
            nim,
            status: 'AKTIF',
        });

        return { ok: true, data: undefined };
    } catch (error) {
        return petakanError(error);
    }
}

/**
 * Mengubah status keanggotaan peserta ('AKTIF' | 'NONAKTIF').
 * Hanya diizinkan untuk Aslab dan jika kelas belum diarsipkan.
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
        if (!(await adalahAslabAktif(db, user.uid))) {
            return gagal(
                'TIDAK_BERWENANG',
                'Hanya Aslab yang berwenang mengubah status peserta di kelas.',
            );
        }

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
        const targetUid = String(keanggotaanData?.uid ?? '').trim();
        if (!kelasId || !targetUid) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Data kelas peserta tidak valid.');
        }

        const kelasSnap = await getDoc(doc(db, 'kelas', kelasId));
        if (!kelasSnap.exists()) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        const kelasData = kelasSnap.data();
        if (kelasData?.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan sehingga status peserta tidak dapat diubah.',
            );
        }

        if (keanggotaanData?.status === status) {
            return { ok: true, data: undefined };
        }

        if (status === 'AKTIF') {
            if (await kelasMemilikiSesiDibuka(db, kelasId)) {
                return gagal(
                    'INPUT_TIDAK_VALID',
                    'Tutup sesi aktif terlebih dahulu sebelum mengaktifkan kembali praktikan.',
                );
            }

            const peran =
                typeof keanggotaanData?.peran === 'string'
                    ? keanggotaanData.peran
                    : 'PRAKTIKAN';
            if (peran === 'PRAKTIKAN') {
                const bentrokRutin = await cekBentrokJadwalRutinPraktikan(
                    db,
                    targetUid,
                    kelasId,
                );
                if (bentrokRutin) return bentrokRutin;

                const cekBentrok = await cekBentrokPraktikanDiKelasTujuan(
                    db,
                    targetUid,
                    kelasId,
                );
                if (!cekBentrok.ok) {
                    return cekBentrok;
                }
            }
        }

        await updateDoc(keanggotaanRef, { status });
        return { ok: true, data: undefined };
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
                    peran:
                        d.peran === 'ASISTEN' || d.peran === 'PRAKTIKAN'
                            ? d.peran
                            : d.peran === undefined
                                ? 'PRAKTIKAN'
                                : undefined,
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