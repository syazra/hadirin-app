import type { Timestamp } from 'firebase-admin/firestore';
import type { NotificationInput } from '../notifications/notification-contract.js';

export const TAGIHAN_DENDA_COLLECTION = 'tagihanDenda';
export const PEMBAYARAN_DENDA_COLLECTION = 'pembayaranDenda';
export const BATAS_GRACE_PERIOD_MENIT = 120;
export const BATAS_NOMINAL_DENDA_RUPIAH = 1_000_000;

export type StatusPembayaranTagihan = 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED';
export type StatusTransaksiMidtrans = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface KebijakanDenda {
  gracePeriodMenit: number;
  nominalDenda: number;
}

export type HasilEvaluasiKeterlambatan =
  | {
      terlambat: true;
      keterlambatanMenit: number;
      nominalDenda: number;
      batasWaktuMs: number;
    }
  | {
      terlambat: false;
      keterlambatanMenit: 0;
      nominalDenda: 0;
      batasWaktuMs: number | null;
      alasan:
        | 'IZIN_DISETUJUI'
        | 'TANPA_DENDA'
        | 'WAKTU_TIDAK_TERSEDIA'
        | 'TEPAT_WAKTU';
    };

export function parseTimestampMs(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (value && typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      seconds?: number;
      nanoseconds?: number;
      _seconds?: number;
      _nanoseconds?: number;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    const seconds =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
          ? obj._seconds
          : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      const ns =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0;
      return seconds * 1000 + Math.floor(ns / 1_000_000);
    }
  }
  return null;
}

function clampNonNegativeInt(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.trunc(value);
  if (rounded < 0) return 0;
  return Math.min(max, rounded);
}

/**
 * Resolve late-fee policy from `kelas` (primary per PR #104), with defensive
 * fallback to `laboratorium` when the class document omits a field.
 */
export function extractKebijakanDenda(params: {
  kelas?: Record<string, unknown> | null;
  lab?: Record<string, unknown> | null;
}): KebijakanDenda {
  const graceFromKelas = clampNonNegativeInt(
    params.kelas?.gracePeriodMenit,
    BATAS_GRACE_PERIOD_MENIT,
  );
  const graceFromLab = clampNonNegativeInt(
    params.lab?.gracePeriodMenit,
    BATAS_GRACE_PERIOD_MENIT,
  );
  const nominalFromKelas = clampNonNegativeInt(
    params.kelas?.nominalDenda,
    BATAS_NOMINAL_DENDA_RUPIAH,
  );
  const nominalFromLab = clampNonNegativeInt(
    params.lab?.nominalDenda,
    BATAS_NOMINAL_DENDA_RUPIAH,
  );

  return {
    gracePeriodMenit: graceFromKelas ?? graceFromLab ?? 0,
    nominalDenda: nominalFromKelas ?? nominalFromLab ?? 0,
  };
}

/**
 * Evaluate lateness against `waktuMulai + gracePeriodMenit`.
 * Boundary: `waktuHadirMs <= batasWaktuMs` is on time; strictly `>` is late.
 */
