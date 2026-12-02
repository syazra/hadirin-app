import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from '@react-native-firebase/firestore';
import { useIsFocused } from 'expo-router';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import {
  parsePembayaranDendaDoc,
  parseTagihanDendaDoc,
} from '@/services/denda-service';
import type {
  FilterPeriodeDashboard,
  PembayaranDenda,
  Peran,
  StatusPembayaranTagihan,
  TagihanDenda,
} from '@/types';
import {
  dapatkanRentangPeriodeWib,
  hitungRingkasanKeuangan,
  termasukDalamPeriodeWib,
} from '@/utils/periode-waktu';

export type FilterStatusKeuangan = 'SEMUA' | StatusPembayaranTagihan;

interface StateKeuanganAslab {
  scopeKey: string;
  semuaTagihan: TagihanDenda[];
  pembayaranList: PembayaranDenda[];
  tagihanReady: boolean;
  pembayaranReady: boolean;
  galat: string | null;
}

function formatPesanError(error: Error, fallback: string): string {
  const rawKode =
    'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  const kode = rawKode.replace(/^firestore\//, '');
  if (kode === 'permission-denied') {
    return 'Hanya akun Aslab yang diizinkan membaca laporan keuangan.';
  }
  if (kode === 'unavailable' || kode === 'network-request-failed') {
    return 'Koneksi terputus. Periksa jaringan Anda lalu coba lagi.';
  }
  return error.message || fallback;
}

export function useKeuanganAslab(params: {
  peran: Peran | undefined;
  periode: FilterPeriodeDashboard;
  statusFilter?: FilterStatusKeuangan;
}) {
  const { peran, periode, statusFilter = 'SEMUA' } = params;
  const isFocused = useIsFocused();
  const diizinkan = peran === 'ASLAB';
  const activeScopeKey =
    diizinkan && isFocused && isFirebaseAvailable ? 'ASLAB' : '';

  const [state, setState] = useState<StateKeuanganAslab | null>(null);

  useEffect(() => {
    if (!activeScopeKey) return;

    let aktif = true;
    const { db } = getFirebaseServices();

    const updateScoped = (
      updater: (prev: StateKeuanganAslab) => StateKeuanganAslab,
    ) => {
      if (!aktif) return;
      setState((prev) => {
        const base: StateKeuanganAslab =
          prev && prev.scopeKey === activeScopeKey
            ? prev
            : {
                scopeKey: activeScopeKey,
                semuaTagihan: [],
                pembayaranList: [],
                tagihanReady: false,
                pembayaranReady: false,
                galat: null,
              };
        return updater(base);
      });
    };

    const unsubTagihan = onSnapshot(
      collection(db, 'tagihanDenda'),
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) =>
            parseTagihanDendaDoc(
              docSnap.id,
              docSnap.data() as Record<string, unknown>,
            ),
          )
          .sort(
            (a, b) =>
              (b.dibuatPada?.getTime() ?? b.waktuHadir?.getTime() ?? 0) -
              (a.dibuatPada?.getTime() ?? a.waktuHadir?.getTime() ?? 0),
          );
        updateScoped((prev) => ({
          ...prev,
          semuaTagihan: list,
          tagihanReady: true,
        }));
      },
      (error) => {
        updateScoped((prev) => ({
          ...prev,
          galat: formatPesanError(error, 'Gagal memuat data tagihan denda.'),
          tagihanReady: true,
        }));
      },
    );

    const unsubPembayaran = onSnapshot(
      collection(db, 'pembayaranDenda'),
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) =>
            parsePembayaranDendaDoc(
              docSnap.id,
              docSnap.data() as Record<string, unknown>,
            ),
          )
          .sort(
            (a, b) =>
              (b.dibuatPada?.getTime() ?? 0) - (a.dibuatPada?.getTime() ?? 0),
          );
        updateScoped((prev) => ({
          ...prev,
          pembayaranList: list,
          pembayaranReady: true,
        }));
      },
      (error) => {
        updateScoped((prev) => ({
          ...prev,
          galat:
            prev.galat ?? formatPesanError(error, 'Gagal memuat log pembayaran.'),
          pembayaranReady: true,
        }));
      },
    );

    return () => {
      aktif = false;
      unsubTagihan();
      unsubPembayaran();
    };
  }, [activeScopeKey]);

  const scoped = useMemo(
    () => (activeScopeKey && state?.scopeKey === activeScopeKey ? state : null),
    [activeScopeKey, state],
  );

  const rentangPeriode = useMemo(
    () => dapatkanRentangPeriodeWib(periode),
    [periode],
  );

  const tagihanPeriode = useMemo(() => {
    const semua = scoped?.semuaTagihan ?? [];
    return semua.filter((item) =>
      termasukDalamPeriodeWib(item.dibuatPada ?? item.waktuHadir, periode),
    );
  }, [scoped, periode]);

  const ringkasan = useMemo(
    () => hitungRingkasanKeuangan(tagihanPeriode),
    [tagihanPeriode],
  );

  const tagihanTersaring = useMemo(() => {
    if (statusFilter === 'SEMUA') return tagihanPeriode;
    return tagihanPeriode.filter(
      (item) => item.statusPembayaran === statusFilter,
    );
  }, [tagihanPeriode, statusFilter]);

  const pembayaranByOrderId = useMemo(() => {
    const map: Record<string, PembayaranDenda> = {};
    for (const item of scoped?.pembayaranList ?? []) {
      map[item.orderId] = item;
    }
    return map;
  }, [scoped]);

  return {
    diizinkan,
    rentangPeriode,
    ringkasan,
    tagihanSemua: scoped?.semuaTagihan ?? [],
    tagihanTersaring,
    pembayaranByOrderId,
    memuat: activeScopeKey
      ? !(scoped?.tagihanReady && scoped?.pembayaranReady)
      : false,
    galat: scoped?.galat ?? null,
  };
}
