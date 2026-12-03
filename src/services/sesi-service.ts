import {
    apakahWaktuSesiBentrok,
    formatPesanBentrokSesi,
    hitungWaktuSelesaiDefault,
    validasiRentangOperasional,
} from '@/utils/validasi-sesi';
import { getIdToken } from '@react-native-firebase/auth';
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
    waktuSelesai: Date;
};

/*Input untuk membuat banyak sesi mingguan sekaligus berdasarkan jadwal kelas.*/
export type InputBuatSesiMingguan = {
    kelasId: string;
    judulAwalan?: string;
    labId?: string;
    tanggalMulai: Date;
    jumlahPertemuan: number;
    jamMulai?: string;
    jamSelesai?: string;
};

/**
- Data yang boleh diubah melalui edit sesi.
 */
export type InputUbahSesi = Partial<Pick<Sesi, 'judul' | 'labId' | 'waktuMulai' | 'waktuSelesai'>>;

const PANJANG_MAKS_TEKS = 100;
const TIMEOUT_STATUS_SESI_MS = 15_000;
const STATUS_SESI_VALID: readonly StatusSesi[] = ['BELUM_DIBUKA', 'DIBUKA', 'DITUTUP'];
const ALASAN_GAGAL_VALID: readonly AlasanGagal[] = [
    'BELUM_DIBUKA',
    'SUDAH_DITUTUP',
    'DATA_TIDAK_DITEMUKAN',
    'TIDAK_BERWENANG',
    'INPUT_TIDAK_VALID',
    'JADWAL_BENTROK',
    'DATA_DIARSIPKAN',
    'PROFIL_BELUM_LENGKAP',
    'AUTENTIKASI_GAGAL',
    'JARINGAN',
    'TIMEOUT',
    'KUOTA_HABIS',
    'RESPONS_TIDAK_VALID',
    'TIDAK_DIKENAL',
];

const NAMA_HARI_LOKAL = [
    'Minggu',
    'Senin',
    'Selasa',
    'Rabu',
    'Kamis',
    'Jumat',
    'Sabtu',
] as const;

const HARI_KE_INDEX: Record<string, number> = {
    minggu: 0,
    ahad: 0,
    senin: 1,
    selasa: 2,
    rabu: 3,
    kamis: 4,
    jumat: 5,
    sabtu: 6,
};

function adalahObjek(nilai: unknown): nilai is Record<string, unknown> {
    return typeof nilai === 'object' && nilai !== null && !Array.isArray(nilai);
}

function ambilBaseUrlApi(): string {
    const raw =
        process.env.EXPO_PUBLIC_API_BASE_URL ??
        process.env.EXPO_PUBLIC_GEMINI_PROXY_URL ??
        '';
    return raw.trim().replace(/\/+$/, '').replace(/\/api\/.*$/, '');
}

function asistenDitugaskanPadaKelas(
    kelasData: Record<string, unknown>,
    uid: string,
): boolean {
    if (kelasData.asistenUid === uid) return true;
    return Array.isArray(kelasData.asistenUids)
        && kelasData.asistenUids.includes(uid);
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
    if (!isDateValid(waktuSelesai)) {
        return gagal('INPUT_TIDAK_VALID', 'Waktu selesai sesi wajib diisi dan harus valid.');
    }
    const errorOperasional = validasiRentangOperasional(waktuMulai, waktuSelesai);
    if (errorOperasional) {
        return gagal('INPUT_TIDAK_VALID', errorOperasional);
    }
    return null;
}

function validasiRentangWaktuAksiSesi(
    waktuMulai: Date,
    waktuSelesai: Date | null,
    aksi: 'BUKA' | 'TUTUP',
    sekarang: Date = new Date(),
): Hasil<never> | null {
    const nowMs = sekarang.getTime();
    const mulaiMs = waktuMulai.getTime();
    const selesaiMs = waktuSelesai?.getTime() ?? null;

    if (selesaiMs === null || selesaiMs <= mulaiMs) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Jadwal sesi belum lengkap atau tidak valid. Minta Aslab memperbaiki jadwal.',
        );
    }

    if (nowMs < mulaiMs) {
        return gagal(
            'BELUM_DIBUKA',
            aksi === 'BUKA'
                ? 'Sesi belum memasuki waktu mulai yang dijadwalkan.'
                : 'Sesi belum dapat ditutup sebelum waktu mulai yang dijadwalkan.',
        );
    }

    if (aksi === 'BUKA' && nowMs >= selesaiMs) {
        return gagal(
            'SUDAH_DITUTUP',
            'Waktu sesi sudah berakhir dan tidak dapat dibuka.',
        );
    }

    return null;
}

function terapkanJamKeTanggalLokal(dasar: Date, jamTeks: string): Date | null {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jamTeks.trim());
    if (!match) return null;
    const hasil = new Date(dasar);
    hasil.setHours(Number(match[1]), Number(match[2]), 0, 0);
    return Number.isNaN(hasil.getTime()) ? null : hasil;
}

function formatKunciTanggalLokal(tanggal: Date): string {
    const tahun = tanggal.getFullYear();
    const bulan = String(tanggal.getMonth() + 1).padStart(2, '0');
    const hari = String(tanggal.getDate()).padStart(2, '0');
    return `${tahun}-${bulan}-${hari}`;
}

function ekstrakNomorPertemuanDariJudul(judul: string): number {
    const match = /\b(\d+)\s*$/.exec(judul.trim());
    if (!match) return 0;
    const angka = Number(match[1]);
    return Number.isInteger(angka) && angka > 0 ? angka : 0;
}

