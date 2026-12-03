import { useRouter } from 'expo-router';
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

import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  IconChevronRight,
  IconClose,
  IconPlus,
  IconSearch,
} from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import { EnterView, PressableScale } from '@/components/ui/motion';
import { getStaggerDelay } from '@/constants/motion';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useKelasAslab } from '@/hooks/use-kelas-aslab';
import { kelompokkanKelasPerPraktikum } from '@/utils/grup-kelas';

export default function KelasAslabScreen() {
  const router = useRouter();
  const { kelas, jumlahPesertaPerKelas, loading, error, cobaLagi } =
    useKelasAslab({ sertakanArsip: true });

  const [kataKunci, setKataKunci] = useState('');

  const semuaGrup = useMemo(
    () => kelompokkanKelasPerPraktikum(kelas),
    [kelas],
  );

  const grupTampil = useMemo(() => {
    const q = kataKunci.trim().toLowerCase();
    if (q.length === 0) return semuaGrup;

    return semuaGrup.filter((grup) => {
      const kecocokanKelas = grup.daftarKelas.some((k) =>
        k.namaPraktikum.toLowerCase().includes(q),
      );
      return grup.judulGrup.toLowerCase().includes(q) || kecocokanKelas;
    });
  }, [semuaGrup, kataKunci]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <LoadingState pesan="Memuat daftar praktikum..." />
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <ErrorState pesan={error} onCobaLagi={cobaLagi} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <View style={styles.topBar}>
        <View style={styles.searchBox}>
          <IconSearch size={16} color={Colors.light.textSecondary} />
          <TextInput
            value={kataKunci}
            onChangeText={setKataKunci}
            placeholder="Cari mata kuliah atau tahun…"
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
          onPress={() =>
            router.push({
              pathname: '/(aslab)/bulk-insert',
              params: { jenis: 'KELAS_LAB' },
            })
          }
          scaleTo={0.98}
          accessibilityRole="button"
          accessibilityLabel="Import atau tambah kelas"
          style={styles.actionButton}
        >
          <IconPlus size={18} color="#FFFFFF" />
          <Text style={styles.actionButtonText} numberOfLines={1}>
            Import / Tambah Kelas
          </Text>
          <IconChevronRight size={17} color="#FFFFFF" />
        </PressableScale>
      </View>

      {kelas.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            judul="Belum ada praktikum"
            pesan="Belum ada kelas praktikum yang terdaftar saat ini."
          />
        </View>
      ) : grupTampil.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            judul="Praktikum tidak ditemukan"
            pesan={`Tidak ada praktikum yang cocok dengan kata kunci "${kataKunci.trim()}".`}
          />
        </View>
      ) : (
        <FlatList
          data={grupTampil}
          keyExtractor={(grup) => grup.key}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          renderItem={({ item: grup, index }) => {
            const totalPraktikan = grup.daftarKelas.reduce(
              (acc, k) => acc + (jumlahPesertaPerKelas[k.idKelas] ?? 0),
              0,
            );

            return (
              <EnterView delay={getStaggerDelay(index)}>
                <PressableScale
                  onPress={() =>
                    router.push({
                      pathname: '/(aslab)/praktikum/[grupKey]',
                      params: { grupKey: encodeURIComponent(grup.key) },
                    })
                  }
                  scaleTo={0.98}
                  accessibilityRole="button"
                  accessibilityLabel={`Buka daftar kelas ${grup.judulGrup}`}
                  style={styles.grupCard}
                >
                  <View style={styles.grupInfo}>
                    <Text style={styles.grupJudul} numberOfLines={2}>
                      {grup.judulGrup}
                    </Text>
                    <Text style={styles.grupSubjudul}>
                      Total: {totalPraktikan} praktikan
                    </Text>
                  </View>

                  <View style={styles.grupKanan}>
                    <View style={styles.grupBadge}>
                      <Text style={styles.grupBadgeTeks}>
                        {grup.daftarKelas.length} Kelas
                      </Text>
                    </View>
                    <IconChevronRight
                      size={18}
                      color={Colors.light.textSecondary}
                    />
                  </View>
                </PressableScale>
              </EnterView>
            );
          }}
        />
      )}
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
    paddingTop: 4,
    paddingBottom: 12,
  },
  actionButton: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    borderWidth: 1,
    borderColor: Colors.light.border,
    ...Shadows.subtle,
  },
  actionButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: '#FFFFFF',
  },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 14,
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
  emptyWrap: {
    padding: 20,
    flex: 1,
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 28,
    gap: 12,
  },
  grupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: Radii.lg,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
    ...Shadows.subtle,
  },
  grupInfo: {
    flex: 1,
    gap: 4,
  },
  grupJudul: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  grupSubjudul: {
    fontFamily: Fonts.sans,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  grupKanan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  grupBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primarySoft ?? '#EEF2FF',
  },
  grupBadgeTeks: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
  },
});
