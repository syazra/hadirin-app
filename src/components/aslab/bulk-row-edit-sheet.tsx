import { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { TextField } from '@/components/ui/text-field';
import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { Colors, Fonts, Radii } from '@/constants/theme';
import {
  DAFTAR_KODE_LAB,
  type BarisBulkBase,
  type InputBulkAsisten,
  type InputBulkKelasLab,
  type InputBulkPraktikan,
  type JenisBulkInsert,
  type KodeLab,
} from '@/types';
import { formatNamaPraktikum, isKodeLabValid } from '@/utils/bulk-parser';

type AnyBarisBulk = BarisBulkBase<
  InputBulkKelasLab | InputBulkPraktikan | InputBulkAsisten
>;

interface BulkRowEditSheetProps {
  visible: boolean;
  jenis: JenisBulkInsert;
  baris: AnyBarisBulk | null;
  daftarNamaPraktikum?: string[];
  onTutup: () => void;
  onSimpanBaris: (barisBaru: AnyBarisBulk) => void;
}

export function BulkRowEditSheet({
  visible,
  jenis,
  baris,
  daftarNamaPraktikum = [],
  onTutup,
  onSimpanBaris,
}: BulkRowEditSheetProps) {
  const dataKelasAwal = (baris?.data ?? {}) as Partial<InputBulkKelasLab>;
  const dataOrangAwal = (baris?.data ?? {}) as Partial<
    InputBulkPraktikan & InputBulkAsisten
  >;

  // State khusus KELAS_LAB
  const [mataKuliah, setMataKuliah] = useState(dataKelasAwal.mataKuliah ?? '');
  const [kodeKelas, setKodeKelas] = useState(dataKelasAwal.kodeKelas ?? '');
  const [tahun, setTahun] = useState(
    dataKelasAwal.tahun !== undefined ? String(dataKelasAwal.tahun) : '2026',
  );
  const [kodeLab, setKodeLab] = useState<KodeLab>(dataKelasAwal.kodeLab ?? 'B');
  const [gracePeriodMenit, setGracePeriodMenit] = useState(
    dataKelasAwal.gracePeriodMenit !== undefined
      ? String(dataKelasAwal.gracePeriodMenit)
      : '15',
  );
  const [namaLab, setNamaLab] = useState(dataKelasAwal.namaLab ?? '');
  const [lokasiGedung, setLokasiGedung] = useState(
    dataKelasAwal.lokasiGedung ?? '',
  );
  const [latitude, setLatitude] = useState(
    dataKelasAwal.latitude !== undefined ? String(dataKelasAwal.latitude) : '',
  );
  const [longitude, setLongitude] = useState(
    dataKelasAwal.longitude !== undefined ? String(dataKelasAwal.longitude) : '',
  );
  const [radiusPresensi, setRadiusPresensi] = useState(
    dataKelasAwal.radiusPresensi !== undefined
      ? String(dataKelasAwal.radiusPresensi)
      : '',
  );

  // State khusus PRAKTIKAN & ASISTEN
  const [nim, setNim] = useState(dataOrangAwal.nim ?? '');
  const [nama, setNama] = useState(dataOrangAwal.nama ?? '');
  const [email, setEmail] = useState(dataOrangAwal.email ?? '');
  const [namaPraktikumAsisten, setNamaPraktikumAsisten] = useState(
    dataOrangAwal.namaPraktikum ?? '',
  );

  const simpan = () => {
    if (!baris) return;

    if (jenis === 'KELAS_LAB') {
      const mkClean = mataKuliah.trim();
      const kelasClean = kodeKelas.trim().toUpperCase();
      const tahunAngka = Number(tahun.trim());
      const graceAngka = Number(gracePeriodMenit.trim());
      const latitudeAngka =
        latitude.trim() === '' ? undefined : Number(latitude.trim().replace(',', '.'));
      const longitudeAngka =
        longitude.trim() === '' ? undefined : Number(longitude.trim().replace(',', '.'));
      const radiusAngka =
        radiusPresensi.trim() === ''
          ? undefined
          : Number(radiusPresensi.trim().replace(',', '.'));
      const errors: string[] = [];
      if (!mkClean) errors.push('Mata kuliah wajib diisi.');
      if (!kelasClean) errors.push('Kode kelas wajib diisi.');
      if (!Number.isInteger(tahunAngka) || tahunAngka < 2000) {
        errors.push('Tahun ajaran tidak valid.');
      }
      if (!isKodeLabValid(kodeLab)) {
        errors.push('Kode lab harus B, C, D, atau AP.');
      }
      if (
        !Number.isInteger(graceAngka) ||
        graceAngka < 0 ||
        graceAngka > 120
      ) {
        errors.push('Grace period harus bilangan bulat antara 0 hingga 120 menit.');
      }
      if (
        latitudeAngka !== undefined &&
        (!Number.isFinite(latitudeAngka) || latitudeAngka < -90 || latitudeAngka > 90)
      ) {
        errors.push('Latitude tidak valid.');
      }
      if (
        longitudeAngka !== undefined &&
        (!Number.isFinite(longitudeAngka) || longitudeAngka < -180 || longitudeAngka > 180)
      ) {
        errors.push('Longitude tidak valid.');
      }
      if (
        radiusAngka !== undefined &&
        (!Number.isFinite(radiusAngka) || radiusAngka < 1 || radiusAngka > 1000)
      ) {
        errors.push('Radius presensi harus antara 1 hingga 1000 meter.');
      }
      if (errors.length > 0) {
        Alert.alert('Data belum lengkap', errors.join('\n'));
        return;
      }

      const prevData = baris.data as Partial<InputBulkKelasLab>;
      const dataBaru: InputBulkKelasLab = {
        ...prevData,
        mataKuliah: mkClean,
        kodeKelas: kelasClean,
        tahun: tahunAngka,
        namaPraktikum: formatNamaPraktikum(mkClean, kelasClean, tahunAngka),
        kodeLab,
        gracePeriodMenit: graceAngka,
        namaLab: namaLab.trim() || undefined,
        lokasiGedung: lokasiGedung.trim() || undefined,
        latitude: latitudeAngka,
        longitude: longitudeAngka,
        radiusPresensi: radiusAngka,
      };

      onSimpanBaris({
        ...baris,
        data: dataBaru,
        lengkap: true,
        pesanError: [],
        status: 'ACCEPTED',
      });
      return;
    }

    const nimClean = nim.trim();
    const namaClean = nama.trim();
    const emailClean = email.trim().toLowerCase();
    const kelasClean = namaPraktikumAsisten.trim();

    const errors: string[] = [];
    if (!nimClean) errors.push('NIM wajib diisi.');
    if (!namaClean) errors.push('Nama wajib diisi.');
    if (!emailClean || !emailClean.includes('@')) {
      errors.push('Format email tidak valid.');
    }
    if (jenis === 'ASISTEN' && !kelasClean) {
      errors.push('Nama praktikum / kelas tujuan wajib diisi.');
    }

    if (errors.length > 0) {
      Alert.alert('Data belum lengkap', errors.join('\n'));
      return;
    }

    if (jenis === 'PRAKTIKAN') {
      const dataBaru: InputBulkPraktikan = {
        nim: nimClean,
        nama: namaClean,
        email: emailClean,
      };
      onSimpanBaris({
        ...baris,
        data: dataBaru,
        lengkap: true,
        pesanError: [],
        status: 'ACCEPTED',
      });
      return;
    }

    const dataBaru: InputBulkAsisten = {
      nim: nimClean,
      nama: namaClean,
      email: emailClean,
      namaPraktikum: kelasClean,
    };
    onSimpanBaris({
      ...baris,
      data: dataBaru,
      lengkap: true,
      pesanError: [],
      status: 'ACCEPTED',
    });
  };

  return (
    <BottomSheet
      visible={visible}
      onTutup={onTutup}
      accessibilityLabelTutup="Tutup ubah baris"
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.sheetContent}
      >
        <Text style={styles.heading}>
          Lengkapi Baris #{baris?.nomorBaris ?? '-'}
        </Text>

        {jenis === 'KELAS_LAB' ? (
          <View style={styles.fields}>
            <TextField
              label="Mata Kuliah"
              value={mataKuliah}
              placeholder="Contoh: Jaringan Komputer"
              onChangeText={setMataKuliah}
            />
            <View style={styles.rowTwo}>
              <View style={styles.col}>
                <TextField
                  label="Kode Kelas"
                  value={kodeKelas}
                  autoCapitalize="characters"
                  placeholder="C1"
                  onChangeText={setKodeKelas}
                />
              </View>
              <View style={styles.col}>
                <TextField
                  label="Tahun"
                  value={tahun}
                  keyboardType="number-pad"
                  placeholder="2026"
                  onChangeText={setTahun}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Kode Laboratorium</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {DAFTAR_KODE_LAB.map((kode) => {
                  const aktif = kodeLab === kode;
                  return (
                    <Pressable
                      key={kode}
                      onPress={() => setKodeLab(kode)}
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
              </ScrollView>
            </View>

            <View style={styles.fields}>
              <TextField
                label="Grace Period (menit)"
                value={gracePeriodMenit}
                keyboardType="number-pad"
                placeholder="15"
                onChangeText={setGracePeriodMenit}
              />
            </View>
            <View style={styles.rowTwo}>
              <View style={styles.col}>
                <TextField
                  label="Nama Lab (opsional)"
                  value={namaLab}
                  placeholder="Laboratorium B"
                  onChangeText={setNamaLab}
                />
              </View>
              <View style={styles.col}>
                <TextField
                  label="Gedung (opsional)"
                  value={lokasiGedung}
                  placeholder="Gedung E"
                  onChangeText={setLokasiGedung}
                />
              </View>
            </View>
            <View style={styles.rowTwo}>
              <View style={styles.col}>
                <TextField
                  label="Latitude"
                  value={latitude}
                  keyboardType="decimal-pad"
                  placeholder="-7.0482"
                  onChangeText={setLatitude}
                />
              </View>
              <View style={styles.col}>
                <TextField
                  label="Longitude"
                  value={longitude}
                  keyboardType="decimal-pad"
                  placeholder="110.4407"
                  onChangeText={setLongitude}
                />
              </View>
            </View>
            <TextField
              label="Radius Presensi (meter)"
              value={radiusPresensi}
              keyboardType="number-pad"
              placeholder="40"
              onChangeText={setRadiusPresensi}
            />
            <Text style={styles.helpText}>
              Denda tetap Rp{NOMINAL_DENDA_TETAP_RUPIAH.toLocaleString('id-ID')} diterapkan otomatis.
            </Text>
          </View>
        ) : (
          <View style={styles.fields}>
            <TextField
              label="NIM"
              value={nim}
              keyboardType="number-pad"
              placeholder="24060124130088"
              onChangeText={setNim}
            />
            <TextField
              label="Nama Lengkap"
              value={nama}
              placeholder="Nama mahasiswa"
              onChangeText={setNama}
            />
            <TextField
              label="Email"
              value={email}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="nama@hadirin.test"
              onChangeText={setEmail}
            />
            {jenis === 'ASISTEN' ? (
              <View style={styles.fieldGroup}>
                <TextField
                  label="Nama Praktikum / Kelas Tujuan"
                  value={namaPraktikumAsisten}
                  placeholder="Contoh: Jaringan Komputer C1 - 2026"
                  onChangeText={setNamaPraktikumAsisten}
                />
                {daftarNamaPraktikum.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chipRow}
                  >
                    {daftarNamaPraktikum.map((namaKelas) => {
                      const aktif =
                        namaPraktikumAsisten.trim().toLowerCase() ===
                        namaKelas.trim().toLowerCase();
                      return (
                        <Pressable
                          key={namaKelas}
                          onPress={() => setNamaPraktikumAsisten(namaKelas)}
                          style={[
                            styles.kelasChip,
                            aktif && styles.chipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.kelasChipText,
                              aktif && styles.chipTextActive,
                            ]}
                          >
                            {namaKelas}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>
            ) : null}
          </View>
        )}

        <View style={styles.actions}>
          <View style={styles.col}>
            <AppButton
              title="Batal"
              variant="outline"
              fullWidth
              onPress={onTutup}
            />
          </View>
          <View style={styles.col}>
            <AppButton
              title="Simpan & Accept"
              fullWidth
              onPress={simpan}
            />
          </View>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContent: {
    gap: 14,
    paddingBottom: 8,
  },
  heading: {
    fontFamily: Fonts.sansBold,
    fontSize: 18,
    color: Colors.light.text,
  },
  fields: {
    gap: 12,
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
    paddingVertical: 1,
  },
  chip: {
    minHeight: 40,
    minWidth: 82,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kelasChip: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: Radii.pill,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kelasChipText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: Colors.light.textSecondary,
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
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
});