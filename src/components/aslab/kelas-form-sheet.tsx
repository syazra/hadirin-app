import { ComponentRef, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { BottomSheet } from '@/components/ui/bottom-sheet';
import {
  DropdownSelect,
  type DropdownOption,
} from '@/components/ui/dropdown-select';
import { IconCheck } from '@/components/ui/icons';
import {
  DAFTAR_HARI_PRAKTIKUM,
  MAKS_ASISTEN_PER_KELAS,
  NOMINAL_DENDA_TETAP_RUPIAH,
} from '@/constants/kelas';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type { Kelas, Laboratorium, Pengguna } from '@/types';
import {
  ambilDaftarAsistenKelas,
  cekBentrokJadwalKelas,
  hitungJamSelesaiOtomatis,
  validasiJadwalKelas,
} from '@/utils/validasi-form';

const MAKS_NAMA = 80;
const GRACE_PERIOD_MAKS_MENIT = 120;

export type NilaiFormKelas = {
  namaPraktikum: string;
  mataKuliah: string;
  kodeKelas: string;
  tahun: number;
  hari: string;
  jamMulai: string;
  jamSelesai: string;
  asistenUid: string;
  asistenUids: string[];
  labId: string;
  gracePeriodMenit: number;
};

type KelasFormSheetProps = {
  visible: boolean;
  mode?: 'tambah' | 'ubah';
  kelasAwal?: Kelas | null;
  daftarKelas?: Kelas[];
  daftarLab?: Laboratorium[];
  daftarAsisten?: Pengguna[];
  loading?: boolean;
  errorPesan?: string | null;
  onSubmit: (nilai: NilaiFormKelas) => void;
  onTutup: () => void;
};

type FieldFokus =
  | 'nama'
  | 'kelas'
  | 'tahun'
  | 'jamMulai'
  | 'jamSelesai'
  | 'grace'
  | null;

function pecahNamaPraktikum(namaLengkap: string, tahunSekarang: number) {
  const match = /^(.+?)\s+([A-Za-z0-9]{2})\s*-\s*(\d{4})$/.exec(
    namaLengkap.trim(),
  );
  if (match) {
    return {
      nama: match[1].trim(),
      kelasHuruf: match[2].toUpperCase(),
      tahun: match[3],
    };
  }
  return {
    nama: namaLengkap.trim(),
    kelasHuruf: '',
    tahun: String(tahunSekarang),
  };
}

function formatInputJam(teks: string): string {
  const digit = teks.replace(/[^0-9]/g, '').slice(0, 4);
  if (digit.length <= 2) return digit;
  return `${digit.slice(0, 2)}:${digit.slice(2)}`;
}

export function KelasFormSheet({
  visible,
  mode = 'tambah',
  kelasAwal = null,
  daftarKelas = [],
  daftarLab = [],
  daftarAsisten = [],
  loading = false,
  errorPesan = null,
  onSubmit,
  onTutup,
}: KelasFormSheetProps) {
  const tahunSekarang = new Date().getFullYear();
  const awalTerpecah = pecahNamaPraktikum(
    kelasAwal?.namaPraktikum ?? '',
    tahunSekarang,
  );
  const asistenAwalList = kelasAwal ? ambilDaftarAsistenKelas(kelasAwal) : [];

  const [nama, setNama] = useState(kelasAwal?.mataKuliah ?? awalTerpecah.nama);
  const [kelasHuruf, setKelasHuruf] = useState(
    kelasAwal?.kodeKelas ?? awalTerpecah.kelasHuruf,
  );
  const [tahunTeks, setTahunTeks] = useState(
    kelasAwal?.tahun !== undefined
      ? String(kelasAwal.tahun)
      : awalTerpecah.tahun,
  );
  const [hari, setHari] = useState<string>(kelasAwal?.hari ?? 'Senin');
  const [jamMulai, setJamMulai] = useState<string>(
    kelasAwal?.jamMulai ?? '08:00',
  );
  const [jamSelesai, setJamSelesai] = useState<string>(
    kelasAwal?.jamSelesai ?? '10:00',
  );
  const [jamSelesaiDieditManual, setJamSelesaiDieditManual] = useState(false);
  const [asistenUids, setAsistenUids] = useState<string[]>(asistenAwalList);
  const [labId, setLabId] = useState<string>(kelasAwal?.labId ?? '');
  const [graceTeks, setGraceTeks] = useState(
    String(kelasAwal?.gracePeriodMenit ?? 15),
  );
  const [errorLokal, setErrorLokal] = useState<string | null>(null);
  const [fieldFokus, setFieldFokus] = useState<FieldFokus>(null);

  const inputNamaRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputKelasRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputTahunRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputJamMulaiRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputJamSelesaiRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputGraceRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [prevKelasAwal, setPrevKelasAwal] = useState(kelasAwal);

  if (visible !== prevVisible || kelasAwal !== prevKelasAwal) {
    setPrevVisible(visible);
    setPrevKelasAwal(kelasAwal);
    if (visible) {
      const parsed = pecahNamaPraktikum(
        kelasAwal?.namaPraktikum ?? '',
        tahunSekarang,
      );
      setNama(kelasAwal?.mataKuliah ?? parsed.nama);
      setKelasHuruf(kelasAwal?.kodeKelas ?? parsed.kelasHuruf);
      setTahunTeks(
        kelasAwal?.tahun !== undefined
          ? String(kelasAwal.tahun)
          : parsed.tahun,
      );
      setHari(kelasAwal?.hari ?? 'Senin');
      const mulaiAwal = kelasAwal?.jamMulai ?? '08:00';
      setJamMulai(mulaiAwal);
      setJamSelesai(
        kelasAwal?.jamSelesai ?? hitungJamSelesaiOtomatis(mulaiAwal),
      );
      setJamSelesaiDieditManual(Boolean(kelasAwal?.jamSelesai));
      setAsistenUids(kelasAwal ? ambilDaftarAsistenKelas(kelasAwal) : []);
      setLabId(kelasAwal?.labId ?? '');
      setGraceTeks(String(kelasAwal?.gracePeriodMenit ?? 15));
      setErrorLokal(null);
      setFieldFokus(null);
    }
  }

  const namaBersih = nama.trim();
  const kelasBersih = kelasHuruf.trim().toUpperCase();
  const tahunAngka = Number(tahunTeks.trim());
  const namaGabungan = `${namaBersih} ${kelasBersih} - ${tahunAngka}`;

  const asistenBentrokMap = useMemo(() => {
    const peta: Record<string, string> = {};
    for (const asisten of daftarAsisten) {
      const kelasMilikAsisten = daftarKelas.filter(
        (k) =>
          !k.diarsipkan &&
          (!kelasAwal || k.idKelas !== kelasAwal.idKelas) &&
          ambilDaftarAsistenKelas(k).includes(asisten.uid),
      );
      const bentrok = cekBentrokJadwalKelas(
        {
          idKelas: kelasAwal?.idKelas ?? '',
          hari,
          jamMulai,
          jamSelesai,
        },
        kelasMilikAsisten,
      );
      if (bentrok) {
        peta[asisten.uid] =
          `${bentrok.namaPraktikum} (${bentrok.hari} ${bentrok.jamMulai}–${bentrok.jamSelesai})`;
      }
    }
    return peta;
  }, [daftarAsisten, daftarKelas, kelasAwal, hari, jamMulai, jamSelesai]);

  const opsiHari: DropdownOption[] = useMemo(
    () =>
      DAFTAR_HARI_PRAKTIKUM.map((item) => ({
        value: item,
        label: item,
      })),
    [],
  );

  const opsiLab: DropdownOption[] = useMemo(
    () =>
      daftarLab
        .filter((lab) => lab.aktif)
        .map((lab) => ({
          value: lab.idLab,
          label: lab.namaLab?.trim() || lab.nama,
          subtitle: lab.lokasiGedung,
        })),
    [daftarLab],
  );

  const toggleAsisten = (uid: string) => {
    if (loading) return;
    setErrorLokal(null);
    setAsistenUids((prev) => {
      if (prev.includes(uid)) {
        return prev.filter((item) => item !== uid);
      }
      if (prev.length >= MAKS_ASISTEN_PER_KELAS) {
        setErrorLokal(
          `Maksimal ${MAKS_ASISTEN_PER_KELAS} asisten untuk setiap kelas.`,
        );
        return prev;
      }
      return [...prev, uid];
    });
  };

  const graceAngka = graceTeks.trim() === '' ? 0 : Number(graceTeks.trim());
  const asistenSama =
    asistenUids.length === asistenAwalList.length &&
    asistenUids.every((uid, idx) => uid === asistenAwalList[idx]);

  const tidakBerubah =
    mode === 'ubah' &&
    kelasAwal !== null &&
    namaGabungan === kelasAwal.namaPraktikum.trim() &&
    hari === (kelasAwal.hari ?? '') &&
    jamMulai === (kelasAwal.jamMulai ?? '') &&
    jamSelesai === (kelasAwal.jamSelesai ?? '') &&
    asistenSama &&
    labId === (kelasAwal.labId ?? '') &&
    Number.isInteger(graceAngka) &&
    graceAngka === kelasAwal.gracePeriodMenit;

  const tombolNonaktif = loading || tidakBerubah;
  const pesanError = errorLokal ?? errorPesan;

  const kirim = () => {
    if (loading) return;

    if (namaBersih.length === 0) {
      setErrorLokal('Nama praktikum wajib diisi.');
      return;
    }

    if (!/^[A-Z0-9]{2}$/.test(kelasBersih)) {
      setErrorLokal('Kode kelas harus 2 huruf (contoh: A1, A2, D2).');
      return;
    }

    if (!Number.isInteger(tahunAngka) || tahunAngka !== tahunSekarang) {
      setErrorLokal(
        `Tahun harus sama dengan tahun berjalan (${tahunSekarang}).`,
      );
      return;
    }

    const errJadwal = validasiJadwalKelas(hari, jamMulai, jamSelesai);
    if (errJadwal) {
      setErrorLokal(errJadwal);
      return;
    }

    if (asistenUids.length === 0) {
      setErrorLokal('Minimal pilih 1 asisten praktikum.');
      return;
    }

    if (asistenUids.length > MAKS_ASISTEN_PER_KELAS) {
      setErrorLokal(
        `Maksimal ${MAKS_ASISTEN_PER_KELAS} asisten untuk setiap kelas.`,
      );
      return;
    }

    for (const uid of asistenUids) {
      if (asistenBentrokMap[uid]) {
        const profil = daftarAsisten.find((a) => a.uid === uid);
        const labelAsisten = profil
          ? profil.nim
            ? `${profil.nama} (${profil.nim})`
            : profil.nama
          : 'Asisten';
        setErrorLokal(
          `Jadwal asisten ${labelAsisten} bentrok dengan ${asistenBentrokMap[uid]}.`,
        );
        return;
      }
    }

    const labTerpilih = daftarLab.find(
      (lab) => lab.idLab === labId && lab.aktif,
    );
    if (!labTerpilih) {
      setErrorLokal('Laboratorium aktif wajib dipilih.');
      return;
    }

    if (
      !Number.isInteger(graceAngka) ||
      graceAngka < 0 ||
      graceAngka > GRACE_PERIOD_MAKS_MENIT
    ) {
      setErrorLokal(
        `Grace period harus antara 0 hingga ${GRACE_PERIOD_MAKS_MENIT} menit.`,
      );
      return;
    }

    if (tidakBerubah) return;

    setErrorLokal(null);
    onSubmit({
      namaPraktikum: namaGabungan,
      mataKuliah: namaBersih,
      kodeKelas: kelasBersih,
      tahun: tahunAngka,
      hari,
      jamMulai,
      jamSelesai,
      asistenUid: asistenUids[0] ?? '',
      asistenUids,
      labId,
      gracePeriodMenit: graceAngka,
    });
  };

  const judul = mode === 'tambah' ? 'Tambah Praktikum' : 'Ubah kelas';
  const labelSimpan = mode === 'tambah' ? 'Simpan kelas' : 'Simpan perubahan';

  return (
    <BottomSheet
      visible={visible}
      onTutup={onTutup}
      nonaktifTutup={loading}
      denganKeyboard
      onSetelahTampil={() => {
        if (mode === 'tambah') {
          inputNamaRef.current?.focus();
        }
      }}
      accessibilityLabelTutup="Tutup form kelas"
    >
      <ScrollView
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollContent}
      >
        <Text style={styles.judul} accessibilityRole="header">
          {judul}
        </Text>

        <Text style={styles.label}>Nama praktikum</Text>
        <TextInput
          ref={inputNamaRef}
          value={nama}
          onChangeText={(teks) => {
            setNama(teks);
            if (errorLokal) setErrorLokal(null);
          }}
          onFocus={() => setFieldFokus('nama')}
          onBlur={() => setFieldFokus(null)}
          onSubmitEditing={() => inputKelasRef.current?.focus()}
          editable={!loading}
          maxLength={MAKS_NAMA}
          placeholder="Contoh: Basis Data"
          placeholderTextColor={Colors.light.textSecondary}
          returnKeyType="next"
          autoCapitalize="words"
          accessibilityLabel="Nama praktikum"
          style={[
            styles.input,
            fieldFokus === 'nama' && styles.inputFokus,
            loading && styles.inputNonaktif,
          ]}
        />

        <View style={styles.barisGanda}>
          <View style={styles.kolom}>
            <Text style={styles.label}>Kelas (2 huruf)</Text>
            <TextInput
              ref={inputKelasRef}
              value={kelasHuruf}
              onChangeText={(teks) => {
                const bersih = teks
                  .replace(/[^a-zA-Z0-9]/g, '')
                  .toUpperCase()
                  .slice(0, 2);
                setKelasHuruf(bersih);
                if (errorLokal) setErrorLokal(null);
              }}
              onFocus={() => setFieldFokus('kelas')}
              onBlur={() => setFieldFokus(null)}
              onSubmitEditing={() => inputTahunRef.current?.focus()}
              editable={!loading}
              maxLength={2}
              placeholder="A1"
              placeholderTextColor={Colors.light.textSecondary}
              returnKeyType="next"
              autoCapitalize="characters"
              accessibilityLabel="Kode kelas 2 huruf"
              style={[
                styles.input,
                fieldFokus === 'kelas' && styles.inputFokus,
                loading && styles.inputNonaktif,
              ]}
            />
          </View>

          <View style={styles.kolom}>
            <Text style={styles.label}>Tahun</Text>
            <TextInput
              ref={inputTahunRef}
              value={tahunTeks}
              onChangeText={(teks) => {
                setTahunTeks(teks.replace(/[^0-9]/g, '').slice(0, 4));
                if (errorLokal) setErrorLokal(null);
              }}
              onFocus={() => setFieldFokus('tahun')}
              onBlur={() => setFieldFokus(null)}
              onSubmitEditing={() => inputJamMulaiRef.current?.focus()}
              editable={!loading}
              keyboardType="number-pad"
              maxLength={4}
              placeholder={String(tahunSekarang)}
              placeholderTextColor={Colors.light.textSecondary}
              returnKeyType="next"
              accessibilityLabel="Tahun kelas"
              style={[
                styles.input,
                fieldFokus === 'tahun' && styles.inputFokus,
                loading && styles.inputNonaktif,
              ]}
            />
          </View>
        </View>

        <View style={styles.dropdownWrap}>
          <DropdownSelect
            label="Hari praktikum"
            placeholder="Pilih hari"
            options={opsiHari}
            selectedValue={hari}
            onSelect={(nilai) => {
              setHari(nilai);
              if (errorLokal) setErrorLokal(null);
            }}
            disabled={loading}
          />
        </View>

        <View style={styles.barisGanda}>
          <View style={styles.kolom}>
            <Text style={styles.label}>Jam mulai</Text>
            <TextInput
              ref={inputJamMulaiRef}
              value={jamMulai}
              onChangeText={(teks) => {
                const formatted = formatInputJam(teks);
                setJamMulai(formatted);
                if (!jamSelesaiDieditManual && formatted.length === 5) {
                  const otomatis = hitungJamSelesaiOtomatis(formatted);
                  if (otomatis) setJamSelesai(otomatis);
                }
                if (errorLokal) setErrorLokal(null);
              }}
              onFocus={() => setFieldFokus('jamMulai')}
              onBlur={() => setFieldFokus(null)}
              onSubmitEditing={() => inputJamSelesaiRef.current?.focus()}
              editable={!loading}
              keyboardType="number-pad"
              maxLength={5}
              placeholder="08:00"
              placeholderTextColor={Colors.light.textSecondary}
              returnKeyType="next"
              accessibilityLabel="Jam mulai praktikum"
              style={[
                styles.input,
                fieldFokus === 'jamMulai' && styles.inputFokus,
                loading && styles.inputNonaktif,
              ]}
            />
          </View>

          <View style={styles.kolom}>
            <Text style={styles.label}>Jam selesai (+2 jam)</Text>
            <TextInput
              ref={inputJamSelesaiRef}
              value={jamSelesai}
              onChangeText={(teks) => {
                const formatted = formatInputJam(teks);
                setJamSelesai(formatted);
                setJamSelesaiDieditManual(true);
                if (errorLokal) setErrorLokal(null);
              }}
              onFocus={() => setFieldFokus('jamSelesai')}
              onBlur={() => setFieldFokus(null)}
              onSubmitEditing={() => inputGraceRef.current?.focus()}
              editable={!loading}
              keyboardType="number-pad"
              maxLength={5}
              placeholder="10:00"
              placeholderTextColor={Colors.light.textSecondary}
              returnKeyType="next"
              accessibilityLabel="Jam selesai praktikum"
              style={[
                styles.input,
                fieldFokus === 'jamSelesai' && styles.inputFokus,
                loading && styles.inputNonaktif,
              ]}
            />
          </View>
        </View>
        <Text style={styles.bantuan}>
          Otomatis terisi +2 jam dari jam mulai, namun tetap dapat disesuaikan.
        </Text>

        <View style={styles.dropdownWrap}>
          <View style={styles.headerAsisten}>
            <Text style={styles.label}>Asisten praktikum</Text>
            <Text style={styles.kuotaAsisten}>
              {asistenUids.length}/{MAKS_ASISTEN_PER_KELAS} dipilih
            </Text>
          </View>

          {daftarAsisten.length === 0 ? (
            <Text style={styles.bantuan}>
              Belum ada akun asisten praktikum terdaftar.
            </Text>
          ) : (
            <View style={styles.daftarAsistenWrap}>
              {daftarAsisten.map((asisten) => {
                const terpilih = asistenUids.includes(asisten.uid);
                const infoBentrok = asistenBentrokMap[asisten.uid];
                const nonaktifPilihan =
                  loading ||
                  (!terpilih && asistenUids.length >= MAKS_ASISTEN_PER_KELAS);

                return (
                  <Pressable
                    key={asisten.uid}
                    onPress={() => toggleAsisten(asisten.uid)}
                    disabled={nonaktifPilihan}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: terpilih,
                      disabled: nonaktifPilihan,
                    }}
                    style={[
                      styles.itemAsisten,
                      terpilih && styles.itemAsistenTerpilih,
                      nonaktifPilihan && !terpilih && styles.itemAsistenNonaktif,
                    ]}
                  >
                    <View style={styles.infoAsisten}>
                      <Text
                        style={[
                          styles.namaAsisten,
                          terpilih && styles.namaAsistenTerpilih,
                        ]}
                      >
                        {asisten.nama}
                        {asisten.nim ? ` (${asisten.nim})` : ''}
                      </Text>
                      <Text
                        style={[
                          styles.subAsisten,
                          Boolean(infoBentrok) && styles.subAsistenBentrok,
                        ]}
                      >
                        {infoBentrok
                          ? `Jadwal bentrok: ${infoBentrok}`
                          : asisten.email}
                      </Text>
                    </View>
                    {terpilih ? (
                      <IconCheck
                        size={16}
                        color={Colors.light.primary}
                        strokeWidth={2.4}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        <View style={styles.dropdownWrap}>
          <DropdownSelect
            label="Laboratorium"
            placeholder="Pilih laboratorium"
            options={opsiLab}
            selectedValue={labId}
            onSelect={(nilai) => {
              setLabId(nilai);
              if (errorLokal) setErrorLokal(null);
            }}
            disabled={loading}
            emptyText="Belum ada laboratorium aktif."
          />
        </View>

        <View style={styles.barisGanda}>
          <View style={styles.kolom}>
            <Text style={styles.label}>Toleransi (menit)</Text>
            <TextInput
              ref={inputGraceRef}
              value={graceTeks}
              onChangeText={(teks) => {
                setGraceTeks(teks.replace(/[^0-9]/g, ''));
                if (errorLokal) setErrorLokal(null);
              }}
              onFocus={() => setFieldFokus('grace')}
              onBlur={() => setFieldFokus(null)}
              onSubmitEditing={kirim}
              editable={!loading}
              keyboardType="number-pad"
              maxLength={3}
              placeholder="15"
              placeholderTextColor={Colors.light.textSecondary}
              returnKeyType="next"
              accessibilityLabel="Toleransi keterlambatan dalam menit"
              style={[
                styles.input,
                fieldFokus === 'grace' && styles.inputFokus,
                loading && styles.inputNonaktif,
              ]}
            />
            <Text style={styles.bantuan}>
              0–{GRACE_PERIOD_MAKS_MENIT} menit
            </Text>
          </View>
        </View>
        <Text style={styles.bantuan}>
          Denda keterlambatan ditetapkan Rp
          {NOMINAL_DENDA_TETAP_RUPIAH.toLocaleString('id-ID')} untuk semua kelas.
        </Text>

        {pesanError ? (
          <View
            style={styles.errorBox}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.error}>{pesanError}</Text>
          </View>
        ) : null}

        <View style={styles.baris}>
          <Pressable
            onPress={onTutup}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Batal"
            accessibilityState={{ disabled: loading }}
            style={({ pressed }) => [
              styles.tombol,
              styles.tombolSekunder,
              pressed && !loading && styles.ditekan,
              loading && styles.disabled,
            ]}
          >
            <Text style={styles.tombolSekunderTeks}>Batal</Text>
          </Pressable>
          <Pressable
            onPress={kirim}
            disabled={tombolNonaktif}
            accessibilityRole="button"
            accessibilityLabel={loading ? 'Sedang menyimpan' : labelSimpan}
            accessibilityState={{ disabled: tombolNonaktif, busy: loading }}
            style={({ pressed }) => [
              styles.tombol,
              styles.tombolUtama,
              !tombolNonaktif && Shadows.primaryGlow,
              pressed && !tombolNonaktif && styles.ditekan,
              tombolNonaktif && styles.disabled,
            ]}
          >
            <Text style={styles.tombolUtamaTeks}>
              {loading ? 'Menyimpan…' : labelSimpan}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: 8,
  },
  judul: {
    fontFamily: Fonts.sansBold,
    fontSize: 20,
    color: Colors.light.text,
    marginBottom: 14,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
    marginBottom: 6,
  },
  barisGanda: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 12,
  },
  kolom: {
    flex: 1,
  },
  dropdownWrap: {
    marginTop: 14,
  },
  headerAsisten: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  kuotaAsisten: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
    marginBottom: 6,
  },
  daftarAsistenWrap: {
    gap: 8,
  },
  itemAsisten: {
    minHeight: 48,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    borderRadius: Radii.md,
    paddingHorizontal: 13,
    paddingVertical: 9,
    backgroundColor: Colors.light.backgroundElement,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  itemAsistenTerpilih: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  itemAsistenNonaktif: {
    opacity: 0.48,
  },
  infoAsisten: {
    flex: 1,
    gap: 2,
  },
  namaAsisten: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  namaAsistenTerpilih: {
    fontFamily: Fonts.sansSemiBold,
    color: Colors.light.primary,
  },
  subAsisten: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  subAsistenBentrok: {
    fontFamily: Fonts.sansMedium,
    color: Colors.light.danger,
  },
  bantuan: {
    marginTop: 4,
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  input: {
    minHeight: 48,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    borderRadius: Radii.md,
    paddingHorizontal: 14,
    fontFamily: Fonts.sans,
    fontSize: 15,
    color: Colors.light.text,
    backgroundColor: Colors.light.backgroundElement,
  },
  inputFokus: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.card,
  },
  inputNonaktif: {
    opacity: 0.65,
    color: Colors.light.textSecondary,
  },
  errorBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#FAD0DC',
    backgroundColor: Colors.light.dangerSoft,
  },
  error: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.danger,
  },
  baris: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 18,
  },
  tombol: {
    flex: 1,
    minHeight: 50,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  tombolSekunder: {
    backgroundColor: Colors.light.backgroundElement,
  },
  tombolUtama: {
    backgroundColor: Colors.light.primary,
  },
  ditekan: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.55,
  },
  tombolSekunderTeks: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14.5,
    color: Colors.light.text,
  },
  tombolUtamaTeks: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
});