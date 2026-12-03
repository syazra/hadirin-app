import {
  collection,
  onSnapshot,
  query,
  where,
} from '@react-native-firebase/firestore';
import { useCallback, useEffect, useState } from 'react';

import { getFirebaseServices } from '@/lib/firebase';
import { listenKelasAsisten } from '@/services/kelas-service';
import { listenIzinKelas } from '@/services/izin-service';
import type { Izin } from '@/types';

interface StateIzinAsisten {
  uid: string;
  retryKey: number;
  izin: Izin[];
  loading: boolean;
  error: string | null;
}

export function useIzinAsisten(uid: string | null | undefined) {
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<StateIzinAsisten | null>(null);
  const [namaPraktikanByUid, setNamaPraktikanByUid] = useState<Record<string, string>>({});

  const cobaLagi = useCallback(() => {
    setRetryKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!uid) return;

    let aktif = true;
    let siklus = 0;

    const { db } = getFirebaseServices();
    const unsubscribeIzin: (() => void)[] = [];
    const dataPerKelas = new Map<string, Izin[]>();
    const kelasBelumDimuat = new Set<string>();
    const errorPerKelas = new Map<string, string>();
    const namaPerKelas = new Map<string, Record<string, string>>();

    const unsubscribeKelas = listenKelasAsisten(
      uid,
      (kelas) => {
        if (!aktif) return;

        const idSiklus = ++siklus;

        unsubscribeIzin.splice(0).forEach((unsubscribe) => unsubscribe());
        dataPerKelas.clear();
        kelasBelumDimuat.clear();
        errorPerKelas.clear();
        namaPerKelas.clear();
        setNamaPraktikanByUid({});

        const kelasIds = kelas
          .filter((item) => item.diarsipkan !== true)
          .map((item) => item.idKelas);

        kelasIds.forEach((kelasId) => kelasBelumDimuat.add(kelasId));

        if (kelasIds.length === 0) {
          setState({ uid, retryKey, izin: [], loading: false, error: null });
          return;
        }

        setState((sebelumnya) => ({
          uid,
          retryKey,
          izin: sebelumnya?.uid === uid ? sebelumnya.izin : [],
          loading: true,
          error: null,
        }));

        const perbaruiState = () => {
          const semuaIzin = Array.from(dataPerKelas.values())
            .flat()
            .sort(
              (a, b) =>
                (b.dibuatPada?.getTime() ?? 0) -
                (a.dibuatPada?.getTime() ?? 0),
            );

          setState({
            uid,
            retryKey,
            izin: semuaIzin,
            loading: kelasBelumDimuat.size > 0,
            error:
              errorPerKelas.size > 0
                ? `${errorPerKelas.size} kelas gagal dimuat. Data kelas lain tetap ditampilkan.`
                : null,
          });
        };

        kelasIds.forEach((kelasId) => {
          // Ambil nama anggota dari setiap kelas yang diampu asisten.
          const qAnggota = query(
            collection(db, 'keanggotaan'),
            where('kelasId', '==', kelasId),
          );

          const unsubscribeAnggota = onSnapshot(
            qAnggota,
            (anggotaSnapshot) => {
              if (!aktif || idSiklus !== siklus || !anggotaSnapshot) return;

              const namaKelas: Record<string, string> = {};

              anggotaSnapshot.docs.forEach((item) => {
                const data = item.data();

                if (typeof data.uid === 'string' && typeof data.nama === 'string') {
                  namaKelas[data.uid] = data.nama;
                }
              });

              namaPerKelas.set(kelasId, namaKelas);

              setNamaPraktikanByUid(
                Object.assign({}, ...Array.from(namaPerKelas.values())),
              );
            },
            () => {
              // Abaikan error listener keanggotaan saat pengguna logout atau sesi berakhir.
            },
          );

          unsubscribeIzin.push(unsubscribeAnggota);

          const unsubscribe = listenIzinKelas(
            kelasId,
            (data) => {
              if (!aktif || idSiklus !== siklus) return;

              dataPerKelas.set(kelasId, data);
              kelasBelumDimuat.delete(kelasId);
              errorPerKelas.delete(kelasId);

              perbaruiState();
            },
            (err) => {
              if (!aktif || idSiklus !== siklus) return;

              kelasBelumDimuat.delete(kelasId);
              errorPerKelas.set(kelasId, err.message);

              perbaruiState();
            },
          );
          unsubscribeIzin.push(unsubscribe);
        });
      },
      (err) => {
        if (!aktif) return;

        setState({
          uid,
          retryKey,
          izin: [],
          loading: false,
          error: err.message,
        });
      },
      true,
    );

    return () => {
      aktif = false;
      unsubscribeKelas();
      unsubscribeIzin.forEach((unsubscribe) => unsubscribe());
    };
  }, [uid, retryKey]);

  if (!uid) {
    return {
      izin: [],
      loading: false,
      error: null,
      namaPraktikanByUid: {},
      cobaLagi,
    };
  }

  if (state?.uid !== uid || state.retryKey !== retryKey) {
    return {
      izin: [],
      loading: true,
      error: null,
      namaPraktikanByUid: {},
      cobaLagi,
    };
  }

  return {
    izin: state.izin,
    loading: state.loading,
    error: state.error,
    namaPraktikanByUid,
    cobaLagi,
  };
}
