import type { CapacitorConfig } from '@capacitor/cli';

// Android app settings. appId is permanent once the app is on the Play Store.
const config: CapacitorConfig = {
  appId: 'com.fieldpulse.app',
  appName: 'FieldPulse',
  webDir: 'www',
  android: {
    // Reps' photos and CSV downloads go through the WebView; no mixed http content.
    allowMixedContent: false,
  },
};

export default config;