export function evaluasiKeterlambatan(params: {
  waktuHadirMs: number;
  waktuMulaiMs: number | null;
  gracePeriodMenit: number;
  nominalDenda: number;
  izinDisetujui: boolean;
}): HasilEvaluasiKeterlambatan {
  if (params.izinDisetujui) {
    return {
      terlambat: false,
      keterlambatanMenit: 0,
      nominalDenda: 0,
      batasWaktuMs: null,
      alasan: 'IZIN_DISETUJUI',
    };
  }

  const nominal =
    clampNonNegativeInt(params.nominalDenda, BATAS_NOMINAL_DENDA_RUPIAH) ?? 0;
  if (nominal <= 0) {
    return {
      terlambat: false,
      keterlambatanMenit: 0,
      nominalDenda: 0,
      batasWaktuMs: null,
      alasan: 'TANPA_DENDA',
    };
  }

  if (
    !Number.isFinite(params.waktuHadirMs) ||
    params.waktuMulaiMs === null ||
    !Number.isFinite(params.waktuMulaiMs)
  ) {
    return {
      terlambat: false,
      keterlambatanMenit: 0,
      nominalDenda: 0,
      batasWaktuMs: null,
      alasan: 'WAKTU_TIDAK_TERSEDIA',
    };
  }

  const grace =
    clampNonNegativeInt(params.gracePeriodMenit, BATAS_GRACE_PERIOD_MENIT) ?? 0;
  const batasWaktuMs = params.waktuMulaiMs + grace * 60_000;

  if (params.waktuHadirMs <= batasWaktuMs) {
    return {
      terlambat: false,
      keterlambatanMenit: 0,
      nominalDenda: 0,
      batasWaktuMs,
      alasan: 'TEPAT_WAKTU',
    };
  }

  const selisihMs = params.waktuHadirMs - batasWaktuMs;
  const keterlambatanMenit = Math.max(1, Math.ceil(selisihMs / 60_000));

  return {
    terlambat: true,
    keterlambatanMenit,
    nominalDenda: nominal,
    batasWaktuMs,
  };
}

export function formatRupiahServer(nominal: number): string {
  const safe = Math.max(0, Math.trunc(Number.isFinite(nominal) ? nominal : 0));
  return `Rp ${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function buildTagihanDendaDoc(params: {
  idTagihan: string;
  presensiId: string;
  sesiId: string;
  kelasId: string;
  uid: string;
  asistenUid: string | null;
  namaMahasiswa: string | null;
  nim: string | null;
  namaKelas: string | null;
  kodeKelas: string | null;
  judulSesi: string | null;
  nominal: number;
  keterlambatanMenit: number;
  gracePeriodMenit: number;
  waktuMulaiSesi: Timestamp;
  batasWaktuHadir: Timestamp;
  waktuHadir: Timestamp;
  dibuatPada: Timestamp;
}): Record<string, unknown> {
  return {
    idTagihan: params.idTagihan,
    presensiId: params.presensiId,
    sesiId: params.sesiId,
    kelasId: params.kelasId,
    uid: params.uid,
    asistenUid: params.asistenUid,
    namaMahasiswa: params.namaMahasiswa,
    nim: params.nim,
    namaKelas: params.namaKelas,
    kodeKelas: params.kodeKelas,
    judulSesi: params.judulSesi,
    nominal: params.nominal,
    statusPembayaran: 'UNPAID' satisfies StatusPembayaranTagihan,
    keterlambatanMenit: params.keterlambatanMenit,
    gracePeriodMenit: params.gracePeriodMenit,
    waktuMulaiSesi: params.waktuMulaiSesi,
    batasWaktuHadir: params.batasWaktuHadir,
    waktuHadir: params.waktuHadir,
    latestOrderId: null,
    latestPaymentStatus: null,
    dibuatPada: params.dibuatPada,
    diperbaruiPada: params.dibuatPada,
    lunasPada: null,
  };
}

export function buildDendaTerbitNotification(params: {
  idTagihan: string;
  uid: string;
  nominal: number;
  keterlambatanMenit: number;
  judulSesi?: string | null;
  namaKelas?: string | null;
}): NotificationInput {
  const konteksSesi = params.judulSesi?.trim() || 'sesi praktikum';
  const konteksKelas = params.namaKelas?.trim()
    ? ` (${params.namaKelas.trim()})`
    : '';
  const body = `Denda ${formatRupiahServer(params.nominal)} diterbitkan untuk ${konteksSesi}${konteksKelas} karena terlambat ${params.keterlambatanMenit} menit.`.slice(
    0,
    490,
  );
  return {
    eventId: `denda_terbit:${params.idTagihan}`,
    type: 'DENDA_TERBIT',
    entityId: params.idTagihan,
    routeKey: 'DENDA',
    recipientUids: [params.uid],
    title: 'Tagihan denda keterlambatan',
    body,
  };
}
