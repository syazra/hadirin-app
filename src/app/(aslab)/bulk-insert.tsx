import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useMemo, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BulkReviewList } from '@/components/aslab/bulk-review-list';
import { BulkRowEditSheet } from '@/components/aslab/bulk-row-edit-sheet';
import { BulkTemplateCard } from '@/components/aslab/bulk-template-card';
import { AppButton } from '@/components/ui/app-button';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { IconCheck, IconCopy, IconPlus } from '@/components/ui/icons';
import { TextField } from '@/components/ui/text-field';
import {
  DAFTAR_HARI_PRAKTIKUM,
  DURASI_DEFAULT_PRAKTIKUM_MENIT,
  type HariPraktikum,
} from '@/constants/kelas';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useKelasAslab } from '@/hooks/use-kelas-aslab';
import { useLaboratorium } from '@/hooks/use-laboratorium';
import {
  simpanBulkAsisten,
  simpanBulkKelasLab,
  simpanBulkPraktikan,
  simpanSingleAsisten,
  simpanSingleKelasLab,
  simpanSinglePraktikan,
} from '@/services/bulk-insert-service';
import {
  type BarisBulkAsisten,
  type BarisBulkBase,
  type BarisBulkKelasLab,
  type BarisBulkPraktikan,
  type InputBulkAsisten,
  type InputBulkKelasLab,
  type InputBulkPraktikan,
  type JenisBulkInsert,
  type KodeLab,
  type StatusBarisBulk,
} from '@/types';
import {
  cariBentrokJadwal,
  formatNamaPraktikum,
  isKodeLabValid,
  parseBulkAsisten,
  parseBulkKelasLab,
  parseBulkPraktikan,
  type SlotJadwalKelas,
} from '@/utils/bulk-parser';

type ModeInput = 'BULK' | 'SINGLE';

type AnyBarisBulk = BarisBulkBase<
  InputBulkKelasLab | InputBulkPraktikan | InputBulkAsisten
>;

const TAB_JENIS: { key: JenisBulkInsert; label: string }[] = [
  { key: 'KELAS_LAB', label: 'Kelas / Lab' },
  { key: 'PRAKTIKAN', label: 'Praktikan' },
  { key: 'ASISTEN', label: 'Asisten' },
];

const TAHUN_SEKARANG = new Date().getFullYear();

function hitungJamSelesaiDuaJam(jamMulai: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jamMulai.trim());
  if (!match) return '';
  const totalMenit =
    Number(match[1]) * 60 + Number(match[2]) + DURASI_DEFAULT_PRAKTIKUM_MENIT;
  if (totalMenit > 23 * 60 + 59) return '';
  const jam = String(Math.floor(totalMenit / 60)).padStart(2, '0');
  const menit = String(totalMenit % 60).padStart(2, '0');
  return `${jam}:${menit}`;
}