function validasiTanggalSesuaiHariKelas(
    tanggalAwal: Date,
    hariKelas?: unknown,
): Hasil<never> | null {
    if (typeof hariKelas !== 'string' || hariKelas.trim().length === 0) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Hari jadwal rutin pada kelas belum diatur.',
        );
    }

    const key = hariKelas.trim().toLowerCase();
    const targetIndex = Object.entries(HARI_KE_INDEX).find(([prefix]) =>
        key.startsWith(prefix),
    )?.[1];

    if (targetIndex === undefined) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Hari jadwal rutin pada kelas tidak valid.',
        );
    }

    if (tanggalAwal.getDay() !== targetIndex) {
        const hariTargetNama = NAMA_HARI_LOKAL[targetIndex];
        const hariTerpilihNama = NAMA_HARI_LOKAL[tanggalAwal.getDay()];
        return gagal(
            'INPUT_TIDAK_VALID',
            `Tanggal mulai harus jatuh pada hari ${hariTargetNama} sesuai jadwal kelas (tanggal terpilih: ${hariTerpilihNama}).`,
        );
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
    return 'DITUTUP';
}

// ============================================================================
// MESIN VALIDASI BENTROK SESI TERPUSAT (LAB, ASPRAK, PRAKTIKAN, JEDA 10 MENIT)
// ============================================================================

export interface KandidatValidasiSesi {
    kelasId: string;
    judul?: string;
    labId: string | null;
    waktuMulai: Date;
    waktuSelesai: Date | null;
    nomorPertemuan?: number;
}

interface InfoKelasRingkas {
    idKelas: string;
    namaPraktikum: string;
    asistenUids: string[];
    labId: string | null;
    jamMulai?: string;
    jamSelesai?: string;
}

interface InfoPraktikanRingkas {
    uid: string;
    nama: string;
    nim: string;
}

function ekstrakDaftarAsistenUids(kelasData: Record<string, unknown>): string[] {
    const hasil = new Set<string>();
    if (typeof kelasData.asistenUid === 'string' && kelasData.asistenUid.trim()) {
        hasil.add(kelasData.asistenUid.trim());
    }
    if (Array.isArray(kelasData.asistenUids)) {
        for (const item of kelasData.asistenUids) {
            if (typeof item === 'string' && item.trim()) {
                hasil.add(item.trim());
            }
        }
    }
    return Array.from(hasil);
}

/**
 * Mesin pengecekan bentrok jadwal sesi terpusat.
 * Mengecek irisan waktu (dengan buffer jeda 10 menit) terhadap seluruh sesi aktif
 * ('BELUM_DIBUKA' & 'DIBUKA') untuk:
 * 1. Laboratorium (labId)
 * 2. Asprak (asistenUids)
 * 3. Praktikan (keanggotaan aktif berperan PRAKTIKAN)
 * Juga memeriksa bentrok antar-kandidat jika diberikan array sesi hasil generate.
 */
