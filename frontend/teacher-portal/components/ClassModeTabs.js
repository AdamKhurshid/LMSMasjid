import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors, fonts, radii, spacing } from '../constants/theme';

const OPTIONS = [
  { value: 'logs', label: 'Logs' },
  { value: 'assignments', label: 'Assignments' },
];

export default function ClassModeTabs({ value, onChange }) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {OPTIONS.map(option => {
        const active = value === option.value;
        return (
          <TouchableOpacity
            key={option.value}
            style={[styles.tab, active && styles.tabActive]}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.label, active && styles.labelActive]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.xs,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  tabActive: { backgroundColor: colors.primary },
  label: {
    color: colors.textMuted,
    fontSize: fonts.sizes.body,
    fontWeight: '700',
  },
  labelActive: { color: colors.textOnPrimary },
});
