import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppCard } from '@/components/ui/app-card';
import { IconChevronRight, IconCopy, IconUsers } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Spacing } from '@/constants/theme';
import type { PeranKeanggotaan } from '@/types';

export default function KelolaAnggotaScreen() {
  const router = useRouter();
  const { peran: peranParam } = useLocalSearchParams<{ peran?: string }>();
  const peran: PeranKeanggotaan =
    peranParam === 'ASISTEN' ? 'ASISTEN' : 'PRAKTIKAN';
  const labelPeran = peran === 'PRAKTIKAN' ? 'Praktikan' : 'Asisten';

  return (
    <>
      <Stack.Screen options={{ title: `Kelola ${labelPeran}` }} />
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.content}>
          <Text style={styles.description}>
            Pilih tindakan untuk mengelola {labelPeran.toLowerCase()}.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Import ${labelPeran}`}
            onPress={() =>
              router.push({
                pathname: '/(aslab)/bulk-insert',
                params: { jenis: peran },
              })
            }
          >
            <AppCard style={styles.actionCard}>
              <View style={styles.actionIconWrap}>
                <IconCopy size={21} color={Colors.light.primary} />
              </View>
              <View style={styles.actionTextWrap}>
                <Text style={styles.actionTitle}>Import {labelPeran}</Text>
                <Text style={styles.actionDescription}>
                  Tambah satu data atau masukkan data melalui CSV.
                </Text>
              </View>
              <IconChevronRight size={18} color={Colors.light.textSecondary} />
            </AppCard>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Pindah ${labelPeran}`}
            onPress={() =>
              router.push({
                pathname: '/(aslab)/pindah-peserta',
                params: { peran },
              })
            }
          >
            <AppCard style={styles.actionCard}>
              <View style={[styles.actionIconWrap, styles.moveIconWrap]}>
                <IconUsers size={21} color={Colors.light.brandMid} />
              </View>
              <View style={styles.actionTextWrap}>
                <Text style={styles.actionTitle}>Pindah {labelPeran}</Text>
                <Text style={styles.actionDescription}>
                  Pindahkan {labelPeran.toLowerCase()} dari kelas asal ke kelas
                  tujuan.
                </Text>
              </View>
              <IconChevronRight size={18} color={Colors.light.textSecondary} />
            </AppCard>
          </Pressable>
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  content: {
    padding: Spacing.four,
    gap: 14,
  },
  description: {
    marginBottom: 2,
    fontFamily: Fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: Colors.light.textSecondary,
  },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: Radii.lg,
  },
  actionIconWrap: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primarySoft,
  },
  moveIconWrap: {
    backgroundColor: Colors.light.brandMidSoft,
  },
  actionTextWrap: {
    flex: 1,
    gap: 3,
  },
  actionTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    color: Colors.light.text,
  },
  actionDescription: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: Colors.light.textSecondary,
  },
});