export async function cekBentrokKandidatSesi(
    db: ReturnType<typeof getFirebaseServices>['db'],
    kandidatList: KandidatValidasiSesi[],
    excludeSesiId?: string,
): Promise<Hasil> {
    if (kandidatList.length === 0) {
        return { ok: true, data: undefined };
    }

    // Cache metadata kelas, nama lab, nama pengguna, dan praktikan per kelas
    const cacheKelas = new Map<string, InfoKelasRingkas>();
    const cacheNamaLab = new Map<string, string>();
    const cacheNamaPengguna = new Map<string, string>();
    const cachePraktikanKelas = new Map<string, InfoPraktikanRingkas[]>();

    const ambilInfoKelas = async (kelasId: string): Promise<InfoKelasRingkas> => {
        const cached = cacheKelas.get(kelasId);
        if (cached) return cached;

        const snap = await getDoc(doc(db, 'kelas', kelasId));
        const data = snap.data() ?? {};
        const info: InfoKelasRingkas = {
            idKelas: kelasId,
            namaPraktikum:
                typeof data.namaPraktikum === 'string' && data.namaPraktikum.trim()
                    ? data.namaPraktikum.trim()
                    : kelasId,
            asistenUids: ekstrakDaftarAsistenUids(data),
            labId:
                typeof data.labId === 'string' && data.labId.trim()
                    ? data.labId.trim()
                    : null,
            jamMulai: typeof data.jamMulai === 'string' ? data.jamMulai : undefined,
            jamSelesai: typeof data.jamSelesai === 'string' ? data.jamSelesai : undefined,
        };
        cacheKelas.set(kelasId, info);
        return info;
    };

    const ambilNamaLab = async (labId: string): Promise<string> => {
        const cached = cacheNamaLab.get(labId);
        if (cached) return cached;

        const snap = await getDoc(doc(db, 'laboratorium', labId));
        const data = snap.data();
        const nama =
            data && typeof data.nama === 'string' && data.nama.trim()
                ? data.nama.trim()
                : labId;
        cacheNamaLab.set(labId, nama);
        return nama;
    };

    const ambilLabelPengguna = async (uid: string): Promise<string> => {
        const cached = cacheNamaPengguna.get(uid);
        if (cached) return cached;

        const snap = await getDoc(doc(db, 'pengguna', uid));
        const data = snap.data();
        const nama =
            data && typeof data.nama === 'string' && data.nama.trim()
                ? data.nama.trim()
                : uid;
        const nim =
            data && typeof data.nim === 'string' && data.nim.trim()
                ? data.nim.trim()
                : '';
        const idTambahan = nim || (nama !== uid ? uid : '');
        const label = idTambahan ? `${nama} (${idTambahan})` : nama;
        cacheNamaPengguna.set(uid, label);
        return label;
    };

    const ambilPraktikanAktifKelas = async (
        kelasId: string,
    ): Promise<InfoPraktikanRingkas[]> => {
        const cached = cachePraktikanKelas.get(kelasId);
        if (cached) return cached;

        const snap = await getDocs(
            query(
                collection(db, 'keanggotaan'),
                where('kelasId', '==', kelasId),
                where('status', '==', 'AKTIF'),
            ),
        );

        const daftar: InfoPraktikanRingkas[] = [];
        for (const docSnap of snap.docs) {
            const data = docSnap.data();
            // Default 'PRAKTIKAN' untuk dokumen lama tanpa field peran
            const peran = typeof data.peran === 'string' ? data.peran : 'PRAKTIKAN';
            if (peran !== 'PRAKTIKAN') continue;

            const uid = typeof data.uid === 'string' ? data.uid.trim() : '';
            if (!uid) continue;

            const nama =
                typeof data.nama === 'string' && data.nama.trim()
                    ? data.nama.trim()
                    : uid;
            const nim =
                typeof data.nim === 'string' && data.nim.trim()
                    ? data.nim.trim()
                    : '';

            daftar.push({ uid, nama, nim });
            if (!cacheNamaPengguna.has(uid)) {
                cacheNamaPengguna.set(uid, nim ? `${nama} (${nim})` : nama);
            }
        }

        cachePraktikanKelas.set(kelasId, daftar);
        return daftar;
    };

    // Normalisasi rentang waktu (pastikan waktuSelesai selalu terisi)
    const kandidatTernormalisasi: Array<{
        kandidat: KandidatValidasiSesi;
        mulai: Date;
        selesai: Date;
        infoKelas: InfoKelasRingkas;
    }> = [];

    let minMulaiMs = Infinity;
    let maxSelesaiMs = -Infinity;

    for (const kandidat of kandidatList) {
        const infoKelas = await ambilInfoKelas(kandidat.kelasId);
        const mulai = kandidat.waktuMulai;
        const selesai =
            kandidat.waktuSelesai ??
            hitungWaktuSelesaiDefault(mulai, infoKelas.jamMulai, infoKelas.jamSelesai);

        kandidatTernormalisasi.push({ kandidat, mulai, selesai, infoKelas });

        if (mulai.getTime() < minMulaiMs) minMulaiMs = mulai.getTime();
        if (selesai.getTime() > maxSelesaiMs) maxSelesaiMs = selesai.getTime();
    }

    // 1. Cek bentrok internal antar-kandidat di dalam batch generate itu sendiri
    for (let i = 0; i < kandidatTernormalisasi.length; i += 1) {
        for (let j = i + 1; j < kandidatTernormalisasi.length; j += 1) {
            const a = kandidatTernormalisasi[i];
            const b = kandidatTernormalisasi[j];

            if (!apakahWaktuSesiBentrok(a.mulai, a.selesai, b.mulai, b.selesai)) {
                continue;
            }

            const labIdA =
                typeof a.kandidat.labId === 'string' && a.kandidat.labId.trim()
                    ? a.kandidat.labId.trim()
                    : a.infoKelas.labId;
            const labIdB =
                typeof b.kandidat.labId === 'string' && b.kandidat.labId.trim()
                    ? b.kandidat.labId.trim()
                    : b.infoKelas.labId;
            if (labIdA && labIdA === labIdB) {
                const namaLab = await ambilNamaLab(labIdA);
                return gagal(
                    'JADWAL_BENTROK',
                    formatPesanBentrokSesi({
                        jenis: 'LABORATORIUM',
                        namaSumberDaya: namaLab,
                        namaKelasPembanding: b.infoKelas.namaPraktikum,
                        judulSesiPembanding: b.kandidat.judul,
                        waktuMulaiPembanding: b.mulai,
                        waktuSelesaiPembanding: b.selesai,
                        nomorPertemuanKandidat: a.kandidat.nomorPertemuan,
                    }),
                );
            }

            const asistenBentrok = a.infoKelas.asistenUids.find((uid) =>
                b.infoKelas.asistenUids.includes(uid),
            );
            if (asistenBentrok) {
                const labelAsprak = await ambilLabelPengguna(asistenBentrok);
                return gagal(
                    'JADWAL_BENTROK',
                    formatPesanBentrokSesi({
                        jenis: 'ASPRAK',
                        namaSumberDaya: labelAsprak,
                        namaKelasPembanding: b.infoKelas.namaPraktikum,
                        judulSesiPembanding: b.kandidat.judul,
                        waktuMulaiPembanding: b.mulai,
                        waktuSelesaiPembanding: b.selesai,
                        nomorPertemuanKandidat: a.kandidat.nomorPertemuan,
                    }),
                );
            }
        }
    }

    // 2. Tarik semua sesi pembanding aktif dari Firestore dalam rentang tanggal kandidat (± 1 hari)
    const SATU_HARI_MS = 24 * 60 * 60 * 1000;
    const batasBawah = Timestamp.fromDate(new Date(minMulaiMs - SATU_HARI_MS));
    const batasAtas = Timestamp.fromDate(new Date(maxSelesaiMs + SATU_HARI_MS));

    const sesiPembandingSnap = await getDocs(
        query(
            collection(db, 'sesi'),
            where('statusSesi', 'in', ['BELUM_DIBUKA', 'DIBUKA']),
            where('waktuMulai', '>=', batasBawah),
            where('waktuMulai', '<=', batasAtas),
        ),
    );

    const daftarPembanding: Array<{
        idSesi: string;
        kelasId: string;
        judul: string;
        labId: string | null;
        mulai: Date;
        selesai: Date;
    }> = [];

    for (const docSnap of sesiPembandingSnap.docs) {
        if (excludeSesiId && docSnap.id === excludeSesiId) {
            continue;
        }

        const data = docSnap.data();
        if (data.diarsipkan === true) continue;
        const mulai = konversiKeDate(data.waktuMulai);
        if (!mulai) continue;

        const kelasId = typeof data.kelasId === 'string' ? data.kelasId : '';
        if (!kelasId) continue;

        const infoKelasLain = await ambilInfoKelas(kelasId);
        const selesai =
            konversiKeDate(data.waktuSelesai) ??
            hitungWaktuSelesaiDefault(
                mulai,
                infoKelasLain.jamMulai,
                infoKelasLain.jamSelesai,
            );

        daftarPembanding.push({
            idSesi: docSnap.id,
            kelasId,
            judul: typeof data.judul === 'string' ? data.judul : '',
            labId:
                typeof data.labId === 'string' && data.labId.trim()
                    ? data.labId.trim()
                    : infoKelasLain.labId,
            mulai,
            selesai,
        });
    }

    // 3. Bandingkan setiap kandidat dengan sesi pembanding yang waktunya beririsan
    for (const item of kandidatTernormalisasi) {
        const { kandidat, mulai, selesai, infoKelas } = item;

        for (const sesiLain of daftarPembanding) {
            if (!apakahWaktuSesiBentrok(mulai, selesai, sesiLain.mulai, sesiLain.selesai)) {
                continue;
            }

            const infoKelasLain = await ambilInfoKelas(sesiLain.kelasId);

            // Cek 1: Bentrok Laboratorium
            const labIdKandidat =
                typeof kandidat.labId === 'string' && kandidat.labId.trim()
                    ? kandidat.labId.trim()
                    : infoKelas.labId;
            if (
                labIdKandidat &&
                sesiLain.labId &&
                labIdKandidat === sesiLain.labId
            ) {
                const namaLab = await ambilNamaLab(labIdKandidat);
                return gagal(
                    'JADWAL_BENTROK',
                    formatPesanBentrokSesi({
                        jenis: 'LABORATORIUM',
                        namaSumberDaya: namaLab,
                        namaKelasPembanding: infoKelasLain.namaPraktikum,
                        judulSesiPembanding: sesiLain.judul,
                        waktuMulaiPembanding: sesiLain.mulai,
                        waktuSelesaiPembanding: sesiLain.selesai,
                        nomorPertemuanKandidat: kandidat.nomorPertemuan,
                    }),
                );
            }

            // Cek 2: Bentrok Asprak
            const asistenBentrok = infoKelas.asistenUids.find((uid) =>
                infoKelasLain.asistenUids.includes(uid),
            );
            if (asistenBentrok) {
                const labelAsprak = await ambilLabelPengguna(asistenBentrok);
                return gagal(
                    'JADWAL_BENTROK',
                    formatPesanBentrokSesi({
                        jenis: 'ASPRAK',
                        namaSumberDaya: labelAsprak,
                        namaKelasPembanding: infoKelasLain.namaPraktikum,
                        judulSesiPembanding: sesiLain.judul,
                        waktuMulaiPembanding: sesiLain.mulai,
                        waktuSelesaiPembanding: sesiLain.selesai,
                        nomorPertemuanKandidat: kandidat.nomorPertemuan,
                    }),
                );
            }

            // Cek 3: Bentrok Praktikan Aktif (hanya jika kelasnya berbeda)
            if (kandidat.kelasId !== sesiLain.kelasId) {
                const [praktikanKandidat, praktikanLain] = await Promise.all([
                    ambilPraktikanAktifKelas(kandidat.kelasId),
                    ambilPraktikanAktifKelas(sesiLain.kelasId),
                ]);

                const setUidLain = new Set(praktikanLain.map((p) => p.uid));
                const praktikanBentrok = praktikanKandidat.find((p) =>
                    setUidLain.has(p.uid),
                );

                if (praktikanBentrok) {
                    const labelPraktikan = praktikanBentrok.nim
                        ? `${praktikanBentrok.nama} (${praktikanBentrok.nim})`
                        : praktikanBentrok.nama;

                    return gagal(
                        'JADWAL_BENTROK',
                        formatPesanBentrokSesi({
                            jenis: 'PRAKTIKAN',
                            namaSumberDaya: labelPraktikan,
                            namaKelasPembanding: infoKelasLain.namaPraktikum,
                            judulSesiPembanding: sesiLain.judul,
                            waktuMulaiPembanding: sesiLain.mulai,
                            waktuSelesaiPembanding: sesiLain.selesai,
                            nomorPertemuanKandidat: kandidat.nomorPertemuan,
                        }),
                    );
                }
            }
        }
    }

    return { ok: true, data: undefined };
}

