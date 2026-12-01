import { useRouter } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { JadwalList } from '@/components/shared/jadwal-list';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { Colors } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import { useJadwalPraktikan } from '@/hooks/use-jadwal-praktikan';

export default function JadwalPraktikanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pengguna, loading: authLoading } = useAuth();
  const {
    sesi,
    loading: jadwalLoading,
    error,
    muatUlang,
  } = useJadwalPraktikan(pengguna?.uid ?? null);

  if (authLoading) {
    return <LoadingState pesan="Memuat jadwal praktikum..." />;
  }

  if (error) {
    return <ErrorState judul="Gagal Memuat Jadwal" pesan={error} onCobaLagi={muatUlang} />;
  }

  if (jadwalLoading) {
    return <LoadingState pesan="Memuat jadwal praktikum..." />;
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: 32 + insets.bottom },
      ]}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={muatUlang}
          tintColor={Colors.light.primary}
        />
      }
    >
      <JadwalList
        sesi={sesi}
        tampilkanFilterDibuka={false}
        onPilihSesi={(idSesi) =>
          router.push({
            pathname: '/sesi/[id]',
            params: { id: idSesi },
          })
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  content: {
    padding: 20,
    paddingTop: 14,
    flexGrow: 1,
  },
});
