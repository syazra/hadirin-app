import type {
  FilterPeriodeDashboard,
  RingkasanKeuangan,
  TagihanDenda,
} from '@/types';

export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const NAMA_BULAN_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export interface RentangPeriodeWib {
  mulaiMs: number;
  selesaiMs: number;
  label: string;
}

function formatTanggalWibDariShiftedUtc(shiftedDate: Date): string {
  const hari = shiftedDate.getUTCDate();
  const bulan = NAMA_BULAN_ID[shiftedDate.getUTCMonth()] ?? '';
  const tahun = shiftedDate.getUTCFullYear();
  return `${hari} ${bulan} ${tahun}`;
}

/**
 * Menghitung batas awal dan akhir periode (`HARI`, `MINGGU`, `BULAN`) secara
 * eksplisit dalam zona waktu WIB (`Asia/Jakarta`, UTC+7) terlepas dari
 * timezone lokal perangkat.
 */
export function dapatkanRentangPeriodeWib(
  periode: FilterPeriodeDashboard,
  referensi: Date = new Date(),
): RentangPeriodeWib {
  const shifted = new Date(referensi.getTime() + WIB_OFFSET_MS);
  const tahun = shifted.getUTCFullYear();
  const bulan = shifted.getUTCMonth();
  const tanggal = shifted.getUTCDate();

  if (periode === 'HARI') {
    const mulaiMs = Date.UTC(tahun, bulan, tanggal, 0, 0, 0, 0) - WIB_OFFSET_MS;
    const selesaiMs =
      Date.UTC(tahun, bulan, tanggal, 23, 59, 59, 999) - WIB_OFFSET_MS;
    return {
      mulaiMs,
      selesaiMs,
      label: `${formatTanggalWibDariShiftedUtc(shifted)} WIB`,
    };
  }

  if (periode === 'MINGGU') {
    const hariDalamMinggu = shifted.getUTCDay();
    const selisihKeSenin = hariDalamMinggu === 0 ? 6 : hariDalamMinggu - 1;
    const seninShifted = new Date(
      Date.UTC(tahun, bulan, tanggal - selisihKeSenin, 0, 0, 0, 0),
    );
    const mingguShifted = new Date(
      Date.UTC(tahun, bulan, tanggal - selisihKeSenin + 6, 23, 59, 59, 999),
    );

    return {
      mulaiMs: seninShifted.getTime() - WIB_OFFSET_MS,
      selesaiMs: mingguShifted.getTime() - WIB_OFFSET_MS,
      label: `${formatTanggalWibDariShiftedUtc(seninShifted)} – ${formatTanggalWibDariShiftedUtc(mingguShifted)} WIB`,
    };
  }

  const mulaiMs = Date.UTC(tahun, bulan, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const selesaiMs =
    Date.UTC(tahun, bulan + 1, 0, 23, 59, 59, 999) - WIB_OFFSET_MS;
  const namaBulan = NAMA_BULAN_ID[bulan] ?? '';
  return {
    mulaiMs,
    selesaiMs,
    label: `${namaBulan} ${tahun} (WIB)`,
  };
}

function toValidMs(tanggal: Date | null | undefined): number | null {
  if (
    !tanggal ||
    typeof (tanggal as Date).getTime !== 'function'
  ) {
    return null;
  }
  const ms = tanggal.getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function termasukDalamPeriodeWib(
  tanggal: Date | null | undefined,
  periode: FilterPeriodeDashboard,
  referensi: Date = new Date(),
): boolean {
  const ms = toValidMs(tanggal);
  if (ms === null) return false;
  const { mulaiMs, selesaiMs } = dapatkanRentangPeriodeWib(periode, referensi);
  return ms >= mulaiMs && ms <= selesaiMs;
}

export function formatRupiah(nominal: number): string {
  const safe = Math.max(0, Math.trunc(Number.isFinite(nominal) ? nominal : 0));
  return `Rp ${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function formatTanggalJamWib(tanggal: Date | null | undefined): string {
  const ms = toValidMs(tanggal);
  if (ms === null) {
    return '-';
  }
  const shifted = new Date(ms + WIB_OFFSET_MS);
  const tgl = shifted.getUTCDate();
  const bln = NAMA_BULAN_ID[shifted.getUTCMonth()] ?? '';
  const thn = shifted.getUTCFullYear();
  const jam = String(shifted.getUTCHours()).padStart(2, '0');
  const mnt = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${tgl} ${bln} ${thn}, ${jam}.${mnt} WIB`;
}

/**
 * Menghitung ringkasan keuangan dari daftar tagihan unik (`tagihanDenda`)
 * tanpa double counting:
 * `totalLunas + totalPending + totalBelumDibayar + totalGagal === totalTertagih`.
 */
export function hitungRingkasanKeuangan(
  tagihanList: readonly TagihanDenda[],
): RingkasanKeuangan {
  let totalTertagih = 0;
  let totalLunas = 0;
  let totalPending = 0;
  let totalBelumDibayar = 0;
  let totalGagal = 0;

  let jumlahTertagih = 0;
  let jumlahLunas = 0;
  let jumlahPending = 0;
  let jumlahBelumDibayar = 0;
  let jumlahGagal = 0;

  for (const item of tagihanList) {
    const nominal =
      typeof item.nominal === 'number' && Number.isFinite(item.nominal) && item.nominal > 0
        ? Math.trunc(item.nominal)
        : 0;

    totalTertagih += nominal;
    jumlahTertagih += 1;

    switch (item.statusPembayaran) {
      case 'PAID':
        totalLunas += nominal;
        jumlahLunas += 1;
        break;
      case 'PENDING':
        totalPending += nominal;
        jumlahPending += 1;
        break;
      case 'FAILED':
        totalGagal += nominal;
        jumlahGagal += 1;
        break;
      case 'UNPAID':
      default:
        totalBelumDibayar += nominal;
        jumlahBelumDibayar += 1;
        break;
    }
  }

  return {
    totalTertagih,
    totalLunas,
    totalPending,
    totalBelumDibayar,
    totalGagal,
    jumlahTertagih,
    jumlahLunas,
    jumlahPending,
    jumlahBelumDibayar,
    jumlahGagal,
  };
}
