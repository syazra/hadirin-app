import * as Crypto from 'expo-crypto';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type { AlasanGagal, Hasil, Laboratorium, Peran, Sesi, StatusSesi } from '@/types';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    orderBy,
    query,
    runTransaction,
    Timestamp,
    where,
    writeBatch,
} from '@react-native-firebase/firestore';
import { buatReferensiNotifikasi, catatNotifikasi } from './notification-intent';

async function ambilLabAktif(
    db: ReturnType<typeof getFirebaseServices>['db'],
    labId: string,
): Promise<Laboratorium | null> {
    const snapshot = await getDoc(doc(db, 'laboratorium', labId));
    if (!snapshot.exists()) return null;
    const data = snapshot.data() as Omit<Laboratorium, 'idLab'>;
    if (data.aktif !== true) return null;
    return { ...data, idLab: snapshot.id };
}

/*Input untuk membuat sesi baru.*/
export type InputBuatSesi = {
    kelasId: string;
    judul: string;
    labId: string;
    waktuMulai: Date;
    waktuSelesai: Date | null;
};

/**
 * Data yang boleh diubah melalui edit sesi.
 */
export type InputUbahSesi = Partial<Pick<Sesi, 'judul' | 'labId' | 'waktuMulai' | 'waktuSelesai'>>;

const PANJANG_MAKS_TEKS = 100;
const KOLEKSI_GUARD_SESI_ANGGOTA = 'sessionMembershipGuards';
const MAKS_ULANG_GUARD = 5;
type HasilTransaksiGuard = { ulang: true } | { ulang: false; hasil: Hasil };
const STATUS_SESI_VALID: readonly StatusSesi[] = ['BELUM_DIBUKA', 'DIBUKA', 'DITUTUP'];

function asistenDitugaskanPadaKelas(
    kelasData: Record<string, unknown>,
    uid: string,
): boolean {
    if (kelasData.asistenUid === uid) return true;
    return Array.isArray(kelasData.asistenUids)
        && kelasData.asistenUids.includes(uid);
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

function gagal(alasan: AlasanGagal, pesan: string): Hasil<never> {
    return { ok: false, alasan, pesan };
}

function isErrorBerkode(
    error: unknown,
): error is { code: string; message?: string } {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof (error as { code: unknown }).code === 'string'
    );
}

