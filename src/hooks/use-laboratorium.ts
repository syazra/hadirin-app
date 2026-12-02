import {
  collection,
  onSnapshot,
  orderBy,
  query,
} from '@react-native-firebase/firestore';
import { useCallback, useEffect, useState } from 'react';

import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import {
  hapusLaboratorium,
  tambahLaboratorium,
  ubahLaboratorium,
  type InputLab,
  type InputTambahLab,
} from '@/services/laboratorium-service';
import type { Laboratorium } from '@/types';

const PESAN_FIREBASE_TIDAK_TERSEDIA = 'Firebase hanya tersedia di Android.';

export function useLaboratorium() {
  const [daftarLaboratorium, setDaftarLaboratorium] = useState<Laboratorium[]>([]);
  const [loading, setLoading] = useState(isFirebaseAvailable);
  const [error, setError] = useState<string | null>(
    isFirebaseAvailable ? null : PESAN_FIREBASE_TIDAK_TERSEDIA,
  );
  const [percobaanKe, setPercobaanKe] = useState(0);

  const muatData = useCallback(() => {
    if (!isFirebaseAvailable) {
      setError(PESAN_FIREBASE_TIDAK_TERSEDIA);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setPercobaanKe((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!isFirebaseAvailable) {
      return;
    }

    const { db } = getFirebaseServices();
    const q = query(collection(db, 'laboratorium'), orderBy('kodeLab'));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const hasil: Laboratorium[] = snapshot.docs.map((item) => {
          const raw = item.data();
          const namaLab =
            typeof raw.namaLab === 'string' && raw.namaLab.trim()
              ? raw.namaLab.trim()
              : typeof raw.nama === 'string'
                ? raw.nama.trim()
                : '';
          return {
            ...(raw as Omit<Laboratorium, 'idLab' | 'aktif'>),
            idLab: item.id,
            nama: namaLab,
            namaLab,
            aktif: raw.aktif === true,
          };
        });
        setDaftarLaboratorium(hasil);
        setError(null);
        setLoading(false);
      },
      (err) => {
        setError(err instanceof Error ? err.message : 'Gagal memuat laboratorium.');
        setLoading(false);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [percobaanKe]);

  const tambah = async (data: InputTambahLab) => {
    return tambahLaboratorium(data);
  };

  const ubah = async (id: string, data: InputLab) => {
    return ubahLaboratorium(id, data);
  };

  const hapus = async (id: string) => {
    return hapusLaboratorium(id);
  };

  const ubahStatusAktif = async (lab: Laboratorium, aktif: boolean) => {
    return ubah(lab.idLab, {
      kodeLab: lab.kodeLab,
      nama: lab.nama,
      lokasiGedung: lab.lokasiGedung,
      latitude: lab.latitude,
      longitude: lab.longitude,
      radiusPresensi: lab.radiusPresensi,
      aktif,
    });
  };

  return {
    daftarLaboratorium: isFirebaseAvailable ? daftarLaboratorium : [],
    loading: isFirebaseAvailable ? loading : false,
    error: isFirebaseAvailable ? error : PESAN_FIREBASE_TIDAK_TERSEDIA,
    muatData,
    tambah,
    ubah,
    hapus,
    ubahStatusAktif,
  };
}