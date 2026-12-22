import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { COLORS } from '../../lib/config';

/** Thanh tab app TTAP (Figma): Trang chủ / Hoạt động / Ưu đãi / Tài khoản */
export default function TabsLayout() {
  const icon = (name: keyof typeof Ionicons.glyphMap, active: keyof typeof Ionicons.glyphMap) =>
    function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
      return <Ionicons name={focused ? active : name} size={24} color={typeof color === 'string' ? color : undefined} />;
    };
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: COLORS.green, tabBarInactiveTintColor: COLORS.subtle,
      tabBarStyle: { backgroundColor: COLORS.white, borderTopColor: COLORS.line, height: 64, paddingBottom: 8, paddingTop: 6 },
      tabBarLabelStyle: { fontSize: 12, fontWeight: '700' }
    }}>
      <Tabs.Screen name="index" options={{ title: 'Trang chủ', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="activity" options={{ title: 'Hoạt động', tabBarIcon: icon('time-outline', 'time') }} />
      <Tabs.Screen name="offers" options={{ title: 'Ưu đãi', tabBarIcon: icon('gift-outline', 'gift') }} />
      <Tabs.Screen name="account" options={{ title: 'Tài khoản', tabBarIcon: icon('person-outline', 'person') }} />
    </Tabs>
  );
}
