import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radii, spacing } from '../constants/theme';
import { getClassMode } from '../utils/classMode';

export default function ClassModeBadge({ course, style }) {
  const mode = getClassMode(course, course?.stats);

  return (
    <View style={[styles.badge, style]} accessibilityLabel={`Class mode: ${mode.label}`}>
      <Text style={styles.text}>{mode.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primaryLight,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 3,
  },
  text: {
    color: colors.primaryDark,
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
  },
});