/**
 * Mengecek apakah seorang praktikan (uidPraktikan) memiliki bentrok jadwal sesi
 * mendatang ('BELUM_DIBUKA' | 'DIBUKA') jika dimasukkan/diaktifkan ke `kelasIdTujuan`.
 * Mengecualikan `kelasIdAsal` (berguna saat fitur pindah kelas).
 */
export async function cekBentrokPraktikanDiKelasTujuan(
    db: ReturnType<typeof getFirebaseServices>['db'],
    uidPraktikan: string,
    kelasIdTujuan: string,
    kelasIdAsal?: string,
): Promise<Hasil> {
    const uidBersih = uidPraktikan.trim();
    const kelasTujuanBersih = kelasIdTujuan.trim();
    if (!uidBersih || !kelasTujuanBersih) {
        return { ok: true, data: undefined };
    }

    // 1. Ambil semua sesi mendatang milik kelas tujuan
    const sesiTujuanSnap = await getDocs(
        query(
            collection(db, 'sesi'),
            where('kelasId', '==', kelasTujuanBersih),
        ),
    );

    const sesiTujuanAktif: Array<{
        idSesi: string;
        judul: string;
        mulai: Date;
        selesai: Date;
    }> = [];

    const kelasTujuanSnap = await getDoc(doc(db, 'kelas', kelasTujuanBersih));
    const kelasTujuanData = kelasTujuanSnap.data() ?? {};
    const jamMulaiTujuan =
        typeof kelasTujuanData.jamMulai === 'string'
            ? kelasTujuanData.jamMulai
            : undefined;
    const jamSelesaiTujuan =
        typeof kelasTujuanData.jamSelesai === 'string'
            ? kelasTujuanData.jamSelesai
            : undefined;

    for (const dok of sesiTujuanSnap.docs) {
        const d = dok.data();
        if (d.diarsipkan === true) continue;
        const status = bacaStatusSesi(d.statusSesi);
        if (status !== 'BELUM_DIBUKA' && status !== 'DIBUKA') continue;

        const mulai = konversiKeDate(d.waktuMulai);
        if (!mulai) continue;
        const selesai =
            konversiKeDate(d.waktuSelesai) ??
            hitungWaktuSelesaiDefault(mulai, jamMulaiTujuan, jamSelesaiTujuan);

        sesiTujuanAktif.push({
            idSesi: dok.id,
            judul: typeof d.judul === 'string' ? d.judul : '',
            mulai,
            selesai,
        });
    }

    if (sesiTujuanAktif.length === 0) {
        return { ok: true, data: undefined };
    }

    // 2. Ambil semua keanggotaan aktif milik praktikan di kelas lain
    const anggotaSnap = await getDocs(
        query(
            collection(db, 'keanggotaan'),
            where('uid', '==', uidBersih),
            where('status', '==', 'AKTIF'),
        ),
    );

    const kelasLainIds = new Set<string>();
    for (const dok of anggotaSnap.docs) {
        const d = dok.data();
        const peran = typeof d.peran === 'string' ? d.peran : 'PRAKTIKAN';
        if (peran !== 'PRAKTIKAN') continue;

        const kId = typeof d.kelasId === 'string' ? d.kelasId.trim() : '';
        if (!kId || kId === kelasTujuanBersih || kId === kelasIdAsal) continue;
        kelasLainIds.add(kId);
    }

    if (kelasLainIds.size === 0) {
        return { ok: true, data: undefined };
    }

    // 3. Ambil profil praktikan untuk pesan error yang jelas
    const penggunaSnap = await getDoc(doc(db, 'pengguna', uidBersih));
    const penggunaData = penggunaSnap.data();
    const namaPraktikan =
        penggunaData && typeof penggunaData.nama === 'string' && penggunaData.nama.trim()
            ? penggunaData.nama.trim()
            : uidBersih;
    const nimPraktikan =
        penggunaData && typeof penggunaData.nim === 'string' && penggunaData.nim.trim()
            ? ` (${penggunaData.nim.trim()})`
            : '';
    const labelPraktikan = `${namaPraktikan}${nimPraktikan}`;

    // 4. Bandingkan tiap sesi kelas tujuan dengan sesi mendatang di kelas-kelas lain milik praktikan
    for (const kelasLainId of kelasLainIds) {
        const [kelasLainSnap, sesiLainSnap] = await Promise.all([
            getDoc(doc(db, 'kelas', kelasLainId)),
            getDocs(
                query(
                    collection(db, 'sesi'),
                    where('kelasId', '==', kelasLainId),
                ),
            ),
        ]);

        const kelasLainData = kelasLainSnap.data() ?? {};
        if (kelasLainData.diarsipkan === true) continue;

        const namaKelasLain =
            typeof kelasLainData.namaPraktikum === 'string' &&
            kelasLainData.namaPraktikum.trim()
                ? kelasLainData.namaPraktikum.trim()
                : kelasLainId;
        const jamMulaiLain =
            typeof kelasLainData.jamMulai === 'string'
                ? kelasLainData.jamMulai
                : undefined;
        const jamSelesaiLain =
            typeof kelasLainData.jamSelesai === 'string'
                ? kelasLainData.jamSelesai
                : undefined;

        for (const dokSesiLain of sesiLainSnap.docs) {
            const dLain = dokSesiLain.data();
            if (dLain.diarsipkan === true) continue;
            const statusLain = bacaStatusSesi(dLain.statusSesi);
            if (statusLain !== 'BELUM_DIBUKA' && statusLain !== 'DIBUKA') continue;

            const mulaiLain = konversiKeDate(dLain.waktuMulai);
            if (!mulaiLain) continue;
            const selesaiLain =
                konversiKeDate(dLain.waktuSelesai) ??
                hitungWaktuSelesaiDefault(mulaiLain, jamMulaiLain, jamSelesaiLain);

            for (const sesiTujuan of sesiTujuanAktif) {
                if (
                    apakahWaktuSesiBentrok(
                        sesiTujuan.mulai,
                        sesiTujuan.selesai,
                        mulaiLain,
                        selesaiLain,
                    )
                ) {
                    return gagal(
                        'JADWAL_BENTROK',
                        formatPesanBentrokSesi({
                            jenis: 'PRAKTIKAN',
                            namaSumberDaya: labelPraktikan,
                            namaKelasPembanding: namaKelasLain,
                            judulSesiPembanding:
                                typeof dLain.judul === 'string' ? dLain.judul : '',
                            waktuMulaiPembanding: mulaiLain,
                            waktuSelesaiPembanding: selesaiLain,
                        }),
                    );
                }
            }
        }
    }

    return { ok: true, data: undefined };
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
        openedAt: konversiKeDate(data.openedAt),
        closedAt: konversiKeDate(data.closedAt),
        statusSesi: bacaStatusSesi(data.statusSesi),
        diarsipkan: Boolean(data.diarsipkan),
    };
}

