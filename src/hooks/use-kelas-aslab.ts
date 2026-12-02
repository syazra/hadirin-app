import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import { listenSemuaKelas } from '@/services/kelas-service';
import { listenPesertaKelas } from '@/services/peserta-service';
import type { Kelas, Pengguna } from '@/types';
import {
  collection,
  onSnapshot,
  query,
  where,
} from '@react-native-firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';

function formatPesanError(error: Error): string {
  const rawKode =
    'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  const kode = rawKode.replace(/^firestore\//, '');

  switch (kode) {
    case 'permission-denied':
      return 'Anda tidak memiliki izin untuk melihat daftar kelas.';
    case 'unauthenticated':
      return 'Sesi login berakhir. Silakan masuk kembali.';
    case 'unavailable':
    case 'network-request-failed':
      return 'Koneksi terputus. Periksa jaringan Anda lalu coba lagi.';
    case 'deadline-exceeded':
      return 'Permintaan melebihi batas waktu. Silakan coba lagi.';
    default:
      return error.message || 'Gagal memuat daftar kelas.';
  }
}

export function useKelasAslab(opsi?: {
  enabled?: boolean;
  sertakanArsip?: boolean;
  hitungPeserta?: boolean;
}) {
  const enabled = opsi?.enabled ?? true;
  const sertakanArsip = opsi?.sertakanArsip ?? true;
  const hitungPeserta = opsi?.hitungPeserta ?? true;

  const [daftarKelas, setDaftarKelas] = useState<Kelas[]>([]);
  const [daftarAsisten, setDaftarAsisten] = useState<Pengguna[]>([]);
  const [pesertaPerKelas, setPesertaPerKelas] = useState<Record<string, number>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const cobaLagi = useCallback(() => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    setPesertaPerKelas({});
    setRetryKey((prev) => prev + 1);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    let aktif = true;

    const unsubscribe = listenSemuaKelas(
      (data) => {
        if (!aktif) return;
        setDaftarKelas(data);
        setLoading(false);
        setError(null);
      },
      (err) => {
        if (!aktif) return;
        setDaftarKelas([]);
        setLoading(false);
        setError(formatPesanError(err));
      },
      sertakanArsip,
    );

    return () => {
      aktif = false;
      unsubscribe();
    };
  }, [enabled, retryKey, sertakanArsip]);

  useEffect(() => {
    if (!enabled || !isFirebaseAvailable) return;

    let aktif = true;
    const { db } = getFirebaseServices();
    const q = query(
      collection(db, 'pengguna'),
      where('peran', '==', 'ASISTEN'),
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!aktif) return;
        const list: Pengguna[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            uid: docSnap.id,
            nama: String(d.nama ?? ''),
            nim: String(d.nim ?? ''),
            email: String(d.email ?? ''),
            peran: 'ASISTEN',
            kodePeserta: String(d.kodePeserta ?? ''),
            dibuatPada: null,
          };
        });
        list.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
        setDaftarAsisten(list);
      },
      () => {
        // Jangan gagalkan daftar kelas jika daftar asisten gagal dimuat
      },
    );

    return () => {
      aktif = false;
      unsubscribe();
    };
  }, [enabled, retryKey]);

  const kunciKelas = useMemo(
    () => (enabled ? daftarKelas.map((k) => k.idKelas).join(',') : ''),
    [enabled, daftarKelas],
  );

  useEffect(() => {
    if (!enabled || !hitungPeserta || !kunciKelas) return;

    let aktif = true;
    const daftarId = kunciKelas.split(',');

    const unsubscribers = daftarId.map((idKelas) =>
      listenPesertaKelas(
        idKelas,
        (peserta) => {
          if (!aktif) return;
          const jumlahAktif = peserta.filter(
            (p) => p.status === 'AKTIF',
          ).length;

          setPesertaPerKelas((prev) => ({
            ...prev,
            [idKelas]: jumlahAktif,
          }));
        },
        () => {},
      ),
    );

    return () => {
      aktif = false;
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [enabled, hitungPeserta, kunciKelas]);

  const jumlahPesertaPerKelas = useMemo(
    () => (enabled && hitungPeserta && kunciKelas ? pesertaPerKelas : {}),
    [enabled, hitungPeserta, kunciKelas, pesertaPerKelas],
  );

  if (!enabled) {
    return {
      kelas: [],
      daftarAsisten: [],
      jumlahPesertaPerKelas: {},
      loading: false,
      error: null,
      cobaLagi,
    };
  }

  return {
    kelas: daftarKelas,
    daftarAsisten,
    jumlahPesertaPerKelas,
    loading,
    error,
    cobaLagi,
  };
}
