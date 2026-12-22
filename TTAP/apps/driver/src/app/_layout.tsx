import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../lib/session';
import { C } from '../lib/config';

function Gate() {
  const { ready, user } = useSession();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    const onLogin = segments[0] === 'login';
    const onPending = segments[0] === 'pending';
    const pending = user?.driverStatus === 'pending' || user?.driverStatus === 'rejected';
    if (!user && !onLogin) router.replace('/login');
    else if (user && pending && !onPending) router.replace('/pending');
    else if (user && !pending && (onLogin || onPending)) router.replace('/');
  }, [ready, user, segments, router]);

  if (!ready) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}><ActivityIndicator color={C.green} /></View>;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="trip" options={{ gestureEnabled: false }} />
      <Stack.Screen name="reloop" options={{ presentation: 'fullScreenModal' }} />
      <Stack.Screen name="navigate" options={{ gestureEnabled: false, animation: 'fade' }} />
      <Stack.Screen name="scanner" options={{ presentation: 'fullScreenModal', contentStyle: { backgroundColor: '#000' } }} />
      <Stack.Screen name="login" />
      <Stack.Screen name="chat" options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="pending" options={{ gestureEnabled: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <Gate />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