async function verifikasiPeranAktif(
    peranDiharapkan: Peran,
    pesanDitolak: string,
): Promise<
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
    if (peran !== peranDiharapkan) {
        return {
            ok: false,
            hasil: gagal('TIDAK_BERWENANG', pesanDitolak),
        };
    }

    return { ok: true, uid: user.uid, db };
}

async function verifikasiAsistenAktif() {
    return verifikasiPeranAktif(
        'ASISTEN',
        'Hanya asisten yang dapat mengakses sesi ini.',
    );
}

async function verifikasiAslabAktif(pesanDitolak: string) {
    return verifikasiPeranAktif('ASLAB', pesanDitolak);
}

/**
- Membuat sesi baru beserta dokumen kode QR rahasia secara atomik dalam satu batch.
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
        const cekAslab = await verifikasiAslabAktif(
            'Hanya Asisten Laboratorium (Aslab) yang dapat membuat sesi.',
        );
        if (!cekAslab.ok) {
            return cekAslab.hasil;
        }

        const { db } = cekAslab;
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

        if (kelasData.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan dan tidak dapat ditambah sesi baru.',
            );
        }

        // Validasi bentrok sumber daya (Lab, Asprak, Praktikan) & jeda 10 menit
        const cekBentrok = await cekBentrokKandidatSesi(db, [
            {
                kelasId: idKelasRapi,
                judul: cekJudul.nilai,
                labId: labTerpilih.idLab,
                waktuMulai: input.waktuMulai,
                waktuSelesai: input.waktuSelesai,
            },
        ]);
        if (!cekBentrok.ok) {
            return cekBentrok;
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
            openedAt: null,
            closedAt: null,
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
- Membuat beberapa sesi pertemuan mingguan sekaligus berdasarkan jadwal rutin kelas
- (hari, jamMulai, jamSelesai, dan labId kelas) secara atomik dalam satu batch.
- - Menolak jika ada tanggal yang sudah terdaftar pada sesi aktif kelas tersebut.
- - Nomor pertemuan otomatis melanjutkan sesi aktif yang sudah ada.
 */