export default function BulkInsertScreen() {
  const { jenis: jenisParam } = useLocalSearchParams<{ jenis?: string }>();
  const jenisTerkunci: JenisBulkInsert | null =
    jenisParam === 'KELAS_LAB' ||
    jenisParam === 'PRAKTIKAN' ||
    jenisParam === 'ASISTEN'
      ? jenisParam
      : null;
  const { kelas: daftarKelas, cobaLagi: muatUlangKelas } = useKelasAslab();
  const { daftarLaboratorium } = useLaboratorium();

  const [jenisAktif, setJenisAktif] = useState<JenisBulkInsert>(
    jenisTerkunci ?? 'KELAS_LAB',
  );
  const [modeInput, setModeInput] = useState<ModeInput>('BULK');
  const [kelasIdTerpilih, setKelasIdTerpilih] = useState('');
  const [pickerKelasTerbuka, setPickerKelasTerbuka] = useState(false);

  // State Bulk CSV & Review
  const [teksCsv, setTeksCsv] = useState('');
  const [namaFileCsv, setNamaFileCsv] = useState<string | null>(null);
  const [daftarBaris, setDaftarBaris] = useState<AnyBarisBulk[]>([]);
  const [barisDiedit, setBarisDiedit] = useState<AnyBarisBulk | null>(null);
  const [menyimpan, setMenyimpan] = useState(false);

  // State Single Insert: Kelas/Lab & Mapping Kelas Asisten
  const [singleMk, setSingleMk] = useState('');
  const [singleKodeKelas, setSingleKodeKelas] = useState('');
  const [singleTahun, setSingleTahun] = useState(String(TAHUN_SEKARANG));
  const [singleHari, setSingleHari] = useState<HariPraktikum>('Senin');
  const [singleJamMulai, setSingleJamMulai] = useState('08:00');
  const [singleKodeLab, setSingleKodeLab] = useState<KodeLab>('B');
  const [singleGrace, setSingleGrace] = useState('15');

  // State Single Insert: Praktikan / Asisten
  const [singleNim, setSingleNim] = useState('');
  const [singleNama, setSingleNama] = useState('');
  const [singleEmail, setSingleEmail] = useState('');

  const singleJamSelesai = useMemo(
    () => hitungJamSelesaiDuaJam(singleJamMulai),
    [singleJamMulai],
  );

  const laboratoriumAktif = useMemo(
    () => daftarLaboratorium.filter((lab) => lab.aktif),
    [daftarLaboratorium],
  );

  const kelasAktifList = useMemo(
    () => daftarKelas.filter((k) => !k.diarsipkan),
    [daftarKelas],
  );

  const slotJadwalEksisting = useMemo<SlotJadwalKelas[]>(
    () =>
      kelasAktifList.flatMap((k) => {
        const kodeLab =
          k.kodeLab ??
          daftarLaboratorium.find((lab) => lab.idLab === k.labId)?.kodeLab;
        if (!kodeLab || !k.hari || !k.jamMulai || !k.jamSelesai) return [];
        const tahunAngka = Number(k.tahun);
        return [
          {
            idKelas: k.idKelas,
            namaPraktikum: k.namaPraktikum,
            tahun: Number.isInteger(tahunAngka) ? tahunAngka : undefined,
            kodeLab,
            hari: k.hari,
            jamMulai: k.jamMulai,
            jamSelesai: k.jamSelesai,
          },
        ];
      }),
    [kelasAktifList, daftarLaboratorium],
  );

  const kelasTerpilihObj = useMemo(
    () => kelasAktifList.find((k) => k.idKelas === kelasIdTerpilih) ?? null,
    [kelasAktifList, kelasIdTerpilih],
  );

  const gantiTab = (jenisBaru: JenisBulkInsert) => {
    if (menyimpan || jenisTerkunci) return;
    setJenisAktif(jenisBaru);
    setTeksCsv('');
    setNamaFileCsv(null);
    setDaftarBaris([]);
    setBarisDiedit(null);
  };

  const prosesParseCsv = (konten: string) => {
    setTeksCsv(konten);
    if (!konten.trim()) {
      setDaftarBaris([]);
      return;
    }

    if (jenisAktif === 'KELAS_LAB') {
      setDaftarBaris(
        parseBulkKelasLab(konten, {
          mataKuliah: singleMk.trim() || undefined,
          tahun: Number(singleTahun) || TAHUN_SEKARANG,
          slotJadwalEksisting,
        }),
      );
    } else if (jenisAktif === 'PRAKTIKAN') {
      setDaftarBaris(parseBulkPraktikan(konten));
    } else {
      setDaftarBaris(parseBulkAsisten(konten));
    }
  };

  const pilihFileCsv = async () => {
    try {
      const hasil = await DocumentPicker.getDocumentAsync({
        type: [
          'text/csv',
          'text/comma-separated-values',
          'application/csv',
          '*/*',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (hasil.canceled || !hasil.assets || hasil.assets.length === 0) {
        return;
      }

      const aset = hasil.assets[0];
      if (!aset.name.toLowerCase().endsWith('.csv')) {
        Alert.alert(
          'Format file tidak didukung',
          'Pilih file berekstensi .csv sesuai template yang tersedia.',
        );
        return;
      }

      const fileDipilih = new File(aset.uri);
      const konten = await fileDipilih.text();
      if (!konten.trim()) {
        Alert.alert('File CSV kosong', 'File yang dipilih tidak berisi data.');
        return;
      }

      setNamaFileCsv(aset.name);
      prosesParseCsv(konten);
    } catch (error) {
      Alert.alert(
        'Gagal membaca file CSV',
        error instanceof Error
          ? error.message
          : 'Pastikan file CSV dapat diakses.',
      );
    }
  };

  const tempelDariClipboard = async () => {
    const isi = await Clipboard.getStringAsync();
    if (!isi.trim()) {
      Alert.alert('Clipboard kosong', 'Salin isi file CSV terlebih dahulu.');
      return;
    }
    setNamaFileCsv(null);
    prosesParseCsv(isi);
  };

  const ubahStatusBaris = (idBaris: string, statusBaru: StatusBarisBulk) => {
    setDaftarBaris((prev) =>
      prev.map((b) =>
        b.idBaris === idBaris ? { ...b, status: statusBaru } : b,
      ),
    );
  };

  const terimaSemuaValid = () => {
    setDaftarBaris((prev) =>
      prev.map((b) =>
        b.lengkap && b.status !== 'DENIED' ? { ...b, status: 'ACCEPTED' } : b,
      ),
    );
  };

  const simpanPerubahanBaris = (barisBaru: AnyBarisBulk) => {
    setDaftarBaris((prev) =>
      prev.map((b) => (b.idBaris === barisBaru.idBaris ? barisBaru : b)),
    );
    setBarisDiedit(null);
  };

  const tampilkanRingkasanSimpan = (
    berhasil: number,
    gagal: number,
    detailGagal: { nomorBaris: number; pesan: string }[],
  ) => {
    const rincian =
      detailGagal.length > 0
        ? `\n\nDetail gagal:\n${detailGagal
            .slice(0, 5)
            .map((d) => `• Baris ${d.nomorBaris}: ${d.pesan}`)
            .join('\n')}`
        : '';

    Alert.alert(
      'Proses Import Selesai',
      `Berhasil disimpan: ${berhasil}\nGagal: ${gagal}${rincian}`,
    );
  };

  const eksekusiSimpanBulk = async () => {
    if (menyimpan) return;

    if (jenisAktif === 'PRAKTIKAN' && !kelasIdTerpilih) {
      Alert.alert(
        'Kelas belum dipilih',
        'Pilih kelas praktikum tujuan terlebih dahulu.',
      );
      return;
    }

    const jumlahAccepted = daftarBaris.filter(
      (b) => b.status === 'ACCEPTED',
    ).length;
    if (jumlahAccepted === 0) {
      Alert.alert(
        'Belum ada baris diterima',
        'Tandai minimal satu baris valid sebagai ACCEPTED sebelum menyimpan.',
      );
      return;
    }

    setMenyimpan(true);
    try {
      const hasil =
        jenisAktif === 'KELAS_LAB'
          ? await simpanBulkKelasLab(daftarBaris as BarisBulkKelasLab[])
          : jenisAktif === 'PRAKTIKAN'
            ? await simpanBulkPraktikan(
                kelasIdTerpilih,
                daftarBaris as BarisBulkPraktikan[],
              )
            : await simpanBulkAsisten(daftarBaris as BarisBulkAsisten[]);

      if (!hasil.ok) {
        Alert.alert('Gagal menyimpan', hasil.pesan);
        return;
      }

      tampilkanRingkasanSimpan(
        hasil.data.berhasil,
        hasil.data.gagal,
        hasil.data.detailGagal,
      );

      if (hasil.data.berhasil > 0) {
        setDaftarBaris((prev) => prev.filter((b) => b.status !== 'ACCEPTED'));
        if (jenisAktif === 'KELAS_LAB' || jenisAktif === 'ASISTEN') {
          muatUlangKelas();
        }
      }
    } finally {
      setMenyimpan(false);
    }
  };

  const eksekusiSimpanSingle = async () => {
    if (menyimpan) return;

    setMenyimpan(true);
    try {
      if (jenisAktif === 'KELAS_LAB') {
        const tahunAngka = Number(singleTahun.trim());
        const graceAngka = Number(singleGrace.trim());
        const jamMulaiBersih = singleJamMulai.trim();
        const namaKelasBaru = formatNamaPraktikum(
          singleMk,
          singleKodeKelas,
          tahunAngka,
        );

        if (
          !singleMk.trim() ||
          !singleKodeKelas.trim() ||
          !Number.isInteger(tahunAngka)
        ) {
          Alert.alert(
            'Input tidak lengkap',
            'Isi mata kuliah, kode kelas, dan tahun.',
          );
          return;
        }
        if (tahunAngka < TAHUN_SEKARANG || tahunAngka > 2100) {
          Alert.alert(
            'Tahun tidak valid',
            `Tahun minimal ${TAHUN_SEKARANG}.`,
          );
          return;
        }
        if (!singleJamSelesai) {
          Alert.alert(
            'Jam mulai tidak valid',
            'Gunakan format HH:mm (contoh 08:00) dan maksimal 21:59 agar durasi 2 jam tidak melewati tengah malam.',
          );
          return;
        }
        if (!isKodeLabValid(singleKodeLab)) {
          Alert.alert('Kode lab tidak valid', 'Pilih lab B, C, D, atau AP.');
          return;
        }
        if (!laboratoriumAktif.some((lab) => lab.kodeLab === singleKodeLab)) {
          Alert.alert(
            'Laboratorium belum aktif',
            'Pilih laboratorium aktif yang sudah terdaftar.',
          );
          return;
        }

        const bentrok = cariBentrokJadwal(
          {
            namaPraktikum: namaKelasBaru,
            tahun: tahunAngka,
            kodeLab: singleKodeLab,
            hari: singleHari,
            jamMulai: jamMulaiBersih,
            jamSelesai: singleJamSelesai,
          },
          slotJadwalEksisting,
        );

        if (bentrok) {
          const infoTahun = bentrok.tahun ? ` (${bentrok.tahun})` : '';
          Alert.alert(
            'Jadwal Bentrok',
            `Bentrok jadwal dengan "${bentrok.namaPraktikum}"${infoTahun} di Lab ${bentrok.kodeLab} (${bentrok.hari}, ${bentrok.jamMulai}–${bentrok.jamSelesai}).`,
          );
          return;
        }

        const hasil = await simpanSingleKelasLab({
          mataKuliah: singleMk.trim(),
          kodeKelas: singleKodeKelas.trim().toUpperCase(),
          tahun: tahunAngka,
          namaPraktikum: namaKelasBaru,
          hari: singleHari,
          jamMulai: jamMulaiBersih,
          jamSelesai: singleJamSelesai,
          kodeLab: singleKodeLab,
          gracePeriodMenit: Number.isFinite(graceAngka) ? graceAngka : 15,
        });

        if (!hasil.ok) {
          Alert.alert('Gagal', hasil.pesan);
          return;
        }
        if (hasil.data.gagal > 0) {
          Alert.alert(
            'Gagal',
            hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah kelas.',
          );
          return;
        }

        Alert.alert(
          'Berhasil',
          `Kelas "${namaKelasBaru}" (${singleHari}, ${jamMulaiBersih}–${singleJamSelesai}) ditambahkan.`,
        );
        setSingleKodeKelas('');
        muatUlangKelas();
        return;
      }

      if (jenisAktif === 'PRAKTIKAN') {
        if (!kelasIdTerpilih) {
          Alert.alert(
            'Kelas belum dipilih',
            'Pilih kelas praktikum tujuan terlebih dahulu.',
          );
          return;
        }

        const hasil = await simpanSinglePraktikan(kelasIdTerpilih, {
          nim: singleNim.trim(),
          nama: singleNama.trim(),
          email: singleEmail.trim().toLowerCase(),
        });

        if (!hasil.ok) {
          Alert.alert('Gagal', hasil.pesan);
          return;
        }
        if (hasil.data.gagal > 0) {
          Alert.alert(
            'Gagal',
            hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah praktikan.',
          );
          return;
        }

        Alert.alert('Berhasil', 'Praktikan ditambahkan ke kelas.');
        setSingleNim('');
        setSingleNama('');
        setSingleEmail('');
        return;
      }

      const tahunAngka = Number(singleTahun.trim());
      if (
        !singleNim.trim() ||
        !singleNama.trim() ||
        !singleEmail.trim() ||
        !singleMk.trim() ||
        !singleKodeKelas.trim() ||
        !Number.isInteger(tahunAngka)
      ) {
        Alert.alert(
          'Input tidak lengkap',
          'Isi NIM, nama, email asisten, mata kuliah, kode kelas, dan tahun.',
        );
        return;
      }
      if (tahunAngka < TAHUN_SEKARANG || tahunAngka > 2100) {
        Alert.alert(
          'Tahun tidak valid',
          `Tahun minimal ${TAHUN_SEKARANG}.`,
        );
        return;
      }

      const hasil = await simpanSingleAsisten({
        nim: singleNim.trim(),
        nama: singleNama.trim(),
        email: singleEmail.trim().toLowerCase(),
        mataKuliah: singleMk.trim(),
        kodeKelas: singleKodeKelas.trim().toUpperCase(),
        tahun: tahunAngka,
      });

      if (!hasil.ok) {
        Alert.alert('Gagal', hasil.pesan);
        return;
      }
      if (hasil.data.gagal > 0) {
        Alert.alert(
          'Gagal',
          hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah asisten.',
        );
        return;
      }

      Alert.alert(
        'Berhasil',
        `Asisten ditugaskan ke kelas "${formatNamaPraktikum(singleMk, singleKodeKelas, tahunAngka)}".`,
      );
      setSingleNim('');
      setSingleNama('');
      setSingleEmail('');
      setSingleKodeKelas('');
      muatUlangKelas();
    } finally {
      setMenyimpan(false);
    }
  };

  const jumlahAccepted = daftarBaris.filter(
    (b) => b.status === 'ACCEPTED',
  ).length;

  return (
    <>
      <Stack.Screen
        options={{
          title: jenisTerkunci
            ? jenisTerkunci === 'KELAS_LAB'
              ? 'Import / Tambah Kelas'
              : `Import ${jenisTerkunci === 'PRAKTIKAN' ? 'Praktikan' : 'Asisten'}`
            : 'Import / Tambah',
        }}
      />
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Tab Entitas Terpisah: Kelas/Lab, Praktikan, Asisten */}
          {!jenisTerkunci ? (
            <View style={styles.segmentRow}>
              {TAB_JENIS.map((tab) => {
                const aktif = jenisAktif === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => gantiTab(tab.key)}
                    style={[styles.segmentBtn, aktif && styles.segmentBtnActive]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        aktif && styles.segmentTextActive,
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Pemilih Kelas Tujuan (khusus Praktikan; Asisten dipetakan per baris dari mataKuliah, kodeKelas, tahun) */}
          {jenisAktif === 'PRAKTIKAN' ? (
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Kelas Praktikum Tujuan</Text>
              <Pressable
                onPress={() => setPickerKelasTerbuka(true)}
                style={({ pressed }) => [
                  styles.selectorBox,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={
                    kelasTerpilihObj
                      ? styles.selectorValueText
                      : styles.selectorPlaceholderText
                  }
                  numberOfLines={1}
                >
                  {kelasTerpilihObj
                    ? `${kelasTerpilihObj.namaPraktikum} • ${
                        daftarLaboratorium
                          .find((lab) => lab.idLab === kelasTerpilihObj.labId)
                          ?.namaLab?.trim() ||
                        daftarLaboratorium.find(
                          (lab) => lab.idLab === kelasTerpilihObj.labId,
                        )?.nama ||
                        kelasTerpilihObj.kodeLab ||
                        'Laboratorium'
                      }`
                    : 'Pilih kelas praktikum…'}
                </Text>
                <Text style={styles.selectorActionText}>Pilih</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Mode Switcher: Bulk CSV vs Single Insert */}
          <View style={styles.modeRow}>
            <Pressable
              onPress={() => setModeInput('BULK')}
              style={[
                styles.modeBtn,
                modeInput === 'BULK' && styles.modeBtnActive,
              ]}
            >
              <IconCopy
                size={15}
                color={
                  modeInput === 'BULK'
                    ? Colors.light.primary
                    : Colors.light.textSecondary
                }
              />
              <Text
                style={[
                  styles.modeText,
                  modeInput === 'BULK' && styles.modeTextActive,
                ]}
              >
                Bulk Insert (CSV)
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setModeInput('SINGLE')}
              style={[
                styles.modeBtn,
                modeInput === 'SINGLE' && styles.modeBtnActive,
              ]}
            >
              <IconPlus
                size={15}
                color={
                  modeInput === 'SINGLE'
                    ? Colors.light.primary
                    : Colors.light.textSecondary
                }
              />
              <Text
                style={[
                  styles.modeText,
                  modeInput === 'SINGLE' && styles.modeTextActive,
                ]}
              >
                Single Insert
              </Text>
            </Pressable>
          </View>

          {modeInput === 'BULK' ? (
            <>
              <BulkTemplateCard jenis={jenisAktif} />

              <View style={styles.csvInputCard}>
                <View style={styles.csvHeaderRow}>
                  <Text style={styles.csvLabel} numberOfLines={1}>
                    {namaFileCsv ? `File: ${namaFileCsv}` : 'Data CSV'}
                  </Text>
                  <View style={styles.csvActionsRow}>
                    <Pressable
                      onPress={() => void pilihFileCsv()}
                      style={({ pressed }) => [
                        styles.uploadBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.uploadBtnText}>Unggah CSV</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void tempelDariClipboard()}
                      style={({ pressed }) => [
                        styles.pasteBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <IconCopy size={13} color={Colors.light.primary} />
                      <Text style={styles.pasteBtnText}>Tempel</Text>
                    </Pressable>
                  </View>
                </View>

                <TextInput
                  style={styles.csvTextArea}
                  multiline
                  numberOfLines={5}
                  value={teksCsv}
                  onChangeText={(val) => {
                    setNamaFileCsv(null);
                    prosesParseCsv(val);
                  }}
                  placeholder="Unggah file .csv atau tempel isi CSV di sini untuk pratinjau baris…"
                  placeholderTextColor={Colors.light.textSecondary}
                  textAlignVertical="top"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <BulkReviewList
                jenis={jenisAktif}
                daftarBaris={daftarBaris}
                onUbahStatus={ubahStatusBaris}
                onEditBaris={setBarisDiedit}
                onTerimaSemuaValid={terimaSemuaValid}
              />
            </>
          ) : (
            <View style={styles.singleCard}>
              {jenisAktif === 'KELAS_LAB' ? (
                <View style={styles.singleFields}>
                  <TextField
                    label="Mata Kuliah"
                    value={singleMk}
                    placeholder="Contoh: Jaringan Komputer"
                    onChangeText={setSingleMk}
                  />
                  <View style={styles.rowTwo}>
                    <View style={styles.col}>
                      <TextField
                        label="Kode Kelas"
                        value={singleKodeKelas}
                        autoCapitalize="characters"
                        placeholder="C1"
                        onChangeText={setSingleKodeKelas}
                      />
                    </View>
                    <View style={styles.col}>
                      <TextField
                        label="Tahun"
                        value={singleTahun}
                        keyboardType="number-pad"
                        placeholder={String(TAHUN_SEKARANG)}
                        onChangeText={setSingleTahun}
                      />
                    </View>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Hari Praktikum</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.chipRow}
                    >
                      {DAFTAR_HARI_PRAKTIKUM.map((hari) => {
                        const aktif = singleHari === hari;
                        return (
                          <Pressable
                            key={hari}
                            onPress={() => setSingleHari(hari)}
                            style={[styles.chip, aktif && styles.chipActive]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.chipText,
                                aktif && styles.chipTextActive,
                              ]}
                            >
                              {hari}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>

                  <View style={styles.rowTwo}>
                    <View style={styles.col}>
                      <TextField
                        label="Jam Mulai (HH:mm)"
                        value={singleJamMulai}
                        placeholder="08:00"
                        maxLength={5}
                        onChangeText={setSingleJamMulai}
                      />
                    </View>
                    <View style={styles.col}>
                      <View style={styles.fieldGroup}>
                        <Text style={styles.label}>Jam Selesai (+2 jam)</Text>
                        <View style={styles.readonlyTimeBox}>
                          <Text
                            style={
                              singleJamSelesai
                                ? styles.readonlyTimeValue
                                : styles.readonlyTimePlaceholder
                            }
                          >
                            {singleJamSelesai || '--:--'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  <View style={styles.rowTwo}>
                    <View style={[styles.col, styles.labCompact]}>
                      <Text style={styles.label}>Laboratorium</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.chipRow}
                      >
                        {laboratoriumAktif.map((lab) => {
                          const aktif = singleKodeLab === lab.kodeLab;
                          return (
                            <Pressable
                              key={lab.idLab}
                              onPress={() => setSingleKodeLab(lab.kodeLab)}
                              style={[styles.chip, aktif && styles.chipActive]}
                            >
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.chipText,
                                  aktif && styles.chipTextActive,
                                ]}
                              >
                                {lab.namaLab?.trim() || lab.nama || lab.kodeLab}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                    <View style={styles.col}>
                      <TextField
                        label="Toleransi"
                        value={singleGrace}
                        keyboardType="number-pad"
                        placeholder="15 mnt"
                        onChangeText={setSingleGrace}
                      />
                    </View>
                  </View>
                  {laboratoriumAktif.length === 0 ? (
                    <Text style={styles.helpText}>
                      Belum ada laboratorium aktif.
                    </Text>
                  ) : null}
                </View>
              ) : (
                <View style={styles.singleFields}>
                  <TextField
                    label="NIM"
                    value={singleNim}
                    keyboardType="number-pad"
                    placeholder="Contoh: 24060124130088"
                    onChangeText={setSingleNim}
                  />
                  <TextField
                    label="Nama Lengkap"
                    value={singleNama}
                    placeholder="Contoh: Syafira Azka Ramadhani"
                    onChangeText={setSingleNama}
                  />
                  <TextField
                    label="Email"
                    value={singleEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    placeholder={
                      jenisAktif === 'ASISTEN'
                        ? 'asisten01@hadirin.test'
                        : 'praktikan01@hadirin.test'
                    }
                    onChangeText={setSingleEmail}
                  />
                  {jenisAktif === 'ASISTEN' ? (
                    <>
                      <TextField
                        label="Mata Kuliah"
                        value={singleMk}
                        placeholder="Contoh: Jaringan Komputer"
                        onChangeText={setSingleMk}
                      />
                      <View style={styles.rowTwo}>
                        <View style={styles.col}>
                          <TextField
                            label="Kode Kelas"
                            value={singleKodeKelas}
                            autoCapitalize="characters"
                            placeholder="C1"
                            onChangeText={setSingleKodeKelas}
                          />
                        </View>
                        <View style={styles.col}>
                          <TextField
                            label="Tahun"
                            value={singleTahun}
                            keyboardType="number-pad"
                            placeholder={String(TAHUN_SEKARANG)}
                            onChangeText={setSingleTahun}
                          />
                        </View>
                      </View>
                    </>
                  ) : null}
                </View>
              )}

              <AppButton
                title={menyimpan ? 'Menyimpan…' : 'Simpan Data'}
                fullWidth
                disabled={menyimpan}
                onPress={() => void eksekusiSimpanSingle()}
              />
            </View>
          )}
        </ScrollView>

        {modeInput === 'BULK' && daftarBaris.length > 0 ? (
          <View style={styles.stickyFooter}>
            <Pressable
              disabled={menyimpan || jumlahAccepted === 0}
              onPress={() => void eksekusiSimpanBulk()}
              style={({ pressed }) => [
                styles.submitBtn,
                (menyimpan || jumlahAccepted === 0) && styles.disabledBtn,
                pressed && !menyimpan && jumlahAccepted > 0 && styles.pressed,
              ]}
            >
              {menyimpan ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.submitBtnText}>
                  Simpan {jumlahAccepted} Baris Diterima
                </Text>
              )}
            </Pressable>
          </View>
        ) : null}
      </SafeAreaView>

      <BottomSheet
        visible={pickerKelasTerbuka}
        onTutup={() => setPickerKelasTerbuka(false)}
        accessibilityLabelTutup="Tutup pilihan kelas"
      >
        <View style={styles.pickerWrap}>
          <Text style={styles.pickerHeading}>Pilih Kelas Praktikum</Text>
          {kelasAktifList.length === 0 ? (
            <Text style={styles.pickerEmpty}>
              Belum ada kelas aktif. Buat kelas terlebih dahulu pada tab Kelas / Lab.
            </Text>
          ) : (
            <ScrollView style={styles.pickerScroll}>
              {kelasAktifList.map((item) => {
                const terpilih = item.idKelas === kelasIdTerpilih;
                return (
                  <Pressable
                    key={item.idKelas}
                    onPress={() => {
                      setKelasIdTerpilih(item.idKelas);
                      setPickerKelasTerbuka(false);
                    }}
                    style={[
                      styles.pickerItem,
                      terpilih && styles.pickerItemActive,
                    ]}
                  >
                    <View style={styles.pickerItemInfo}>
                      <Text style={styles.pickerItemTitle}>
                        {item.namaPraktikum}
                      </Text>
                      {item.kodeLab ? (
                        <Text style={styles.pickerItemSub}>
                          {daftarLaboratorium.find(
                            (lab) => lab.idLab === item.labId,
                          )?.namaLab?.trim() ||
                            daftarLaboratorium.find(
                              (lab) => lab.idLab === item.labId,
                            )?.nama ||
                            item.kodeLab ||
                            'Laboratorium'}
                        </Text>
                      ) : null}
                    </View>
                    {terpilih ? (
                      <IconCheck size={16} color={Colors.light.primary} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </BottomSheet>

      <BulkRowEditSheet
        key={barisDiedit?.idBaris ?? 'closed'}
        visible={barisDiedit !== null}
        jenis={jenisAktif}
        baris={barisDiedit}
        onTutup={() => setBarisDiedit(null)}
        onSimpanBaris={simpanPerubahanBaris}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 9,
  },
  stickyFooter: {
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
    backgroundColor: Colors.light.background,
    paddingHorizontal: 14,
    paddingTop: 7,
    paddingBottom: 7,
  },
  segmentRow: {
    flexDirection: 'row',
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.lg,
    padding: 3,
    gap: 3,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  segmentBtnActive: {
    backgroundColor: Colors.light.card,
    ...Shadows.subtle,
  },
  segmentText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  segmentTextActive: {
    color: Colors.light.primary,
  },
  selectorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    paddingHorizontal: 14,
  },
  selectorValueText: {
    flex: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  selectorPlaceholderText: {
    flex: 1,
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
  },
  selectorActionText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.primary,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
  },
  modeBtnActive: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  modeText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  modeTextActive: {
    color: Colors.light.primary,
  },
  csvInputCard: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 10,
    gap: 8,
    ...Shadows.subtle,
  },
  csvHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  csvLabel: {
    flex: 1,
    fontFamily: Fonts.sansBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  csvActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  uploadBtn: {
    backgroundColor: Colors.light.primary,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: Radii.pill,
  },
  uploadBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  pasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.pill,
  },
  pasteBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
  },
  csvTextArea: {
    minHeight: 82,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    padding: 10,
    fontFamily: Fonts.mono,
    fontSize: 12,
    color: Colors.light.text,
  },
  submitBtn: {
    minHeight: 48,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.primaryGlow,
  },
  submitBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  singleCard: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 12,
    gap: 10,
    ...Shadows.card,
  },
  singleFields: {
    gap: 8,
  },
  helpText: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.light.textSecondary,
  },
  rowTwo: {
    flexDirection: 'row',
    gap: 10,
  },
  col: {
    flex: 1,
  },
  labCompact: {
    maxWidth: '66%',
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  readonlyTimeBox: {
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  readonlyTimeValue: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    color: Colors.light.text,
  },
  readonlyTimePlaceholder: {
    fontFamily: Fonts.sans,
    fontSize: 14,
    color: Colors.light.textSecondary,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  chip: {
    height: 38,
    maxWidth: 150,
    minWidth: 72,
    paddingHorizontal: 10,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  chipText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.textSecondary,
  },
  chipTextActive: {
    color: Colors.light.primary,
  },
  pickerWrap: {
    gap: 12,
  },
  pickerHeading: {
    fontFamily: Fonts.sansBold,
    fontSize: 17,
    color: Colors.light.text,
  },
  pickerEmpty: {
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
    paddingVertical: 12,
  },
  pickerScroll: {
    maxHeight: 320,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    marginBottom: 6,
    backgroundColor: Colors.light.backgroundElement,
  },
  pickerItemActive: {
    backgroundColor: Colors.light.primarySoft,
  },
  pickerItemInfo: {
    flex: 1,
    gap: 2,
  },
  pickerItemTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  pickerItemSub: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.85,
  },
});
