import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../lib/config';

type BtnProps = {
  title: string; onPress?: () => void; disabled?: boolean; loading?: boolean;
  variant?: 'primary' | 'green' | 'dark' | 'ghost' | 'outline' | 'lime'; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; icon?: keyof typeof Ionicons.glyphMap; small?: boolean;
};

export function Button({ title, onPress, disabled, loading, variant = 'primary', style, accessibilityLabel, icon, small }: BtnProps) {
  const v = VARIANTS[variant];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} accessibilityState={{ disabled: !!disabled }}
      onPress={onPress} disabled={disabled || loading}
      style={({ pressed }) => [styles.btn, small && { minHeight: 42, borderRadius: 12, paddingHorizontal: 10 }, { backgroundColor: v.bg, borderColor: v.border ?? v.bg }, (disabled || loading) && styles.btnDisabled, pressed && { opacity: 0.85 }, style]}>
      {loading ? <ActivityIndicator color={v.fg} /> : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {icon && <Ionicons name={icon} size={small ? 16 : 18} color={disabled ? COLORS.muted : v.fg} />}
          <Text style={[styles.btnText, small && { fontSize: 14 }, { color: disabled ? COLORS.muted : v.fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

const VARIANTS: Record<NonNullable<BtnProps['variant']>, { bg: string; fg: string; border?: string }> = {
  primary: { bg: COLORS.indigo, fg: COLORS.white },
  green: { bg: COLORS.green, fg: COLORS.white },
  dark: { bg: COLORS.dark, fg: COLORS.white },
  ghost: { bg: 'transparent', fg: COLORS.muted },
  outline: { bg: COLORS.white, fg: COLORS.greenDark, border: COLORS.line },
  lime: { bg: COLORS.white, fg: COLORS.greenDark }
};

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function T({ children, style, ...rest }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  return <Text style={[styles.text, style]} {...rest}>{children}</Text>;
}

export function Pill({ label, tone = 'gray' }: { label: string; tone?: 'gray' | 'blue' | 'green' | 'red' | 'amber' }) {
  const c = { gray: ['#E8EDEA', COLORS.ink], blue: [COLORS.blueSoft, COLORS.blue], green: [COLORS.greenSoft, COLORS.greenDark], red: [COLORS.redSoft, COLORS.red], amber: [COLORS.amberSoft, COLORS.amber] }[tone];
  return <View style={[styles.pill, { backgroundColor: c[0] }]}><Text style={[styles.pillText, { color: c[1] }]}>{label}</Text></View>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <Text accessibilityRole="alert" style={styles.error}>{children}</Text> : null;
}

/** Ô bản đồ minh họa. Khi có khóa API, thay bằng react-native-maps hoặc Goong Map. */
export function MapPlaceholder({ height = 260, label }: { height?: number; label?: string }) {
  return (
    <View style={[styles.map, { height }]} accessibilityLabel={label ?? 'Bản đồ minh họa'}>
      <View style={[styles.road, { top: '35%', left: 0, right: 0, height: 12 }]} />
      <View style={[styles.road, { left: '38%', top: 0, bottom: 0, width: 12 }]} />
      <View style={[styles.road, { top: '70%', left: 0, right: 0, height: 8, transform: [{ rotate: '-6deg' }] }]} />
      <View style={[styles.road, { left: '72%', top: 0, bottom: 0, width: 8, transform: [{ rotate: '5deg' }] }]} />
      <View style={styles.river} />
      <View style={styles.pin} />
    </View>
  );
}

export const styles = StyleSheet.create({
  text: { color: COLORS.ink, fontSize: 14 },
  btn: { minHeight: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1.5 },
  btnDisabled: { backgroundColor: '#DCE3DF', borderColor: '#DCE3DF' },
  btnText: { fontSize: 16, fontWeight: '700' },
  card: { backgroundColor: COLORS.white, borderRadius: 16, padding: 14, gap: 6 },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '700' },
  error: { color: COLORS.red, fontSize: 13 },
  map: { backgroundColor: '#E9EFEB', overflow: 'hidden' },
  road: { position: 'absolute', backgroundColor: '#FFFFFF' },
  river: { position: 'absolute', left: -20, right: -20, top: '55%', height: 22, backgroundColor: '#CFE3EC', transform: [{ rotate: '-8deg' }] },
  pin: { position: 'absolute', left: '36%', top: '33%', width: 22, height: 22, borderRadius: 11, backgroundColor: COLORS.indigo, borderWidth: 4, borderColor: '#fff' }
});