function petakanErrorFirestore(error: unknown, pesanDefault: string): Hasil<never> {
    if (isErrorBerkode(error)) {
        const kode = error.code.replace(/^firestore\//, '');
        switch (kode) {
            case 'permission-denied':
                return gagal(
                    'TIDAK_BERWENANG',
                    'Anda tidak memiliki izin untuk mengakses atau mengubah sesi ini.',
                );
            case 'not-found':
                return gagal(
                    'DATA_TIDAK_DITEMUKAN',
                    'Data sesi atau kelas tidak ditemukan.',
                );
            case 'unauthenticated':
                return gagal(
                    'AUTENTIKASI_GAGAL',
                    'Sesi login Anda telah berakhir. Silakan masuk kembali.',
                );
            case 'unavailable':
            case 'network-request-failed':
                return gagal(
                    'JARINGAN',
                    'Koneksi ke server terganggu. Periksa jaringan Anda lalu coba lagi.',
                );
            case 'deadline-exceeded':
                return gagal(
                    'TIMEOUT',
                    'Permintaan ke server melebihi batas waktu. Silakan coba lagi.',
                );
            case 'resource-exhausted':
                return gagal(
                    'KUOTA_HABIS',
                    'Kuota layanan sedang penuh. Silakan coba beberapa saat lagi.',
                );
            default:
                return gagal('TIDAK_DIKENAL', pesanDefault);
        }
    }

    if (error instanceof Error && error.message.trim().length > 0) {
        return gagal('TIDAK_DIKENAL', error.message);
    }

    return gagal('TIDAK_DIKENAL', pesanDefault);
}

function buatKodeQrAcak(): string {
    // 16 byte = 128 bit entropi; hex lowercase bebas titik dua dan spasi.
    const bytes = Crypto.getRandomBytes(16);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function validasiTeksWajib(
    nilai: unknown,
    namaField: string,
): { ok: true; nilai: string } | { ok: false; hasil: Hasil<never> } {
    if (typeof nilai !== 'string') {
        return {
            ok: false,
            hasil: gagal('INPUT_TIDAK_VALID', `${namaField} wajib diisi.`),
        };
    }

    const rapi = nilai.trim();
    if (rapi.length === 0) {
        return {
            ok: false,
            hasil: gagal(
                'INPUT_TIDAK_VALID',
                `${namaField} tidak boleh kosong atau hanya berisi spasi.`,
            ),
        };
    }

    if (rapi.length > PANJANG_MAKS_TEKS) {
        return {
            ok: false,
            hasil: gagal(
                'INPUT_TIDAK_VALID',
                `${namaField} maksimal ${PANJANG_MAKS_TEKS} karakter.`,
            ),
        };
    }

    return { ok: true, nilai: rapi };
}

function isDateValid(nilai: unknown): nilai is Date {
    return nilai instanceof Date && !Number.isNaN(nilai.getTime());
}

function validasiRentangWaktu(
    waktuMulai: Date,
    waktuSelesai: Date | null,
): Hasil<never> | null {
    if (!isDateValid(waktuMulai)) {
        return gagal('INPUT_TIDAK_VALID', 'Waktu mulai sesi tidak valid.');
    }

    if (waktuSelesai !== null) {
        if (!isDateValid(waktuSelesai)) {
            return gagal('INPUT_TIDAK_VALID', 'Waktu selesai sesi tidak valid.');
        }

        if (waktuSelesai.getTime() <= waktuMulai.getTime()) {
            return gagal(
                'INPUT_TIDAK_VALID',
                'Waktu selesai harus lebih besar dari waktu mulai.',
            );
        }
    }

    return null;
}

function konversiKeDate(nilai: unknown): Date | null {
    if (nilai === null || nilai === undefined) {
        return null;
    }

    if (nilai instanceof Timestamp) {
        return nilai.toDate();
    }

    if (nilai instanceof Date) {
        return Number.isNaN(nilai.getTime()) ? null : nilai;
    }

    if (
        typeof nilai === 'object' &&
        'toDate' in nilai &&
        typeof (nilai as { toDate: unknown }).toDate === 'function'
    ) {
        const hasil = (nilai as { toDate: () => Date }).toDate();
        return hasil instanceof Date && !Number.isNaN(hasil.getTime())
            ? hasil
            : null;
    }

    return null;
}

function bacaStatusSesi(nilai: unknown): StatusSesi {
    if (
        typeof nilai === 'string' &&
        (STATUS_SESI_VALID as readonly string[]).includes(nilai)
    ) {
        return nilai as StatusSesi;
    }
    return 'BELUM_DIBUKA';
}

type DokumenSnapshotMinimal = {
    id: string;
    data: () => Record<string, unknown> | undefined;
};

async function petakanDokumenSesi(
    snap: DokumenSnapshotMinimal,
): Promise<Sesi | null> {
    const data = snap.data();
    if (!data) return null;

    const waktuMulai = konversiKeDate(data.waktuMulai);
    if (!waktuMulai) return null;

    const labId = typeof data.labId === 'string' ? data.labId : null;
    let namaLab = typeof data.lokasi === 'string' ? data.lokasi : '';

    // Ambil nama terbaru dari dokumen laboratorium.
    // Jika dokumen hilang atau gagal dibaca, gunakan lokasi lama sebagai fallback.
    if (labId) {
        try {
            const { db } = getFirebaseServices();
            const labSnap = await getDoc(doc(db, 'laboratorium', labId));
            if (labSnap.exists()) {
                const nama = labSnap.data().nama;
                if (typeof nama === 'string' && nama.trim()) namaLab = nama;
            }
        } catch {
            // Pertahankan fallback lokasi dari dokumen sesi.
        }
    }

    return {
        idSesi: snap.id,
        kelasId: typeof data.kelasId === 'string' ? data.kelasId : '',
        judul: typeof data.judul === 'string' ? data.judul : '',
        labId,
        lokasi: namaLab || (labId ? 'Laboratorium tidak ditemukan' : 'Lokasi belum ditentukan'),
        waktuMulai,
        waktuSelesai: konversiKeDate(data.waktuSelesai),
        statusSesi: bacaStatusSesi(data.statusSesi),
        diarsipkan: Boolean(data.diarsipkan),
    };
}

async function verifikasiAsistenAktif(): Promise<
    | { ok: true; uid: string; db: ReturnType<typeof getFirebaseServices>['db'] }
    | { ok: false; hasil: Hasil<never> }
> {
    if (!isFirebaseAvailable) {
        return {
            ok: false,
            hasil: gagal(
                'TIDAK_DIKENAL',
                'Firebase Hadir.in saat ini hanya tersedia di Android.',
            ),
        };
    }

    const { auth, db } = getFirebaseServices();
    const user = auth.currentUser;
    if (!user) {
        return {
            ok: false,
            hasil: gagal(
                'AUTENTIKASI_GAGAL',
                'Anda harus login terlebih dahulu.',
            ),
        };
    }

    const penggunaSnap = await getDoc(doc(db, 'pengguna', user.uid));
    const penggunaData = penggunaSnap.data();
    if (!penggunaData) {
        return {
            ok: false,
            hasil: gagal(
                'PROFIL_BELUM_LENGKAP',
                'Profil pengguna belum lengkap.',
            ),
        };
    }

    const peran = penggunaData.peran as Peran | undefined;
    if (peran !== 'ASISTEN') {
        return {
            ok: false,
            hasil: gagal(
                'TIDAK_BERWENANG',
                'Hanya asisten yang dapat mengelola sesi.',
            ),
        };
    }

    return { ok: true, uid: user.uid, db };
}

/**
 * Membuat sesi baru beserta dokumen kode QR rahasia secara atomik dalam satu batch.
 */
export async function buatSesi(
    input: InputBuatSesi,
): Promise<Hasil> {
    const idKelasRapi =
        typeof input.kelasId === 'string' ? input.kelasId.trim() : '';
    if (idKelasRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID kelas wajib diisi.');
    }

    const cekJudul = validasiTeksWajib(input.judul, 'Judul sesi');
    if (!cekJudul.ok) {
        return cekJudul.hasil;
    }

    const errorWaktu = validasiRentangWaktu(
        input.waktuMulai,
        input.waktuSelesai,
    );
    if (errorWaktu) {
        return errorWaktu;
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) {
            return cekAsisten.hasil;
        }

        const { uid, db } = cekAsisten;
        const labIdRapi = typeof input.labId === 'string' ? input.labId.trim() : '';
        const labTerpilih = await ambilLabAktif(db, labIdRapi);

        if (!labTerpilih) {
            return gagal('INPUT_TIDAK_VALID', 'Laboratorium tidak ditemukan atau sedang tidak aktif.');
        }
        const kelasSnap = await getDoc(doc(db, 'kelas', idKelasRapi));
        const kelasData = kelasSnap.data();
        if (!kelasData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
            return gagal(
                'TIDAK_BERWENANG',
                'Anda bukan asisten pemilik kelas ini.',
            );
        }

        if (kelasData.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan dan tidak dapat ditambah sesi baru.',
            );
        }

        const kodeQr = buatKodeQrAcak();
        const sesiRef = doc(collection(db, 'sesi'));
        const qrRef = doc(db, 'sesi', sesiRef.id, 'rahasia', 'qr');

        const batch = writeBatch(db);
        batch.set(sesiRef, {
            kelasId: idKelasRapi,
            judul: cekJudul.nilai,
            labId: labTerpilih.idLab,
            lokasi: labTerpilih.nama,
            waktuMulai: Timestamp.fromDate(input.waktuMulai),
            waktuSelesai: input.waktuSelesai !== null ? Timestamp.fromDate(input.waktuSelesai) : null,
            statusSesi: 'BELUM_DIBUKA' satisfies StatusSesi,
            diarsipkan: false,
        });
        batch.set(qrRef, {
            kodeQr,
        });

        await batch.commit();
        return { ok: true, data: undefined };
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal membuat sesi baru.');
    }
}