export async function buatSesiMingguan(
    input: InputBuatSesiMingguan,
): Promise<Hasil<{ jumlahDibuat: number; mulaiPertemuanKe: number }>> {
    const idKelasRapi =
        typeof input.kelasId === 'string' ? input.kelasId.trim() : '';
    if (idKelasRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID kelas wajib diisi.');
    }

    if (!isDateValid(input.tanggalMulai)) {
        return gagal('INPUT_TIDAK_VALID', 'Tanggal mulai sesi tidak valid.');
    }

    if (
        typeof input.jumlahPertemuan !== 'number' ||
        !Number.isInteger(input.jumlahPertemuan) ||
        input.jumlahPertemuan < 1 ||
        input.jumlahPertemuan > 24
    ) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Jumlah pertemuan harus berupa angka bulat antara 1 sampai 24.',
        );
    }

    const awalanRapi =
        typeof input.judulAwalan === 'string' && input.judulAwalan.trim().length > 0
            ? input.judulAwalan.trim()
            : 'Pertemuan';
    if (awalanRapi.length > 80) {
        return gagal('INPUT_TIDAK_VALID', 'Awalan judul sesi maksimal 80 karakter.');
    }

    try {
        const cekAslab = await verifikasiAslabAktif(
            'Hanya Asisten Laboratorium (Aslab) yang dapat membuat sesi.',
        );
        if (!cekAslab.ok) {
            return cekAslab.hasil;
        }

        const { db } = cekAslab;
        const kelasSnap = await getDoc(doc(db, 'kelas', idKelasRapi));
        const kelasData = kelasSnap.data();
        if (!kelasData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
        }

        if (kelasData.diarsipkan === true) {
            return gagal(
                'DATA_DIARSIPKAN',
                'Kelas sudah diarsipkan dan tidak dapat ditambah sesi baru.',
            );
        }

        const errorHari = validasiTanggalSesuaiHariKelas(
            input.tanggalMulai,
            kelasData.hari,
        );
        if (errorHari) {
            return errorHari;
        }

        const jamMulaiKelas =
            typeof input.jamMulai === 'string' && input.jamMulai.trim()
                ? input.jamMulai.trim()
                : typeof kelasData.jamMulai === 'string'
                    ? kelasData.jamMulai.trim()
                    : '';
        const jamSelesaiKelas =
            typeof input.jamSelesai === 'string' && input.jamSelesai.trim()
                ? input.jamSelesai.trim()
                : typeof kelasData.jamSelesai === 'string'
                    ? kelasData.jamSelesai.trim()
                    : '';

        if (!jamMulaiKelas || !jamSelesaiKelas) {
            return gagal(
                'INPUT_TIDAK_VALID',
                'Jadwal jam mulai dan selesai pada kelas belum lengkap.',
            );
        }

        const labIdTarget =
            typeof input.labId === 'string' && input.labId.trim()
                ? input.labId.trim()
                : typeof kelasData.labId === 'string'
                    ? kelasData.labId.trim()
                    : '';
        if (!labIdTarget) {
            return gagal(
                'INPUT_TIDAK_VALID',
                'Laboratorium pada kelas belum ditentukan.',
            );
        }

        const labTerpilih = await ambilLabAktif(db, labIdTarget);
        if (!labTerpilih) {
            return gagal(
                'INPUT_TIDAK_VALID',
                'Laboratorium tidak ditemukan atau sedang tidak aktif.',
            );
        }

        const sesiEksistingSnap = await getDocs(
            query(
                collection(db, 'sesi'),
                where('kelasId', '==', idKelasRapi),
            ),
        );

        const tanggalSudahAda = new Set<string>();
        let nomorTertinggi = 0;

        for (const docSnap of sesiEksistingSnap.docs) {
            const data = docSnap.data();
            if (
                data.diarsipkan === true ||
                data.statusSesi === 'DITUTUP'
            ) {
                continue;
            }
            const mulaiLama = konversiKeDate(data.waktuMulai);
            if (mulaiLama) {
                tanggalSudahAda.add(formatKunciTanggalLokal(mulaiLama));
            }
            const judulLama = typeof data.judul === 'string' ? data.judul : '';
            const nomorDariJudul = ekstrakNomorPertemuanDariJudul(judulLama);
            if (nomorDariJudul > nomorTertinggi) {
                nomorTertinggi = nomorDariJudul;
            }
        }

        const nomorAwal = Math.max(sesiEksistingSnap.size, nomorTertinggi) + 1;

        const tanggalPertemuanPertama = new Date(input.tanggalMulai);
        tanggalPertemuanPertama.setHours(0, 0, 0, 0);

        const tanggalBentrok: string[] = [];
        const jadwalSesiBaru: {
            nomorPertemuan: number;
            judul: string;
            waktuMulai: Date;
            waktuSelesai: Date;
        }[] = [];

        for (let i = 0; i < input.jumlahPertemuan; i += 1) {
            const tanggalKeI = new Date(tanggalPertemuanPertama);
            tanggalKeI.setDate(tanggalPertemuanPertama.getDate() + i * 7);

            const kunciTanggal = formatKunciTanggalLokal(tanggalKeI);
            if (tanggalSudahAda.has(kunciTanggal)) {
                tanggalBentrok.push(kunciTanggal);
                continue;
            }

            const mulaiKeI = terapkanJamKeTanggalLokal(tanggalKeI, jamMulaiKelas);
            const selesaiKeI = terapkanJamKeTanggalLokal(tanggalKeI, jamSelesaiKelas);
            if (!mulaiKeI || !selesaiKeI) {
                return gagal('INPUT_TIDAK_VALID', 'Format jam jadwal kelas tidak valid.');
            }

            const errorWaktu = validasiRentangWaktu(mulaiKeI, selesaiKeI);
            if (errorWaktu) {
                return errorWaktu;
            }

            const nomorPertemuan = nomorAwal + i;
            jadwalSesiBaru.push({
                nomorPertemuan,
                judul: `${awalanRapi} ${nomorPertemuan}`,
                waktuMulai: mulaiKeI,
                waktuSelesai: selesaiKeI,
            });
        }

        if (tanggalBentrok.length > 0) {
            return gagal(
                'INPUT_TIDAK_VALID',
                `Tanggal berikut sudah memiliki sesi aktif di kelas ini dan tidak dapat digunakan lagi: ${tanggalBentrok.join(', ')}.`,
            );
        }

        // Validasi batch bentrok seluruh kandidat pertemuan (Lab, Asprak, Praktikan) + jeda 10 menit
        const cekBentrokBatch = await cekBentrokKandidatSesi(
            db,
            jadwalSesiBaru.map((item) => ({
                kelasId: idKelasRapi,
                judul: item.judul,
                labId: labTerpilih.idLab,
                waktuMulai: item.waktuMulai,
                waktuSelesai: item.waktuSelesai,
                nomorPertemuan: item.nomorPertemuan,
            })),
        );
        if (!cekBentrokBatch.ok) {
            return cekBentrokBatch;
        }

        const batch = writeBatch(db);
        for (const item of jadwalSesiBaru) {
            const kodeQr = buatKodeQrAcak();
            const sesiRef = doc(collection(db, 'sesi'));
            const qrRef = doc(db, 'sesi', sesiRef.id, 'rahasia', 'qr');

            batch.set(sesiRef, {
                kelasId: idKelasRapi,
                judul: item.judul,
                labId: labTerpilih.idLab,
                lokasi: labTerpilih.nama,
                waktuMulai: Timestamp.fromDate(item.waktuMulai),
                waktuSelesai: Timestamp.fromDate(item.waktuSelesai),
                openedAt: null,
                closedAt: null,
                statusSesi: 'BELUM_DIBUKA' satisfies StatusSesi,
                diarsipkan: false,
            });
            batch.set(qrRef, {
                kodeQr,
            });
        }

        await batch.commit();
        return {
            ok: true,
            data: {
                jumlahDibuat: jadwalSesiBaru.length,
                mulaiPertemuanKe: nomorAwal,
            },
        };
    } catch (error) {
        console.error('[buatSesiMingguan] Error detail:', error);
        const detailAsli =
            error instanceof Error && error.message
                ? ` (${error.message})`
                : '';
        return petakanErrorFirestore(
            error,
            `Gagal membuat sesi mingguan.${detailAsli}`,
        );
    }
}

