import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SesiWaktuPicker } from '@/components/asisten/sesi-waktu-picker';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { IconCheck, IconClock } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useLaboratorium } from '@/hooks/use-laboratorium';
import type { Kelas, Sesi } from '@/types';
import { hitungJamSelesaiOtomatis } from '@/utils/validasi-form';
import { validasiRentangOperasional } from '@/utils/validasi-sesi';

export type NilaiFormSesi =
  | {
      modeBuat: 'mingguan';
      judulAwalan: string;
      labId: string;
      tanggalMulai: Date;
      jumlahPertemuan: number;
      jamMulai: string;
      jamSelesai: string;
    }
  | {
      modeBuat: 'ubah';
      judul: string;
      labId: string;
      waktuMulai: Date;
      waktuSelesai: Date;
    };

export interface SesiFormSheetProps {
  visible: boolean;
  mode: 'tambah' | 'ubah';
  kelas?: Kelas | null;
  sesiAwal?: Sesi | null;
  sesiEksisting?: Sesi[];
  loading: boolean;
  errorPesan: string | null;
  onSubmit: (nilai: NilaiFormSesi) => void;
  onTutup: () => void;
}

const HARI_INDONESIA = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

const BULAN_PANJANG = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

function terapkanJamKeTanggal(dasar: Date, jamTeks?: string): Date | null {
  if (!jamTeks) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jamTeks.trim());
  if (!match) return null;
  const hasil = new Date(dasar);
  hasil.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return hasil;
}

function normalisasiHari(hariTeks?: string | null): string | null {
  if (!hariTeks) return null;
  const bersih = hariTeks.trim().toLowerCase();
  if (!bersih) return null;
  if (bersih.startsWith('sen')) return 'Senin';
  if (bersih.startsWith('sel')) return 'Selasa';
  if (bersih.startsWith('rab')) return 'Rabu';
  if (bersih.startsWith('kam')) return 'Kamis';
  if (bersih.startsWith('jum')) return 'Jumat';
  if (bersih.startsWith('sab')) return 'Sabtu';
  if (bersih.startsWith('min') || bersih.startsWith('ahad')) return 'Minggu';
  return null;
}

function awalHariLokal(tanggal: Date): Date {
  const hasil = new Date(tanggal);
  hasil.setHours(0, 0, 0, 0);
  return hasil;
}

function cariHariKelasTerdekat(tanggalAwal: Date, targetHari: string): Date {
  const targetIndex = HARI_INDONESIA.indexOf(
    targetHari as (typeof HARI_INDONESIA)[number],
  );
  const hasil = awalHariLokal(tanggalAwal);
  if (targetIndex < 0) return hasil;

  const selisihHari = (targetIndex - hasil.getDay() + 7) % 7;
  hasil.setDate(hasil.getDate() + selisihHari);
  return hasil;
}

function geserHari(tanggal: Date, deltaHari: number): Date {
  const hasil = awalHariLokal(tanggal);
  hasil.setDate(hasil.getDate() + deltaHari);
  return hasil;
}

function formatTanggalLengkap(tanggal: Date): string {
  const namaHari = HARI_INDONESIA[tanggal.getDay()];
  const hari = tanggal.getDate();
  const bulan = BULAN_PANJANG[tanggal.getMonth()];
  const tahun = tanggal.getFullYear();
  return `${namaHari}, ${hari} ${bulan} ${tahun}`;
}

function formatTanggalInputIso(tanggal: Date): string {
  const tahun = tanggal.getFullYear();
  const bulan = String(tanggal.getMonth() + 1).padStart(2, '0');
  const hari = String(tanggal.getDate()).padStart(2, '0');
  return `${tahun}-${bulan}-${hari}`;
}

function ekstrakNomorPertemuanDariJudul(judul: string): number {
  const match = /\b(\d+)\s*$/.exec(judul.trim());
  if (!match) return 0;
  const angka = Number(match[1]);
  return Number.isInteger(angka) && angka > 0 ? angka : 0;
}

