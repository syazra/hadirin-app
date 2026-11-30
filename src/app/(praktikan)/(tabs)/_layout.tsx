import type { ComponentProps } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconHome, IconQrCode, IconUser } from '@/components/ui/icons';
import { AnimatedTabPill, PressableScale } from '@/components/ui/motion';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';

type TabBarRenderProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>['tabBar']>
>[0];

function PraktikanTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  onPressPresensi,
}: TabBarRenderProps & { onPressPresensi: () => void }) {
  const insets = useSafeAreaInsets();

  const renderRouteTab = (routeIndex: number) => {
    const route = state.routes[routeIndex];
    if (!route) return null;

    const { options } = descriptors[route.key];
    const isFocused = state.index === routeIndex;
    const color = isFocused
      ? Colors.light.primary
      : Colors.light.textSecondary;
    const label =
      typeof options.tabBarLabel === 'string'
        ? options.tabBarLabel
        : typeof options.title === 'string'
          ? options.title
          : route.name;

    const onPress = () => {
      const event = emitter.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });

      if (!isFocused && !event.defaultPrevented) {
        navigateToTab(route.key);
      }
    };

    const onLongPress = () => {
      emitter.emit({
        type: 'tabLongPress',
        target: route.key,
      });
    };

    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={isFocused ? { selected: true } : {}}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
        onPress={onPress}
        onLongPress={onLongPress}
        style={styles.tabItem}
      >
        {options.tabBarIcon ? (
          options.tabBarIcon({ focused: isFocused, color, size: 20 })
        ) : (
          <AnimatedTabPill focused={isFocused}>
            {route.name === 'profil' ? (
              <IconUser
                size={20}
                color={color}
                strokeWidth={isFocused ? 2.1 : 1.8}
              />
            ) : (
              <IconHome
                size={20}
                color={color}
                strokeWidth={isFocused ? 2.1 : 1.8}
              />
            )}
          </AnimatedTabPill>
        )}
        <Text
          style={[
            styles.tabLabel,
            { color },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.tabBarContainer,
        {
          minHeight: 66 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 8),
        },
      ]}
    >
      {renderRouteTab(0)}

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Presensi, pindai QR"
        onPress={onPressPresensi}
        scaleTo={0.95}
        style={styles.tabItem}
      >
        <View style={styles.presensiPill}>
          <IconQrCode size={20} color="#FFFFFF" strokeWidth={2.1} />
        </View>
        <Text style={styles.presensiLabel} numberOfLines={1}>
          Presensi
        </Text>
      </PressableScale>

      {renderRouteTab(1)}
    </View>
  );
}

export default function PraktikanTabsLayout() {
  const router = useRouter();

  return (
    <Tabs
      tabBar={(props) => (
        <PraktikanTabBar
          {...props}
          onPressPresensi={() => router.push('/scan-qr')}
        />
      )}
      screenOptions={{
        headerStyle: {
          backgroundColor: Colors.light.background,
        },
        headerShadowVisible: false,
        headerTitleAlign: 'center',
        tabBarActiveTintColor: Colors.light.primary,
        tabBarInactiveTintColor: Colors.light.textSecondary,
      }}
    >
      <Tabs.Screen
        name="beranda-praktikan"
        options={{
          title: 'Beranda',
          headerTitle: () => <Text style={styles.headerTitleCenter}>Beranda</Text>,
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
          headerTitle: () => <Text style={styles.headerTitleCenter}>Profil</Text>,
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
    </Tabs>
  );
}

const styles = StyleSheet.create({
  headerTitleCenter: {
    fontFamily: Fonts.sansBold,
    color: Colors.light.text,
    fontSize: 18,
    letterSpacing: -0.3,
  },
  tabBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.light.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.light.border,
    paddingTop: 8,
    paddingHorizontal: 8,
    shadowColor: '#2B2340',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.05,
    shadowRadius: 12,
    elevation: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 2,
  },
  presensiPill: {
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.primaryGlow,
  },
  presensiLabel: {
    fontFamily: Fonts.sansBold,
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 2,
    color: Colors.light.primary,
  },
});