/**
- Mengubah jadwal atau informasi sesi.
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
        !isDateValid(data.waktuSelesai)
    ) {
        return gagal('INPUT_TIDAK_VALID', 'Waktu selesai sesi wajib diisi dan harus valid.');
    }

    try {
        const cekAslab = await verifikasiAslabAktif(
            'Hanya Asisten Laboratorium (Aslab) yang dapat mengubah sesi.',
        );
        if (!cekAslab.ok) {
            return cekAslab.hasil;
        }

        const { db } = cekAslab;
        let labTerpilih: Awaited<ReturnType<typeof ambilLabAktif>> = null;

        if (labIdBaru !== undefined) {
            labTerpilih = await ambilLabAktif(db, labIdBaru);
            if (!labTerpilih) {
                return gagal('INPUT_TIDAK_VALID', 'Laboratorium tidak ditemukan atau sedang tidak aktif.');
            }
        }

        const sesiRef = doc(db, 'sesi', idSesiRapi);
        const sesiAwalSnap = await getDoc(sesiRef);
        const sesiAwalData = sesiAwalSnap.data();
        if (!sesiAwalData) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Sesi tidak ditemukan.');
        }

        const kelasIdAwal =
            typeof sesiAwalData.kelasId === 'string' ? sesiAwalData.kelasId : '';
        if (kelasIdAwal.length === 0) {
            return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas sesi tidak valid.');
        }

        const waktuMulaiPre =
            data.waktuMulai !== undefined
                ? data.waktuMulai
                : konversiKeDate(sesiAwalData.waktuMulai);
        const waktuSelesaiPre =
            data.waktuSelesai !== undefined
                ? data.waktuSelesai
                : konversiKeDate(sesiAwalData.waktuSelesai);
        const labIdPre =
            labTerpilih?.idLab ??
            (typeof sesiAwalData.labId === 'string' ? sesiAwalData.labId : null);

        if (waktuMulaiPre) {
            const errorWaktuPre = validasiRentangWaktu(
                waktuMulaiPre,
                waktuSelesaiPre,
            );
            if (errorWaktuPre) {
                return errorWaktuPre;
            }

            // Cek bentrok Lab, Asprak, dan Praktikan (kecualikan idSesiRapi sendiri)
            const cekBentrok = await cekBentrokKandidatSesi(
                db,
                [
                    {
                        kelasId: kelasIdAwal,
                        judul: judulBaru ?? (typeof sesiAwalData.judul === 'string' ? sesiAwalData.judul : ''),
                        labId: labIdPre,
                        waktuMulai: waktuMulaiPre,
                        waktuSelesai: waktuSelesaiPre,
                    },
                ],
                idSesiRapi,
            );
            if (!cekBentrok.ok) {
                return cekBentrok;
            }
        }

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

            if (
                sesiData.statusSesi === 'DIBUKA' &&
                (data.labId !== undefined ||
                    data.waktuMulai !== undefined ||
                    data.waktuSelesai !== undefined)
            ) {
                return gagal(
                    'INPUT_TIDAK_VALID',
                    'Lokasi dan jadwal tidak dapat diubah saat sesi sedang dibuka. Tutup sesi terlebih dahulu.',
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

            if (!waktuSelesaiAkhir) {
                return gagal('INPUT_TIDAK_VALID', 'Waktu selesai sesi wajib diisi.');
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
- Mengarsipkan sesi (satu arah: false -> true).
- Sesi yang masih DIBUKA harus ditutup terlebih dahulu.
 */