function parseTanggalIso(teks: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(teks.trim());
  if (!match) return null;
  const tahun = Number(match[1]);
  const bulan = Number(match[2]);
  const hari = Number(match[3]);
  if (bulan < 1 || bulan > 12 || hari < 1 || hari > 31) return null;

  const hasil = new Date(tahun, bulan - 1, hari, 0, 0, 0, 0);
  if (
    hasil.getFullYear() !== tahun ||
    hasil.getMonth() !== bulan - 1 ||
    hasil.getDate() !== hari
  ) {
    return null;
  }
  return hasil;
}

function SesiFormSheetIsi({
  mode,
  kelas,
  sesiAwal,
  sesiEksisting = [],
  loading,
  errorPesan,
  onSubmit,
  onTutup,
}: Omit<SesiFormSheetProps, 'visible'>) {
  const sesiAwalUbah = mode === 'ubah' ? sesiAwal : null;
  const targetHariKelas = normalisasiHari(kelas?.hari);
  const jamMulaiKelas = kelas?.jamMulai?.trim() || '';
  const jamSelesaiKelas =
    kelas?.jamSelesai?.trim() ||
    (jamMulaiKelas ? hitungJamSelesaiOtomatis(jamMulaiKelas) : '');

  const sesiAktifEksisting = sesiEksisting.filter(
    (s) =>
      !s.diarsipkan &&
      (s.statusSesi === 'BELUM_DIBUKA' || s.statusSesi === 'DIBUKA'),
  );
  const tanggalSudahTerpakai = new Set(
    sesiAktifEksisting.map((s) => formatTanggalInputIso(s.waktuMulai)),
  );
  const nomorTertinggi = sesiAktifEksisting.reduce((maks, s) => {
    const nomor = ekstrakNomorPertemuanDariJudul(s.judul);
    return nomor > maks ? nomor : maks;
  }, 0);
  const nomorPertemuanBerikutnya =
    Math.max(sesiAktifEksisting.length, nomorTertinggi) + 1;

  const [judul, setJudul] = useState(() => sesiAwalUbah?.judul ?? '');
  const [jumlahPertemuanTeks, setJumlahPertemuanTeks] = useState('8');

  const tanggalAwalDefault = (() => {
    const hariIni = awalHariLokal(new Date());
    let kandidat = targetHariKelas
      ? cariHariKelasTerdekat(hariIni, targetHariKelas)
      : hariIni;

    let langkah = 0;
    while (
      tanggalSudahTerpakai.has(formatTanggalInputIso(kandidat)) &&
      langkah < 52
    ) {
      kandidat = geserHari(kandidat, 7);
      langkah += 1;
    }
    return kandidat;
  })();

  const [tanggalMulaiPertemuan, setTanggalMulaiPertemuan] =
    useState<Date>(tanggalAwalDefault);
  const [tanggalMulaiTeks, setTanggalMulaiTeks] = useState(() =>
    formatTanggalInputIso(tanggalAwalDefault),
  );

  const [labId, setLabId] = useState(
    () => sesiAwalUbah?.labId ?? kelas?.labId ?? '',
  );
  const [waktuMulai, setWaktuMulai] = useState(() => {
    if (sesiAwalUbah) return sesiAwalUbah.waktuMulai;
    const sekarang = new Date();
    sekarang.setSeconds(0, 0);
    return terapkanJamKeTanggal(sekarang, kelas?.jamMulai) ?? sekarang;
  });
  const [waktuSelesai, setWaktuSelesai] = useState<Date>(() => {
    if (sesiAwalUbah?.waktuSelesai) return sesiAwalUbah.waktuSelesai;
    const dariJadwal = terapkanJamKeTanggal(waktuMulai, jamSelesaiKelas);
    if (dariJadwal && dariJadwal.getTime() > waktuMulai.getTime()) {
      return dariJadwal;
    }
    return new Date(waktuMulai.getTime() + 2 * 60 * 60 * 1000);
  });
  const [errorLokal, setErrorLokal] = useState<string | null>(null);
  const [sembunyikanErrorServer, setSembunyikanErrorServer] = useState(false);
  const [prevErrorPesan, setPrevErrorPesan] = useState(errorPesan);

  if (errorPesan !== prevErrorPesan) {
    setPrevErrorPesan(errorPesan);
    setSembunyikanErrorServer(false);
  }

  const resetSemuaError = () => {
    setErrorLokal(null);
    setSembunyikanErrorServer(true);
  };

  const {
    daftarLaboratorium,
    loading: loadingLab,
    error: errorLab,
  } = useLaboratorium();
  const labAktif = daftarLaboratorium.filter((lab) => lab.aktif);
  const labKelas = daftarLaboratorium.find((lab) => lab.idLab === kelas?.labId);

  const tanggalTerparsing = parseTanggalIso(tanggalMulaiTeks);
  const tanggalEfektif = tanggalTerparsing ?? tanggalMulaiPertemuan;
  const hariTerpilih = HARI_INDONESIA[tanggalEfektif.getDay()];
  const formatTanggalInvalid = mode === 'tambah' && tanggalTerparsing === null;
  const hariTidakSesuaiKelas =
    mode === 'tambah' &&
    !formatTanggalInvalid &&
    targetHariKelas !== null &&
    hariTerpilih !== targetHariKelas;

  const jumlahPertemuanAngka = Number(jumlahPertemuanTeks.trim());
  const jumlahPertemuanValid =
    Number.isInteger(jumlahPertemuanAngka) &&
    jumlahPertemuanAngka >= 1 &&
    jumlahPertemuanAngka <= 24;

  const daftarTanggalBentrok: string[] = (() => {
    if (mode !== 'tambah' || !tanggalTerparsing || !jumlahPertemuanValid) {
      return [];
    }
    const bentrok: string[] = [];
    for (let i = 0; i < jumlahPertemuanAngka; i += 1) {
      const kandidat = geserHari(tanggalTerparsing, i * 7);
      const iso = formatTanggalInputIso(kandidat);
      if (tanggalSudahTerpakai.has(iso)) {
        bentrok.push(iso);
      }
    }
    return bentrok;
  })();

  const adaTanggalBentrok =
    mode === 'tambah' && daftarTanggalBentrok.length > 0;

  const adaPerubahan =
    !sesiAwalUbah ||
    judul.trim() !== sesiAwalUbah.judul.trim() ||
    labId !== (sesiAwalUbah.labId ?? '') ||
    waktuMulai.getTime() !== sesiAwalUbah.waktuMulai.getTime() ||
    waktuSelesai?.getTime() !== sesiAwalUbah.waktuSelesai?.getTime();

  const validasiTanggalBaru = (tanggalBaru: Date) => {
    const hariDipilih = HARI_INDONESIA[tanggalBaru.getDay()];
    if (targetHariKelas && hariDipilih !== targetHariKelas) {
      setErrorLokal(
        `Tanggal yang dipilih jatuh pada hari ${hariDipilih}, sedangkan jadwal kelas ini hari ${targetHariKelas}. Pilih tanggal hari ${targetHariKelas}.`,
      );
      return;
    }

    const iso = formatTanggalInputIso(tanggalBaru);
    if (tanggalSudahTerpakai.has(iso)) {
      setErrorLokal(
        `Tanggal ${iso} sudah terdaftar pada sesi kelas ini dan tidak dapat digunakan lagi.`,
      );
      return;
    }

    setErrorLokal(null);
  };

  const terapkanTanggalBaru = (tanggalBaru: Date) => {
    const bersih = awalHariLokal(tanggalBaru);
    setSembunyikanErrorServer(true);
    setTanggalMulaiPertemuan(bersih);
    setTanggalMulaiTeks(formatTanggalInputIso(bersih));
    validasiTanggalBaru(bersih);
  };

  const handleUbahTeksTanggal = (teks: string) => {
    setTanggalMulaiTeks(teks);
    setSembunyikanErrorServer(true);
    const parsed = parseTanggalIso(teks);
    if (!parsed) {
      setErrorLokal('Format tanggal harus YYYY-MM-DD (contoh: 2026-12-07).');
      return;
    }
    setTanggalMulaiPertemuan(parsed);
    validasiTanggalBaru(parsed);
  };

  const handleKirim = () => {
    if (loading) return;

    if (mode === 'tambah') {
      const awalanRapi = judul.trim() || 'Pertemuan';
      if (awalanRapi.length > 80) {
        setErrorLokal('Awalan judul pertemuan maksimal 80 karakter.');
        return;
      }

      if (!jumlahPertemuanValid) {
        setErrorLokal(
          'Jumlah pertemuan harus berupa angka bulat antara 1 sampai 24.',
        );
        return;
      }

      if (!tanggalTerparsing) {
        setErrorLokal('Format tanggal mulai harus YYYY-MM-DD yang valid.');
        return;
      }

      if (!targetHariKelas) {
        setErrorLokal(
          'Hari jadwal rutin pada kelas belum diatur atau tidak valid.',
        );
        return;
      }

      const hariTanggal = HARI_INDONESIA[tanggalTerparsing.getDay()];
      if (hariTanggal !== targetHariKelas) {
        setErrorLokal(
          `Tanggal mulai harus jatuh pada hari ${targetHariKelas} sesuai jadwal kelas (tanggal terpilih: ${hariTanggal}).`,
        );
        return;
      }

      if (daftarTanggalBentrok.length > 0) {
        setErrorLokal(
          `Tanggal berikut sudah memiliki sesi aktif di kelas ini: ${daftarTanggalBentrok.join(', ')}.`,
        );
        return;
      }

      if (!jamMulaiKelas || !jamSelesaiKelas) {
        setErrorLokal('Jadwal jam mulai dan selesai kelas belum lengkap.');
        return;
      }

      const contohMulai = terapkanJamKeTanggal(
        tanggalTerparsing,
        jamMulaiKelas,
      );
      const contohSelesai = terapkanJamKeTanggal(
        tanggalTerparsing,
        jamSelesaiKelas,
      );
      if (
        !contohMulai ||
        !contohSelesai ||
        contohSelesai.getTime() <= contohMulai.getTime()
      ) {
        setErrorLokal('Format jadwal jam kelas tidak valid.');
        return;
      }

      if (loadingLab) {
        setErrorLokal('Tunggu sampai daftar laboratorium selesai dimuat.');
        return;
      }

      const labIdEfektif = kelas?.labId?.trim() || labId;
      if (!labAktif.some((lab) => lab.idLab === labIdEfektif)) {
        setErrorLokal(
          'Laboratorium kelas tidak ditemukan atau sedang nonaktif.',
        );
        return;
      }

      setErrorLokal(null);
      setSembunyikanErrorServer(false);
      onSubmit({
        modeBuat: 'mingguan',
        judulAwalan: awalanRapi,
        labId: labIdEfektif,
        tanggalMulai: awalHariLokal(tanggalTerparsing),
        jumlahPertemuan: jumlahPertemuanAngka,
        jamMulai: jamMulaiKelas,
        jamSelesai: jamSelesaiKelas,
      });
      return;
    }

    if (!adaPerubahan) return;

    const judulRapi = judul.trim();

    if (!judulRapi) {
      setErrorLokal('Judul sesi wajib diisi.');
      return;
    }
    if (judulRapi.length > 100) {
      setErrorLokal('Judul sesi maksimal 100 karakter.');
      return;
    }
    if (loadingLab) {
      setErrorLokal('Tunggu sampai daftar laboratorium selesai dimuat.');
      return;
    }

    if (!labAktif.some((lab) => lab.idLab === labId)) {
      setErrorLokal('Pilih laboratorium yang masih aktif.');
      return;
    }

    const errorWaktu = validasiRentangOperasional(waktuMulai, waktuSelesai);
    if (errorWaktu) {
      setErrorLokal(errorWaktu);
      return;
    }

    setErrorLokal(null);
    setSembunyikanErrorServer(false);
    onSubmit({
      modeBuat: 'ubah',
      judul: judulRapi,
      labId,
      waktuMulai,
      waktuSelesai,
    });
  };

  const awalanPreview = judul.trim() || 'Pertemuan';
  const nomorAkhirPreview = jumlahPertemuanValid
    ? nomorPertemuanBerikutnya + jumlahPertemuanAngka - 1
    : nomorPertemuanBerikutnya;

  const pesanError =
    errorLokal ?? (!sembunyikanErrorServer ? errorPesan : null);
  const tombolSimpanNonaktif =
    loading ||
    loadingLab ||
    labAktif.length === 0 ||
    (mode === 'tambah'
      ? formatTanggalInvalid || hariTidakSesuaiKelas || adaTanggalBentrok
      : !adaPerubahan);

  return (
    <View style={styles.formBody}>
      <Text style={styles.title} accessibilityRole="header">
        {mode === 'tambah' ? 'Generate Sesi Mingguan' : 'Ubah Sesi'}
      </Text>

      <View style={styles.fields}>
        <View style={styles.field}>
          <Text style={styles.label}>
            {mode === 'tambah' ? 'Awalan Judul Sesi (Opsional)' : 'Judul Sesi'}
          </Text>
          <TextInput
            value={judul}
            onChangeText={(teks) => {
              setJudul(teks);
              resetSemuaError();
            }}
            accessibilityLabel="Judul sesi"
            placeholder={
              mode === 'tambah'
                ? `Default: Pertemuan (lanjut ${awalanPreview} ${nomorPertemuanBerikutnya}...)`
                : 'Contoh: Pertemuan 3 — Modul Firestore'
            }
            placeholderTextColor={Colors.light.textSecondary}
            maxLength={mode === 'tambah' ? 80 : 100}
            editable={!loading}
            style={styles.input}
          />
        </View>

        {mode === 'tambah' ? (
          <>
            <View style={styles.field}>
              <Text style={styles.label}>Jumlah Pertemuan (Mingguan)</Text>
              <TextInput
                value={jumlahPertemuanTeks}
                onChangeText={(teks) => {
                  setJumlahPertemuanTeks(teks.replace(/[^\d]/g, ''));
                  resetSemuaError();
                }}
                keyboardType="number-pad"
                accessibilityLabel="Jumlah pertemuan"
                placeholder="Contoh: 8"
                placeholderTextColor={Colors.light.textSecondary}
                maxLength={2}
                editable={!loading}
                style={styles.input}
              />
            </View>

            <View style={styles.infoBox}>
              <Text style={styles.infoTitle}>Jadwal Rutin Kelas Otomatis</Text>
              <Text style={styles.infoText}>
                Hari Wajib: {targetHariKelas || kelas?.hari || '-'} · Jam:{' '}
                {jamMulaiKelas || '-'} – {jamSelesaiKelas || '-'} WIB
              </Text>
              <Text style={styles.infoText}>
                Laboratorium:{' '}
                {labKelas?.nama || kelas?.labId || 'Mengikuti kelas'}
              </Text>
              <Text style={styles.infoText}>
                Urutan Sesi:{' '}
                {nomorPertemuanBerikutnya === nomorAkhirPreview
                  ? `${awalanPreview} ${nomorPertemuanBerikutnya}`
                  : `${awalanPreview} ${nomorPertemuanBerikutnya} – ${awalanPreview} ${nomorAkhirPreview}`}
              </Text>
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>
                Tanggal Mulai ({awalanPreview} {nomorPertemuanBerikutnya})
                {targetHariKelas ? ` · Wajib ${targetHariKelas}` : ''}
              </Text>

              <View
                style={[
                  styles.dateCard,
                  (formatTanggalInvalid ||
                    hariTidakSesuaiKelas ||
                    adaTanggalBentrok) &&
                    styles.dateCardInvalid,
                ]}
              >
                <View style={styles.dateHeaderRow}>
                  <IconClock
                    size={16}
                    color={
                      formatTanggalInvalid ||
                      hariTidakSesuaiKelas ||
                      adaTanggalBentrok
                        ? Colors.light.danger
                        : Colors.light.primary
                    }
                    strokeWidth={2.1}
                  />
                  <Text
                    style={[
                      styles.datePreviewText,
                      (formatTanggalInvalid ||
                        hariTidakSesuaiKelas ||
                        adaTanggalBentrok) &&
                        styles.datePreviewTextInvalid,
                    ]}
                  >
                    {tanggalTerparsing
                      ? formatTanggalLengkap(tanggalTerparsing)
                      : 'Tanggal belum valid'}
                  </Text>
                </View>

                <TextInput
                  value={tanggalMulaiTeks}
                  onChangeText={handleUbahTeksTanggal}
                  accessibilityLabel="Tanggal mulai pertemuan berikutnya (YYYY-MM-DD)"
                  placeholder="YYYY-MM-DD (Contoh: 2026-12-07)"
                  placeholderTextColor={Colors.light.textSecondary}
                  maxLength={10}
                  editable={!loading}
                  style={styles.dateInput}
                />

                <View style={styles.dateStepRow}>
                  <Pressable
                    disabled={loading}
                    onPress={() =>
                      terapkanTanggalBaru(geserHari(tanggalEfektif, -7))
                    }
                    style={[styles.stepChip, loading && styles.disabled]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.stepChipText}>-1 Minggu</Text>
                  </Pressable>
                  <Pressable
                    disabled={loading}
                    onPress={() =>
                      terapkanTanggalBaru(geserHari(tanggalEfektif, -1))
                    }
                    style={[styles.stepChip, loading && styles.disabled]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.stepChipText}>-1 Hari</Text>
                  </Pressable>
                  <Pressable
                    disabled={loading}
                    onPress={() =>
                      terapkanTanggalBaru(geserHari(tanggalEfektif, 1))
                    }
                    style={[styles.stepChip, loading && styles.disabled]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.stepChipText}>+1 Hari</Text>
                  </Pressable>
                  <Pressable
                    disabled={loading}
                    onPress={() =>
                      terapkanTanggalBaru(geserHari(tanggalEfektif, 7))
                    }
                    style={[styles.stepChip, loading && styles.disabled]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.stepChipText}>+1 Minggu</Text>
                  </Pressable>
                </View>
              </View>
            </View>

            {hariTidakSesuaiKelas && targetHariKelas ? (
              <View style={styles.warningBox}>
                <Text style={styles.warningText}>
                  Tanggal terpilih jatuh pada hari {hariTerpilih}, bukan hari{' '}
                  {targetHariKelas}.
                </Text>
                <Pressable
                  disabled={loading}
                  onPress={() => {
                    const tanggalSesuai = cariHariKelasTerdekat(
                      tanggalEfektif,
                      targetHariKelas,
                    );
                    terapkanTanggalBaru(tanggalSesuai);
                  }}
                  style={styles.warningButton}
                  accessibilityRole="button"
                >
                  <Text style={styles.warningButtonText}>
                    Sesuaikan ke {targetHariKelas} terdekat
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {!hariTidakSesuaiKelas && adaTanggalBentrok ? (
              <View style={styles.warningBox}>
                <Text style={styles.warningText}>
                  Tanggal berikut sudah dipakai oleh sesi aktif di kelas ini:{' '}
                  {daftarTanggalBentrok.join(', ')}.
                </Text>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.field}>
              <Text style={styles.label}>Laboratorium</Text>

              {loadingLab ? (
                <Text style={styles.labOptionText}>Memuat laboratorium...</Text>
              ) : errorLab ? (
                <Text style={styles.errorText}>{errorLab}</Text>
              ) : labAktif.length === 0 ? (
                <Text style={styles.errorText}>
                  Belum ada laboratorium aktif.
                </Text>
              ) : (
                labAktif.map((lab) => {
                  const selected = labId === lab.idLab;
                  return (
                    <Pressable
                      key={lab.idLab}
                      disabled={loading}
                      onPress={() => {
                        setLabId(lab.idLab);
                        resetSemuaError();
                      }}
                      style={[
                        styles.labOption,
                        selected && styles.labOptionSelected,
                        loading && styles.disabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{
                        selected,
                        disabled: loading,
                      }}
                    >
                      <Text
                        style={[
                          styles.labOptionText,
                          selected && styles.labOptionTextSelected,
                        ]}
                      >
                        {lab.nama} · {lab.lokasiGedung}
                      </Text>
                      {selected ? (
                        <IconCheck
                          size={16}
                          color={Colors.light.primary}
                          strokeWidth={2.4}
                        />
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </View>

            <SesiWaktuPicker
              label="Waktu Mulai"
              nilai={waktuMulai}
              nilaiAwal={waktuMulai}
              nonaktif={loading}
              onUbah={(waktu) => {
                setWaktuMulai(waktu);
                resetSemuaError();
              }}
            />

            <Text style={styles.labOptionText}>
              Jam mulai hanya pukul 08.00–18.00 WIB.
            </Text>

            <SesiWaktuPicker
              label="Waktu Selesai (Wajib)"
              nilai={waktuSelesai}
              nilaiAwal={new Date(waktuMulai.getTime() + 2 * 60 * 60 * 1000)}
              nonaktif={loading}
              onUbah={(waktu) => {
                setWaktuSelesai(waktu);
                resetSemuaError();
              }}
            />

            <Text style={styles.labOptionText}>
              Durasi maksimal 2 jam. Sesi harus selesai paling lambat pukul 20.00
              WIB.
            </Text>
          </>
        )}

        {pesanError ? (
          <View
            style={styles.errorBox}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.errorText}>{pesanError}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.actions}>
        <Pressable
          disabled={loading}
          onPress={onTutup}
          style={[
            styles.button,
            styles.cancelButton,
            loading && styles.disabled,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.cancelText}>Batal</Text>
        </Pressable>

        <Pressable
          disabled={tombolSimpanNonaktif}
          onPress={handleKirim}
          style={[
            styles.button,
            styles.submitButton,
            !tombolSimpanNonaktif && Shadows.primaryGlow,
            tombolSimpanNonaktif && styles.disabled,
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: tombolSimpanNonaktif }}
        >
          <Text style={styles.submitText}>
            {loading
              ? 'Menyimpan…'
              : mode === 'tambah'
                ? 'Generate Sesi'
                : 'Simpan Perubahan'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function SesiFormSheet({
  visible,
  mode,
  kelas = null,
  sesiAwal = null,
  sesiEksisting = [],
  loading,
  errorPesan,
  onSubmit,
  onTutup,
}: SesiFormSheetProps) {
  const [prevVisible, setPrevVisible] = useState(visible);
  const [bukaCount, setBukaCount] = useState(visible ? 1 : 0);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setBukaCount((count) => count + 1);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onTutup={onTutup}
      nonaktifTutup={loading}
      denganKeyboard
      accessibilityLabelTutup="Tutup form sesi"
    >
      {bukaCount > 0 ? (
        <SesiFormSheetIsi
          key={`${bukaCount}-${mode}-${sesiAwal?.idSesi ?? 'baru'}-${kelas?.idKelas ?? ''}`}
          mode={mode}
          kelas={kelas}
          sesiAwal={sesiAwal}
          sesiEksisting={sesiEksisting}
          loading={loading}
          errorPesan={errorPesan}
          onSubmit={onSubmit}
          onTutup={onTutup}
        />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  formBody: {
    gap: 14,
    paddingBottom: 4,
  },
  title: {
    fontFamily: Fonts.sansBold,
    fontSize: 19,
    color: Colors.light.text,
  },
  fields: {
    gap: 13,
    paddingBottom: 8,
  },
  field: {
    gap: 6,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  input: {
    minHeight: 48,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontFamily: Fonts.sans,
    fontSize: 14,
    color: Colors.light.text,
  },
  dateCard: {
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    padding: 12,
    gap: 10,
  },
  dateCardInvalid: {
    borderColor: Colors.light.danger,
    backgroundColor: Colors.light.dangerSoft,
  },
  dateHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  datePreviewText: {
    flex: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  datePreviewTextInvalid: {
    color: Colors.light.danger,
  },
  dateInput: {
    minHeight: 42,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontFamily: Fonts.mono,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  dateStepRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  stepChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
  },
  stepChipText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.text,
  },
  infoBox: {
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    gap: 3,
  },
  infoTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
  },
  infoText: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  warningBox: {
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#F4D58D',
    backgroundColor: '#FFFBEB',
    gap: 8,
  },
  warningText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: '#92400E',
  },
  warningButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    backgroundColor: '#FEF3C7',
  },
  warningButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: '#78350F',
  },
  labOption: {
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    paddingHorizontal: 13,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  labOptionSelected: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  labOptionText: {
    flex: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  labOptionTextSelected: {
    fontFamily: Fonts.sansSemiBold,
    color: Colors.light.primary,
  },
  errorBox: {
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#FAD0DC',
    backgroundColor: Colors.light.dangerSoft,
  },
  errorText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.danger,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  cancelButton: {
    backgroundColor: Colors.light.backgroundElement,
  },
  submitButton: {
    backgroundColor: Colors.light.primary,
  },
  cancelText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    color: Colors.light.text,
  },
  submitText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    color: '#FFFFFF',
  },
  disabled: {
    opacity: 0.55,
  },
});