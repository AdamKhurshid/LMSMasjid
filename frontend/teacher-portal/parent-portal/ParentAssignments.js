// parent-portal/ParentAssignments.js
// -----------------------------------------------------------------------------
// Assignments for one child in one class. Tapping an incomplete QuranRange
// assignment opens the daily ayah memorization timeline.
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
import ClassModeBadge from '../components/ClassModeBadge';
import ClassModeTabs from '../components/ClassModeTabs';
import { getClassMode } from '../utils/classMode';
import { getUnifiedStats } from '../utils/classStats';
import { colors, spacing, radii, fonts, shadow } from '../constants/theme';

const TYPE_LABELS = {
  QuranRange: 'Quran',
};

function formatDueDate(iso) {
  if (!iso) return 'No due date';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function AssignmentCard({ assignment, onPress }) {
  const incomplete = !assignment.completed;
  const isQuran = assignment.assignment_type === 'QuranRange';
  const tappable = incomplete && isQuran;

  return (
    <Pressable
      onPress={tappable ? onPress : undefined}
      style={({ pressed }) => [
        styles.card,
        tappable && styles.cardTappable,
        pressed && tappable && styles.pressed,
      ]}
    >
      <View style={styles.cardHeader}>
        <View
          style={[
            styles.typeBadge,
            incomplete ? styles.typeBadgePending : styles.typeBadgeDone,
          ]}
        >
          <Ionicons
            name={isQuran ? 'book-outline' : 'document-text-outline'}
            size={14}
            color={incomplete ? colors.primaryDark : colors.success}
          />
          <Text
            style={[
              styles.typeBadgeText,
              incomplete
                ? styles.typeBadgeTextPending
                : styles.typeBadgeTextDone,
          ]}
        >
          {TYPE_LABELS[assignment.assignment_type] ?? assignment.assignment_type}
          </Text>
        </View>
      </View>

      <View style={styles.cardBody}>
        <Text style={styles.dueLabel}>
          {incomplete ? 'Due' : 'Completed'} · {formatDueDate(assignment.date_due)}
        </Text>

        {incomplete ? (
          <View style={styles.statusRow}>
            <Ionicons name="time-outline" size={14} color={colors.warning} />
            <Text style={styles.statusTextPending}>Not completed</Text>
            {isQuran ? (
              <Text style={styles.timelineHint}>Tap for daily plan →</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.statusRow}>
            <Ionicons name="checkmark-circle" size={14} color={colors.success} />
            <Text style={styles.statusTextDone}>Completed</Text>
            {assignment.score !== null && assignment.score !== undefined ? (
              <Text style={styles.scoreText}>Score: {assignment.score}</Text>
            ) : null}
          </View>
        )}

        {Array.isArray(assignment.ranges) && assignment.ranges.length > 0 ? (
          <Text style={styles.rangeSummary} numberOfLines={2}>
            {assignment.ranges.length}{' '}
            {assignment.ranges.length === 1 ? 'range' : 'ranges'} assigned
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function metricIcon(label) {
  if (label.includes('Absence')) return 'calendar-outline';
  if (label.includes('Score')) return 'stats-chart-outline';
  if (label.includes('Memorized')) return 'star-outline';
  if (label.includes('Reviewed')) return 'refresh-circle-outline';
  if (label.includes('Behavior')) return 'heart-outline';
  return 'person-outline';
}

function UnifiedStatsPanel({ items }) {
  return (
    <View style={styles.statPanel}>
      <View style={styles.statPanelHeader}>
        <Ionicons name="stats-chart-outline" size={22} color={colors.primary} />
        <Text style={styles.statPanelTitle}>Student Statistics</Text>
      </View>
      <View style={styles.statGrid}>
        {items.map((item) => (
          <View key={item.label} style={styles.statTile}>
            <Ionicons name={metricIcon(item.label)} size={16} color={colors.primary} />
            <Text style={styles.statValue}>{item.value}</Text>
            <Text style={styles.statLabel}>{item.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export default function ParentAssignments({ route, navigation }) {
  const params = route.params ?? {};
  const { child, classroom } = params;
  const studentId = child?.id ?? child?.student_id ?? child?.user_id ?? child?._id;
  const classId = classroom?.class_id ?? classroom?.id ?? classroom?.classId ?? classroom?._id;
  const [classroomStats, setClassroomStats] = useState(classroom?.stats ?? {});
  const stats = classroomStats;
  const modeSource = { ...classroom, ...stats };
  const mode = getClassMode(stats, classroom);
  const statItems = getUnifiedStats(stats);
  const initialTab = mode.logBased && (!mode.assignmentBased || params.initialTab === 'logs')
    ? 'logs'
    : 'assignments';

  const [assignments, setAssignments] = useState([]);
  const [activeTab, setActiveTab] = useState(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchClassroomStats = useCallback(async () => {
    if (studentId == null || classId == null) return;
    try {
      const response = await api.get('/stats/student/', {
        params: { student_id: studentId, class_id: classId },
      });
      setClassroomStats(response.data ?? {});
    } catch (err) {
      // Keep the last known statistics if a background refresh fails.
      console.error('Failed to refresh student statistics:', err);
    }
  }, [studentId, classId]);

  const fetchAssignments = useCallback(async () => {
    // Log-only classes and the log tab must not call the assignment API.
    if (!mode.assignmentBased || activeTab !== 'assignments') {
      setLoading(false);
      setError(null);
      return;
    }
    if (studentId == null || classId == null) {
      setError('Missing student or class.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/parent/assignments/', {
        params: { student_id: studentId, class_id: classId },
      });
      setAssignments(response.data ?? []);
    } catch (err) {
      console.error(err);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Failed to load assignments.'
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, classId, mode.assignmentBased, activeTab]);

  useEffect(() => {
    const refresh = () => {
      fetchClassroomStats();
      fetchAssignments();
    };
    refresh();
    const unsubscribe = navigation.addListener('focus', refresh);
    return unsubscribe;
  }, [fetchClassroomStats, fetchAssignments, navigation]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  function openTimeline(assignment) {
    navigation.navigate('ParentMemorizationTimeline', {
      assignment,
      child,
      classroom,
    });
  }

  const childName = [child?.first_name, child?.last_name]
    .filter(Boolean)
    .join(' ');

  return (
    <SafeAreaView style={styles.safe}>
      <ParentHeader
        title={childName || (activeTab === 'logs' ? 'Daily Logs' : 'Assignments')}
        subtitle={classroom?.class_name}
        rightAction={<ClassModeBadge course={modeSource} />}
      />

      {mode.assignmentBased && mode.logBased ? (
        <ClassModeTabs value={activeTab} onChange={setActiveTab} />
      ) : null}

      <UnifiedStatsPanel items={statItems} />

      {activeTab === 'logs' && mode.logBased ? null : loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={fetchAssignments}>
            <Text style={styles.retryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={assignments}
          keyExtractor={(item) => String(item.id ?? item.assignment_id)}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="clipboard-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyText}>No assignments for this class yet.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <AssignmentCard assignment={item} onPress={() => openTimeline(item)} />
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  statPanel: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  statPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statPanelTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  list: { flex: 1 },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  statTile: {
    flexGrow: 1,
    flexBasis: '40%',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.xs,
  },
  statValue: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  statLabel: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    textAlign: 'center',
  },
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
  listContent: { padding: spacing.lg, gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
  },
  cardTappable: { borderColor: colors.primaryLight },
  pressed: { opacity: 0.85 },
  cardHeader: {
    flexDirection: 'row',
    padding: spacing.md,
    paddingBottom: 0,
  },
  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  typeBadgePending: { backgroundColor: colors.primaryLight },
  typeBadgeDone: { backgroundColor: colors.successBg },
  typeBadgeText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
  },
  typeBadgeTextPending: { color: colors.primaryDark },
  typeBadgeTextDone: { color: colors.success },
  cardBody: { padding: spacing.md, gap: spacing.xs },
  dueLabel: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  statusTextPending: {
    fontSize: fonts.sizes.body,
    color: colors.warning,
    fontWeight: '700',
  },
  statusTextDone: {
    fontSize: fonts.sizes.body,
    color: colors.success,
    fontWeight: '700',
  },
  scoreText: {
    fontSize: fonts.sizes.body,
    color: colors.text,
    fontWeight: '700',
    marginLeft: spacing.sm,
  },
  timelineHint: {
    fontSize: fonts.sizes.caption,
    color: colors.primary,
    fontWeight: '700',
    marginLeft: 'auto',
  },
  rangeSummary: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: spacing.xs,
  },
  emptyText: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
});