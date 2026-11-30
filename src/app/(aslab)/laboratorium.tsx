import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import LaboratoryPickerMap from '@/components/maps/laboratory-picker-map';
import { AppButton } from '@/components/ui/app-button';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  IconArchive,
  IconCheck,
  IconCheckCircle,
  IconCrosshair,
  IconEdit,
  IconFlask,
  IconMapPin,
  IconPlus,
  IconTrash,
} from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import {
  EnterView,
  LivePulseDot,
  PressableScale,
} from '@/components/ui/motion';
import { TextField } from '@/components/ui/text-field';
import { getStaggerDelay } from '@/constants/motion';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useLaboratorium } from '@/hooks/use-laboratorium';
import {
  DAFTAR_KODE_LAB,
  type KodeLab,
  type Laboratorium,
} from '@/types';

const KOSONG = {
  kodeLab: '' as string,
  nama: '',
  lokasiGedung: '',
  latitude: '',
  longitude: '',
  radiusPresensi: '',
  aktif: true,
};

function parseAngkaDesimal(teks: string): number {
  return Number(teks.trim().replace(',', '.'));
}

function isKodeLabValid(nilai: string): nilai is KodeLab {
  return (DAFTAR_KODE_LAB as readonly string[]).includes(nilai);
}

export default function LaboratoriumScreen() {
  const {
    daftarLaboratorium,
    loading,
    error,
    muatData,
    tambah,
    ubah,
    hapus,
    ubahStatusAktif,
  } = useLaboratorium();

  const [form, setForm] = useState(KOSONG);
  const [editId, setEditId] = useState<string | null>(null);
  const [sheetTerbuka, setSheetTerbuka] = useState(false);
  const [menyimpan, setMenyimpan] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [konfirmasiStatus, setKonfirmasiStatus] = useState<{
    lab: Laboratorium;
    aktifBaru: boolean;
  } | null>(null);
  const [labDihapus, setLabDihapus] = useState<Laboratorium | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const jumlahAktif = daftarLaboratorium.filter((item) => item.aktif).length;

  const bukaTambah = () => {
    setEditId(null);
    setForm(KOSONG);
    setSheetTerbuka(true);
  };

  const mulaiEdit = (lab: Laboratorium) => {
    setEditId(lab.idLab);
    setForm({
      kodeLab: lab.kodeLab,
      nama: lab.nama,
      lokasiGedung: lab.lokasiGedung,
      latitude: String(lab.latitude),
      longitude: String(lab.longitude),
      radiusPresensi: String(lab.radiusPresensi),
      aktif: lab.aktif,
    });
    setSheetTerbuka(true);
  };

  const tutupSheet = () => {
    if (menyimpan) return;
    setSheetTerbuka(false);
    setEditId(null);
    setForm(KOSONG);
  };

  const simpan = async () => {
    if (menyimpan) return;

    const kodeLabNormal = form.kodeLab.trim().toUpperCase();
    if (!isKodeLabValid(kodeLabNormal)) {
      Alert.alert(
        'Kode lab tidak valid',
        `Pilih kode laboratorium yang valid (${DAFTAR_KODE_LAB.join(', ')}).`,
      );
      return;
    }

    if (!form.latitude.trim() || !form.longitude.trim()) {
      Alert.alert(
        'Lokasi belum dipilih',
        'Pilih titik laboratorium pada peta atau isi koordinat secara manual.',
      );
      return;
    }

    const latitude = parseAngkaDesimal(form.latitude);
    const longitude = parseAngkaDesimal(form.longitude);
    const radiusPresensi = parseAngkaDesimal(form.radiusPresensi);

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(radiusPresensi)
    ) {
      Alert.alert(
        'Input tidak valid',
        'Pastikan koordinat dan radius berupa angka yang valid.',
      );
      return;
    }

    const data = {
      kodeLab: kodeLabNormal,
      nama: form.nama,
      lokasiGedung: form.lokasiGedung,
      latitude,
      longitude,
      radiusPresensi,
      aktif: form.aktif,
    };

    setMenyimpan(true);
    try {
      const hasil = editId ? await ubah(editId, data) : await tambah(data);
      if (hasil.ok) {
        setSheetTerbuka(false);
        setForm(KOSONG);
        setEditId(null);
        Alert.alert(
          'Berhasil',
          editId ? 'Laboratorium diperbarui.' : 'Laboratorium ditambahkan.',
        );
      } else {
        Alert.alert('Gagal', hasil.pesan);
      }
    } finally {
      setMenyimpan(false);
    }
  };

  const jalankanToggleStatus = async (lab: Laboratorium, aktifBaru: boolean) => {
    if (togglingId) return;
    setTogglingId(lab.idLab);
    try {
      const hasil = await ubahStatusAktif(lab, aktifBaru);
      if (hasil.ok) {
        if (editId === lab.idLab) {
          setForm((old) => ({ ...old, aktif: aktifBaru }));
        }
        setKonfirmasiStatus(null);
      } else {
        Alert.alert('Gagal', hasil.pesan);
      }
    } finally {
      setTogglingId(null);
    }
  };

  const jalankanHapus = async (lab: Laboratorium) => {
    if (deletingId) return;
    setDeletingId(lab.idLab);
    try {
      const hasil = await hapus(lab.idLab);
      setLabDihapus(null);
      if (hasil.ok) {
        Alert.alert('Berhasil', `${lab.nama} telah dihapus.`);
      } else {
        Alert.alert('Tidak dapat menghapus', hasil.pesan);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const renderField = (
    label: string,
    key: Exclude<keyof typeof form, 'aktif' | 'kodeLab'>,
    numeric = false,
    placeholder = '',
  ) => (
    <TextField
      label={label}
      value={String(form[key])}
      placeholder={placeholder}
      keyboardType={numeric ? 'decimal-pad' : 'default'}
      editable={!menyimpan}
      onChangeText={(value) => setForm((old) => ({ ...old, [key]: value }))}
    />
  );

  const initialLat = parseAngkaDesimal(form.latitude);
  const initialLng = parseAngkaDesimal(form.longitude);

  return (
    <>
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.topBar}>
          <View style={styles.summaryPill}>
            <IconFlask size={15} color={Colors.light.brandMid} />
            <Text style={styles.summaryText}>
              {jumlahAktif} Lab Aktif
            </Text>
          </View>

          <PressableScale
            onPress={bukaTambah}
            scaleTo={0.94}
            accessibilityRole="button"
            accessibilityLabel="Tambah laboratorium"
            style={styles.addButton}
          >
            <IconPlus size={16} color="#FFFFFF" strokeWidth={2.4} />
            <Text style={styles.addButtonText}>Tambah</Text>
          </PressableScale>
        </View>

        {loading ? (
          <LoadingState pesan="Memuat daftar laboratorium..." />
        ) : error ? (
          <ErrorState
            judul="Gagal memuat laboratorium"
            pesan={error}
            onCobaLagi={() => void muatData()}
          />
        ) : daftarLaboratorium.length === 0 ? (
          <View style={styles.emptyWrap}>
            <EmptyState
              judul="Belum ada laboratorium"
              pesan="Tambahkan lokasi laboratorium untuk validasi presensi."
              icon={<IconFlask size={26} color={Colors.light.brandMid} />}
            />
          </View>
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {daftarLaboratorium.map((lab, index) => (
              <EnterView
                key={lab.idLab}
                delay={getStaggerDelay(index)}
                animateLayout
              >
                <View style={styles.card}>
                  <View style={styles.cardTop}>
                    <View style={styles.codeTile}>
                      <Text style={styles.codeText} numberOfLines={1}>
                        {lab.kodeLab}
                      </Text>
                    </View>

                    <View style={styles.titleWrap}>
                      <Text style={styles.labName} numberOfLines={2}>
                        {lab.nama}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.statusBadge,
                        lab.aktif ? styles.statusActive : styles.statusInactive,
                      ]}
                    >
                      {lab.aktif ? (
                        <LivePulseDot color={Colors.light.success} size={6} />
                      ) : (
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: Colors.light.warning },
                          ]}
                        />
                      )}
                      <Text
                        style={[
                          styles.statusText,
                          {
                            color: lab.aktif
                              ? Colors.light.success
                              : Colors.light.warning,
                          },
                        ]}
                      >
                        {lab.aktif ? 'Aktif' : 'Nonaktif'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.chipsRow}>
                    <View style={styles.infoChip}>
                      <IconMapPin size={13} color={Colors.light.teal} />
                      <Text style={styles.infoChipText} numberOfLines={1}>
                        {lab.lokasiGedung}
                      </Text>
                    </View>

                    <View style={styles.infoChip}>
                      <IconCrosshair size={13} color={Colors.light.warm} />
                      <Text style={styles.infoChipText}>
                        Radius {lab.radiusPresensi}m
                      </Text>
                    </View>
                  </View>

                  <View style={styles.coordPill}>
                    <Text style={styles.coordText}>
                      {lab.latitude.toFixed(6)}, {lab.longitude.toFixed(6)}
                    </Text>
                  </View>

                  <View style={styles.cardFooter}>
                    <PressableScale
                      onPress={() => mulaiEdit(lab)}
                      scaleTo={0.94}
                      style={styles.editPill}
                    >
                      <IconEdit size={13.5} color={Colors.light.text} />
                      <Text style={styles.editText}>Ubah</Text>
                    </PressableScale>

                    <PressableScale
                      disabled={togglingId === lab.idLab}
                      scaleTo={0.94}
                      onPress={() =>
                        setKonfirmasiStatus({
                          lab,
                          aktifBaru: !lab.aktif,
                        })
                      }
                      style={[
                        lab.aktif ? styles.deactivatePill : styles.activatePill,
                        togglingId === lab.idLab && styles.disabled,
                      ]}
                    >
                      {lab.aktif ? (
                        <IconArchive size={13.5} color={Colors.light.warning} />
                      ) : (
                        <IconCheckCircle
                          size={13.5}
                          color={Colors.light.success}
                        />
                      )}
                      <Text
                        style={
                          lab.aktif ? styles.deactivateText : styles.activateText
                        }
                      >
                        {togglingId === lab.idLab
                          ? 'Memproses...'
                          : lab.aktif
                            ? 'Nonaktifkan'
                            : 'Aktifkan'}
                      </Text>
                    </PressableScale>

                    <PressableScale
                      disabled={deletingId === lab.idLab}
                      scaleTo={0.94}
                      onPress={() => setLabDihapus(lab)}
                      style={[
                        styles.deletePill,
                        deletingId === lab.idLab && styles.disabled,
                      ]}
                    >
                      <IconTrash size={13.5} color={Colors.light.danger} />
                      <Text style={styles.deleteText}>Hapus</Text>
                    </PressableScale>
                  </View>
                </View>
              </EnterView>
            ))}
          </ScrollView>
        )}
      </SafeAreaView>

      <BottomSheet
        visible={sheetTerbuka}
        onTutup={tutupSheet}
        nonaktifTutup={menyimpan}
        denganKeyboard
        accessibilityLabelTutup="Tutup form laboratorium"
      >
        <View style={styles.sheetWrap}>
          <Text style={styles.heading}>
            {editId ? 'Edit Laboratorium' : 'Tambah Laboratorium'}
          </Text>

          <View style={styles.sheetBody}>
            <View style={styles.field}>
              <Text style={styles.label}>Kode laboratorium</Text>
              <View style={styles.kodeChipRow}>
                {DAFTAR_KODE_LAB.map((kode) => {
                  const terpilih = form.kodeLab.trim().toUpperCase() === kode;
                  return (
                    <Pressable
                      key={kode}
                      disabled={menyimpan}
                      onPress={() =>
                        setForm((old) => ({ ...old, kodeLab: kode }))
                      }
                      style={[
                        styles.kodeChip,
                        terpilih && styles.kodeChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.kodeChipText,
                          terpilih && styles.kodeChipTextActive,
                        ]}
                      >
                        {kode}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {renderField(
              'Nama laboratorium',
              'nama',
              false,
              'Contoh: Lab Informatika B',
            )}
            {renderField(
              'Lokasi gedung',
              'lokasiGedung',
              false,
              'Contoh: Gedung E Lt. 2',
            )}

            <View style={styles.field}>
              <Text style={styles.label}>Koordinat</Text>
              <Pressable
                style={({ pressed }) => [
                  styles.pickButton,
                  pressed && styles.pressed,
                ]}
                onPress={() => setPickerVisible(true)}
              >
                <IconMapPin size={16} color={Colors.light.primary} />
                <Text style={styles.pickButtonText}>Pilih Titik pada Peta</Text>
              </Pressable>
            </View>

            <View style={styles.coordInputsRow}>
              <View style={styles.coordInputCol}>
                {renderField('Latitude', 'latitude', true, '-7.0482')}
              </View>
              <View style={styles.coordInputCol}>
                {renderField('Longitude', 'longitude', true, '110.4407')}
              </View>
            </View>

            {renderField('Radius presensi (meter)', 'radiusPresensi', true, '40')}

            <Pressable
              style={styles.switchRow}
              onPress={() => setForm((old) => ({ ...old, aktif: !old.aktif }))}
            >
              <View
                style={[
                  styles.checkCircle,
                  form.aktif && styles.checkCircleActive,
                ]}
              >
                {form.aktif ? (
                  <IconCheck size={13} color="#FFFFFF" strokeWidth={2.5} />
                ) : null}
              </View>
              <Text style={styles.switchText}>
                Status laboratorium: {form.aktif ? 'Aktif' : 'Nonaktif'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.sheetActions}>
            <View style={styles.actionFlex}>
              <AppButton
                title="Batal"
                variant="outline"
                fullWidth
                disabled={menyimpan}
                onPress={tutupSheet}
              />
            </View>
            <View style={styles.actionFlex}>
              <Pressable
                style={({ pressed }) => [
                  styles.primaryBtn,
                  menyimpan && styles.disabled,
                  pressed && styles.pressed,
                ]}
                disabled={menyimpan}
                onPress={() => void simpan()}
              >
                {menyimpan ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.primaryText}>
                    {editId ? 'Simpan' : 'Tambah Lab'}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </BottomSheet>

      <ConfirmSheet
        visible={konfirmasiStatus !== null}
        judul={
          konfirmasiStatus?.aktifBaru
            ? 'Aktifkan kembali laboratorium?'
            : 'Nonaktifkan laboratorium?'
        }
        pesan={
          konfirmasiStatus
            ? konfirmasiStatus.aktifBaru
              ? `${konfirmasiStatus.lab.nama} akan tersedia kembali untuk dipilih pada kelas dan sesi praktikum.`
              : `${konfirmasiStatus.lab.nama} tidak akan dapat dipilih untuk sesi baru, namun riwayat sesi lama tetap aman.`
            : ''
        }
        labelKonfirmasi={
          konfirmasiStatus?.aktifBaru ? 'Aktifkan' : 'Nonaktifkan'
        }
        labelLoading="Memproses…"
        loading={
          konfirmasiStatus !== null && togglingId === konfirmasiStatus.lab.idLab
        }
        destructive={!konfirmasiStatus?.aktifBaru}
        onKonfirmasi={() => {
          if (konfirmasiStatus) {
            void jalankanToggleStatus(
              konfirmasiStatus.lab,
              konfirmasiStatus.aktifBaru,
            );
          }
        }}
        onBatal={() => {
          if (!togglingId) setKonfirmasiStatus(null);
        }}
      />

      <ConfirmSheet
        visible={labDihapus !== null}
        judul="Hapus laboratorium?"
        pesan={
          labDihapus
            ? `Data ${labDihapus.nama} akan dihapus permanen jika sudah tidak memiliki kelas atau sesi aktif.`
            : ''
        }
        labelKonfirmasi="Hapus"
        labelLoading="Menghapus…"
        loading={labDihapus !== null && deletingId === labDihapus.idLab}
        destructive
        onKonfirmasi={() => {
          if (labDihapus) {
            void jalankanHapus(labDihapus);
          }
        }}
        onBatal={() => {
          if (!deletingId) setLabDihapus(null);
        }}
      />

      <LaboratoryPickerMap
        visible={pickerVisible}
        initialCoordinate={
          form.latitude.trim() &&
          form.longitude.trim() &&
          Number.isFinite(initialLat) &&
          Number.isFinite(initialLng)
            ? {
                latitude: initialLat,
                longitude: initialLng,
              }
            : null
        }
        onClose={() => setPickerVisible(false)}
        onConfirm={(coordinate) => {
          setForm((old) => ({
            ...old,
            latitude: String(coordinate.latitude),
            longitude: String(coordinate.longitude),
          }));
          setPickerVisible(false);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: Radii.pill,
    paddingHorizontal: 13,
    paddingVertical: 8,
    ...Shadows.subtle,
  },
  summaryText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    ...Shadows.primaryGlow,
  },
  addButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  emptyWrap: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 32,
    gap: 14,
  },
  card: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.xl - 2,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 16,
    gap: 12,
    ...Shadows.card,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  codeTile: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 10,
    borderRadius: 13,
    backgroundColor: Colors.light.brandMidSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeText: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.brandMid,
  },
  titleWrap: {
    flex: 1,
  },
  labName: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    lineHeight: 21,
    color: Colors.light.text,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.pill,
  },
  statusActive: {
    backgroundColor: Colors.light.successSoft,
  },
  statusInactive: {
    backgroundColor: Colors.light.warningSoft,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  infoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.light.backgroundElement,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    maxWidth: '100%',
  },
  infoChipText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: Colors.light.textSecondary,
    flexShrink: 1,
  },
  coordPill: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.sm,
  },
  coordText: {
    fontFamily: Fonts.mono,
    fontSize: 11.5,
    color: Colors.light.primary,
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  editPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.backgroundElement,
  },
  editText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.text,
  },
  deactivatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.warningSoft,
  },
  deactivateText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.warning,
  },
  activatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.successSoft,
  },
  activateText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.success,
  },
  deletePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.dangerSoft,
  },
  deleteText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.danger,
  },
  sheetWrap: {
    gap: 14,
  },
  heading: {
    fontFamily: Fonts.sansBold,
    fontSize: 19,
    color: Colors.light.text,
  },
  sheetBody: {
    gap: 12,
    paddingBottom: 6,
  },
  field: {
    gap: 7,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  kodeChipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kodeChip: {
    flex: 1,
    minHeight: 42,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kodeChipActive: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  kodeChipText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
  },
  kodeChipTextActive: {
    color: Colors.light.primary,
  },
  pickButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.light.primarySoft,
    padding: 12,
    borderRadius: Radii.md,
  },
  pickButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.primary,
  },
  coordInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  coordInputCol: {
    flex: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleActive: {
    backgroundColor: Colors.light.primary,
    borderColor: Colors.light.primary,
  },
  switchText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  sheetActions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionFlex: {
    flex: 1,
  },
  primaryBtn: {
    minHeight: 50,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    ...Shadows.primaryGlow,
  },
  primaryText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.6,
  },
});