import { Redirect, Stack, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { StackHeader } from '@/components/ui/stack-header';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import { keluar } from '@/services/auth-service';

export default function AslabLayout() {
  const router = useRouter();
  const { pengguna, loading, profilBelumLengkap } = useAuth();

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={Colors.light.primary} />
      </View>
    );
  }

  if (!pengguna || profilBelumLengkap || pengguna.peran !== 'ASLAB') {
    return <Redirect href="/" />;
  }

  const konfirmasiKeluar = () => {
    Alert.alert('Keluar dari akun?', 'Apakah Anda yakin ingin keluar?', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Keluar',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const hasil = await keluar();
            if (!hasil.ok) {
              Alert.alert('Gagal keluar', hasil.pesan);
              return;
            }
            router.replace('/(auth)/login');
          })();
        },
      },
    ]);
  };

  const tombolKeluar = () => (
    <Pressable
      onPress={konfirmasiKeluar}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Keluar"
      style={styles.tombolKeluar}
    >
      <Text style={styles.teksKeluar}>Keluar</Text>
    </Pressable>
  );

  return (
    <Stack
      screenOptions={{
        animation: 'slide_from_right',
        animationDuration: 260,
        contentStyle: {
          backgroundColor: Colors.light.background,
        },
        header: ({ navigation, options, back }) => (
          <StackHeader navigation={navigation} options={options} back={back} />
        ),
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="keuangan" options={{ title: 'Keuangan' }} />
      <Stack.Screen name="bulk-insert" options={{ title: 'Import / Tambah' }} />
      <Stack.Screen name="kelola-anggota" options={{ title: 'Kelola Anggota' }} />
      <Stack.Screen name="pindah-peserta" options={{ title: 'Pindah Kelas' }} />
      <Stack.Screen
        name="kelola-kelas"
        options={{ title: 'Kelas', headerRight: tombolKeluar }}
      />
      <Stack.Screen
        name="kelola-laboratorium"
        options={{ title: 'Laboratorium', headerRight: tombolKeluar }}
      />
      <Stack.Screen
        name="praktikum/[grupKey]"
        options={{ title: 'Daftar Kelas' }}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    backgroundColor: Colors.light.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  tombolKeluar: {
    paddingHorizontal: Spacing.three,
    paddingVertical: 6,
  },
  teksKeluar: {
    color: Colors.light.danger,
    fontSize: 13,
    fontFamily: Fonts.sansSemiBold,
  },
});
