import type { FirebaseApp } from '@react-native-firebase/app';
import { initializeAppCheck, type AppCheck } from '@react-native-firebase/app-check';

let appCheck: AppCheck | null = null;
let attempted = false;

export type ProviderAppCheckAndroid = 'debug' | 'playIntegrity';

/** Release/preview bundles (__DEV__ === false) must never select the debug provider. */
export function pilihProviderAppCheckAndroid(
  isDev: boolean,
): ProviderAppCheckAndroid {
  return isDev ? 'debug' : 'playIntegrity';
}

/** Configure before protected requests; an instance does not prove attestation succeeded. */
export function prepareAndroidAppCheck(app: FirebaseApp): AppCheck | null {
  if (attempted) return appCheck;
  attempted = true;

  try {
    appCheck = initializeAppCheck(app, {
      provider: {
        providerOptions: {
          android: { provider: pilihProviderAppCheckAndroid(__DEV__) },
        },
      },
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // Keep ordinary login usable. Protected callers must require a valid App Check token.
    // Do not log exception details: native errors may contain device/token information.
    console.warn(
      __DEV__
        ? 'App Check belum tersedia. Pastikan development build sudah diperbarui.'
        : 'App Check belum tersedia pada build ini. Pastikan konfigurasi Play Integrity atau mode monitoring Firebase App Check sudah sesuai.',
    );
  }

  return appCheck;
}