/**
 * Mengubah jadwal atau informasi sesi.
 */
export async function ubahSesi(
    idSesi: string,
    data: InputUbahSesi,
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    const adaInputField =
        data.judul !== undefined ||
        data.labId !== undefined ||
        data.waktuMulai !== undefined ||
        data.waktuSelesai !== undefined;

    if (!adaInputField) {
        // Tidak ada field jadwal yang diubah; selesaikan tanpa menulis ulang ke Firestore.
        return { ok: true, data: undefined };
    }

    let judulBaru: string | undefined;
    if (data.judul !== undefined) {
        const cekJudul = validasiTeksWajib(data.judul, 'Judul sesi');
        if (!cekJudul.ok) {
            return cekJudul.hasil;
        }
        judulBaru = cekJudul.nilai;
    }

    let labIdBaru: string | undefined;
    if (data.labId !== undefined) {
        labIdBaru = typeof data.labId === 'string' ? data.labId.trim() : '';
        if (!labIdBaru) {
            return gagal('INPUT_TIDAK_VALID', 'Pilih laboratorium terlebih dahulu.');
        }
    }

    if (data.waktuMulai !== undefined && !isDateValid(data.waktuMulai)) {
        return gagal('INPUT_TIDAK_VALID', 'Waktu mulai sesi tidak valid.');
    }

    if (
        data.waktuSelesai !== undefined &&
        data.waktuSelesai !== null &&
        !isDateValid(data.waktuSelesai)
    ) {
        return gagal('INPUT_TIDAK_VALID', 'Waktu selesai sesi tidak valid.');
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) {
            return cekAsisten.hasil;
        }

        const { uid, db } = cekAsisten;
        let labTerpilih: Awaited<ReturnType<typeof ambilLabAktif>> = null;

        if (labIdBaru !== undefined) {
            labTerpilih = await ambilLabAktif(db, labIdBaru);
            if (!labTerpilih) {
                return gagal('INPUT_TIDAK_VALID', 'Laboratorium tidak ditemukan atau sedang tidak aktif.');
            }
        }

        const sesiRef = doc(db, 'sesi', idSesiRapi);
        const notifikasiRef = buatReferensiNotifikasi(db);
        const hasilTransaksi = await runTransaction(db, async (tx) => {
            const sesiSnap = await tx.get(sesiRef);
            const sesiData = sesiSnap.data();
            if (!sesiData) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');
            }

            const kelasId =
                typeof sesiData.kelasId === 'string' ? sesiData.kelasId : '';
            if (kelasId.length === 0) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas sesi tidak valid.');
            }

            const kelasSnap = await tx.get(doc(db, 'kelas', kelasId));
            const kelasData = kelasSnap.data();
            if (!kelasData) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
            }

            if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
                return gagal(
                    'TIDAK_BERWENANG',
                    'Anda bukan asisten pemilik kelas ini.',
                );
            }

            if (kelasData.diarsipkan === true) {
                return gagal(
                    'DATA_DIARSIPKAN',
                    'Kelas sudah diarsipkan sehingga jadwal sesi tidak dapat diubah.',
                );
            }

            if (sesiData.diarsipkan === true) {
                return gagal(
                    'DATA_DIARSIPKAN',
                    'Sesi sudah diarsipkan dan tidak dapat diubah.',
                );
            }

            const waktuMulaiLama = konversiKeDate(sesiData.waktuMulai);
            const waktuSelesaiLama = konversiKeDate(sesiData.waktuSelesai);

            const waktuMulaiAkhir =
                data.waktuMulai !== undefined ? data.waktuMulai : waktuMulaiLama;
            const waktuSelesaiAkhir =
                data.waktuSelesai !== undefined
                    ? data.waktuSelesai
                    : waktuSelesaiLama;

            if (!waktuMulaiAkhir) {
                return gagal(
                    'INPUT_TIDAK_VALID',
                    'Waktu mulai sesi tidak valid.',
                );
            }

            const errorWaktu = validasiRentangWaktu(
                waktuMulaiAkhir,
                waktuSelesaiAkhir,
            );
            if (errorWaktu) {
                return errorWaktu;
            }

            const payloadUpdate: Record<string, unknown> = {};
            if (judulBaru !== undefined && judulBaru !== sesiData.judul) {
                payloadUpdate.judul = judulBaru;
            }
            if (labTerpilih && labIdBaru !== sesiData.labId) {
                payloadUpdate.labId = labTerpilih.idLab;
                payloadUpdate.lokasi = labTerpilih.nama;
            }
            if (
                data.waktuMulai !== undefined &&
                data.waktuMulai.getTime() !== waktuMulaiLama?.getTime()
            ) {
                payloadUpdate.waktuMulai = Timestamp.fromDate(data.waktuMulai);
            }
            if (
                data.waktuSelesai !== undefined &&
                (data.waktuSelesai?.getTime() ?? null) !==
                    (waktuSelesaiLama?.getTime() ?? null)
            ) {
                payloadUpdate.waktuSelesai =
                    data.waktuSelesai !== null
                        ? Timestamp.fromDate(data.waktuSelesai)
                        : null;
            }

            if (Object.keys(payloadUpdate).length === 0) {
                // Tidak ada yang berubah: anggap berhasil tanpa menulis ke Firestore.
                return { ok: true, data: undefined } satisfies Hasil;
            }

            tx.update(sesiRef, {
                ...payloadUpdate,
                ...catatNotifikasi(tx, notifikasiRef, idSesiRapi, 'JADWAL_BERUBAH'),
            });
            return { ok: true, data: undefined } satisfies Hasil;
        });

        return hasilTransaksi;
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal memperbarui sesi.');
    }
}

