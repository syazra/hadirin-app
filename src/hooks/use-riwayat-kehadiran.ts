import { doc, onSnapshot } from '@react-native-firebase/firestore';
import { useCallback, useEffect, useState } from 'react';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import { listenPresensiPengguna } from '@/services/presensi-service';
import { listenSesiById } from '@/services/sesi-service';
import type { Presensi, Sesi } from '@/types';

export type ItemRiwayatKehadiran = {
  sesi: Sesi;
  presensi: Presensi;
};

type StateRiwayat = {
  uid: string;
  retryKey: number;
  riwayat: ItemRiwayatKehadiran[];
  loading: boolean;
  error: string | null;
};

export function useRiwayatKehadiran(uid: string) {
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<StateRiwayat>({
    uid,
    retryKey: 0,
    riwayat: [],
    loading: !!uid,
    error: null,
  });

  const cobaLagi = useCallback(() => {
    setRetryKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!uid) return;

    let aktif = true;
    let siklus = 0;

    const berhentiSesi: (() => void)[] = [];
    const berhentiKelas = new Map<string, () => void>();
    const hasilSesi = new Map<string, ItemRiwayatKehadiran>();
    const namaKelasMap = new Map<string, string>();
    const sesiSelesai = new Set<string>();
    const errorSesi = new Map<string, string>();

    const bersihkanListenerKelas = () => {
      berhentiKelas.forEach((unsub) => unsub());
      berhentiKelas.clear();
    };

    const berhentiPresensi = listenPresensiPengguna(
      uid,
      (daftar) => {
        if (!aktif) return;

        const idSiklus = ++siklus;

        berhentiSesi.splice(0).forEach((berhenti) => berhenti());
        bersihkanListenerKelas();
        hasilSesi.clear();
        namaKelasMap.clear();
        sesiSelesai.clear();
        errorSesi.clear();

        if (daftar.length === 0) {
          setState({
            uid,
            retryKey,
            riwayat: [],
            loading: false,
            error: null,
          });
          return;
        }

        setState((sebelumnya) => ({
          uid,
          retryKey,
          riwayat: sebelumnya.uid === uid ? sebelumnya.riwayat : [],
          loading: true,
          error: null,
        }));

        const perbaruiState = () => {
          const riwayat = [...hasilSesi.values()]
            .map((item) => {
              const namaDariKelas = namaKelasMap.get(item.sesi.kelasId);
              const namaSesi =
                typeof item.sesi.namaPraktikum === 'string'
                  ? item.sesi.namaPraktikum.trim()
                  : '';
              const namaPraktikum =
                namaDariKelas?.trim() ||
                namaSesi ||
                'Mata Kuliah Tidak Diketahui';

              return {
                ...item,
                sesi: {
                  ...item.sesi,
                  namaPraktikum,
                },
              };
            })
            .sort(
              (a, b) =>
                (b.presensi.waktuHadir?.getTime() ?? 0) -
                (a.presensi.waktuHadir?.getTime() ?? 0),
            );

          setState({
            uid,
            retryKey,
            riwayat,
            loading: sesiSelesai.size < daftar.length,
            error:
              errorSesi.size > 0
                ? `${errorSesi.size} detail sesi gagal dimuat. Riwayat lainnya tetap ditampilkan.`
                : null,
          });
        };

        const pastikanListenerKelas = (kelasId: string) => {
          if (!kelasId || !isFirebaseAvailable || berhentiKelas.has(kelasId)) {
            return;
          }

          const { db } = getFirebaseServices();
          const unsubKelas = onSnapshot(
            doc(db, 'kelas', kelasId),
            (kelasSnap) => {
              if (!aktif || idSiklus !== siklus) return;
              const namaPraktikum = kelasSnap.data()?.namaPraktikum;
              if (typeof namaPraktikum === 'string' && namaPraktikum.trim()) {
                namaKelasMap.set(kelasId, namaPraktikum.trim());
                perbaruiState();
              }
            },
            () => {
              // Abaikan error baca metadata kelas jika rule tidak mengizinkan; fallback ke namaPraktikum sesi
            },
          );

          berhentiKelas.set(kelasId, unsubKelas);
        };

        daftar.forEach((presensi) => {
          if (presensi.kelasId) {
            pastikanListenerKelas(presensi.kelasId);
          }

          const berhenti = listenSesiById(
            presensi.sesiId,
            (sesi) => {
              if (!aktif || idSiklus !== siklus) return;

              if (sesi) {
                if (sesi.kelasId) {
                  pastikanListenerKelas(sesi.kelasId);
                }
                hasilSesi.set(presensi.idPresensi, {
                  sesi,
                  presensi,
                });
              } else {
                hasilSesi.delete(presensi.idPresensi);
              }

              sesiSelesai.add(presensi.idPresensi);
              errorSesi.delete(presensi.idPresensi);

              perbaruiState();
            },
            (kesalahan) => {
              if (!aktif || idSiklus !== siklus) return;

              sesiSelesai.add(presensi.idPresensi);
              errorSesi.set(presensi.idPresensi, kesalahan.message);

              perbaruiState();
            },
          );

          berhentiSesi.push(berhenti);
        });
      },
      (kesalahan) => {
        if (!aktif) return;

        setState({
          uid,
          retryKey,
          riwayat: [],
          loading: false,
          error: kesalahan.message,
        });
      },
    );

    return () => {
      aktif = false;
      berhentiPresensi();
      berhentiSesi.forEach((berhenti) => berhenti());
      bersihkanListenerKelas();
    };
  }, [uid, retryKey]);

  if (!uid) {
    return { riwayat: [], loading: false, error: null, cobaLagi };
  }

  if (state.uid !== uid || state.retryKey !== retryKey) {
    return { riwayat: [], loading: true, error: null, cobaLagi };
  }

  return {
    riwayat: state.riwayat,
    loading: state.loading,
    error: state.error,
    cobaLagi,
  };
}
