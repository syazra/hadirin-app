export const MAKS_TEKS_SESI = 100;

export const BATAS_JAM_SESI = {
    MULAI_MIN: 8 * 60,
    MULAI_MAX: 18 * 60,
    SELESAI_MAX: 20 * 60,
    DURASI_MAKS: 120,
} as const;

export const JEDA_ANTAR_SESI_MENIT = 10;
export const JEDA_ANTAR_SESI_MS = JEDA_ANTAR_SESI_MENIT * 60 * 1000;
const DURASI_DEFAULT_MS = 2 * 60 * 60 * 1000; // 2 jam

export type FieldErrorSesi = 'judul' | 'lokasi' | 'waktuMulai' | 'waktuSelesai';

export type DataSesiTervalidasi = {
    judul: string;
    lokasi: string;
    waktuMulai: Date;
    waktuSelesai: Date | null;
};

export type HasilValidasiSesi =
    | { valid: true; data: DataSesiTervalidasi }
    | { valid: false; field: FieldErrorSesi; pesan: string };

export type JenisBentrokSesi = 'LABORATORIUM' | 'ASPRAK' | 'PRAKTIKAN';

export interface DetailBentrokSesi {
    jenis: JenisBentrokSesi;
    /** Contoh: "Lab Jarkom (LAB-01)" atau "Budi Santoso (240601...)" */
    namaSumberDaya: string;
    namaKelasPembanding: string;
    judulSesiPembanding?: string;
    waktuMulaiPembanding: Date;
    waktuSelesaiPembanding: Date;
    /** Diisi jika bentrok terjadi saat generate banyak sesi sekaligus */
    nomorPertemuanKandidat?: number;
}

/**
 * Mengubah string "HH:mm" menjadi total menit dari 00:00.
 * Mengembalikan null jika format tidak valid.
 */
