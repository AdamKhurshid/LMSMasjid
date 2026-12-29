// parent-portal/ParentMemorizationTimeline.js
// -----------------------------------------------------------------------------
// For an incomplete QuranRange assignment: a day-by-day plan of how many ayahs
// to memorize from today through the due date. Remaining (not-yet-passed)
// ayahs are spread evenly across the days, earliest days get the remainder.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  Pressable,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import api from '../api';
import ParentHeader from './ParentHeader';
import { colors, spacing, radii, fonts, shadow } from '../constants/theme';

function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function DayRow({ day, index, isToday, totalDays }) {
  return (
    <View
      style={[
        styles.dayRow,
        isToday && styles.dayRowToday,
        index === totalDays - 1 && styles.dayRowLast,
      ]}
    >
      <View style={[styles.dayDot, isToday && styles.dayDotToday]}>
        <Text style={[styles.dayNumber, isToday && styles.dayNumberToday]}>
          {index + 1}
        </Text>
      </View>

      <View style={styles.dayText}>
        <Text style={styles.dayDate}>
          {formatDate(day.date)}
          {isToday ? ' · Today' : ''}
        </Text>
        <Text style={styles.dayAyahs}>
          {day.ayah_count === 0
            ? 'All done — nothing left'
            : `${day.ayah_count} ${day.ayah_count === 1 ? 'ayah' : 'ayahs'}`}
        </Text>
      </View>

      <View style={styles.dayBarWrap}>
        <View
          style={[
            styles.dayBar,
            { width: `${Math.min(day.ayah_count * 8, 100)}%` },
          ]}
        />
      </View>
    </View>
  );
}

export default function ParentMemorizationTimeline({ route, navigation }) {
  const { assignment, child, classroom } = route.params ?? {};

  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchTimeline = useCallback(async () => {
    if (assignment?.id == null) {
      setError('Missing assignment.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/parent/memorization_timeline/', {
        params: { assignment_id: assignment.id },
      });
      setTimeline(response.data);
    } catch (err) {
      console.error(err);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Failed to load the memorization plan.'
      );
    } finally {
      setLoading(false);
    }
  }, [assignment]);

  useEffect(() => {
    fetchTimeline();
  }, [fetchTimeline]);

  const childName = [child?.first_name, child?.last_name]
    .filter(Boolean)
    .join(' ');

  const isToday = (iso) => iso === new Date().toISOString().slice(0, 10);

  // Surah names for a quick "what's left" summary (best-effort client-side).
  const remainingRanges = (assignment?.ranges ?? []).filter(
    (r) => r.passed !== true
  );

  return (
    <SafeAreaView style={styles.safe}>
      <ParentHeader
        title="Memorization Plan"
        subtitle={
          classroom?.class_name
            ? `${childName} · ${classroom.class_name}`
            : childName
        }
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={fetchTimeline}>
            <Text style={styles.retryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={timeline?.timeline ?? []}
          keyExtractor={(item, index) => `${item.date}-${index}`}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.summaryCard}>
              <Text style={styles.summaryTitle}>Daily plan</Text>

              {timeline?.overdue ? (
                <View style={styles.overdueBadge}>
                  <Ionicons name="alert-circle" size={14} color={colors.danger} />
                  <Text style={styles.overdueText}>
                    Overdue — finish these {timeline.total_remaining_ayahs}{' '}
                    ayahs today
                  </Text>
                </View>
              ) : null}

              <Text style={styles.summaryBody}>
                {timeline?.total_remaining_ayahs > 0 ? (
                  <>
                    {timeline.total_remaining_ayahs}{' '}
                    {timeline.total_remaining_ayahs === 1 ? 'ayah' : 'ayahs'}{' '}
                    left, spread across{' '}
                    {timeline.timeline?.length ?? 0}{' '}
                    {(timeline.timeline?.length ?? 0) === 1 ? 'day' : 'days'}{' '}
                    (due {formatDate(timeline?.date_due)}).
                  </>
                ) : (
                  <>
                    Everything is memorized. JazakAllah khair! Due{' '}
                    {formatDate(timeline?.date_due)}.
                  </>
                )}
              </Text>

              {remainingRanges.length > 0 ? (
                <Text style={styles.rangeSummary} numberOfLines={3}>
                  Remaining: {remainingRanges.map((r) =>
                    r.surah
                      ? `Surah ${r.surah}: ${r.ayah_init}–${r.ayah_final}`
                      : `${r.ayah_init}–${r.ayah_final}`
                  ).join(' · ')}
                </Text>
              ) : null}
            </View>
          }
          renderItem={({ item, index }) => (
            <DayRow
              day={item}
              index={index}
              isToday={isToday(item.date)}
              totalDays={timeline?.timeline?.length ?? 0}
            />
          )}
        />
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
  listContent: { padding: spacing.lg, gap: spacing.sm },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
    marginBottom: spacing.md,
    ...shadow,
  },
  summaryTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  summaryBody: {
    fontSize: fonts.sizes.body,
    color: colors.text,
    lineHeight: 20,
  },
  rangeSummary: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    lineHeight: 18,
  },
  overdueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.dangerBg,
    borderRadius: radii.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  overdueText: {
    fontSize: fonts.sizes.caption,
    color: colors.danger,
    fontWeight: '700',
    flexShrink: 1,
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  dayRowToday: {
    borderColor: colors.primary,
    borderWidth: 2,
  },
  dayRowLast: { marginBottom: spacing.sm },
  dayDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayDotToday: { backgroundColor: colors.primary },
  dayNumber: {
    fontSize: fonts.sizes.body,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  dayNumberToday: { color: colors.textOnPrimary },
  dayText: { flex: 1 },
  dayDate: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    fontWeight: '600',
  },
  dayAyahs: {
    fontSize: fonts.sizes.body,
    color: colors.text,
    fontWeight: '700',
    marginTop: 1,
  },
  dayBarWrap: {
    width: 90,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.background,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  dayBar: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
});