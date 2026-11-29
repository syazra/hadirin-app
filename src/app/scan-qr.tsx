import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScannerQr } from '@/components/praktikan/scanner-qr';
import { LayarPersiapan } from '@/components/shared/layar-persiapan';
import { SesiCard } from '@/components/shared/sesi-card';
import { AppButton } from '@/components/ui/app-button';
import { LoadingState } from '@/components/ui/loading-state';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import { useJadwalPraktikan } from '@/hooks/use-jadwal-praktikan';
import { useSesiDetail } from '@/hooks/use-sesi-detail';

export default function ScanQrScreen() {
  const { idSesi } = useLocalSearchParams<{ idSesi?: string | string[] }>();
  const { pengguna, loading: authLoading } = useAuth();
  const [selectedSesiId, setSelectedSesiId] = useState<string | null>(null);

  const idSesiRaw = Array.isArray(idSesi) ? idSesi[0] : idSesi;
  const idSesiNorm = idSesiRaw?.trim() || null;

  const {
    sesi,
    kelas,
    loading: sesiLoading,
    error,
    muatUlang,
  } = useSesiDetail(idSesiNorm);

  const {
    sesi: daftarSesi,
    loading: jadwalLoading,
    error: jadwalError,
    muatUlang: muatUlangJadwal,
  } = useJadwalPraktikan(
    !idSesiNorm && pengguna?.peran === 'PRAKTIKAN' ? pengguna.uid : null,
  );

  if (authLoading) {
    return <LoadingState pesan="Memuat data sesi..." />;
  }

  if (!pengguna || pengguna.peran !== 'PRAKTIKAN') {
    return <Redirect href="/" />;
  }

  if (idSesiNorm) {
    if (sesiLoading) {
      return <LoadingState pesan="Memuat data sesi..." />;
    }

    if (error) {
      return (
        <LayarPersiapan judul="Gagal memuat sesi" pesan={error}>
          <AppButton title="Coba Lagi" fullWidth onPress={muatUlang} />
          <AppButton
            title="Kembali"
            variant="outline"
            fullWidth
            onPress={() => router.back()}
          />
        </LayarPersiapan>
      );
    }

    if (!sesi) {
      return (
        <LayarPersiapan
          judul="Sesi tidak ditemukan"
          pesan="Buka pemindaian QR dari detail sesi yang tersedia."
        >
          <AppButton
            title="Kembali"
            variant="outline"
            fullWidth
            onPress={() => router.back()}
          />
        </LayarPersiapan>
      );
    }

    if (sesi.diarsipkan || kelas?.diarsipkan) {
      return (
        <LayarPersiapan
          judul="Sesi tidak tersedia"
          pesan="Kelas atau sesi ini sudah diarsipkan sehingga presensi dinonaktifkan."
        >
          <AppButton
            title="Kembali"
            variant="outline"
            fullWidth
            onPress={() => router.back()}
          />
        </LayarPersiapan>
      );
    }

    if (sesi.statusSesi !== 'DIBUKA') {
      return (
        <LayarPersiapan
          judul={
            sesi.statusSesi === 'BELUM_DIBUKA'
              ? 'Sesi belum dibuka'
              : 'Sesi sudah ditutup'
          }
          pesan={
            sesi.statusSesi === 'BELUM_DIBUKA'
              ? 'Tunggu sampai asisten membuka sesi sebelum memindai QR.'
              : 'Presensi sudah ditutup dan tidak dapat dilakukan lagi.'
          }
        >
          <AppButton
            title="Kembali"
            variant="outline"
            fullWidth
            onPress={() => router.back()}
          />
        </LayarPersiapan>
      );
    }

    return (
      <ScannerQr
        idSesi={sesi.idSesi}
        onBerhasil={() => router.back()}
        onBatal={() => router.back()}
      />
    );
  }

  if (jadwalLoading) {
    return <LoadingState pesan="Memeriksa sesi aktif..." />;
  }

  if (jadwalError) {
    return (
      <LayarPersiapan judul="Gagal memuat sesi" pesan={jadwalError}>
        <AppButton title="Coba Lagi" fullWidth onPress={muatUlangJadwal} />
        <AppButton
          title="Kembali"
          variant="outline"
          fullWidth
          onPress={() => router.back()}
        />
      </LayarPersiapan>
    );
  }

  const sesiAktif = daftarSesi.filter(
    (item) => !item.diarsipkan && item.statusSesi === 'DIBUKA',
  );
  const sesiTerpilih =
    sesiAktif.length === 1
      ? sesiAktif[0]
      : (sesiAktif.find((item) => item.idSesi === selectedSesiId) ?? null);

  if (sesiTerpilih) {
    return (
      <ScannerQr
        idSesi={sesiTerpilih.idSesi}
        onBerhasil={() => router.back()}
        onBatal={() => {
          if (sesiAktif.length > 1) {
            setSelectedSesiId(null);
          } else {
            router.back();
          }
        }}
      />
    );
  }

  if (sesiAktif.length > 1) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.pickerContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.pickerHeader}>
          <Text style={styles.pickerTitle}>Pilih Sesi Presensi</Text>
          <Text style={styles.pickerSubtitle}>
            Terdapat lebih dari satu sesi yang sedang dibuka. Pilih sesi untuk memindai QR.
          </Text>
        </View>

        <View style={styles.pickerList}>
          {sesiAktif.map((item) => (
            <SesiCard
              key={item.idSesi}
              sesi={item}
              namaPraktikum={item.namaPraktikum}
              onPress={() => setSelectedSesiId(item.idSesi)}
            />
          ))}
        </View>

        <AppButton
          title="Kembali"
          variant="outline"
          fullWidth
          onPress={() => router.back()}
        />
      </ScrollView>
    );
  }

  const adaBelumDibuka = daftarSesi.some(
    (item) => !item.diarsipkan && item.statusSesi === 'BELUM_DIBUKA',
  );
  const adaDitutup = daftarSesi.some(
    (item) => !item.diarsipkan && item.statusSesi === 'DITUTUP',
  );

  return (
    <LayarPersiapan
      judul={
        adaBelumDibuka
          ? 'Sesi belum dibuka'
          : adaDitutup
            ? 'Sesi sudah ditutup'
            : 'Belum ada sesi praktikum'
      }
      pesan={
        adaBelumDibuka
          ? 'Saat ini belum ada sesi yang dibuka. Tunggu asisten membuka sesi praktikum.'
          : adaDitutup
            ? 'Tidak ada sesi yang sedang dibuka. Semua sesi praktikum saat ini sudah ditutup.'
            : 'Kamu belum memiliki sesi praktikum aktif untuk melakukan presensi.'
      }
    >
      <AppButton
        title="Lihat Jadwal"
        fullWidth
        onPress={() => router.replace('/(praktikan)/jadwal-praktikan')}
      />
      <AppButton
        title="Kembali"
        variant="outline"
        fullWidth
        onPress={() => router.back()}
      />
    </LayarPersiapan>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  pickerContent: {
    padding: Spacing.four,
    gap: Spacing.three,
    flexGrow: 1,
  },
  pickerHeader: {
    gap: 6,
  },
  pickerTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 20,
    lineHeight: 26,
    color: Colors.light.text,
  },
  pickerSubtitle: {
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    lineHeight: 20,
    color: Colors.light.textSecondary,
  },
  pickerList: {
    gap: Spacing.two + 4,
  },
});