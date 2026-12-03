import { Tabs, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';

import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { IconArrowLeft, IconHome, IconUser } from '@/components/ui/icons';
import { AnimatedTabPill, PressableScale } from '@/components/ui/motion';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import { keluar } from '@/services/auth-service';

export default function AslabTabsLayout() {
  const router = useRouter();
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

  const tombolKembaliKeDashboard = () => (
    <PressableScale
      onPress={() => router.navigate('/(aslab)/(tabs)/dashboard')}
      hitSlop={8}
      scaleTo={0.9}
      accessibilityRole="button"
      accessibilityLabel="Kembali ke dashboard"
      style={styles.backButton}
    >
      <IconArrowLeft size={19} color={Colors.light.text} strokeWidth={2.1} />
    </PressableScale>
  );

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
            tabBarIcon: ({ color, focused }) => (
              <AnimatedTabPill focused={focused}>
                <IconHome
                  size={20}
                  color={color}
                  strokeWidth={focused ? 2.1 : 1.8}
                />
              </AnimatedTabPill>
            ),
          }}
        />
        <Tabs.Screen
          name="profil"
          options={{
            title: 'Profil',
            headerTitleAlign: 'center',
            headerRight: () => null,
            tabBarIcon: ({ color, focused }) => (
              <AnimatedTabPill focused={focused}>
                <IconUser
                  size={20}
                  color={color}
                  strokeWidth={focused ? 2.1 : 1.8}
                />
              </AnimatedTabPill>
            ),
          }}
        />
        <Tabs.Screen
          name="kelas"
          options={{
            title: 'Kelas',
            tabBarItemStyle: { display: 'none' },
            headerLeft: tombolKembaliKeDashboard,
          }}
        />
        <Tabs.Screen
          name="laboratorium"
          options={{
            title: 'Laboratorium',
            tabBarItemStyle: { display: 'none' },
            headerLeft: tombolKembaliKeDashboard,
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

const styles = StyleSheet.create({
  backButton: {
    width: 38,
    height: 38,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: Spacing.three,
    marginRight: Spacing.two + 4,
    ...Shadows.subtle,
  },
});
