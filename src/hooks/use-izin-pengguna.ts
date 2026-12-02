import { useCallback, useEffect, useState } from 'react';
import type { Izin } from '@/types';
import { listenIzinPengguna } from '@/services/izin-service';

interface StateIzin {
  uid: string | null;
  retryKey: number;
  izin: Izin[];
  loading: boolean;
  error: string | null;
}

export function useIzinPengguna(uid: string | null | undefined) {
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<StateIzin>({
    uid: null,
    retryKey: 0,
    izin: [],
    loading: true,
    error: null,
  });

  const cobaLagi = useCallback(() => {
    setRetryKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!uid) return;

    let aktif = true;

    const unsubscribe = listenIzinPengguna(
      uid,
      (data) => {
        if (!aktif) return;

        setState({
          uid,
          retryKey,
          izin: data,
          loading: false,
          error: null,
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
    );

    return () => {
      aktif = false;
      unsubscribe();
    };
  }, [uid, retryKey]);

  // Jangan tampilkan data akun sebelumnya ketika UID berubah.
  if (!uid) {
    return { izin: [], loading: false, error: null, cobaLagi };
  }

  if (state.uid !== uid || state.retryKey !== retryKey) {
    return { izin: [], loading: true, error: null, cobaLagi };
  }

  return {
    izin: state.izin,
    loading: state.loading,
    error: state.error,
    cobaLagi,
  };
}