/**
 * Mengarsipkan sesi (satu arah: false -> true).
 * Sesi yang masih DIBUKA harus ditutup terlebih dahulu.
 */
export async function arsipkanSesi(
    idSesi: string,
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) {
            return cekAsisten.hasil;
        }

        const { uid, db } = cekAsisten;
        const sesiRef = doc(db, 'sesi', idSesiRapi);

        const hasilTransaksi = await runTransaction(db, async (tx) => {
            const sesiSnap = await tx.get(sesiRef);
            const sesiData = sesiSnap.data();
            if (!sesiData) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');
            }

            const kelasId =
                typeof sesiData.kelasId === 'string' ? sesiData.kelasId : '';
            const kelasSnap = await tx.get(doc(db, 'kelas', kelasId));
            const kelasData = kelasSnap.data();
            if (!kelasData) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
            }

            if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
                return gagal(
                    'TIDAK_BERWENANG',
                    'Anda bukan asisten pemilik kelas ini.',
                );
            }

            if (sesiData.diarsipkan === true) {
                return gagal(
                    'DATA_DIARSIPKAN',
                    'Sesi sudah diarsipkan.',
                );
            }

            const statusSekarang = bacaStatusSesi(sesiData.statusSesi);
            if (statusSekarang === 'DIBUKA') {
                return gagal(
                    'INPUT_TIDAK_VALID',
                    'Tutup sesi terlebih dahulu sebelum mengarsipkan.',
                );
            }

            tx.update(sesiRef, { diarsipkan: true });
            return { ok: true, data: undefined } satisfies Hasil;
        });

        return hasilTransaksi;
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal mengarsipkan sesi.');
    }
}

