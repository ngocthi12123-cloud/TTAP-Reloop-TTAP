import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { C } from '../lib/config';

type Variant = 'primary' | 'dark' | 'outline' | 'danger' | 'ghost' | 'soft' | 'white';
type BtnProps = { title: string; onPress?: () => void; disabled?: boolean; loading?: boolean; variant?: Variant; style?: StyleProp<ViewStyle>; small?: boolean; icon?: keyof typeof Ionicons.glyphMap };
const V: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: C.green, fg: C.white, border: C.green },
  dark: { bg: C.dark, fg: C.white, border: C.dark },
  outline: { bg: C.white, fg: C.greenDark, border: C.line },
  danger: { bg: C.red, fg: C.white, border: C.red },
  ghost: { bg: 'transparent', fg: C.muted, border: 'transparent' },
  soft: { bg: C.greenSoft, fg: C.greenDark, border: C.greenSoft },
  white: { bg: C.white, fg: C.greenDark, border: C.white }
};

export function Button({ title, onPress, disabled, loading, variant = 'primary', style, small, icon }: BtnProps) {
  const v = V[variant];
  const off = disabled || loading;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!off }} onPress={onPress} disabled={off}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: off ? '#DCE3DF' : v.bg, borderColor: off ? '#DCE3DF' : v.border }, pressed && { opacity: 0.85 }, style]}>
      {loading ? <ActivityIndicator color={v.fg} /> : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {icon && <Ionicons name={icon} size={small ? 16 : 18} color={off ? C.muted : v.fg} />}
          <Text style={[s.btnText, small && { fontSize: 14 }, { color: off ? C.muted : v.fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export type Tone = 'gray' | 'blue' | 'green' | 'red' | 'amber' | 'solid';
export function Pill({ label, tone = 'gray' }: { label: string; tone?: Tone }) {
  const c = { gray: ['#E8EDEA', C.ink], blue: [C.blueSoft, C.blue], green: [C.greenSoft, C.greenDark], red: [C.redSoft, C.red], amber: [C.amberSoft, C.amber], solid: [C.green, C.white] }[tone];
  return <View style={[s.pill, { backgroundColor: c[0] }]}><Text style={[s.pillText, { color: c[1] }]}>{label}</Text></View>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <Text accessibilityRole="alert" style={s.error}>{children}</Text> : null;
}

/** Thanh tiêu đề sáng của app tài xế */
export function Header({ title, sub, back = true, right }: { title: string; sub?: string; back?: boolean; right?: ReactNode }) {
  const router = useRouter();
  return (
    <View style={s.header}>
      {back && (
        <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={s.back}>
          <Ionicons name="chevron-back" size={24} color={C.ink} />
        </Pressable>
      )}
      <View style={{ flex: 1, paddingLeft: back ? 0 : 8 }}>
        {sub ? <Text style={s.headerSub}>{sub}</Text> : null}
        <Text style={s.headerTitle} accessibilityRole="header">{title}</Text>
      </View>
      {right}
    </View>
  );
}

/** Hàng thông tin nhãn – giá trị */
export function Row({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={s.rowLabel}>{label}</Text>
      <Text style={[s.rowValue, strong && { fontWeight: '800', fontSize: 16 }]}>{value}</Text>
    </View>
  );
}

export const T = ({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) => <Text numberOfLines={numberOfLines} style={[s.text, style]}>{children}</Text>;

export const s = StyleSheet.create({
  text: { fontSize: 14, color: C.ink },
  muted: { fontSize: 13, color: C.muted },
  h2: { fontSize: 17, fontWeight: '800', color: C.ink },
  btn: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1.5 },
  btnSmall: { minHeight: 42, borderRadius: 12, paddingHorizontal: 12 },
  btnText: { fontSize: 16, fontWeight: '800' },
  card: { backgroundColor: C.white, borderRadius: 16, padding: 14, gap: 8 },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '700' },
  error: { color: C.red, fontSize: 13 },
  header: { backgroundColor: C.white, paddingHorizontal: 8, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: 1, borderBottomColor: C.line },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerSub: { color: C.muted, fontSize: 12 },
  headerTitle: { color: C.ink, fontSize: 18, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 2 },
  rowLabel: { fontSize: 13, color: C.muted },
  rowValue: { fontSize: 14, color: C.ink, fontWeight: '600', flexShrink: 1, textAlign: 'right' }
});
