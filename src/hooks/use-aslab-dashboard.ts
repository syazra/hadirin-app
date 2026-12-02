import {
  AppState,
} from 'react-native';
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
} from '@react-native-firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '@/hooks/use-auth';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import { listenSemuaKelas } from '@/services/kelas-service';
import { listenPesertaKelas } from '@/services/peserta-service';
import {
  filterAktivitasSesiDashboardMenurutPeriode,
  hitungRingkasanLaboratoriumDashboard,
  hitungRingkasanPraktikanDashboard,
  klasifikasikanAktivitasSesiDashboard,
  ringkasKegiatanPerLaboratoriumDashboard,
  type AktivitasSesiDashboard,
  type KegiatanLaboratoriumDashboard,
  type RingkasanLaboratoriumDashboard,
  type RingkasanPraktikanDashboard,
} from '@/services/aslab-dashboard-service';
import { dapatkanRentangPeriodeWib } from '@/utils/periode-waktu';
import type {
  FilterPeriodeDashboard,
  Keanggotaan,
  Kelas,
  Laboratorium,
  Sesi,
  StatusSesi,
} from '@/types';

type StatusSumber = 'idle' | 'loading' | 'ready' | 'error';

interface StateDaftar<T> {
  key: string;
  data: T[];
  status: StatusSumber;
  error: string | null;
}

interface StateDinamis<T> {
  key: string;
  data: Record<string, T[]>;
  loadingIds: string[];
  errors: Record<string, string>;
}

interface StatusPublik {
  loading: boolean;
  error: string | null;
  errorPerKelas: Record<string, string>;
}

interface RetryState {
  laboratorium: number;
  kelas: number;
  keanggotaan: number;
  sesi: number;
}

const RETRY_AWAL: RetryState = {
  laboratorium: 0,
  kelas: 0,
  keanggotaan: 0,
  sesi: 0,
};

const PESAN_FIREBASE_TIDAK_TERSEDIA = 'Firebase hanya tersedia di Android.';
function buatStateDaftar<T>(key: string, status: StatusSumber): StateDaftar<T> {
  return { key, data: [], status, error: null };
}

function buatStateDinamis<T>(key: string, ids: string[]): StateDinamis<T> {
  return {
    key,
    data: {},
    loadingIds: [...ids],
    errors: {},
  };
}

function pesanErrorSumber(error: unknown, label: string): string {
  const rawKode =
    error !== null && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const kode = rawKode.replace(/^firestore\//, '');

  switch (kode) {
    case 'permission-denied':
      return `Anda tidak memiliki izin untuk melihat ${label}.`;
    case 'unauthenticated':
      return 'Sesi login berakhir. Silakan masuk kembali.';
    case 'unavailable':
    case 'network-request-failed':
      return 'Koneksi terputus. Periksa jaringan Anda lalu coba lagi.';
    case 'deadline-exceeded':
      return 'Permintaan melebihi batas waktu. Silakan coba lagi.';
    default:
      return `Gagal memuat ${label}.`;
  }
}

function keDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    const result = (value as { toDate: () => Date }).toDate();
    return result instanceof Date && Number.isFinite(result.getTime())
      ? result
      : null;
  }
  return null;
}

function statusSesi(value: unknown): StatusSesi {
  return value === 'DIBUKA' || value === 'DITUTUP' || value === 'BELUM_DIBUKA'
    ? value
    : 'BELUM_DIBUKA';
}

