import { useCallback, useEffect, useState } from 'react';

import {
    ambilAnggotaAktifKelas,
    pindahkanAnggotaKelas,
} from '@/services/distribusi-kelas-service';
import type { InputPindahPeserta, Keanggotaan } from '@/types';

export function useDistribusiKelas(kelasIdAsal: string) {
  const [anggota, setAnggota] = useState<Keanggotaan[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memindahkan, setMemindahkan] = useState(false);
  const [tickMuatUlang, setTickMuatUlang] = useState(0);

  const muatAnggota = useCallback(() => {
    setTickMuatUlang((n) => n + 1);
  }, []);

  useEffect(() => {
    let dibatalkan = false;

    const muat = async () => {
      if (!kelasIdAsal.trim()) {
        setAnggota([]);
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      const hasil = await ambilAnggotaAktifKelas(kelasIdAsal);
      if (dibatalkan) return;

      if (hasil.ok) {
        setAnggota(hasil.data);
      } else {
        setError(hasil.pesan);
      }
      setLoading(false);
    };

    void muat();

    return () => {
      dibatalkan = true;
    };
  }, [kelasIdAsal, tickMuatUlang]);

  const pindahkan = useCallback(async (input: InputPindahPeserta) => {
    setMemindahkan(true);
    try {
      const hasil = await pindahkanAnggotaKelas(input);
      if (hasil.ok) {
        setAnggota((prev) =>
          prev.filter((item) => item.idKeanggotaan !== input.idKeanggotaan),
        );
      }
      return hasil;
    } finally {
      setMemindahkan(false);
    }
  }, []);

  return {
    anggota,
    loading,
    error,
    memindahkan,
    muatAnggota,
    pindahkan,
  };
}