function parseJamKeMenit(jam?: string): number | null {
    if (!jam) return null;
    const match = /^(\d{1,2}):(\d{2})$/.exec(jam.trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
}

/**
 * Menghitung waktu selesai default jika `waktuSelesai` bernilai null.
 * Mengambil durasi dari selisih `jamMulai` & `jamSelesai` milik Kelas (default +2 jam).
 */
export function hitungWaktuSelesaiDefault(
    waktuMulai: Date,
    jamMulaiKelas?: string,
    jamSelesaiKelas?: string,
): Date {
    const menitMulai = parseJamKeMenit(jamMulaiKelas);
    const menitSelesai = parseJamKeMenit(jamSelesaiKelas);

    let durasiMs = DURASI_DEFAULT_MS;
    if (menitMulai !== null && menitSelesai !== null && menitSelesai > menitMulai) {
        durasiMs = (menitSelesai - menitMulai) * 60 * 1000;
    }

    return new Date(waktuMulai.getTime() + durasiMs);
}

/**
 * Mengecek apakah dua rentang waktu sesi beririsan,
 * termasuk buffer jeda minimal 10 menit sebelum dan sesudah sesi.
 */
export function apakahWaktuSesiBentrok(
    mulaiA: Date,
    selesaiA: Date,
    mulaiB: Date,
    selesaiB: Date,
): boolean {
    const startA = mulaiA.getTime() - JEDA_ANTAR_SESI_MS;
    const endA = selesaiA.getTime() + JEDA_ANTAR_SESI_MS;
    const startB = mulaiB.getTime();
    const endB = selesaiB.getTime();

    return startA < endB && endA > startB;
}

/**
 * Memformat pesan bentrok jadwal sesi yang informatif untuk UI & Service.
 */
export function formatPesanBentrokSesi(detail: DetailBentrokSesi): string {
    const tanggalStr = detail.waktuMulaiPembanding.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });

    const formatJam = (d: Date) =>
        `${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;

    const rentangJam = `${formatJam(detail.waktuMulaiPembanding)}–${formatJam(detail.waktuSelesaiPembanding)} WIB`;

    const labelSumberDaya =
        detail.jenis === 'LABORATORIUM'
            ? `Laboratorium ${detail.namaSumberDaya}`
            : detail.jenis === 'ASPRAK'
              ? `Asprak ${detail.namaSumberDaya}`
              : `Praktikan ${detail.namaSumberDaya}`;

    const prefixPertemuan = detail.nomorPertemuanKandidat
        ? `Pertemuan ${detail.nomorPertemuanKandidat}: `
        : '';

    const judulSesi =
        typeof detail.judulSesiPembanding === 'string' &&
        detail.judulSesiPembanding.trim()
            ? detail.judulSesiPembanding.trim()
            : 'Sesi tanpa judul';
    const infoSesi = `${detail.namaKelasPembanding} (${judulSesi})`;

    return `${prefixPertemuan}Bentrok ${labelSumberDaya} dengan ${infoSesi} pada ${tanggalStr} pukul ${rentangJam} (minimal jeda ${JEDA_ANTAR_SESI_MENIT} menit).`;
}

export function validasiRentangOperasional(
    waktuMulai: Date,
    waktuSelesai: Date | null,
): string | null {
    if (!waktuSelesai) return 'Waktu selesai wajib diisi.';

    const menitMulai = waktuMulai.getHours() * 60 + waktuMulai.getMinutes();
    const menitSelesai = waktuSelesai.getHours() * 60 + waktuSelesai.getMinutes();

    if (menitMulai < BATAS_JAM_SESI.MULAI_MIN || menitMulai > BATAS_JAM_SESI.MULAI_MAX) {
        return 'Jam mulai sesi hanya diperbolehkan pukul 08.00–18.00 WIB.';
    }

    if (menitSelesai > BATAS_JAM_SESI.SELESAI_MAX) {
        return 'Jam selesai sesi maksimal pukul 20.00 WIB.';
    }

    if (menitSelesai <= menitMulai) {
        return 'Waktu selesai harus lebih besar dari waktu mulai.';
    }

    if (menitSelesai - menitMulai > BATAS_JAM_SESI.DURASI_MAKS) {
        return 'Durasi sesi maksimal 2 jam.';
    }

    return null;
}

/**
 * Validasi input form & service sesi sesuai Kontrak Data v1.1 (bagian 1.5).
 * Service memetakan `{ valid: false, pesan }` ke `Hasil` dengan alasan `'INPUT_TIDAK_VALID'`.
 */
export function validasiSesi(
    judul: string,
    lokasi: string,
    waktuMulai: Date,
    waktuSelesai: Date | null,
): HasilValidasiSesi {
    const judulBersih = judul.trim();
    if (judulBersih.length === 0) {
        return {
            valid: false,
            field: 'judul',
            pesan: 'Judul sesi wajib diisi.',
        };
    }
    if (judulBersih.length > MAKS_TEKS_SESI) {
        return {
            valid: false,
            field: 'judul',
            pesan: `Judul sesi maksimal ${MAKS_TEKS_SESI} karakter.`,
        };
    }

    const lokasiBersih = lokasi.trim();
    if (lokasiBersih.length === 0) {
        return {
            valid: false,
            field: 'lokasi',
            pesan: 'Lokasi sesi wajib diisi.',
        };
    }
    if (lokasiBersih.length > MAKS_TEKS_SESI) {
        return {
            valid: false,
            field: 'lokasi',
            pesan: `Lokasi sesi maksimal ${MAKS_TEKS_SESI} karakter.`,
        };
    }

    if (!(waktuMulai instanceof Date) || Number.isNaN(waktuMulai.getTime())) {
        return {
            valid: false,
            field: 'waktuMulai',
            pesan: 'Waktu mulai tidak valid.',
        };
    }

    if (!waktuSelesai || !(waktuSelesai instanceof Date) || Number.isNaN(waktuSelesai.getTime())) {
        return {
            valid: false,
            field: 'waktuSelesai',
            pesan: 'Waktu selesai wajib diisi dan harus valid.',
        };
    }

    const errorOperasional = validasiRentangOperasional(waktuMulai, waktuSelesai);

    if (errorOperasional) {
        return {
            valid: false,
            field: 'waktuSelesai',
            pesan: errorOperasional,
        };
    }

    return {
        valid: true,
        data: {
            judul: judulBersih,
            lokasi: lokasiBersih,
            waktuMulai,
            waktuSelesai,
        },
    };
}