function petakanLaboratorium(snapshot: {
  docs: { id: string; data: () => Record<string, unknown> }[];
}): Laboratorium[] {
  return snapshot.docs.map((item) => {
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
}

function petakanSesi(
  idSesi: string,
  raw: Record<string, unknown>,
  kelas: Kelas,
): Sesi | null {
  const waktuMulai = keDate(raw.waktuMulai);
  if (!waktuMulai) return null;

  const labId =
    typeof raw.labId === 'string' && raw.labId.trim()
      ? raw.labId.trim()
      : kelas.labId ?? null;
  const lokasiSesi = typeof raw.lokasi === 'string' ? raw.lokasi.trim() : '';

  return {
    idSesi,
    kelasId: kelas.idKelas,
    namaPraktikum: kelas.namaPraktikum,
    judul: typeof raw.judul === 'string' ? raw.judul : '',
    labId,
    lokasi: lokasiSesi || '',
    waktuMulai,
    waktuSelesai: keDate(raw.waktuSelesai),
    statusSesi: statusSesi(raw.statusSesi),
    diarsipkan: raw.diarsipkan === true,
  };
}

function keyIdentitas(uid: string | undefined, peran: string | null): string {
  return uid && peran ? `${uid}:${peran}` : '';
}

function keyRentang(mulaiMs: number, selesaiMs: number): string {
  return `${mulaiMs}:${selesaiMs}`;
}

function gabungkanError(errors: Record<string, string>, label: string): string | null {
  const jumlah = Object.keys(errors).length;
  if (jumlah === 0) return null;
  return jumlah === 1
    ? Object.values(errors)[0]
    : `Gagal memuat ${label} pada ${jumlah} kelas.`;
}

function statusDinamis<T>(
  state: StateDinamis<T>,
  key: string,
  ids: readonly string[],
  dependencyStatus: StatusSumber,
  dependencyError: string | null,
  label: string,
): StatusPublik {
  if (dependencyStatus === 'loading') {
    return { loading: true, error: null, errorPerKelas: {} };
  }
  if (dependencyStatus === 'idle') {
    return { loading: false, error: null, errorPerKelas: {} };
  }
  if (dependencyStatus === 'error') {
    return { loading: false, error: dependencyError, errorPerKelas: {} };
  }
  if (state.key !== key) {
    return { loading: ids.length > 0, error: null, errorPerKelas: {} };
  }
  return {
    loading: state.loadingIds.length > 0,
    error: gabungkanError(state.errors, label),
    errorPerKelas: state.errors,
  };
}

export interface UseAslabDashboardResult {
  periode: FilterPeriodeDashboard;
  ubahPeriode: (periode: FilterPeriodeDashboard) => void;
  ringkasanLaboratorium: RingkasanLaboratoriumDashboard | null;
  ringkasanPraktikan: RingkasanPraktikanDashboard | null;
  kegiatanLaboratorium: KegiatanLaboratoriumDashboard[];
  aktivitasSaatIni: AktivitasSesiDashboard[];
  aktivitasAkanDatang: AktivitasSesiDashboard[];
  riwayatAktivitas: AktivitasSesiDashboard[];
  status: {
    otorisasiError: string | null;
    laboratorium: StatusPublik;
    kelas: { loading: boolean; error: string | null };
    keanggotaan: StatusPublik;
    sesi: StatusPublik;
    aktivitas: { loading: boolean; error: string | null };
  };
  cobaLagi: () => void;
  cobaLagiLaboratorium: () => void;
  cobaLagiKelas: () => void;
  cobaLagiKeanggotaan: () => void;
  cobaLagiSesi: () => void;
}

export function useAslabDashboard(
  periodeAwal: FilterPeriodeDashboard = 'HARI',
): UseAslabDashboardResult {
  const { pengguna, loading: authLoading, peran, profilBelumLengkap } = useAuth();
  const uid = pengguna?.uid;
  const identitas = keyIdentitas(uid, peran);
  const diizinkan =
    !authLoading && !profilBelumLengkap && Boolean(uid) && peran === 'ASLAB';
  const identitasAktif = diizinkan ? identitas : '';

  const [periode, setPeriode] = useState<FilterPeriodeDashboard>(periodeAwal);
  const [sekarang, setSekarang] = useState(() => new Date());
  const [aplikasiAktif, setAplikasiAktif] = useState(
    AppState.currentState !== 'background',
  );
  const [retry, setRetry] = useState(RETRY_AWAL);

  const [stateLaboratorium, setStateLaboratorium] = useState<StateDaftar<Laboratorium>>(
    () => buatStateDaftar('', 'idle'),
  );
  const [stateKelas, setStateKelas] = useState<StateDaftar<Kelas>>(
    () => buatStateDaftar('', 'idle'),
  );
  const [stateKeanggotaan, setStateKeanggotaan] = useState<StateDinamis<Keanggotaan>>(
    () => buatStateDinamis('', []),
  );
  const [stateSesi, setStateSesi] = useState<StateDinamis<Sesi>>(
    () => buatStateDinamis('', []),
  );

  const generationLaboratorium = useRef(0);
  const generationKelas = useRef(0);
  const generationKeanggotaan = useRef(0);
  const generationSesi = useRef(0);
  const kelasTerbaru = useRef<Kelas[]>([]);

  const rentangPeriode = useMemo(
    () => dapatkanRentangPeriodeWib(periode, sekarang),
    [periode, sekarang],
  );
  const rentangKey = keyRentang(rentangPeriode.mulaiMs, rentangPeriode.selesaiMs);
  const keyLaboratorium = `${identitasAktif}|${retry.laboratorium}`;
  const keyKelas = `${identitasAktif}|${retry.kelas}`;
  const stateLaboratoriumCocok =
    stateLaboratorium.key === keyLaboratorium ? stateLaboratorium : null;
  const stateKelasCocok = stateKelas.key === keyKelas ? stateKelas : null;
  const daftarKelas = useMemo(
    () => stateKelasCocok?.data ?? [],
    [stateKelasCocok],
  );
  const kelasKey = daftarKelas.map((kelas) => kelas.idKelas).sort().join(',');
  const daftarIdKelas = useMemo(
    () => (kelasKey ? kelasKey.split(',') : []),
    [kelasKey],
  );
  const keyKeanggotaan = `${identitasAktif}|${kelasKey}|${retry.keanggotaan}`;
  const keySesi = `${identitasAktif}|${kelasKey}|${rentangKey}|${retry.sesi}`;
  const mulaiPeriodeMs = rentangPeriode.mulaiMs;
  const selesaiPeriodeMs = rentangPeriode.selesaiMs;
  const stateKeanggotaanCocok =
    stateKeanggotaan.key === keyKeanggotaan ? stateKeanggotaan : null;
  const stateSesiCocok = stateSesi.key === keySesi ? stateSesi : null;
  kelasTerbaru.current = daftarKelas;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const aktif = nextState === 'active';
      setAplikasiAktif(aktif);
      if (aktif) setSekarang(new Date());
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const generation = ++generationLaboratorium.current;
    let aktif = true;
    const isCurrent = () => aktif && generationLaboratorium.current === generation;

    if (!identitasAktif || !isFirebaseAvailable) return () => { aktif = false; };

    let unsubscribe = () => {};
    try {
      const { db } = getFirebaseServices();
      const q = query(collection(db, 'laboratorium'), orderBy('kodeLab'));
      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          if (!isCurrent()) return;
          setStateLaboratorium({
            key: keyLaboratorium,
            data: petakanLaboratorium(snapshot),
            status: 'ready',
            error: null,
          });
        },
        (error) => {
          if (!isCurrent()) return;
          setStateLaboratorium((previous) => ({
            key: keyLaboratorium,
            data: previous.key === keyLaboratorium ? previous.data : [],
            status: 'error',
            error: pesanErrorSumber(error, 'daftar laboratorium'),
          }));
        },
      );
    } catch (error) {
      setStateLaboratorium({
        key: keyLaboratorium,
        data: [],
        status: 'error',
        error: pesanErrorSumber(error, 'daftar laboratorium'),
      });
    }

    return () => {
      aktif = false;
      unsubscribe();
    };
  }, [identitasAktif, keyLaboratorium]);

  useEffect(() => {
    const generation = ++generationKelas.current;
    let aktif = true;
    const isCurrent = () => aktif && generationKelas.current === generation;

    if (!identitasAktif || !isFirebaseAvailable) return () => { aktif = false; };

    const unsubscribe = listenSemuaKelas(
      (data) => {
        if (!isCurrent()) return;
        setStateKelas({ key: keyKelas, data, status: 'ready', error: null });
      },
      (error) => {
        if (!isCurrent()) return;
        setStateKelas((previous) => ({
          key: keyKelas,
          data: previous.key === keyKelas ? previous.data : [],
          status: 'error',
          error: pesanErrorSumber(error, 'daftar kelas'),
        }));
      },
      false,
    );

    return () => {
      aktif = false;
      unsubscribe();
    };
  }, [identitasAktif, keyKelas]);

  useEffect(() => {
    const generation = ++generationKeanggotaan.current;
    let aktif = true;
    const isCurrent = () => aktif && generationKeanggotaan.current === generation;

    if (
      !identitasAktif ||
      !isFirebaseAvailable ||
      stateKelasCocok?.status !== 'ready'
    ) {
      return () => { aktif = false; };
    }

    const ids = daftarIdKelas;
    if (ids.length === 0) return () => { aktif = false; };

    const unsubscribers = ids.map((idKelas) =>
      listenPesertaKelas(
        idKelas,
        (data) => {
          if (!isCurrent()) return;
          setStateKeanggotaan((previous) => {
            const current = previous.key === keyKeanggotaan
              ? previous
              : buatStateDinamis<Keanggotaan>(keyKeanggotaan, ids);
            const errors = { ...current.errors };
            delete errors[idKelas];
            return {
              ...current,
              data: { ...current.data, [idKelas]: data },
              loadingIds: current.loadingIds.filter((id) => id !== idKelas),
              errors,
            };
          });
        },
        (error) => {
          if (!isCurrent()) return;
          setStateKeanggotaan((previous) => {
            const current = previous.key === keyKeanggotaan
              ? previous
              : buatStateDinamis<Keanggotaan>(keyKeanggotaan, ids);
            return {
              ...current,
              loadingIds: current.loadingIds.filter((id) => id !== idKelas),
              errors: {
                ...current.errors,
                [idKelas]: pesanErrorSumber(error, 'daftar praktikan'),
              },
            };
          });
        },
      ),
    );

    return () => {
      aktif = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    identitasAktif,
    stateKelasCocok?.status,
    keyKeanggotaan,
    daftarIdKelas,
  ]);

  useEffect(() => {
    const generation = ++generationSesi.current;
    let aktif = true;
    const isCurrent = () => aktif && generationSesi.current === generation;

    if (
      !identitasAktif ||
      !isFirebaseAvailable ||
      stateKelasCocok?.status !== 'ready'
    ) {
      return () => { aktif = false; };
    }

    const ids = daftarIdKelas;
    if (ids.length === 0) return () => { aktif = false; };

    let db: ReturnType<typeof getFirebaseServices>['db'];
    try {
      db = getFirebaseServices().db;
    } catch (error) {
      void Promise.resolve().then(() => {
        if (!isCurrent()) return;
        setStateSesi({
          key: keySesi,
          data: {},
          loadingIds: [],
          errors: Object.fromEntries(
            ids.map((id) => [id, pesanErrorSumber(error, 'jadwal sesi')]),
          ),
        });
      });
      return () => { aktif = false; };
    }

    const unsubscribers = ids.map((idKelas) => {
      const q = query(
        collection(db, 'sesi'),
        where('kelasId', '==', idKelas),
        where('diarsipkan', '==', false),
        where('waktuMulai', '>=', Timestamp.fromDate(new Date(mulaiPeriodeMs))),
        where('waktuMulai', '<=', Timestamp.fromDate(new Date(selesaiPeriodeMs))),
        orderBy('waktuMulai', 'asc'),
      );

      return onSnapshot(
        q,
        (snapshot) => {
          if (!isCurrent()) return;
          const kelas = kelasTerbaru.current.find((item) => item.idKelas === idKelas);
          if (!kelas) return;
          const data = snapshot.docs
            .map((docSnapshot) =>
              petakanSesi(
                docSnapshot.id,
                docSnapshot.data(),
                kelas,
              ),
            )
            .filter((item): item is Sesi => item !== null);
          setStateSesi((previous) => {
            const current = previous.key === keySesi
              ? previous
              : buatStateDinamis<Sesi>(keySesi, ids);
            const errors = { ...current.errors };
            delete errors[idKelas];
            return {
              ...current,
              data: { ...current.data, [idKelas]: data },
              loadingIds: current.loadingIds.filter((id) => id !== idKelas),
              errors,
            };
          });
        },
        (error) => {
          if (!isCurrent()) return;
          setStateSesi((previous) => {
            const current = previous.key === keySesi
              ? previous
              : buatStateDinamis<Sesi>(keySesi, ids);
            return {
              ...current,
              loadingIds: current.loadingIds.filter((id) => id !== idKelas),
              errors: {
                ...current.errors,
                [idKelas]: pesanErrorSumber(error, 'jadwal sesi'),
              },
            };
          });
        },
      );
    });

    return () => {
      aktif = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    identitasAktif,
    stateKelasCocok?.status,
    keySesi,
    daftarIdKelas,
    mulaiPeriodeMs,
    selesaiPeriodeMs,
  ]);

  const cobaLagiLaboratorium = useCallback(() => {
    setRetry((prev) => ({ ...prev, laboratorium: prev.laboratorium + 1 }));
  }, []);
  const cobaLagiKelas = useCallback(() => {
    setRetry((prev) => ({ ...prev, kelas: prev.kelas + 1 }));
  }, []);
  const cobaLagiKeanggotaan = useCallback(() => {
    setRetry((prev) => ({ ...prev, keanggotaan: prev.keanggotaan + 1 }));
  }, []);
  const cobaLagiSesi = useCallback(() => {
    setRetry((prev) => ({ ...prev, sesi: prev.sesi + 1 }));
  }, []);
  const cobaLagi = useCallback(() => {
    setRetry((prev) => ({
      laboratorium: prev.laboratorium + 1,
      kelas: prev.kelas + 1,
      keanggotaan: prev.keanggotaan + 1,
      sesi: prev.sesi + 1,
    }));
  }, []);

  const daftarLaboratorium = useMemo(
    () => stateLaboratoriumCocok?.data ?? [],
    [stateLaboratoriumCocok],
  );
  const waktuDasarAktivitas = useMemo(() => {
    if (!identitasAktif || !daftarKelas.length) return [];
    const laboratoriumById = new Map(
      daftarLaboratorium.map((laboratorium) => [laboratorium.idLab, laboratorium]),
    );
    const daftarSesi = Object.values(stateSesiCocok?.data ?? {}).flat().map((sesi) => ({
      ...sesi,
      lokasi:
        sesi.lokasi?.trim() ||
        (sesi.labId ? laboratoriumById.get(sesi.labId)?.lokasiGedung : undefined) ||
        'Lokasi belum ditentukan',
    }));
    return klasifikasikanAktivitasSesiDashboard(daftarSesi, daftarKelas, sekarang);
  }, [
    identitasAktif,
    daftarKelas,
    daftarLaboratorium,
    stateSesiCocok?.data,
    sekarang,
  ]);

  useEffect(() => {
    if (!identitasAktif || !aplikasiAktif) return;

    const nowMs = sekarang.getTime();
    const batasWaktu: number[] = [selesaiPeriodeMs + 1];
    for (const sesi of waktuDasarAktivitas) {
      if (sesi.statusSesi === 'DITUTUP') continue;
      const mulaiMs = sesi.waktuMulai.getTime();
      const selesaiMs = sesi.waktuSelesaiEfektif.getTime();
      if (mulaiMs > nowMs) batasWaktu.push(mulaiMs);
      if (selesaiMs > nowMs) batasWaktu.push(selesaiMs);
    }

    const batasBerikutnya = Math.min(
      ...batasWaktu.filter((value) => Number.isFinite(value) && value > nowMs),
    );
    const delay = Math.min(
      Math.max(1, batasBerikutnya - nowMs + 5),
      2_147_000_000,
    );
    const timer = setTimeout(() => setSekarang(new Date()), delay);
    return () => clearTimeout(timer);
  }, [
    identitasAktif,
    aplikasiAktif,
    sekarang,
    selesaiPeriodeMs,
    waktuDasarAktivitas,
  ]);

  const daftarAnggota = Object.values(stateKeanggotaanCocok?.data ?? {}).flat();
  const errorOtorisasi =
    !authLoading && !diizinkan
      ? 'Dashboard ini hanya dapat diakses oleh Aslab.'
      : null;
  const errorFirebase =
    identitasAktif && !isFirebaseAvailable
      ? PESAN_FIREBASE_TIDAK_TERSEDIA
      : null;
  const laboratoriumStatus: StatusPublik = {
    loading:
      authLoading ||
      (diizinkan &&
        isFirebaseAvailable &&
        (!stateLaboratoriumCocok ||
          stateLaboratoriumCocok.status === 'loading' ||
          stateLaboratoriumCocok.status === 'idle')),
    error: stateLaboratoriumCocok?.error ?? errorOtorisasi ?? errorFirebase,
    errorPerKelas: {},
  };
  const kelasStatus = {
    loading:
      authLoading ||
      (diizinkan &&
        isFirebaseAvailable &&
        (!stateKelasCocok ||
          stateKelasCocok.status === 'loading' ||
          stateKelasCocok.status === 'idle')),
    error: stateKelasCocok?.error ?? errorOtorisasi ?? errorFirebase,
  };
  const keanggotaanStatusDinamis = statusDinamis(
    stateKeanggotaanCocok ?? buatStateDinamis(keyKeanggotaan, daftarIdKelas),
    keyKeanggotaan,
    daftarIdKelas,
    stateKelasCocok?.status ?? (authLoading || identitasAktif ? 'loading' : 'idle'),
    stateKelasCocok?.error ?? null,
    'data praktikan',
  );
  const sesiStatusDinamis = statusDinamis(
    stateSesiCocok ?? buatStateDinamis(keySesi, daftarIdKelas),
    keySesi,
    daftarIdKelas,
    stateKelasCocok?.status ?? (authLoading || identitasAktif ? 'loading' : 'idle'),
    stateKelasCocok?.error ?? null,
    'jadwal sesi',
  );
  const keanggotaanStatus = errorOtorisasi || errorFirebase
    ? { loading: false, error: errorOtorisasi ?? errorFirebase, errorPerKelas: {} }
    : keanggotaanStatusDinamis;
  const sesiStatus = errorOtorisasi || errorFirebase
    ? { loading: false, error: errorOtorisasi ?? errorFirebase, errorPerKelas: {} }
    : sesiStatusDinamis;

  const praktikanDataSiap =
    stateLaboratoriumCocok?.status === 'ready' &&
    stateKelasCocok?.status === 'ready' &&
    !keanggotaanStatus.loading &&
    !keanggotaanStatus.error;
  const ringkasanLaboratorium =
    stateLaboratoriumCocok?.status === 'ready'
      ? hitungRingkasanLaboratoriumDashboard(daftarLaboratorium)
      : null;
  const ringkasanPraktikan = praktikanDataSiap
    ? hitungRingkasanPraktikanDashboard(daftarLaboratorium, daftarKelas, daftarAnggota)
    : null;

  const daftarAktivitas = filterAktivitasSesiDashboardMenurutPeriode(
    waktuDasarAktivitas,
    periode,
    sekarang,
  );
  const kegiatanLaboratorium = ringkasKegiatanPerLaboratoriumDashboard(
    daftarLaboratorium,
    daftarAktivitas,
  );
  const aktivitasLoading = kelasStatus.loading || sesiStatus.loading;
  const aktivitasError = [kelasStatus.error, sesiStatus.error]
    .filter((error): error is string => Boolean(error))
    .join(' ');

  return {
    periode,
    ubahPeriode: setPeriode,
    ringkasanLaboratorium,
    ringkasanPraktikan,
    kegiatanLaboratorium,
    aktivitasSaatIni: daftarAktivitas.filter((item) => item.kategoriWaktu === 'SAAT_INI'),
    aktivitasAkanDatang: daftarAktivitas.filter((item) => item.kategoriWaktu === 'AKAN_DATANG'),
    riwayatAktivitas: daftarAktivitas.filter((item) => item.kategoriWaktu === 'RIWAYAT'),
    status: {
      otorisasiError:
        errorOtorisasi,
      laboratorium: laboratoriumStatus,
      kelas: kelasStatus,
      keanggotaan: keanggotaanStatus,
      sesi: sesiStatus,
      aktivitas: { loading: aktivitasLoading, error: aktivitasError || null },
    },
    cobaLagi,
    cobaLagiLaboratorium,
    cobaLagiKelas,
    cobaLagiKeanggotaan,
    cobaLagiSesi,
  };
}
