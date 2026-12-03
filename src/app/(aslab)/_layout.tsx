import { Redirect, Stack } from 'expo-router';
import {
  ActivityIndicator,
  StyleSheet,
  View,
} from 'react-native';

import { StackHeader } from '@/components/ui/stack-header';
import { Colors, Spacing } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';

export default function AslabLayout() {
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
        options={{ title: 'Kelas' }}
      />
      <Stack.Screen
        name="kelola-laboratorium"
        options={{ title: 'Laboratorium' }}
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
});
