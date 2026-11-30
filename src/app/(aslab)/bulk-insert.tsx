import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';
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
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useKelasAslab } from '@/hooks/use-kelas-aslab';
import {
  simpanBulkAsisten,
  simpanBulkKelasLab,
  simpanBulkPraktikan,
  simpanSingleAsisten,
  simpanSingleKelasLab,
  simpanSinglePraktikan,
} from '@/services/bulk-insert-service';
import {
  DAFTAR_KODE_LAB,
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
  formatNamaPraktikum,
  isKodeLabValid,
  parseBulkAsisten,
  parseBulkKelasLab,
  parseBulkPraktikan,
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

export default function BulkInsertScreen() {
  const { kelas: daftarKelas, cobaLagi: muatUlangKelas } = useKelasAslab();

  const [jenisAktif, setJenisAktif] = useState<JenisBulkInsert>('KELAS_LAB');
  const [modeInput, setModeInput] = useState<ModeInput>('BULK');
  const [kelasIdTerpilih, setKelasIdTerpilih] = useState('');
  const [pickerKelasTerbuka, setPickerKelasTerbuka] = useState(false);

  // State Bulk CSV & Review
  const [teksCsv, setTeksCsv] = useState('');
  const [daftarBaris, setDaftarBaris] = useState<AnyBarisBulk[]>([]);
  const [barisDiedit, setBarisDiedit] = useState<AnyBarisBulk | null>(null);
  const [menyimpan, setMenyimpan] = useState(false);

  // State Single Insert: Kelas/Lab
  const [singleMk, setSingleMk] = useState('');
  const [singleKodeKelas, setSingleKodeKelas] = useState('');
  const [singleTahun, setSingleTahun] = useState('2026');
  const [singleKodeLab, setSingleKodeLab] = useState<KodeLab>('B');
  const [singleGrace, setSingleGrace] = useState('15');
  const [singleDenda, setSingleDenda] = useState('10000');

  // State Single Insert: Praktikan / Asisten
  const [singleNim, setSingleNim] = useState('');
  const [singleNama, setSingleNama] = useState('');
  const [singleEmail, setSingleEmail] = useState('');
  const [singleKodePeserta, setSingleKodePeserta] = useState('');

  const kelasAktifList = useMemo(
    () => daftarKelas.filter((k) => !k.diarsipkan),
    [daftarKelas],
  );

  const kelasTerpilihObj = useMemo(
    () => kelasAktifList.find((k) => k.idKelas === kelasIdTerpilih) ?? null,
    [kelasAktifList, kelasIdTerpilih],
  );

  const gantiTab = (jenisBaru: JenisBulkInsert) => {
    if (menyimpan) return;
    setJenisAktif(jenisBaru);
    setTeksCsv('');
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
          tahun: Number(singleTahun) || 2026,
        }),
      );
    } else if (jenisAktif === 'PRAKTIKAN') {
      setDaftarBaris(parseBulkPraktikan(konten));
    } else {
      setDaftarBaris(parseBulkAsisten(konten));
    }
  };

  const tempelDariClipboard = async () => {
    const isi = await Clipboard.getStringAsync();
    if (!isi.trim()) {
      Alert.alert('Clipboard kosong', 'Salin isi file CSV terlebih dahulu.');
      return;
    }
    prosesParseCsv(isi);
  };

  const ubahStatusBaris = (idBaris: string, statusBaru: StatusBarisBulk) => {
    setDaftarBaris((prev) =>
      prev.map((b) => (b.idBaris === idBaris ? { ...b, status: statusBaru } : b)),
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

    if (jenisAktif !== 'KELAS_LAB' && !kelasIdTerpilih) {
      Alert.alert('Kelas belum dipilih', 'Pilih kelas praktikum tujuan terlebih dahulu.');
      return;
    }

    const jumlahAccepted = daftarBaris.filter((b) => b.status === 'ACCEPTED').length;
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
            : await simpanBulkAsisten(
                kelasIdTerpilih,
                daftarBaris as BarisBulkAsisten[],
              );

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
        if (jenisAktif === 'KELAS_LAB') {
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
        const dendaAngka = Number(singleDenda.trim());

        if (!singleMk.trim() || !singleKodeKelas.trim() || !Number.isInteger(tahunAngka)) {
          Alert.alert('Input tidak lengkap', 'Isi mata kuliah, kode kelas, dan tahun.');
          return;
        }
        if (!isKodeLabValid(singleKodeLab)) {
          Alert.alert('Kode lab tidak valid', 'Pilih lab B, C, D, atau AP.');
          return;
        }

        const hasil = await simpanSingleKelasLab({
          mataKuliah: singleMk.trim(),
          kodeKelas: singleKodeKelas.trim().toUpperCase(),
          tahun: tahunAngka,
          namaPraktikum: formatNamaPraktikum(singleMk, singleKodeKelas, tahunAngka),
          kodeLab: singleKodeLab,
          gracePeriodMenit: Number.isFinite(graceAngka) ? graceAngka : 15,
          nominalDenda: Number.isFinite(dendaAngka) ? dendaAngka : 10000,
        });

        if (!hasil.ok) {
          Alert.alert('Gagal', hasil.pesan);
          return;
        }
        if (hasil.data.gagal > 0) {
          Alert.alert('Gagal', hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah kelas.');
          return;
        }

        Alert.alert(
          'Berhasil',
          `Kelas "${formatNamaPraktikum(singleMk, singleKodeKelas, tahunAngka)}" ditambahkan.`,
        );
        setSingleKodeKelas('');
        muatUlangKelas();
        return;
      }

      if (!kelasIdTerpilih) {
        Alert.alert('Kelas belum dipilih', 'Pilih kelas praktikum tujuan terlebih dahulu.');
        return;
      }

      if (jenisAktif === 'PRAKTIKAN') {
        const hasil = await simpanSinglePraktikan(kelasIdTerpilih, {
          nim: singleNim.trim(),
          nama: singleNama.trim(),
          email: singleEmail.trim().toLowerCase(),
          kodePeserta: singleKodePeserta.trim() || undefined,
        });

        if (!hasil.ok) {
          Alert.alert('Gagal', hasil.pesan);
          return;
        }
        if (hasil.data.gagal > 0) {
          Alert.alert('Gagal', hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah praktikan.');
          return;
        }

        Alert.alert('Berhasil', 'Praktikan ditambahkan ke kelas.');
        setSingleNim('');
        setSingleNama('');
        setSingleEmail('');
        setSingleKodePeserta('');
        return;
      }

      const hasil = await simpanSingleAsisten(kelasIdTerpilih, {
        nim: singleNim.trim(),
        nama: singleNama.trim(),
        email: singleEmail.trim().toLowerCase(),
      });

      if (!hasil.ok) {
        Alert.alert('Gagal', hasil.pesan);
        return;
      }
      if (hasil.data.gagal > 0) {
        Alert.alert('Gagal', hasil.data.detailGagal[0]?.pesan ?? 'Gagal menambah asisten.');
        return;
      }

      Alert.alert('Berhasil', 'Asisten praktikum ditugaskan ke kelas.');
      setSingleNim('');
      setSingleNama('');
      setSingleEmail('');
    } finally {
      setMenyimpan(false);
    }
  };

  const jumlahAccepted = daftarBaris.filter((b) => b.status === 'ACCEPTED').length;

  return (
    <>
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Tab Entitas Terpisah: Kelas/Lab, Praktikan, Asisten */}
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

          {/* Pemilih Kelas Tujuan (khusus Praktikan & Asisten) */}
          {jenisAktif !== 'KELAS_LAB' ? (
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
                    ? `${kelasTerpilihObj.namaPraktikum}${
                        kelasTerpilihObj.kodeLab
                          ? ` • Lab ${kelasTerpilihObj.kodeLab}`
                          : ''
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
                  <Text style={styles.csvLabel}>Data CSV</Text>
                  <Pressable
                    onPress={() => void tempelDariClipboard()}
                    style={({ pressed }) => [
                      styles.pasteBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <IconCopy size={13} color={Colors.light.primary} />
                    <Text style={styles.pasteBtnText}>Tempel Clipboard</Text>
                  </Pressable>
                </View>

                <TextInput
                  style={styles.csvTextArea}
                  multiline
                  numberOfLines={5}
                  value={teksCsv}
                  onChangeText={prosesParseCsv}
                  placeholder="Tempel isi file CSV di sini untuk pratinjau baris…"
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

              {daftarBaris.length > 0 ? (
                <Pressable
                  disabled={menyimpan || jumlahAccepted === 0}
                  onPress={() => void eksekusiSimpanBulk()}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    (menyimpan || jumlahAccepted === 0) && styles.disabledBtn,
                    pressed && styles.pressed,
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
              ) : null}
            </>
          ) : (
            <View style={styles.singleCard}>
              <Text style={styles.singleTitle}>
                Input Satuan ({TAB_JENIS.find((t) => t.key === jenisAktif)?.label})
              </Text>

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
                        placeholder="2026"
                        onChangeText={setSingleTahun}
                      />
                    </View>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Kode Laboratorium</Text>
                    <View style={styles.chipRow}>
                      {DAFTAR_KODE_LAB.map((kode) => {
                        const aktif = singleKodeLab === kode;
                        return (
                          <Pressable
                            key={kode}
                            onPress={() => setSingleKodeLab(kode)}
                            style={[styles.chip, aktif && styles.chipActive]}
                          >
                            <Text
                              style={[
                                styles.chipText,
                                aktif && styles.chipTextActive,
                              ]}
                            >
                              {kode}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  <View style={styles.rowTwo}>
                    <View style={styles.col}>
                      <TextField
                        label="Grace Period (menit)"
                        value={singleGrace}
                        keyboardType="number-pad"
                        placeholder="15"
                        onChangeText={setSingleGrace}
                      />
                    </View>
                    <View style={styles.col}>
                      <TextField
                        label="Nominal Denda (Rp)"
                        value={singleDenda}
                        keyboardType="number-pad"
                        placeholder="10000"
                        onChangeText={setSingleDenda}
                      />
                    </View>
                  </View>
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
                    placeholder="nama@hadirin.test"
                    onChangeText={setSingleEmail}
                  />
                  {jenisAktif === 'PRAKTIKAN' ? (
                    <TextField
                      label="Kode Peserta (Opsional)"
                      value={singleKodePeserta}
                      placeholder="Contoh: PRK-088"
                      onChangeText={setSingleKodePeserta}
                    />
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
                          Lab {item.kodeLab}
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
    padding: 20,
    paddingBottom: 36,
    gap: 14,
  },
  segmentRow: {
    flexDirection: 'row',
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.lg,
    padding: 4,
    gap: 4,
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
    minHeight: 40,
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
    padding: 14,
    gap: 8,
    ...Shadows.subtle,
  },
  csvHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  csvLabel: {
    fontFamily: Fonts.sansBold,
    fontSize: 13.5,
    color: Colors.light.text,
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
    minHeight: 110,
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
    padding: 16,
    gap: 14,
    ...Shadows.card,
  },
  singleTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  singleFields: {
    gap: 12,
  },
  rowTwo: {
    flexDirection: 'row',
    gap: 10,
  },
  col: {
    flex: 1,
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  chip: {
    flex: 1,
    minHeight: 40,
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