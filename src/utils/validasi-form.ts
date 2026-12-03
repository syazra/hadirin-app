import {
    DAFTAR_HARI_PRAKTIKUM,
    DURASI_DEFAULT_PRAKTIKUM_MENIT,
    MAKS_ASISTEN_PER_KELAS,
} from '../constants/kelas';
import type { Kelas } from '../types';
import { JEDA_ANTAR_SESI_MENIT } from './validasi-sesi';

export type InputIdentitas = {
  nama: string;
  nim: string;
};

export type InputRegistrasi = InputIdentitas & {
  email: string;
  password: string;
};

export function validasiIdentitas(input: InputIdentitas): string | null {
  const nama = input.nama.trim();
  const nim = input.nim.trim();

  if (!nama || nama.length > 100) {
    return 'Nama wajib diisi dan maksimal 100 karakter.';
  }

  if (!nim || nim.length > 32) {
    return 'NIM wajib diisi dan maksimal 32 karakter.';
  }

  return null;
}

export function validasiEmail(email: string): string | null {
  const emailBersih = email.trim();

  if (!emailBersih) {
    return 'Email wajib diisi.';
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailBersih)) {
    return 'Format email tidak valid.';
  }

  return null;
}

export function validasiPassword(password: string): string | null {
  if (!password) {
    return 'Kata sandi wajib diisi.';
  }

  if (password.length < 6) {
    return 'Kata sandi minimal 6 karakter.';
  }

  return null;
}

export function validasiLogin(
  email: string,
  password: string,
): string | null {
  return validasiEmail(email) ?? (!password ? 'Kata sandi wajib diisi.' : null);
}

export function validasiRegistrasi(input: InputRegistrasi): string | null {
  return (
    validasiIdentitas(input) ??
    validasiEmail(input.email) ??
    validasiPassword(input.password)
  );
}

export function normalisasiEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseJamKeMenit(jam: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jam.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function hitungJamSelesaiOtomatis(
  jamMulai: string,
  durasiMenit = DURASI_DEFAULT_PRAKTIKUM_MENIT,
): string {
  const mulaiMenit = parseJamKeMenit(jamMulai);
  if (mulaiMenit === null) return '';

  const totalMenit = mulaiMenit + durasiMenit;
  if (totalMenit >= 24 * 60) {
    return '23:59';
  }

  const jam = Math.floor(totalMenit / 60);
  const menit = totalMenit % 60;
  return `${String(jam).padStart(2, '0')}:${String(menit).padStart(2, '0')}`;
}

export function validasiHariPraktikum(hari: string): string | null {
  const hariBersih = hari.trim();
  if (!hariBersih) {
    return 'Hari praktikum wajib dipilih.';
  }
  const valid = DAFTAR_HARI_PRAKTIKUM.some(
    (item) => item.toLowerCase() === hariBersih.toLowerCase(),
  );
  if (!valid) {
    return 'Hari praktikum harus Senin sampai Sabtu.';
  }
  return null;
}

export function validasiJadwalKelas(
  hari: string,
  jamMulai: string,
  jamSelesai: string,
): string | null {
  const errHari = validasiHariPraktikum(hari);
  if (errHari) return errHari;

  const mulai = parseJamKeMenit(jamMulai);
  const selesai = parseJamKeMenit(jamSelesai);

  if (mulai === null || selesai === null) {
    return 'Format jam mulai dan jam selesai harus HH:mm (contoh: 08:00).';
  }
  if (selesai <= mulai) {
    return 'Jam selesai harus lebih besar dari jam mulai.';
  }
  if (selesai - mulai > 240) {
    return 'Durasi praktikum maksimal 4 jam.';
  }
  return null;
}

export function ambilDaftarAsistenKelas(
  kelas: Pick<Kelas, 'asistenUid' | 'asistenUids'>,
): string[] {
  const gabungan = [
    ...(Array.isArray(kelas.asistenUids) ? kelas.asistenUids : []),
    kelas.asistenUid,
  ]
    .map((uid) => uid?.trim())
    .filter((uid): uid is string => Boolean(uid));

  return Array.from(new Set(gabungan));
}

export function validasiMaksAsisten(asistenUids: string[]): string | null {
  const unik = Array.from(
    new Set(asistenUids.map((uid) => uid.trim()).filter(Boolean)),
  );
  if (unik.length > MAKS_ASISTEN_PER_KELAS) {
    return `Maksimal ${MAKS_ASISTEN_PER_KELAS} asisten untuk setiap kelas.`;
  }
  return null;
}

export function cekBentrokJadwalKelas(
  kelasTarget: Pick<Kelas, 'idKelas' | 'hari' | 'jamMulai' | 'jamSelesai'>,
  daftarKelasAsisten: Pick<
      Kelas,
      'idKelas' | 'namaPraktikum' | 'hari' | 'jamMulai' | 'jamSelesai' | 'diarsipkan'
    >[],
): Kelas | Pick<Kelas, 'idKelas' | 'namaPraktikum' | 'hari' | 'jamMulai' | 'jamSelesai' | 'diarsipkan'> | null {
  if (!kelasTarget.hari || !kelasTarget.jamMulai || !kelasTarget.jamSelesai) {
    return null;
  }

  const mulaiBaru = parseJamKeMenit(kelasTarget.jamMulai);
  const selesaiBaru = parseJamKeMenit(kelasTarget.jamSelesai);
  if (mulaiBaru === null || selesaiBaru === null) {
    return null;
  }

  const hariTarget = kelasTarget.hari.trim().toLowerCase();

  for (const kelasLama of daftarKelasAsisten) {
    if (kelasLama.diarsipkan || kelasLama.idKelas === kelasTarget.idKelas) {
      continue;
    }
    if (!kelasLama.hari || !kelasLama.jamMulai || !kelasLama.jamSelesai) {
      continue;
    }
    if (kelasLama.hari.trim().toLowerCase() !== hariTarget) {
      continue;
    }

    const mulaiLama = parseJamKeMenit(kelasLama.jamMulai);
    const selesaiLama = parseJamKeMenit(kelasLama.jamSelesai);
    if (mulaiLama === null || selesaiLama === null) {
      continue;
    }

    if (
      mulaiBaru < selesaiLama + JEDA_ANTAR_SESI_MENIT &&
      selesaiBaru + JEDA_ANTAR_SESI_MENIT > mulaiLama
    ) {
      return kelasLama;
    }
  }

  return null;
}