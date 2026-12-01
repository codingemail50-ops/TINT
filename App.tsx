import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState, StyleSheet, View } from 'react-native';
import { useFonts } from 'expo-font';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { VT323_400Regular } from '@expo-google-fonts/vt323';
import { AppNavigator } from './src/navigation/AppNavigator';
import { Colors } from './src/constants/theme';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { DialogHost } from './src/components/DialogHost';
import { OverlayHost } from './src/utils/overlayPortal';
import { startScheduleSync } from './src/schedule/sync';
import { refreshScheduleReminders } from './src/schedule/store';

// Font loading is a nice-to-have, not a hard requirement — if it fails or
// hangs (seen on some devices), the app must still render with system
// fonts rather than get stuck on a blank screen forever.
// Was 8 seconds. In a real build the fonts are inside the app and load at
// once; this only matters when they are slow (Expo Go fetches them from the
// computer over Wi-Fi). If they are late the app still opens, in the phone's
// own font for a moment.
const FONT_LOAD_TIMEOUT_MS = 3000;

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, VT323_400Regular });
  const [timedOut, setTimedOut] = useState(false);

  // The schedule follows the signed-in account (saved online, never shown under another account).
  useEffect(() => { startScheduleSync(); }, []);

  // Every time TINT comes to the front: make sure the schedule's blocking service is running (the phone may have
  // stopped it) and that the heads-ups reach far enough ahead. Also a few seconds after start, once the schedule loaded.
  useEffect(() => {
    const first = setTimeout(refreshScheduleReminders, 4000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refreshScheduleReminders(); });
    return () => { clearTimeout(first); sub.remove(); };
  }, []);

  useEffect(() => {
    console.log('[App] font load state:', { fontsLoaded, fontError });
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    const t = setTimeout(() => {
      console.log('[App] font load timed out after', FONT_LOAD_TIMEOUT_MS, 'ms — rendering anyway');
      setTimedOut(true);
    }, FONT_LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, []);

  if (!fontsLoaded && !fontError && !timedOut) {
    return <View style={styles.root} />;
  }

  return (
    <ErrorBoundary>
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaProvider>
          <AppNavigator />
          {/* Edit mode, the sleep picker and the schedule settings are drawn here, over everything. */}
          <OverlayHost />
          {/* Every message box in the app, drawn in TINT's own look (see utils/dialog.ts). */}
          <DialogHost />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
});