/**
 * Membuka sesi presensi (BELUM_DIBUKA -> DIBUKA).
 */
export async function bukaSesi(
    idSesi: string,
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) return cekAsisten.hasil;

        const { uid, db } = cekAsisten;
        const sesiRef = doc(db, 'sesi', idSesiRapi);
        const sesiAwal = await getDoc(sesiRef);
        const dataSesi = sesiAwal.data();
        if (!dataSesi) return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');

        const kelasId = typeof dataSesi.kelasId === 'string' ? dataSesi.kelasId : '';
        if (!kelasId) return gagal('INPUT_TIDAK_VALID', 'Kelas sesi tidak valid.');

        const kelasAwal = await getDoc(doc(db, 'kelas', kelasId));
        if (!kelasAwal.exists()) return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        if (!asistenDitugaskanPadaKelas(kelasAwal.data(), uid)) {
            return gagal('TIDAK_BERWENANG', 'Anda bukan asisten pemilik kelas ini.');
        }

        const guardRef = doc(db, KOLEKSI_GUARD_SESI_ANGGOTA, kelasId);
        for (let percobaan = 0; percobaan < MAKS_ULANG_GUARD; percobaan += 1) {
            const guardSebelum = await getDoc(guardRef);
            const revisiDiharapkan = revisionGuard(guardSebelum);
            const sesiAktifSebelum = sesiAktifGuard(guardSebelum);
            if (revisiDiharapkan < 0 || sesiAktifSebelum === undefined) {
                return gagal('INPUT_TIDAK_VALID', 'Data pengamanan sesi kelas tidak valid.');
            }
            if (sesiAktifSebelum !== null) {
                return gagal('INPUT_TIDAK_VALID', 'Kelas ini masih memiliki sesi aktif. Tutup sesi tersebut sebelum membuka sesi baru.');
            }

            const anggotaSnap = await getDocs(query(
                collection(db, 'keanggotaan'),
                where('kelasId', '==', kelasId),
            ));
            const praktikanUids = Array.from(new Set(
                anggotaSnap.docs
                    .map((anggota) => anggota.data())
                    .filter((anggota) => anggota.status === 'AKTIF' && typeof anggota.uid === 'string')
                    .map((anggota) => anggota.uid as string),
            ));
            const lockRefs = [
                { ref: doc(db, 'activeSessionLocks', uid), uid, peran: 'ASISTEN' },
                ...praktikanUids.map((praktikanUid) => ({
                    ref: doc(db, 'activeSessionLocks', praktikanUid),
                    uid: praktikanUid,
                    peran: 'PRAKTIKAN',
                })),
            ];
            const notifikasiRef = buatReferensiNotifikasi(db);

            let hasil: HasilTransaksiGuard;
            try {
                hasil = await runTransaction(db, async (tx) => {
                    const [sesiSnap, kelasSnap, guardSnap, ...locks] = await Promise.all([
                        tx.get(sesiRef),
                        tx.get(doc(db, 'kelas', kelasId)),
                        tx.get(guardRef),
                        ...lockRefs.map(({ ref }) => tx.get(ref)),
                    ]);
                    if (revisionGuard(guardSnap) !== revisiDiharapkan) {
                        return { ulang: true as const };
                    }

                    const sesiData = sesiSnap.data();
                    const kelasData = kelasSnap.data();
                    if (!sesiData) return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.') };
                    if (!kelasData) return { ulang: false as const, hasil: gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.') };
                    if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
                        return { ulang: false as const, hasil: gagal('TIDAK_BERWENANG', 'Anda bukan asisten pemilik kelas ini.') };
                    }
                    if (kelasData.diarsipkan === true || sesiData.diarsipkan === true) {
                        return { ulang: false as const, hasil: gagal('DATA_DIARSIPKAN', 'Data sudah diarsipkan sehingga sesi tidak dapat dibuka.') };
                    }
                    if (sesiData.kelasId !== kelasId) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Kelas sesi berubah. Muat ulang sebelum membuka sesi.') };
                    }
                    if (sesiData.statusSesi === 'DITUTUP') {
                        return { ulang: false as const, hasil: gagal('SUDAH_DITUTUP', 'Sesi yang sudah ditutup tidak dapat dibuka kembali.') };
                    }
                    if (sesiData.statusSesi === 'DIBUKA') {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Sesi sudah dalam status dibuka.') };
                    }
                    if (sesiData.statusSesi !== 'BELUM_DIBUKA') {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Status sesi tidak valid.') };
                    }
                    if (sesiAktifGuard(guardSnap) !== null) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Kelas ini masih memiliki sesi aktif. Tutup sesi tersebut sebelum membuka sesi baru.') };
                    }
                    if (locks[0].exists()) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Anda masih memiliki sesi presensi aktif. Tutup sesi tersebut sebelum membuka sesi lain.') };
                    }
                    if (locks.some((lock, index) => index > 0 && lock.exists())) {
                        return { ulang: false as const, hasil: gagal('INPUT_TIDAK_VALID', 'Satu atau beberapa praktikan di kelas ini masih memiliki sesi aktif lain. Tutup sesi tersebut sebelum membuka sesi baru.') };
                    }

                    tx.update(sesiRef, {
                        statusSesi: 'DIBUKA' satisfies StatusSesi,
                        ...catatNotifikasi(tx, notifikasiRef, idSesiRapi, 'SESI_DIBUKA'),
                    });
                    tx.set(guardRef, {
                        kelasId,
                        revision: revisiDiharapkan + 1,
                        activeSesiId: idSesiRapi,
                    });
                    lockRefs.forEach(({ ref, uid: lockUid, peran }) => {
                        tx.set(ref, { uid: lockUid, peran, sesiId: idSesiRapi, kelasId });
                    });
                    return { ulang: false as const, hasil: { ok: true, data: undefined } satisfies Hasil };
                });
            } catch (error) {
                const guardTerbaru = await getDoc(guardRef);
                if (revisionGuard(guardTerbaru) !== revisiDiharapkan) {
                    if (sesiAktifGuard(guardTerbaru) !== null) {
                        return gagal('INPUT_TIDAK_VALID', 'Kelas ini masih memiliki sesi aktif. Tutup sesi tersebut sebelum membuka sesi baru.');
                    }
                    continue;
                }
                throw error;
            }
            if (!hasil.ulang) return hasil.hasil;
        }

        return gagal('INPUT_TIDAK_VALID', 'Data anggota kelas sedang berubah. Coba buka sesi kembali.');
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal membuka sesi.');
    }
}

