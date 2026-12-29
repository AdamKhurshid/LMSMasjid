// parent-portal/ParentNotificationSettings.js
// -----------------------------------------------------------------------------
// Email notification preferences for the logged-in parent. Preferences are
// stored on the account here; actual email delivery is handled elsewhere
// (store-only for now).
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Switch,
  Pressable,
  ActivityIndicator,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import api from '../api';
import ParentHeader from './ParentHeader';
import { colors, spacing, radii, fonts, shadow } from '../constants/theme';

const OPTIONS = [
  {
    key: 'email_daily_report',
    icon: 'today-outline',
    title: 'Daily report',
    description:
      'A summary of attendance, completed assignments, and memorization progress each day.',
  },
  {
    key: 'email_trimester_report',
    icon: 'calendar-outline',
    title: 'Trimester report',
    description:
      'A mid-term overview of your child\'s progress across all their classes.',
  },
  {
    key: 'email_report_card',
    icon: 'ribbon-outline',
    title: 'Report card',
    description:
      'Notification when a report card has been issued for your child.',
  },
];

export default function ParentNotificationSettings() {
  const [settings, setSettings] = useState(null);
  const [savingKey, setSavingKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/parent/notification_settings/');
      setSettings(response.data ?? {});
    } catch (err) {
      console.error(err);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Failed to load notification settings.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  async function toggle(key, value) {
    // Optimistic update; roll back on failure.
    const previous = settings;
    setSettings((current) => ({ ...current, [key]: value }));
    setSavingKey(key);
    try {
      const response = await api.patch('/parent/notification_settings/', {
        [key]: value,
      });
      setSettings(response.data ?? { ...settings, [key]: value });
    } catch (err) {
      console.error(err);
      setSettings(previous);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Could not save that setting. Please try again.'
      );
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ParentHeader
        title="Notifications"
        subtitle="Choose how we keep you informed"
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : error && !settings ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={fetchSettings}>
            <Text style={styles.retryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.note}>
            Preferences are saved to your account. Email delivery is not active
            yet — you will not receive any emails until the school enables it.
          </Text>

          {OPTIONS.map((option) => (
            <View key={option.key} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.iconBadge}>
                  <Ionicons name={option.icon} size={18} color={colors.primaryDark} />
                </View>
                <View style={styles.cardHeaderText}>
                  <Text style={styles.cardTitle}>{option.title}</Text>
                  <Text style={styles.cardDescription}>
                    {option.description}
                  </Text>
                </View>
              </View>

              <View style={styles.cardFooter}>
                {savingKey === option.key ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : null}
                <Switch
                  value={!!settings?.[option.key]}
                  onValueChange={(value) => toggle(option.key, value)}
                  disabled={savingKey !== null}
                  trackColor={{
                    false: colors.inputBorder,
                    true: colors.primary,
                  }}
                  thumbColor={colors.surface}
                />
              </View>
            </View>
          ))}

          {error && settings ? (
            <Text style={styles.inlineError}>{error}</Text>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  errorText: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  retryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
  },
  retryBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '700',
    fontSize: fonts.sizes.body,
  },
  content: { padding: spacing.lg, gap: spacing.md },
  note: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow,
  },
  cardHeader: { flexDirection: 'row', gap: spacing.md },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderText: { flex: 1 },
  cardTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  cardDescription: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    lineHeight: 18,
    marginTop: 2,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  inlineError: {
    fontSize: fonts.sizes.caption,
    color: colors.danger,
    textAlign: 'center',
  },
});