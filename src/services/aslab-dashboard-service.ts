import type {
  FilterPeriodeDashboard,
  Keanggotaan,
  Kelas,
  Laboratorium,
  TagihanDenda,
  Sesi,
} from '@/types';
import { termasukDalamPeriodeWib } from '@/utils/periode-waktu';

const DURASI_ESTIMASI_SESI_MS = 2 * 60 * 60 * 1000;

export type KategoriWaktuAktivitas = 'AKAN_DATANG' | 'SAAT_INI' | 'RIWAYAT';

export interface RingkasanLaboratoriumDashboard {
  jumlahTotal: number;
  jumlahAktif: number;
}

export interface RingkasanPraktikanDashboard {
  jumlahUnik: number;
  jumlahUnikPerLab: Record<string, number>;
}

export type AktivitasSesiDashboard = Sesi & {
  kategoriWaktu: KategoriWaktuAktivitas;
  waktuSelesaiEfektif: Date;
  waktuSelesaiEstimasi: boolean;
  sesiBelumDitutup: boolean;
};

export type StatusKegiatanLaboratoriumDashboard =
  | 'SEDANG BERLANGSUNG'
  | 'AKAN DATANG'
  | 'RIWAYAT'
  | 'TIDAK ADA KEGIATAN';

export interface KegiatanLaboratoriumDashboard {
  laboratorium: Laboratorium;
  status: StatusKegiatanLaboratoriumDashboard;
  aktivitas: AktivitasSesiDashboard | null;
}

export function ringkasKegiatanPerLaboratoriumDashboard(
  laboratorium: readonly Laboratorium[],
  aktivitas: readonly AktivitasSesiDashboard[],
): KegiatanLaboratoriumDashboard[] {
  const prioritas: Record<KategoriWaktuAktivitas, number> = {
    SAAT_INI: 0,
    AKAN_DATANG: 1,
    RIWAYAT: 2,
  };
  const status: Record<KategoriWaktuAktivitas, StatusKegiatanLaboratoriumDashboard> = {
    SAAT_INI: 'SEDANG BERLANGSUNG',
    AKAN_DATANG: 'AKAN DATANG',
    RIWAYAT: 'RIWAYAT',
  };

  return laboratorium.map((lab) => {
    const untukLab = aktivitas
      .filter((item) => item.labId === lab.idLab)
      .sort((a, b) => {
        const bedaPrioritas = prioritas[a.kategoriWaktu] - prioritas[b.kategoriWaktu];
        if (bedaPrioritas !== 0) return bedaPrioritas;
        return a.kategoriWaktu === 'RIWAYAT'
          ? b.waktuMulai.getTime() - a.waktuMulai.getTime()
          : a.waktuMulai.getTime() - b.waktuMulai.getTime();
      });
    const pilihan = untukLab[0] ?? null;

    return {
      laboratorium: lab,
      status: pilihan ? status[pilihan.kategoriWaktu] : 'TIDAK ADA KEGIATAN',
      aktivitas: pilihan,
    };
  });
}

/** Satu presensi hanya boleh menyumbang satu tagihan pada ringkasan dashboard. */
export function deduplikasiTagihanDashboard(
  tagihan: readonly TagihanDenda[],
): TagihanDenda[] {
  const unik = new Map<string, TagihanDenda>();
  for (const item of tagihan) {
    const key = item.presensiId.trim() || item.idTagihan.trim();
    if (key && !unik.has(key)) unik.set(key, item);
  }
  return Array.from(unik.values());
}

function dateKeMs(value: Date | null | undefined): number | null {
  if (!(value instanceof Date)) return null;
  const ms = value.getTime();
  return Number.isFinite(ms) ? ms : null;
}

function uidValid(uid: unknown): uid is string {
  return typeof uid === 'string' && uid.trim().length > 0;
}

export function hitungRingkasanLaboratoriumDashboard(
  laboratorium: readonly Laboratorium[],
): RingkasanLaboratoriumDashboard {
  return {
    jumlahTotal: laboratorium.length,
    jumlahAktif: laboratorium.filter((lab) => lab.aktif === true).length,
  };
}