/**
 * Menutup sesi presensi (DIBUKA -> DITUTUP).
 */
export async function tutupSesi(
    idSesi: string,
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) return cekAsisten.hasil;

        const { uid, db } = cekAsisten;
        const sesiRef = doc(db, 'sesi', idSesiRapi);
        const lockSnap = await getDocs(query(
            collection(db, 'activeSessionLocks'),
            where('sesiId', '==', idSesiRapi),
        ));

        return await runTransaction(db, async (tx) => {
            const sesiSnap = await tx.get(sesiRef);
            const sesiData = sesiSnap.data();
            if (!sesiData) return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');
            const kelasId = typeof sesiData.kelasId === 'string' ? sesiData.kelasId : '';
            const [kelasSnap, guardSnap] = await Promise.all([
                tx.get(doc(db, 'kelas', kelasId)),
                tx.get(doc(db, KOLEKSI_GUARD_SESI_ANGGOTA, kelasId)),
            ]);
            const kelasData = kelasSnap.data();
            if (!kelasData) {
                return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
            }

            if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
                return gagal(
                    'TIDAK_BERWENANG',
                    'Anda bukan asisten pemilik kelas ini.',
                );
            }
            if (sesiData.diarsipkan === true) {
                return gagal('DATA_DIARSIPKAN', 'Sesi yang diarsipkan tidak dapat ditutup.');
            }
            if (sesiData.statusSesi === 'DITUTUP') {
                return gagal('SUDAH_DITUTUP', 'Sesi sudah ditutup sebelumnya.');
            }
            if (sesiData.statusSesi !== 'DIBUKA') {
                return gagal('BELUM_DIBUKA', 'Sesi belum dibuka sehingga belum dapat ditutup.');
            }
            const activeSesiId = sesiAktifGuard(guardSnap);
            if (activeSesiId === undefined || (activeSesiId !== null && activeSesiId !== idSesiRapi)) {
                return gagal('INPUT_TIDAK_VALID', 'Penanda sesi aktif kelas tidak cocok. Muat ulang sesi sebelum menutupnya.');
            }
            const locks = await Promise.all(lockSnap.docs.map((lock) => tx.get(lock.ref)));
            tx.update(sesiRef, { statusSesi: 'DITUTUP' satisfies StatusSesi });
            tx.set(doc(db, KOLEKSI_GUARD_SESI_ANGGOTA, kelasId), {
                kelasId,
                revision: revisionGuard(guardSnap) + 1,
                activeSesiId: null,
            });
            lockSnap.docs.forEach((lock, index) => {
                if (locks[index].exists()) tx.delete(lock.ref);
            });
            return { ok: true, data: undefined } satisfies Hasil;
        });
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal menutup sesi.');
    }
}

