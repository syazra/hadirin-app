import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { getFunctions, httpsCallable } from '@react-native-firebase/functions';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
  Hasil,
  PembayaranDenda,
  StatusPembayaranTagihan,
  StatusTransaksiMidtrans,
  TagihanDenda,
} from '@/types';
import { hasilErrorFirebase } from '@/utils/error-firebase';

export const REGION_FUNCTIONS = 'asia-southeast2';

export interface HasilBuatPembayaran {
  orderId: string;
  tagihanId: string;
  nominal: number;
  snapToken: string;
  redirectUrl: string;
  reused: boolean;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value && typeof value === 'object') {
    const obj = value as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return new Date(obj.seconds * 1000);
    }
  }
  return null;
}

function normalizeStatusTagihan(value: unknown): StatusPembayaranTagihan {
  if (
    value === 'PAID' ||
    value === 'PENDING' ||
    value === 'FAILED' ||
    value === 'UNPAID'
  ) {
    return value;
  }
  return 'UNPAID';
}

function normalizeStatusTransaksi(value: unknown): StatusTransaksiMidtrans {
  if (value === 'SUCCESS' || value === 'PENDING' || value === 'FAILED') {
    return value;
  }
  return 'PENDING';
}

export function parseTagihanDendaDoc(
  id: string,
  raw: Record<string, unknown>,
): TagihanDenda {
  return {
    idTagihan: asNonEmptyString(raw.idTagihan) ?? id,
    presensiId: asNonEmptyString(raw.presensiId) ?? id,
    sesiId: asNonEmptyString(raw.sesiId) ?? '',
    kelasId: asNonEmptyString(raw.kelasId) ?? '',
    uid: asNonEmptyString(raw.uid) ?? '',
    asistenUid: asNonEmptyString(raw.asistenUid),
    namaMahasiswa: asNonEmptyString(raw.namaMahasiswa),
    nim: asNonEmptyString(raw.nim),
    namaKelas: asNonEmptyString(raw.namaKelas),
    kodeKelas: asNonEmptyString(raw.kodeKelas),
    judulSesi: asNonEmptyString(raw.judulSesi),
    nominal: typeof raw.nominal === 'number' ? Math.max(0, Math.trunc(raw.nominal)) : 0,
    statusPembayaran: normalizeStatusTagihan(raw.statusPembayaran),
    keterlambatanMenit:
      typeof raw.keterlambatanMenit === 'number'
        ? Math.max(0, Math.trunc(raw.keterlambatanMenit))
        : 0,
    gracePeriodMenit:
      typeof raw.gracePeriodMenit === 'number'
        ? Math.max(0, Math.trunc(raw.gracePeriodMenit))
        : 0,
    waktuMulaiSesi: toDate(raw.waktuMulaiSesi),
    batasWaktuHadir: toDate(raw.batasWaktuHadir),
    waktuHadir: toDate(raw.waktuHadir),
    latestOrderId: asNonEmptyString(raw.latestOrderId),
    latestPaymentStatus: asNonEmptyString(raw.latestPaymentStatus),
    dibuatPada: toDate(raw.dibuatPada),
    diperbaruiPada: toDate(raw.diperbaruiPada),
    lunasPada: toDate(raw.lunasPada),
  };
}

export function parsePembayaranDendaDoc(
  id: string,
  raw: Record<string, unknown>,
): PembayaranDenda {
  return {
    orderId: asNonEmptyString(raw.orderId) ?? id,
    tagihanId: asNonEmptyString(raw.tagihanId) ?? '',
    presensiId: asNonEmptyString(raw.presensiId) ?? '',
    sesiId: asNonEmptyString(raw.sesiId) ?? '',
    kelasId: asNonEmptyString(raw.kelasId) ?? '',
    uid: asNonEmptyString(raw.uid) ?? '',
    asistenUid: asNonEmptyString(raw.asistenUid),
    namaMahasiswa: asNonEmptyString(raw.namaMahasiswa),
    nim: asNonEmptyString(raw.nim),
    namaKelas: asNonEmptyString(raw.namaKelas),
    judulSesi: asNonEmptyString(raw.judulSesi),
    nominal: typeof raw.nominal === 'number' ? Math.max(0, Math.trunc(raw.nominal)) : 0,
    status: normalizeStatusTransaksi(raw.status),
    midtransTransactionStatus:
      asNonEmptyString(raw.midtransTransactionStatus) ?? 'pending',
    snapToken: asNonEmptyString(raw.snapToken),
    snapRedirectUrl: asNonEmptyString(raw.snapRedirectUrl),
    paymentType: asNonEmptyString(raw.paymentType),
    midtransTransactionId: asNonEmptyString(raw.midtransTransactionId),
    dibuatPada: toDate(raw.dibuatPada),
    diperbaruiPada: toDate(raw.diperbaruiPada),
    selesaiPada: toDate(raw.selesaiPada),
  };
}

export async function buatTransaksiPembayaranDenda(
  tagihanId: string,
): Promise<Hasil<HasilBuatPembayaran>> {
  if (!isFirebaseAvailable) {
    return {
      ok: false,
      alasan: 'TIDAK_DIKENAL',
      pesan: 'Pembayaran denda hanya tersedia di perangkat Android.',
    };
  }

  try {
    const { app } = getFirebaseServices();
    const functionsInstance = getFunctions(app, REGION_FUNCTIONS);
    const callable = httpsCallable<
      { tagihanId: string; finishCallbackUrl: string },
      HasilBuatPembayaran
    >(functionsInstance, 'createFinePayment');

    const finishCallbackUrl = Linking.createURL('denda');
    const response = await callable({
      tagihanId,
      finishCallbackUrl,
    });

    const data = response.data;
    if (!data || typeof data.redirectUrl !== 'string' || !data.redirectUrl) {
      return {
        ok: false,
        alasan: 'RESPONS_TIDAK_VALID',
        pesan: 'Respons layanan pembayaran tidak lengkap.',
      };
    }

    return { ok: true, data };
  } catch (error) {
    return hasilErrorFirebase(error);
  }
}

export async function bukaHalamanPembayaranMidtrans(
  redirectUrl: string,
): Promise<Hasil<{ tipe: string }>> {
  try {
    const returnUrl = Linking.createURL('denda');
    const result = await WebBrowser.openAuthSessionAsync(redirectUrl, returnUrl);
    return { ok: true, data: { tipe: result.type } };
  } catch {
    try {
      const fallback = await WebBrowser.openBrowserAsync(redirectUrl);
      return { ok: true, data: { tipe: fallback.type } };
    } catch (error) {
      return hasilErrorFirebase(error);
    }
  }
}
