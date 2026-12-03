import { Tabs, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { IconArrowLeft, IconHome, IconUser } from '@/components/ui/icons';
import { AnimatedTabPill, PressableScale } from '@/components/ui/motion';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';

export default function AslabTabsLayout() {
  const router = useRouter();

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