/**
 * Mendengarkan daftar sesi berdasarkan kelas, diurutkan berdasarkan waktuMulai menaik.
 * Secara default hanya mengambil sesi aktif (diarsipkan === false); sertakanArsip = true
 * menampilkan seluruh sesi termasuk yang diarsipkan (mode baca saja untuk kelas arsip).
 */
export function listenSesiKelas(
    idKelas: string,
    callback: (sesi: Sesi[]) => void,
    onError: (error: Error) => void,
    sertakanArsip = false,
): () => void {
    const idKelasRapi = typeof idKelas === 'string' ? idKelas.trim() : '';
    if (idKelasRapi.length === 0) {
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
    const q = sertakanArsip
        ? query(
              collection(db, 'sesi'),
              where('kelasId', '==', idKelasRapi),
          )
        : query(
              collection(db, 'sesi'),
              where('kelasId', '==', idKelasRapi),
              where('diarsipkan', '==', false),
              orderBy('waktuMulai', 'asc'),
          );

    return onSnapshot(
        q,
        (snapshot) => {
            void Promise.all(snapshot.docs.map((docSnap) => petakanDokumenSesi(docSnap)))
                .then((hasil) => {
                    const daftarSesi = hasil.filter((sesi): sesi is Sesi => sesi !== null);
                    if (sertakanArsip) {
                        daftarSesi.sort((a, b) => a.waktuMulai.getTime() - b.waktuMulai.getTime());
                    }
                    callback(daftarSesi);
                })
                .catch((error: Error) => onError(error));
        },
        (error) => {
            onError(error);
        },
    );
}

/**
 * Mendengarkan perubahan satu dokumen sesi secara real-time berdasarkan ID sesi.
 */
export function listenSesiById(
    idSesi: string,
    callback: (sesi: Sesi | null) => void,
    onError: (error: Error) => void,
): () => void {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        callback(null);
        return () => {};
    }

    if (!isFirebaseAvailable) {
        onError(
            new Error('Firebase Hadir.in saat ini hanya tersedia di Android.'),
        );
        return () => {};
    }

    const { db } = getFirebaseServices();
    const sesiRef = doc(db, 'sesi', idSesiRapi);

    return onSnapshot(
        sesiRef,
        (docSnap) => {
            if (!docSnap.exists()) {
                callback(null);
                return;
            }
            void petakanDokumenSesi(docSnap)
                .then(callback)
                .catch((error: Error) => onError(error));
        },
        (error) => {
            onError(error);
        },
    );
}

