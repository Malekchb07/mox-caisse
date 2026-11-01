import { ScrollView, TouchableOpacity, Text, View } from 'react-native';

import { colors } from '../theme/styles';

export const tone = {
  success: { bg: '#dcfce7', fg: '#15803d' },
  warning: { bg: '#fef3c7', fg: '#b45309' },
  danger: { bg: colors.dangerBg, fg: colors.danger },
  neutral: { bg: colors.chipBg, fg: colors.chipText },
};
export type Tone = keyof typeof tone;

export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{
        backgroundColor: active ? colors.primary : colors.chipBg,
        borderRadius: 999,
        paddingVertical: 8,
        paddingHorizontal: 14,
      }}
    >
      <Text style={{ color: active ? '#fff' : colors.chipText, fontWeight: '700' }}>{label}</Text>
    </TouchableOpacity>
  );
}

export function FilterChips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
    >
      {options.map((option) => (
        <Chip
          key={option}
          label={option}
          active={value === option}
          onPress={() => onChange(option)}
        />
      ))}
    </ScrollView>
  );
}

export function Badge({ label, kind = 'neutral' }: { label: string; kind?: Tone }) {
  return (
    <View
      style={{
        backgroundColor: tone[kind].bg,
        borderRadius: 999,
        paddingVertical: 2,
        paddingHorizontal: 8,
        alignSelf: 'flex-start',
      }}
    >
      <Text style={{ color: tone[kind].fg, fontSize: 11, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <Text
      style={{
        color: colors.textSecondary,
        fontStyle: 'italic',
        textAlign: 'center',
        marginTop: 24,
      }}
    >
      {text}
    </Text>
  );
}

export function QtyStepper({
  qty,
  onMinus,
  onPlus,
}: {
  qty: number;
  onMinus: () => void;
  onPlus: () => void;
}) {
  const btn = {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.border,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <TouchableOpacity style={btn} onPress={onMinus}>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary }}>−</Text>
      </TouchableOpacity>
      <Text
        style={{
          marginHorizontal: 10,
          fontWeight: '700',
          color: colors.textPrimary,
          minWidth: 18,
          textAlign: 'center',
        }}
      >
        {qty}
      </Text>
      <TouchableOpacity style={btn} onPress={onPlus}>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary }}>+</Text>
      </TouchableOpacity>
    </View>
  );
}

export function Line({
  label,
  value,
  bold,
  color,
}: {
  label: string;
  value: string;
  bold?: boolean;
  color?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
      <Text style={{ color: color ?? colors.textSecondary, fontWeight: bold ? '800' : '500' }}>
        {label}
      </Text>
      <Text style={{ color: color ?? colors.textPrimary, fontWeight: bold ? '800' : '600' }}>
        {value}
      </Text>
    </View>
  );
}