export async function arsipkanSesi(
    idSesi: string,
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    try {
        const cekAslab = await verifikasiAslabAktif(
            'Hanya Asisten Laboratorium (Aslab) yang dapat mengarsipkan sesi.',
        );
        if (!cekAslab.ok) {
            return cekAslab.hasil;
        }

        const { db } = cekAslab;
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

async function verifikasiWaktuSesiSebelumAksi(
    idSesi: string,
    aksi: 'BUKA' | 'TUTUP',
): Promise<Hasil> {
    if (!isFirebaseAvailable) {
        return gagal(
            'TIDAK_DIKENAL',
            'Firebase Hadir.in saat ini hanya tersedia di Android.',
        );
    }

    const { db } = getFirebaseServices();
    const sesiSnap = await getDoc(doc(db, 'sesi', idSesi));
    if (!sesiSnap.exists()) {
        return { ok: true, data: undefined };
    }

    const sesiData = sesiSnap.data();
    if (!sesiData) {
        return { ok: true, data: undefined };
    }

    if (sesiData.diarsipkan === true) {
        return gagal(
            'DATA_DIARSIPKAN',
            'Sesi sudah diarsipkan dan tidak dapat diubah statusnya.',
        );
    }

    const waktuMulai = konversiKeDate(sesiData.waktuMulai);
    const waktuSelesai = konversiKeDate(sesiData.waktuSelesai);
    if (!waktuMulai) {
        return gagal(
            'INPUT_TIDAK_VALID',
            'Jadwal sesi belum lengkap atau tidak valid. Minta Aslab memperbaiki jadwal.',
        );
    }

    const errorWaktu = validasiRentangWaktuAksiSesi(
        waktuMulai,
        waktuSelesai,
        aksi,
    );
    if (errorWaktu) {
        return errorWaktu;
    }

    return { ok: true, data: undefined };
}

async function kirimPerubahanStatusSesi(
    idSesi: string,
    aksi: 'BUKA' | 'TUTUP',
): Promise<Hasil> {
    const idSesiRapi = typeof idSesi === 'string' ? idSesi.trim() : '';
    if (idSesiRapi.length === 0) {
        return gagal('INPUT_TIDAK_VALID', 'ID sesi wajib diisi.');
    }

    if (!isFirebaseAvailable) {
        return gagal(
            'TIDAK_DIKENAL',
            'Firebase Hadir.in saat ini hanya tersedia di Android.',
        );
    }

    const baseUrl = ambilBaseUrlApi();
    if (!baseUrl) {
        return gagal(
            'TIDAK_DIKENAL',
            'Alamat layanan status sesi belum dikonfigurasi.',
        );
    }

    const { auth } = getFirebaseServices();
    const user = auth.currentUser;
    if (!user) {
        return gagal(
            'AUTENTIKASI_GAGAL',
            'Anda harus login terlebih dahulu.',
        );
    }

    try {
        const cekWaktu = await verifikasiWaktuSesiSebelumAksi(idSesiRapi, aksi);
        if (!cekWaktu.ok) {
            return cekWaktu;
        }
    } catch (error) {
        return petakanErrorFirestore(error, 'Gagal memverifikasi jadwal sesi.');
    }

    const pesanDefault =
        aksi === 'BUKA' ? 'Gagal membuka sesi.' : 'Gagal menutup sesi.';
    const controller = new AbortController();
    const timeoutId = setTimeout(
        () => controller.abort(),
        TIMEOUT_STATUS_SESI_MS,
    );

    try {
        const token = await getIdToken(user);
        const response = await fetch(`${baseUrl}/api/sesi-status`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                sesiId: idSesiRapi,
                aksi,
            }),
            signal: controller.signal,
        });

        let body: unknown;
        try {
            body = await response.json();
        } catch {
            return gagal(
                'RESPONS_TIDAK_VALID',
                'Respons layanan status sesi tidak dapat dibaca.',
            );
        }

        if (response.ok && adalahObjek(body) && body.ok === true) {
            return { ok: true, data: undefined };
        }

        if (
            adalahObjek(body) &&
            typeof body.alasan === 'string' &&
            ALASAN_GAGAL_VALID.includes(body.alasan as AlasanGagal)
        ) {
            return gagal(
                body.alasan as AlasanGagal,
                typeof body.pesan === 'string' && body.pesan.trim().length > 0
                    ? body.pesan
                    : pesanDefault,
            );
        }

        return gagal('TIDAK_DIKENAL', pesanDefault);
    } catch (error) {
        const namaError =
            error instanceof Error
                ? error.name
                : adalahObjek(error) && typeof error.name === 'string'
                    ? error.name
                    : '';

        if (namaError === 'AbortError') {
            return gagal(
                'TIMEOUT',
                'Permintaan ke server melebihi batas waktu. Silakan coba lagi.',
            );
        }

        if (error instanceof TypeError || namaError === 'TypeError') {
            return gagal(
                'JARINGAN',
                'Layanan status sesi tidak dapat dijangkau. Periksa koneksi internet lalu coba lagi.',
            );
        }

        return petakanErrorFirestore(error, pesanDefault);
    } finally {
        clearTimeout(timeoutId);
    }
}

/**
- Membuka sesi presensi (BELUM_DIBUKA -> DIBUKA) melalui backend tepercaya.
 */
export async function bukaSesi(
    idSesi: string,
): Promise<Hasil> {
    return kirimPerubahanStatusSesi(idSesi, 'BUKA');
}

/**
- Menutup sesi presensi (DIBUKA -> DITUTUP) melalui backend tepercaya.
 */
export async function tutupSesi(
    idSesi: string,
): Promise<Hasil> {
    return kirimPerubahanStatusSesi(idSesi, 'TUTUP');
}

/**
- Mendengarkan daftar sesi berdasarkan kelas, diurutkan berdasarkan waktuMulai menaik.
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
- Mendengarkan perubahan satu dokumen sesi secara real-time berdasarkan ID sesi.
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
- Mengambil kode QR rahasia milik sesi dari subkoleksi sesi/{idSesi}/rahasia/qr.
- Hanya asisten pemilik kelas yang berhak mengakses.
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