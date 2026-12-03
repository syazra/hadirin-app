import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
    FlatList,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KelasCard } from '@/components/asisten/kelas-card';
import {
    KelasFormSheet,
    type NilaiFormKelas,
} from '@/components/aslab/kelas-form-sheet';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { IconClose, IconPlus } from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import { EnterView, PressableScale } from '@/components/ui/motion';
import { getStaggerDelay } from '@/constants/motion';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useKelasAslab } from '@/hooks/use-kelas-aslab';
import { useLaboratorium } from '@/hooks/use-laboratorium';
import {
    hapusKelasAslab,
    pulihkanKelasAslab,
    tambahKelasAslab,
    ubahKelasAslab,
} from '@/services/kelas-service';
import type { Kelas } from '@/types';
import { kelompokkanKelasPerPraktikum } from '@/utils/grup-kelas';
import { ambilDaftarAsistenKelas } from '@/utils/validasi-form';

export default function DaftarKelasPerPraktikumScreen() {
  const router = useRouter();
  const { grupKey } = useLocalSearchParams<{ grupKey?: string }>();
  const decodedKey = useMemo(
    () => (grupKey ? decodeURIComponent(grupKey) : ''),
    [grupKey],
  );

  const {
    kelas,
    daftarAsisten,
    jumlahPesertaPerKelas,
    loading,
    error,
    cobaLagi,
  } = useKelasAslab({ sertakanArsip: true });
  const { daftarLaboratorium } = useLaboratorium();

  const [kataKunci, setKataKunci] = useState('');
  const [pesanBanner, setPesanBanner] = useState<string | null>(null);

  const [formTerbuka, setFormTerbuka] = useState(false);
  const [kelasDiedit, setKelasDiedit] = useState<Kelas | null>(null);
  const [loadingForm, setLoadingForm] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);

  const [kelasDihapus, setKelasDihapus] = useState<Kelas | null>(null);
  const [loadingHapus, setLoadingHapus] = useState(false);
  const [kelasDipulihkan, setKelasDipulihkan] = useState<Kelas | null>(null);
  const [loadingPulihkan, setLoadingPulihkan] = useState(false);

  const grupAktif = useMemo(() => {
    const semuaGrup = kelompokkanKelasPerPraktikum(kelas);
    return semuaGrup.find((g) => g.key === decodedKey) ?? null;
  }, [kelas, decodedKey]);

  const laboratoriumAktif = useMemo(
    () => daftarLaboratorium.filter((item) => item.aktif),
    [daftarLaboratorium],
  );

  const labelLabPerId = useMemo(() => {
    const peta: Record<string, string> = {};
    for (const lab of daftarLaboratorium) {
      peta[lab.idLab] = lab.namaLab?.trim() || lab.nama.trim() || lab.kodeLab;
    }
    return peta;
  }, [daftarLaboratorium]);

  const namaAsistenPerUid = useMemo(() => {
    const peta: Record<string, string> = {};
    for (const asisten of daftarAsisten) {
      peta[asisten.uid] = asisten.nama;
    }
    return peta;
  }, [daftarAsisten]);

  const formatNamaSemuaAsisten = (item: Kelas): string | undefined => {
    const daftarUid = ambilDaftarAsistenKelas(item);
    if (daftarUid.length === 0) return undefined;
    const namaList = daftarUid
      .map((uid) => namaAsistenPerUid[uid])
      .filter((nama): nama is string => Boolean(nama));
    return namaList.length > 0 ? namaList.join(' • ') : undefined;
  };

  const kelasDalamGrup = useMemo(
    () => grupAktif?.daftarKelas ?? [],
    [grupAktif],
  );

  const kelasTampil = useMemo(() => {
    const q = kataKunci.trim().toLowerCase();
    if (q.length === 0) return kelasDalamGrup;

    return kelasDalamGrup.filter((item) => {
      const namaLab = item.labId ? (labelLabPerId[item.labId] ?? '') : '';
      const namaSemuaAsisten = ambilDaftarAsistenKelas(item)
        .map((uid) => namaAsistenPerUid[uid] ?? '')
        .join(' ');
      const jadwal = `${item.hari ?? ''} ${item.jamMulai ?? ''} ${item.jamSelesai ?? ''}`;
      const teksGabungan =
        `${item.namaPraktikum} ${namaLab} ${namaSemuaAsisten} ${jadwal}`.toLowerCase();
      return teksGabungan.includes(q);
    });
  }, [kelasDalamGrup, kataKunci, labelLabPerId, namaAsistenPerUid]);

  const bukaFormTambah = () => {
    setPesanBanner(null);
    setKelasDiedit(null);
    setErrorForm(null);
    setFormTerbuka(true);
  };

  const bukaFormEdit = (item: Kelas) => {
    setPesanBanner(null);
    setKelasDiedit(item);
    setErrorForm(null);
    setFormTerbuka(true);
  };

  const tutupForm = () => {
    if (loadingForm) return;
    setFormTerbuka(false);
    setKelasDiedit(null);
    setErrorForm(null);
  };

  const handleSubmitForm = async (nilai: NilaiFormKelas) => {
    setLoadingForm(true);
    setErrorForm(null);

    const hasil = kelasDiedit
      ? await ubahKelasAslab(kelasDiedit.idKelas, {
          namaPraktikum: nilai.namaPraktikum,
          mataKuliah: nilai.mataKuliah,
          kodeKelas: nilai.kodeKelas,
          tahun: nilai.tahun,
          hari: nilai.hari,
          jamMulai: nilai.jamMulai,
          jamSelesai: nilai.jamSelesai,
          asistenUid: nilai.asistenUid,
          asistenUids: nilai.asistenUids,
          labId: nilai.labId,
          gracePeriodMenit: nilai.gracePeriodMenit,
        })
      : await tambahKelasAslab({
          namaPraktikum: nilai.namaPraktikum,
          mataKuliah: nilai.mataKuliah,
          kodeKelas: nilai.kodeKelas,
          tahun: nilai.tahun,
          hari: nilai.hari,
          jamMulai: nilai.jamMulai,
          jamSelesai: nilai.jamSelesai,
          asistenUid: nilai.asistenUid,
          asistenUids: nilai.asistenUids,
          labId: nilai.labId,
          gracePeriodMenit: nilai.gracePeriodMenit,
        });

    setLoadingForm(false);

    if (!hasil.ok) {
      setErrorForm(hasil.pesan);
      return;
    }

    setFormTerbuka(false);
    setKelasDiedit(null);
  };

  const handleKonfirmasiHapus = async () => {
    if (!kelasDihapus || loadingHapus) return;

    setLoadingHapus(true);
    setPesanBanner(null);
    const hasil = await hapusKelasAslab(kelasDihapus.idKelas);
    setLoadingHapus(false);
    setKelasDihapus(null);

    if (!hasil.ok) {
      setPesanBanner(hasil.pesan);
    }
  };

  const handleKonfirmasiPulihkan = async () => {
    if (!kelasDipulihkan || loadingPulihkan) return;

    setLoadingPulihkan(true);
    setPesanBanner(null);
    const hasil = await pulihkanKelasAslab(kelasDipulihkan.idKelas);
    setLoadingPulihkan(false);
    setKelasDipulihkan(null);

    if (!hasil.ok) {
      setPesanBanner(hasil.pesan);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Daftar Kelas' }} />
        <LoadingState pesan="Memuat daftar kelas..." />
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Daftar Kelas' }} />
        <ErrorState pesan={error} onCobaLagi={cobaLagi} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <Stack.Screen
        options={{ title: grupAktif?.judulGrup ?? 'Daftar Kelas' }}
      />

      <View style={styles.topBar}>
        <View style={styles.searchBox}>
          <TextInput
            value={kataKunci}
            onChangeText={setKataKunci}
            placeholder="Cari kelas, jadwal, asisten, lab…"
            placeholderTextColor={Colors.light.textSecondary}
            returnKeyType="search"
            style={styles.searchInput}
          />
          {kataKunci.length > 0 ? (
            <Pressable
              onPress={() => setKataKunci('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
            >
              <IconClose size={15} color={Colors.light.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <PressableScale
          onPress={bukaFormTambah}
          scaleTo={0.94}
          accessibilityRole="button"
          accessibilityLabel="Tambah Kelas"
          style={styles.tombolTambah}
        >
          <IconPlus size={16} color="#FFFFFF" strokeWidth={2.4} />
          <Text style={styles.tombolTambahTeks}>Tambah</Text>
        </PressableScale>
      </View>

      {pesanBanner ? (
        <View
          style={styles.bannerError}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.bannerErrorTeks}>{pesanBanner}</Text>
          <Pressable
            onPress={() => setPesanBanner(null)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Tutup pesan kesalahan"
          >
            <IconClose size={15} color={Colors.light.danger} />
          </Pressable>
        </View>
      ) : null}

      {kelasDalamGrup.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            judul="Belum ada kelas di praktikum ini"
            pesan="Semua kelas pada praktikum ini telah dihapus atau belum tersedia."
          />
        </View>
      ) : kelasTampil.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            judul="Kelas tidak ditemukan"
            pesan={`Tidak ada kelas yang cocok dengan kata kunci "${kataKunci.trim()}".`}
          />
        </View>
      ) : (
        <FlatList
          data={kelasTampil}
          keyExtractor={(item) => item.idKelas}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          renderItem={({ item, index }) => (
            <EnterView delay={getStaggerDelay(index)}>
              <KelasCard
                kelas={item}
                labelLab={item.labId ? labelLabPerId[item.labId] : undefined}
                namaAsisten={formatNamaSemuaAsisten(item)}
                jumlahPeserta={jumlahPesertaPerKelas[item.idKelas]}
                onPress={() =>
                  router.push({
                    pathname: '/kelas/[id]',
                    params: { id: item.idKelas },
                  })
                }
                onEdit={() => bukaFormEdit(item)}
                onHapus={() => {
                  setPesanBanner(null);
                  setKelasDihapus(item);
                }}
                onRestore={() => {
                  setPesanBanner(null);
                  setKelasDipulihkan(item);
                }}
              />
            </EnterView>
          )}
        />
      )}

      <KelasFormSheet
        visible={formTerbuka}
        mode={kelasDiedit ? 'ubah' : 'tambah'}
        kelasAwal={kelasDiedit}
        daftarKelas={kelas}
        daftarLab={laboratoriumAktif}
        daftarAsisten={daftarAsisten}
        loading={loadingForm}
        errorPesan={errorForm}
        onSubmit={handleSubmitForm}
        onTutup={tutupForm}
      />

      <ConfirmSheet
        visible={kelasDihapus !== null}
        judul="Hapus kelas permanen?"
        pesan={
          kelasDihapus
            ? `Kelas "${kelasDihapus.namaPraktikum}" hanya dapat dihapus permanen jika jumlahSesi = 0 dan praktikanAktif = 0 serta tidak memiliki riwayat presensi/izin. Jika tidak memenuhi syarat, gunakan Arsip.`
            : ''
        }
        labelKonfirmasi="Hapus"
        labelLoading="Menghapus…"
        loading={loadingHapus}
        destructive
        onKonfirmasi={handleKonfirmasiHapus}
        onBatal={() => {
          if (!loadingHapus) setKelasDihapus(null);
        }}
      />

      <ConfirmSheet
        visible={kelasDipulihkan !== null}
        judul="Pulihkan kelas?"
        pesan={
          kelasDipulihkan
            ? `Kelas "${kelasDipulihkan.namaPraktikum}" akan kembali aktif dan dapat digunakan untuk sesi serta anggota baru.`
            : ''
        }
        labelKonfirmasi="Pulihkan"
        labelLoading="Memulihkan…"
        loading={loadingPulihkan}
        onKonfirmasi={handleKonfirmasiPulihkan}
        onBatal={() => {
          if (!loadingPulihkan) setKelasDipulihkan(null);
        }}
      />
    </SafeAreaView>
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
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
    ...Shadows.subtle,
  },
  searchInput: {
    flex: 1,
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    color: Colors.light.text,
    paddingVertical: 6,
  },
  tombolTambah: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    ...Shadows.primaryGlow,
  },
  tombolTambahTeks: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  bannerError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#FAD0DC',
    backgroundColor: Colors.light.dangerSoft,
  },
  bannerErrorTeks: {
    flex: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.danger,
  },
  emptyWrap: {
    padding: 20,
    flex: 1,
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 28,
    gap: 14,
  },
});