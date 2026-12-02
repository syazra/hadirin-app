import { Redirect, Tabs, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { IconArrowLeft, IconHome, IconMapPin, IconUsers } from '@/components/ui/icons';
import { Colors, Fonts } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import { keluar } from '@/services/auth-service';

export default function AslabLayout() {
  const router = useRouter();
  const { pengguna, loading, profilBelumLengkap } = useAuth();
  const [konfirmasiKeluarTerbuka, setKonfirmasiKeluarTerbuka] = useState(false);
  const [keluarMemuat, setKeluarMemuat] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleKeluar = async () => {
    if (keluarMemuat) return;
    setKeluarMemuat(true);
    const hasil = await keluar();
    if (!mountedRef.current) return;
    setKeluarMemuat(false);
    setKonfirmasiKeluarTerbuka(false);

    if (!hasil.ok) {
      Alert.alert('Gagal keluar', hasil.pesan);
      return;
    }

    router.replace('/(auth)/login');
  };

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={Colors.light.primary} />
      </View>
    );
  }

  if (!pengguna || profilBelumLengkap || pengguna.peran !== 'ASLAB') {
    return <Redirect href="/" />;
  }

  return (
    <>
      <Tabs
        screenOptions={{
          headerShown: true,
          headerTitleStyle: {
            fontFamily: Fonts.sansBold,
            fontSize: 17,
            color: Colors.light.text,
          },
          headerStyle: {
            backgroundColor: Colors.light.background,
          },
          headerShadowVisible: false,
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keluar"
              disabled={keluarMemuat}
              onPress={() => {
                setKonfirmasiKeluarTerbuka(true);
              }}
              hitSlop={8}
              style={{ paddingHorizontal: 16, paddingVertical: 6 }}
            >
              <Text
                style={{
                  fontFamily: Fonts.sansSemiBold,
                  fontSize: 13,
                  color: Colors.light.danger,
                }}
              >
                Keluar
              </Text>
            </Pressable>
          ),
          tabBarActiveTintColor: Colors.light.primary,
          tabBarInactiveTintColor: Colors.light.textSecondary,
          tabBarLabelStyle: {
            fontFamily: Fonts.sansSemiBold,
            fontSize: 11.5,
          },
        }}
      >
        <Tabs.Screen
          name="dashboard"
          options={{
            title: 'Dashboard',
            tabBarIcon: ({ color, size }) => (
              <IconHome size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="kelas"
          options={{
            title: 'Kelas',
            tabBarIcon: ({ color, size }) => (
              <IconUsers size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="laboratorium"
          options={{
            title: 'Laboratorium',
            tabBarIcon: ({ color, size }) => (
              <IconMapPin size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="keuangan"
          options={{
            title: 'Keuangan',
            href: null,
            headerLeft: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali ke Dashboard"
                onPress={() => router.navigate('/(aslab)/dashboard')}
                hitSlop={8}
                style={{ paddingHorizontal: 16, paddingVertical: 6 }}
              >
                <IconArrowLeft size={21} color={Colors.light.text} />
              </Pressable>
            ),
          }}
        />
        <Tabs.Screen
          name="bulk-insert"
          options={{
            title: 'Import / Tambah',
            href: null,
            headerLeft: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali ke Dashboard"
                onPress={() => router.navigate('/(aslab)/dashboard')}
                hitSlop={8}
                style={{ paddingHorizontal: 16, paddingVertical: 6 }}
              >
                <IconArrowLeft size={21} color={Colors.light.text} />
              </Pressable>
            ),
          }}
        />
        <Tabs.Screen
          name="pindah-peserta"
          options={{
            title: 'Pindah Kelas',
            tabBarIcon: ({ color, size }) => (
              <IconUsers size={size} color={color} />
            ),
          }}
        />
      </Tabs>

      <ConfirmSheet
        visible={konfirmasiKeluarTerbuka}
        judul="Keluar dari akun?"
        pesan="Apakah Anda yakin ingin keluar?"
        labelKonfirmasi="Keluar"
        labelBatal="Batal"
        labelLoading="Keluar..."
        loading={keluarMemuat}
        destructive
        onKonfirmasi={() => {
          void handleKeluar();
        }}
        onBatal={() => {
          if (!keluarMemuat) {
            setKonfirmasiKeluarTerbuka(false);
          }
        }}
      />
    </>
  );
}
