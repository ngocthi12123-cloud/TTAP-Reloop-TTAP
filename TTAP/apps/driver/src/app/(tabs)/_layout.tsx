import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { C } from '../../lib/config';

/** Thanh tab của TTAP Driver (Figma): Trang chủ / Thu nhập / Ví / Tài khoản */
export default function TabsLayout() {
  const icon = (name: keyof typeof Ionicons.glyphMap, active: keyof typeof Ionicons.glyphMap) =>
    function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
      return <Ionicons name={focused ? active : name} size={24} color={typeof color === 'string' ? color : undefined} />;
    };
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: C.green, tabBarInactiveTintColor: C.subtle,
      tabBarStyle: { backgroundColor: C.white, borderTopColor: C.line, height: 64, paddingBottom: 8, paddingTop: 6 },
      tabBarLabelStyle: { fontSize: 12, fontWeight: '700' }
    }}>
      <Tabs.Screen name="index" options={{ title: 'Trang chủ', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="earnings" options={{ title: 'Thu nhập', tabBarIcon: icon('bar-chart-outline', 'bar-chart') }} />
      <Tabs.Screen name="wallet" options={{ title: 'Ví', tabBarIcon: icon('wallet-outline', 'wallet') }} />
      <Tabs.Screen name="account" options={{ title: 'Tài khoản', tabBarIcon: icon('person-circle-outline', 'person-circle') }} />
    </Tabs>
  );
}
