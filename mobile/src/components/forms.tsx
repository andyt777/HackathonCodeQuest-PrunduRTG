/** Small shared UI building blocks (spec §14.1 visual identity). */
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radius, spacing, typography } from '@/theme';

/**
 * Props for inputs holding confidential text: no autocorrect/suggestions/autofill, so the
 * keyboard (possibly a cloud-synced third-party one) does not learn or store task content.
 */
export const PRIVATE_INPUT: TextInputProps = {
  autoCorrect: false,
  spellCheck: false,
  autoComplete: 'off',
  importantForAutofill: 'no',
  textContentType: 'none',
};

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string | null }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.textMuted}
        style={[styles.input, error ? styles.inputError : null]}
        {...props}
      />
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
      <View style={[styles.fill, { width: `${pct}%` }]} />
    </View>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View style={styles.errorBanner} accessibilityRole="alert">
      <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

/** „E2E · 256” lock shown on every encrypted item. */
export function LockBadge({ label = 'E2E · 256' }: { label?: string }) {
  return (
    <View style={styles.lock} accessibilityLabel="Criptat end-to-end, cheie de 256 de biți">
      <Ionicons name="lock-closed" size={12} color={colors.accent} />
      <Text style={styles.lockText}>{label}</Text>
    </View>
  );
}

export function KeyFingerprint({ value, large = false }: { value: string | null; large?: boolean }) {
  return (
    <View style={styles.fingerprint}>
      <Text style={styles.fpLabel}>AMPRENTA CHEII</Text>
      <Text style={[styles.fpValue, large && styles.fpLarge]} selectable>
        {value ?? '—'}
      </Text>
    </View>
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.chips}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[styles.chip, active && styles.chipActive]}>
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function MultiChips({
  options,
  values,
  onToggle,
}: {
  options: { value: string; label: string; disabled?: boolean }[];
  values: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <View style={styles.chips}>
      {options.map((o) => {
        const active = values.includes(o.value);
        return (
          <Pressable
            key={o.value}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => onToggle(o.value)}
            style={[styles.chip, active && styles.chipActive, o.disabled && { opacity: 0.4 }]}>
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProgressLine({ done, total }: { done: number; total: number }) {
  if (total === 0) return null;
  return (
    <View style={{ gap: 4 }}>
      <ProgressBar value={done / total} />
      <Text style={styles.label}>
        {done}/{total} subtaskuri finalizate
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: { color: colors.textMuted, fontSize: typography.label, fontWeight: '700', letterSpacing: 0.5 },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.button,
    color: colors.text,
    fontSize: typography.body,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  inputError: { borderColor: colors.danger },
  fieldError: { color: colors.danger, fontSize: typography.label },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent },
  errorBanner: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.button,
    padding: spacing.md,
  },
  errorText: { color: colors.text, fontSize: typography.bodySmall, flex: 1 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  lock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  lockText: { color: colors.accent, fontSize: typography.label, fontWeight: '700' },
  fingerprint: { gap: spacing.xs, alignItems: 'center' },
  fpLabel: { color: colors.gold, fontSize: typography.label, fontWeight: '700', letterSpacing: 1 },
  fpValue: { color: colors.text, fontSize: typography.subtitle, fontFamily: 'monospace', letterSpacing: 1 },
  fpLarge: { fontSize: 24 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.cardElevated },
  chipText: { color: colors.textMuted, fontSize: typography.bodySmall },
  chipTextActive: { color: colors.accent, fontWeight: '700' },
});
