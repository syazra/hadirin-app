import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const googleMapsApiKey = process.env.GOOGLE_MAPS_API_KEY?.trim() ?? '';
  const existingPlugins = config.plugins ?? [];

  return {
    ...config,
    name: config.name ?? 'Hadir.in',
    slug: config.slug ?? 'hadirin',
    plugins: existingPlugins.includes('expo-sharing')
      ? existingPlugins
      : [...existingPlugins, 'expo-sharing'],
    android: {
      ...config.android,
      config: {
        ...config.android?.config,
        ...(googleMapsApiKey
          ? {
              googleMaps: {
                apiKey: googleMapsApiKey,
              },
            }
          : {}),
      },
    },
    extra: {
      ...config.extra,
      maps: {
        androidConfigured: Boolean(googleMapsApiKey),
      },
    },
  };
};