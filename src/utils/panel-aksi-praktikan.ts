import type { StatusIzin, StatusSesi } from '@/types';

export type EvaluasiPanelAksiInput = {
  statusSesi: StatusSesi;
  statusIzin?: StatusIzin | null;
  izinLoading?: boolean;
  izinError?: string | null;
  sudahPresensi?: boolean;
  waktuPresensi?: string;
};

export type HasilEvaluasiPanelAksi = {
  izinAktif: boolean;
  presensiNonaktif: boolean;
  bolehAjukanIzin: boolean;
  judulTombol: string;
  pesanPresensi: string;
};

export function evaluasiPanelAksiPraktikan({
  statusSesi,
  statusIzin = null,
  izinLoading = false,
  izinError = null,
  sudahPresensi = false,
  waktuPresensi,
}: EvaluasiPanelAksiInput): HasilEvaluasiPanelAksi {
  const sesiDibuka = statusSesi === 'DIBUKA';
  const izinAktif =
    statusIzin === 'MENUNGGU' || statusIzin === 'DISETUJUI';
  const adaErrorIzin = Boolean(izinError);

  const presensiNonaktif =
    !sesiDibuka || sudahPresensi || izinAktif || izinLoading || adaErrorIzin;

  let judulTombol = 'Scan QR';
  let pesanPresensi = '';

  if (sudahPresensi) {
    judulTombol = 'Sudah Presensi';
    pesanPresensi = waktuPresensi
      ? `Tercatat pada ${waktuPresensi}`
      : 'Kehadiranmu sudah tercatat.';
  } else if (izinAktif) {
    judulTombol = 'Presensi Tidak Tersedia';
    pesanPresensi =
      statusIzin === 'MENUNGGU'
        ? 'Pengajuan izin sedang menunggu pemeriksaan.'
        : 'Pengajuan izin telah disetujui.';
  } else if (izinLoading) {
    pesanPresensi = 'Memeriksa status izin...';
  } else if (adaErrorIzin) {
    pesanPresensi = 'Status izin belum berhasil dimuat.';
  } else if (statusSesi === 'BELUM_DIBUKA') {
    pesanPresensi = 'Scan QR aktif setelah sesi dibuka.';
  } else if (statusSesi === 'DITUTUP') {
    pesanPresensi = 'Sesi telah berakhir.';
  } else if (statusIzin === 'DITOLAK') {
    pesanPresensi = 'Izin ditolak · silakan lakukan scan QR.';
  }

  const bolehAjukanIzin =
    statusSesi !== 'DITUTUP' &&
    !sudahPresensi &&
    !statusIzin &&
    !izinLoading &&
    !adaErrorIzin;

  return {
    izinAktif,
    presensiNonaktif,
    bolehAjukanIzin,
    judulTombol,
    pesanPresensi,
  };
}