export function hitungRingkasanPraktikanDashboard(
  laboratorium: readonly Laboratorium[],
  kelas: readonly Kelas[],
  keanggotaan: readonly Keanggotaan[],
): RingkasanPraktikanDashboard {
  const kelasOperasional = new Map(
    kelas
      .filter((item) => item.diarsipkan !== true)
      .map((item) => [item.idKelas, item]),
  );
  const uidPraktikan = new Set<string>();
  const uidPerLab = new Map<string, Set<string>>(
    laboratorium.map((lab) => [lab.idLab, new Set<string>()]),
  );

  for (const anggota of keanggotaan) {
    if (
      anggota.peran !== 'PRAKTIKAN' ||
      anggota.status !== 'AKTIF' ||
      !uidValid(anggota.uid)
    ) {
      continue;
    }

    const kelasAnggota = kelasOperasional.get(anggota.kelasId);
    if (!kelasAnggota) continue;

    const uid = anggota.uid.trim();
    uidPraktikan.add(uid);

    const labId = kelasAnggota.labId?.trim();
    if (!labId) continue;
    uidPerLab.get(labId)?.add(uid);
  }

  const jumlahUnikPerLab: Record<string, number> = {};
  for (const [labId, uidSet] of uidPerLab) {
    jumlahUnikPerLab[labId] = uidSet.size;
  }

  return {
    jumlahUnik: uidPraktikan.size,
    jumlahUnikPerLab,
  };
}

export function klasifikasikanAktivitasSesiDashboard(
  daftarSesi: readonly Sesi[],
  daftarKelas: readonly Kelas[],
  now: Date = new Date(),
): AktivitasSesiDashboard[] {
  const nowMs = dateKeMs(now);
  if (nowMs === null) return [];

  const kelasOperasional = new Set(
    daftarKelas
      .filter((kelas) => kelas.diarsipkan !== true)
      .map((kelas) => kelas.idKelas),
  );
  const sesiUnik = new Map<string, Sesi>();

  for (const sesi of daftarSesi) {
    const idSesi = typeof sesi.idSesi === 'string' ? sesi.idSesi.trim() : '';
    if (
      !idSesi ||
      sesi.diarsipkan ||
      !kelasOperasional.has(sesi.kelasId)
    ) {
      continue;
    }
    if (!sesiUnik.has(idSesi)) sesiUnik.set(idSesi, sesi);
  }

  const hasil: AktivitasSesiDashboard[] = [];
  for (const sesi of sesiUnik.values()) {
    const mulaiMs = dateKeMs(sesi.waktuMulai);
    if (mulaiMs === null) continue;

    const waktuSelesaiAktualMs = dateKeMs(sesi.waktuSelesai);
    const waktuSelesaiEstimasi = waktuSelesaiAktualMs === null;
    const selesaiMs = waktuSelesaiEstimasi
      ? mulaiMs + DURASI_ESTIMASI_SESI_MS
      : waktuSelesaiAktualMs;

    let kategoriWaktu: KategoriWaktuAktivitas;
    if (sesi.statusSesi === 'DITUTUP' || nowMs >= selesaiMs) {
      kategoriWaktu = 'RIWAYAT';
    } else if (nowMs < mulaiMs) {
      kategoriWaktu = 'AKAN_DATANG';
    } else {
      kategoriWaktu = 'SAAT_INI';
    }

    hasil.push({
      ...sesi,
      kategoriWaktu,
      waktuSelesaiEfektif: new Date(selesaiMs),
      waktuSelesaiEstimasi,
      sesiBelumDitutup:
        kategoriWaktu === 'RIWAYAT' &&
        sesi.statusSesi === 'DIBUKA' &&
        nowMs >= selesaiMs,
    });
  }

  return hasil.sort((a, b) => a.waktuMulai.getTime() - b.waktuMulai.getTime());
}

export function filterAktivitasSesiDashboardMenurutPeriode(
  aktivitas: readonly AktivitasSesiDashboard[],
  periode: FilterPeriodeDashboard,
  now: Date = new Date(),
): AktivitasSesiDashboard[] {
  return aktivitas.filter((item) =>
    termasukDalamPeriodeWib(item.waktuMulai, periode, now),
  );
}
