import { useCallback, useEffect, useState } from 'react';

import {
    listenAktivitasLaboratorium,
    type RingkasanAktivitasLaboratorium,
} from '@/services/laboratory-activity-service';

interface StateAktivitasLab {
  labId: string;
  kelasKey: string | undefined;
  retryKey: number;
  data: RingkasanAktivitasLaboratorium;
  loading: boolean;
  error: string | null;
}

const RINGKASAN_KOSONG: RingkasanAktivitasLaboratorium = {
  currentActivities: [],
  nextActivities: [],
};

export interface UseLaboratoryActivitiesResult {
  currentActivities: RingkasanAktivitasLaboratorium['currentActivities'];
  nextActivities: RingkasanAktivitasLaboratorium['nextActivities'];
  loading: boolean;
  error: string | null;
  muatUlang: () => void;
}

export function useLaboratoryActivities(
  labId: string | null | undefined,
  kelasIds?: string[],
): UseLaboratoryActivitiesResult {
  const labIdBersih = typeof labId === 'string' ? labId.trim() : '';
  const kelasIdsKey = kelasIds?.slice().sort().join(',');
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<StateAktivitasLab | null>(null);

  const muatUlang = useCallback(() => {
    setRetryKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!labIdBersih) {
      return;
    }

    const targetLab = labIdBersih;
    const targetRetry = retryKey;

    const unsubscribe = listenAktivitasLaboratorium(
      targetLab,
      (ringkasan) => {
        setState({
          labId: targetLab,
          kelasKey: kelasIdsKey,
          retryKey: targetRetry,
          data: ringkasan,
          loading: false,
          error: null,
        });
      },
      (err) => {
        setState({
          labId: targetLab,
          kelasKey: kelasIdsKey,
          retryKey: targetRetry,
          data: RINGKASAN_KOSONG,
          loading: false,
          error:
            err.message ||
            'Gagal memuat jadwal aktivitas laboratorium.',
        });
      },
      kelasIdsKey === undefined ? undefined : kelasIdsKey ? kelasIdsKey.split(',') : [],
    );

    return () => {
      unsubscribe();
    };
  }, [labIdBersih, retryKey, kelasIdsKey]);

  if (!labIdBersih) {
    return {
      currentActivities: [],
      nextActivities: [],
      loading: false,
      error: null,
      muatUlang,
    };
  }

  const stateCocok =
    state?.labId === labIdBersih &&
    state.kelasKey === kelasIdsKey &&
    state.retryKey === retryKey
      ? state
      : null;

  return {
    currentActivities: stateCocok?.data.currentActivities ?? [],
    nextActivities: stateCocok?.data.nextActivities ?? [],
    loading: stateCocok?.loading ?? true,
    error: stateCocok?.error ?? null,
    muatUlang,
  };
}