/**
 * Mengambil kode QR rahasia milik sesi dari subkoleksi sesi/{idSesi}/rahasia/qr.
 * Hanya asisten pemilik kelas yang berhak mengakses.
 */
export async function ambilKodeQr(
    idSesi: string,
): Promise<Hasil<string>> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    try {
        const cekAsisten = await verifikasiAsistenAktif();
        if (!cekAsisten.ok) {
            return cekAsisten.hasil;
        }

        const { uid, db } = cekAsisten;
        const sesiSnap = await getDoc(doc(db, 'sesi', idSesiRapi));
        const sesiData = sesiSnap.data();
        if (!sesiData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');
        }

        const kelasId =
            typeof sesiData.kelasId === 'string' ? sesiData.kelasId : '';
        const kelasSnap = await getDoc(doc(db, 'kelas', kelasId));
        const kelasData = kelasSnap.data();
        if (!kelasData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
            return gagal(
                'TIDAK_BERWENANG',
                'Hanya asisten pemilik kelas yang dapat mengakses kode QR sesi ini.',
            );
        }

        const qrSnap = await getDoc(
            doc(db, 'sesi', idSesiRapi, 'rahasia', 'qr'),
        );
        const qrData = qrSnap.data();
        if (!qrData) {
            return gagal(
                'DATA_TIDAK_DITEMUKAN',
                'Kode QR sesi tidak ditemukan.',
            );
        }

        const kodeQr = qrData.kodeQr;
        if (typeof kodeQr !== 'string' || kodeQr.trim().length === 0) {
            return gagal(
                'RESPONS_TIDAK_VALID',
                'Format kode QR sesi tidak valid.',
            );
        }

        return { ok: true, data: kodeQr };
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal mengambil kode QR sesi.');
    }
}