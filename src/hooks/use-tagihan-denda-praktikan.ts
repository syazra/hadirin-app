import { useEffect, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
} from '@react-native-firebase/firestore';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import {
  parsePembayaranDendaDoc,
  parseTagihanDendaDoc,
} from '@/services/denda-service';
import type { PembayaranDenda, TagihanDenda } from '@/types';

interface StateTagihanPraktikan {
  scopeKey: string;
  tagihanList: TagihanDenda[];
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
    return 'Anda tidak memiliki izin untuk membaca data tagihan denda.';
  }
  if (kode === 'unavailable' || kode === 'network-request-failed') {
    return 'Koneksi terputus. Periksa jaringan Anda lalu coba lagi.';
  }
  return error.message || fallback;
}

export function useTagihanDendaPraktikan(uid: string | undefined) {
  const activeScopeKey = uid && isFirebaseAvailable ? uid : '';
  const [state, setState] = useState<StateTagihanPraktikan | null>(null);

  useEffect(() => {
    if (!activeScopeKey) return;

    let aktif = true;
    const { db } = getFirebaseServices();
    const tagihanQuery = query(
      collection(db, 'tagihanDenda'),
      where('uid', '==', activeScopeKey),
    );
    const pembayaranQuery = query(
      collection(db, 'pembayaranDenda'),
      where('uid', '==', activeScopeKey),
    );

    const updateScoped = (
      updater: (prev: StateTagihanPraktikan) => StateTagihanPraktikan,
    ) => {
      if (!aktif) return;
      setState((prev) => {
        const base: StateTagihanPraktikan =
          prev && prev.scopeKey === activeScopeKey
            ? prev
            : {
                scopeKey: activeScopeKey,
                tagihanList: [],
                pembayaranList: [],
                tagihanReady: false,
                pembayaranReady: false,
                galat: null,
              };
        return updater(base);
      });
    };

    const unsubTagihan = onSnapshot(
      tagihanQuery,
      (snapshot) => {
        const items = snapshot.docs
          .map((docSnap) =>
            parseTagihanDendaDoc(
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
          tagihanList: items,
          tagihanReady: true,
        }));
      },
      (error) => {
        updateScoped((prev) => ({
          ...prev,
          galat: formatPesanError(error, 'Gagal memuat tagihan denda.'),
          tagihanReady: true,
        }));
      },
    );

    const unsubPembayaran = onSnapshot(
      pembayaranQuery,
      (snapshot) => {
        const items = snapshot.docs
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
          pembayaranList: items,
          pembayaranReady: true,
        }));
      },
      (error) => {
        updateScoped((prev) => ({
          ...prev,
          galat:
            prev.galat ??
            formatPesanError(error, 'Gagal memuat riwayat pembayaran.'),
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

  if (!activeScopeKey) {
    return {
      tagihanList: [] as TagihanDenda[],
      pembayaranList: [] as PembayaranDenda[],
      memuat: false,
      galat: null as string | null,
    };
  }

  const scoped = state?.scopeKey === activeScopeKey ? state : null;
  return {
    tagihanList: scoped?.tagihanList ?? [],
    pembayaranList: scoped?.pembayaranList ?? [],
    memuat: !(scoped?.tagihanReady && scoped?.pembayaranReady),
    galat: scoped?.galat ?? null,
  };
}
