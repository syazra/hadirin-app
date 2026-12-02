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
import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type { Kelas, Laboratorium, Pengguna } from '@/types';

const MAKS_NAMA = 80;
const GRACE_PERIOD_MAKS_MENIT = 120;

export type NilaiFormKelas = {
  namaPraktikum: string;
  mataKuliah: string;
  kodeKelas: string;
  tahun: number;
  asistenUid: string;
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

type FieldFokus = 'nama' | 'kelas' | 'tahun' | 'grace' | null;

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

  const [nama, setNama] = useState(kelasAwal?.mataKuliah ?? awalTerpecah.nama);
  const [kelasHuruf, setKelasHuruf] = useState(
    kelasAwal?.kodeKelas ?? awalTerpecah.kelasHuruf,
  );
  const [tahunTeks, setTahunTeks] = useState(
    kelasAwal?.tahun !== undefined
      ? String(kelasAwal.tahun)
      : awalTerpecah.tahun,
  );
  const [asistenUid, setAsistenUid] = useState<string>(
    kelasAwal?.asistenUid ?? '',
  );
  const [labId, setLabId] = useState<string>(kelasAwal?.labId ?? '');
  const [graceTeks, setGraceTeks] = useState(
    String(kelasAwal?.gracePeriodMenit ?? 15),
  );
  const [errorLokal, setErrorLokal] = useState<string | null>(null);
  const [fieldFokus, setFieldFokus] = useState<FieldFokus>(null);

  const inputNamaRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputKelasRef = useRef<ComponentRef<typeof TextInput>>(null);
  const inputTahunRef = useRef<ComponentRef<typeof TextInput>>(null);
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
      setAsistenUid(kelasAwal?.asistenUid ?? '');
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
    const targetMatkulNorm = namaBersih.replace(/\s+/g, ' ').toLowerCase();
    if (!targetMatkulNorm || !Number.isInteger(tahunAngka)) return peta;

    for (const item of daftarKelas) {
      if (item.diarsipkan) continue;
      if (kelasAwal && item.idKelas === kelasAwal.idKelas) continue;
      if (!item.asistenUid) continue;

      const parsed = pecahNamaPraktikum(item.namaPraktikum, tahunSekarang);
      const itemMatkulNorm = (item.mataKuliah ?? parsed.nama)
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
      const itemTahun = item.tahun ?? Number(parsed.tahun);

      if (itemMatkulNorm === targetMatkulNorm && itemTahun === tahunAngka) {
        peta[item.asistenUid] = item.namaPraktikum;
      }
    }
    return peta;
  }, [daftarKelas, kelasAwal, namaBersih, tahunAngka, tahunSekarang]);

  const opsiAsisten: DropdownOption[] = useMemo(
    () =>
      daftarAsisten.map((asisten) => {
        const kelasLain = asistenBentrokMap[asisten.uid];
        const identitas = asisten.nim ? `NIM ${asisten.nim}` : asisten.email;
        return {
          value: asisten.uid,
          label: asisten.nama,
          subtitle: kelasLain
            ? `${identitas} • Sudah mengampu ${kelasLain}`
            : identitas,
        };
      }),
    [daftarAsisten, asistenBentrokMap],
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

  const graceAngka = graceTeks.trim() === '' ? 0 : Number(graceTeks.trim());
  const tidakBerubah =
    mode === 'ubah' &&
    kelasAwal !== null &&
    namaGabungan === kelasAwal.namaPraktikum.trim() &&
    asistenUid === (kelasAwal.asistenUid ?? '') &&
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
      setErrorLokal(`Tahun harus sama dengan tahun berjalan (${tahunSekarang}).`);
      return;
    }

    if (!asistenUid) {
      setErrorLokal('Asisten praktikum wajib dipilih.');
      return;
    }

    if (asistenBentrokMap[asistenUid]) {
      setErrorLokal(
        `Asisten tersebut sudah mengampu ${asistenBentrokMap[asistenUid]}. Satu asisten tidak boleh mengampu dua rombel mata kuliah yang sama pada tahun ${tahunAngka}.`,
      );
      return;
    }

    const labTerpilih = daftarLab.find((lab) => lab.idLab === labId && lab.aktif);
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
      asistenUid,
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
                const bersih = teks.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 2);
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
              onSubmitEditing={() => inputGraceRef.current?.focus()}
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
            label="Asisten praktikum"
            placeholder="Pilih asisten praktikum"
            options={opsiAsisten}
            selectedValue={asistenUid}
            onSelect={(nilai) => {
              setAsistenUid(nilai);
              if (errorLokal) setErrorLokal(null);
            }}
            disabled={loading}
            emptyText="Belum ada akun asisten praktikum terdaftar."
          />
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
            <Text style={styles.bantuan}>0–{GRACE_PERIOD_MAKS_MENIT} menit</Text>
          </View>
        </View>
        <Text style={styles.bantuan}>
          Denda keterlambatan ditetapkan Rp
          {NOMINAL_DENDA_TETAP_RUPIAH.toLocaleString('id-ID')} untuk semua kelas.
        </Text>

        {pesanError ? (
          <Text
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            {pesanError}
          </Text>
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
  error: {
    marginTop: 10,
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