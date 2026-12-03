export const MAKS_TEKS_SESI = 100;

export const BATAS_JAM_SESI = {
    MULAI_MIN: 8 * 60,
    MULAI_MAX: 18 * 60,
    SELESAI_MAX: 20 * 60,
    DURASI_MAKS: 120,
} as const;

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