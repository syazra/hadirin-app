import { Tabs, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { IconMapPin, IconPlus, IconUsers } from '@/components/ui/icons';
import { Colors, Fonts } from '@/constants/theme';
import { keluar } from '@/services/auth-service';

export default function AslabLayout() {
  const router = useRouter();

  const handleKeluar = async () => {
    await keluar();
    router.replace('/(auth)/login');
  };

  return (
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
            onPress={() => {
              void handleKeluar();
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
        name="bulk-insert"
        options={{
          title: 'Import / Tambah',
          tabBarIcon: ({ color, size }) => (
            <IconPlus size={size} color={color} />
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
  );
}