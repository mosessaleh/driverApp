import { Stack } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/context/AuthContext';
import { SettingsProvider } from '../src/context/SettingsContext';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { devLog } from '../src/config/security';
import { useKeepAwake } from 'expo-keep-awake';
import {
  DriverNotificationPayload,
  getNavigationTarget,
  parseNotificationPayload,
  resolveNotificationScreen,
} from '../src/features/notificationRouting';
import '../src/i18n';

const navigateFromNotificationPayload = (payload: DriverNotificationPayload) => {
  const targetScreen = resolveNotificationScreen(payload);
  const target = getNavigationTarget(targetScreen, payload);
  router.push(target as any);
};

// Configure notifications
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export default function Layout() {
  useKeepAwake();

  useEffect(() => {
    const setupAndroidChannel = async () => {
      if (Platform.OS !== 'android') return;

      await Notifications.setNotificationChannelAsync('driver-rides', {
        name: 'Ride Offers',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      });

      await Notifications.setNotificationChannelAsync('user-updates', {
        name: 'General Updates',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      });
    };

    // Request permissions for notifications
    const requestPermissions = async () => {
      try {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== 'granted') {
          devLog('Notification permissions not granted');
        }
      } catch (error) {
        console.warn('Failed to request notification permissions:', error);
      }
    };

    setupAndroidChannel().catch((error) => {
      console.warn('Failed to configure Android notification channel:', error);
    });
    setTimeout(() => {
      requestPermissions();
    }, 1200);

    // Handle notification received while app is foreground
    const notificationListener = Notifications.addNotificationReceivedListener((notification) => {
      devLog('Notification received:', notification);
    });

    // Handle notification response (when user taps on notification)
    const responseListener = Notifications.addNotificationResponseReceivedListener((response) => {
      devLog('Notification response received');
      const payload = parseNotificationPayload(response.notification.request.content.data);
      navigateFromNotificationPayload(payload);
    });

    return () => {
      notificationListener.remove();
      responseListener.remove();
    };
  }, []);

  return (
    <ErrorBoundary>
      <AuthProvider>
        <SettingsProvider>
          <SafeAreaView style={{ flex: 1, backgroundColor: '#ffffff' }} edges={['top']}>
            <Stack screenOptions={{ headerShown: false }} />
          </SafeAreaView>
        </SettingsProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
