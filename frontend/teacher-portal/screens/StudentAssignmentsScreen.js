// screens/StudentView.js
// -----------------------------------------------------------------------------
// Assignment view for a single student.
//
// Replaces the old log-based screen. Assignments are fetched from
// GET /get_assignments/?class_id=&student_id=, uncompleted ones are shown
// first (then ordered by due date). Tapping an assignment expands it to
// show the start/due dates, overdue status, and every Quran range with
// individual pass/fail grading (POST /grade_range/). A button at the top of
// the list opens the create-assignment form.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { CreateAssignmentForm } from '../components/CreateAssignmentForm';
import { brand } from '../constants/brand';
import { colors, fonts, radii, shadow, spacing } from '../constants/theme';
import { quranSurahs } from '../data/quran';
import api from '../api.js';

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

// Backend sends range.log_type as a string label ("reading" / "memorization"
// / "review" / "unknown").
const LOG_TYPE_LABELS = {
  reading: 'Reading',
  memorization: 'Memorization',
  review: 'Review',
  unknown: 'Quran',
};

function getLocalIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function surahName(number) {
  return quranSurahs.find(s => s.number === number)?.name ?? `Surah ${number}`;
}

function formatIsoDate(iso) {
  if (!iso || typeof iso !== 'string') return '—';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

function isOverdue(assignment, todayIso) {
  return !assignment.completed && Boolean(assignment.date_due) && assignment.date_due < todayIso;
}

// Uncompleted first, then by due date (earliest first), newest id first.
function sortAssignments(list) {
  return [...list].sort((a, b) => {
    if (Boolean(a.completed) !== Boolean(b.completed)) {
      return a.completed ? 1 : -1;
    }
    const dueA = a.date_due ?? '';
    const dueB = b.date_due ?? '';
    if (dueA !== dueB) return dueA < dueB ? -1 : 1;
    return (b.assignment_id ?? b.id ?? 0) - (a.assignment_id ?? a.id ?? 0);
  });
}

function assignmentTypeLabel(assignment) {
  const ranges = assignment.ranges ?? [];
  if (ranges.length === 0) return 'Quran Assignment';
  const types = new Set(ranges.map(r => r.log_type ?? 'unknown'));
  if (types.size === 1) {
    const [only] = [...types];
    return LOG_TYPE_LABELS[only] ?? only;
  }
  return 'Mixed';
}

function rangeLabel(range) {
  if (range.surah == null) return 'Range';
  const name = surahName(range.surah);
  return `${name} · ${range.ayah_init}–${range.ayah_final}`;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function StatusBadge({ assignment, todayIso }) {
  if (assignment.completed) {
    return (
      <View style={[styles.statusBadge, styles.statusBadgeDone]}>
        <Ionicons name="checkmark-circle" size={13} color={colors.success} />
        <Text style={[styles.statusBadgeText, { color: colors.success }]}>Completed</Text>
      </View>
    );
  }
  if (isOverdue(assignment, todayIso)) {
    return (
      <View style={[styles.statusBadge, styles.statusBadgeOverdue]}>
        <Ionicons name="alert-circle" size={13} color={colors.danger} />
        <Text style={[styles.statusBadgeText, { color: colors.danger }]}>Overdue</Text>
      </View>
    );
  }
  return (
    <View style={[styles.statusBadge, styles.statusBadgeOpen]}>
      <Text style={[styles.statusBadgeText, { color: colors.warning }]}>Open</Text>
    </View>
  );
}

function RangeRow({ range, grading, onGrade }) {
  const passed = range.passed;
  return (
    <View style={styles.rangeRow}>
      <View style={styles.rangeRowInfo}>
        <Text style={styles.rangeRowText} numberOfLines={1}>
          {rangeLabel(range)}
        </Text>
        <Text style={styles.rangeRowMeta}>
          {LOG_TYPE_LABELS[range.log_type] ?? range.log_type ?? 'Quran'}
        </Text>
      </View>

      <View style={[
        styles.rangeStateBadge,
        { backgroundColor: passed === true ? colors.successBg : passed === false ? colors.dangerBg : colors.background },
      ]}>
        <Text style={[
          styles.rangeStateText,
          { color: passed === true ? colors.success : passed === false ? colors.danger : colors.textMuted },
        ]}>
          {passed === true ? 'PASS' : passed === false ? 'FAIL' : 'UNGRADED'}
        </Text>
      </View>

      <View style={styles.rangeGradeButtons}>
        <TouchableOpacity
          style={[styles.gradeBtn, styles.gradeBtnPass, passed === true && styles.gradeBtnPassActive]}
          onPress={() => onGrade(range, true)}
          disabled={grading}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${rangeLabel(range)} as passed`}
        >
          <Ionicons name="checkmark" size={15} color={passed === true ? colors.textOnPrimary : colors.success} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.gradeBtn, styles.gradeBtnFail, passed === false && styles.gradeBtnFailActive]}
          onPress={() => onGrade(range, false)}
          disabled={grading}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${rangeLabel(range)} as failed`}
        >
          <Ionicons name="close" size={15} color={passed === false ? colors.textOnPrimary : colors.danger} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.gradeBtn}
          onPress={() => onGrade(range, null)}
          disabled={grading || passed === null}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={`Clear grade for ${rangeLabel(range)}`}
        >
          <Ionicons name="refresh" size={13} color={colors.textMuted} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

function AssignmentCard({
  assignment,
  todayIso,
  expanded,
  gradingRangeId,
  onToggleExpand,
  onGrade,
  onDelete,
  onToggleComplete,
}) {
  const assignmentId = assignment.assignment_id ?? assignment.id;
  const ranges = assignment.ranges ?? [];
  const overdue = isOverdue(assignment, todayIso);

  return (
    <View style={[styles.assignmentCard, overdue && styles.assignmentCardOverdue]}>
      {/* Header row */}
      <TouchableOpacity
        style={styles.assignmentHeader}
        onPress={onToggleExpand}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`Assignment: ${assignmentTypeLabel(assignment)}`}
      >
        <View style={styles.assignmentHeaderText}>
          <View style={styles.assignmentTitleRow}>
            <Text style={styles.assignmentTitle} numberOfLines={1}>
              {assignmentTypeLabel(assignment)}
            </Text>
            <StatusBadge assignment={assignment} todayIso={todayIso} />
          </View>
          <Text style={styles.assignmentMeta} numberOfLines={1}>
            Assigned {formatIsoDate(assignment.date_assigned)} · Due {formatIsoDate(assignment.date_due)}
          </Text>
          <Text style={styles.assignmentSubMeta}>
            {ranges.length === 0
              ? 'No ranges yet'
              : `${ranges.length} range${ranges.length === 1 ? '' : 's'}`}
            {assignment.score != null ? ` · Score ${assignment.score}` : ''}
          </Text>
        </View>
        <View style={styles.assignmentHeaderActions}>
          <TouchableOpacity
            onPress={onDelete}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Delete assignment"
            style={styles.iconBtn}
          >
            <Ionicons name="trash-outline" size={18} color={colors.danger} />
          </TouchableOpacity>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={colors.textMuted}
          />
        </View>
      </TouchableOpacity>

      {/* Expanded detail */}
      {expanded && (
        <View style={styles.assignmentDetail}>
          <View style={styles.detailDates}>
            <View style={styles.detailDateItem}>
              <Text style={styles.detailDateLabel}>Date made</Text>
              <Text style={styles.detailDateValue}>{formatIsoDate(assignment.date_assigned)}</Text>
            </View>
            <View style={styles.detailDateItem}>
              <Text style={styles.detailDateLabel}>Date due</Text>
              <Text style={[styles.detailDateValue, overdue && { color: colors.danger }]}>
                {formatIsoDate(assignment.date_due)}
              </Text>
            </View>
            <View style={styles.detailDateItem}>
              <Text style={styles.detailDateLabel}>Status</Text>
              <Text style={[
                styles.detailDateValue,
                { color: assignment.completed ? colors.success : overdue ? colors.danger : colors.warning },
              ]}>
                {assignment.completed ? 'Completed' : overdue ? 'Overdue' : 'Open'}
              </Text>
            </View>
          </View>

          {gradingRangeId != null && (
            <View style={styles.gradingRow}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.gradingText}>Saving grade…</Text>
            </View>
          )}

          {ranges.length === 0 ? (
            <Text style={styles.emptyRangesText}>
              No Quran ranges on this assignment yet.
            </Text>
          ) : (
            <View>
              <Text style={styles.rangesHeading}>Ranges — grade each individually</Text>
              {ranges.map(range => (
                <RangeRow
                  key={range.id}
                  range={range}
                  grading={gradingRangeId === range.id}
                  onGrade={onGrade}
                />
              ))}
            </View>
          )}

          <TouchableOpacity
            style={styles.completeToggleBtn}
            onPress={onToggleComplete}
            accessibilityRole="button"
          >
            <Ionicons
              name={assignment.completed ? 'toggle-outline' : 'checkbox-outline'}
              size={17}
              color={assignment.completed ? colors.textMuted : colors.primary}
            />
            <Text style={styles.completeToggleText}>
              {assignment.completed ? 'Reopen assignment' : 'Mark complete manually'}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function StudentAssignmentsScreen({ navigation, route }) {
  const { course, student } = route.params ?? {};

  const classId = course?.class_id ?? course?.id ?? course?.classId;
  const className = course?.title ?? course?.name ?? course?.class_name ?? 'Class';
  const selectedId = student?.id ?? student?.student_id ?? student?.user_id ?? student?._id;

  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  const [gradingRangeId, setGradingRangeId] = useState(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const studentDisplayName = student?.first_name
    ? `${student.first_name} ${student.last_name ?? ''}`.trim()
    : student?.name ?? 'Student';

  const fetchAssignments = useCallback(async () => {
    if (!classId || selectedId == null) {
      setLoading(false);
      return;
    }
    try {
      const { data } = await api.get('/get_assignments/', {
        params: { class_id: classId, student_id: selectedId },
      });
      // Response is a dict keyed by student id (JSON keys arrive as strings).
      const list = Array.isArray(data)
        ? data
        : data?.[String(selectedId)] ?? data?.[selectedId] ?? [];
      setAssignments(sortAssignments(list));
    } catch (error) {
      console.error('Failed to load assignments', error);
      setAssignments([]);
    } finally {
      setLoading(false);
    }
  }, [classId, selectedId]);

  useEffect(() => {
    fetchAssignments();
  }, [fetchAssignments]);

  async function handleCreateAssignment(payload) {
    setSubmitting(true);
    try {
      await api.post('/create_assignment/', {
        student_id: selectedId,
        class_id: classId,
        ...payload,
      });
      setShowCreateForm(false);
      await fetchAssignments();
      Alert.alert('Created', 'Assignment created successfully.');
    } catch (error) {
      console.error('Failed to create assignment', error);
      Alert.alert('Error', 'Could not create the assignment.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGradeRange(range, passed) {
    setGradingRangeId(range.id);
    try {
      const { data } = await api.post('/grade_range/', {
        range_id: range.id,
        passed,
      });
      // The response is the freshly-serialized assignment — swap it in so the
      // auto-completed state stays in sync.
      if (data && (data.id != null || data.assignment_id != null)) {
        setAssignments(prev =>
          sortAssignments(
            prev.map(a => ((a.assignment_id ?? a.id) === (data.assignment_id ?? data.id) ? data : a))
          )
        );
      }
    } catch (error) {
      console.error('Failed to grade range', error);
      Alert.alert('Error', 'Could not save the grade.');
    } finally {
      setGradingRangeId(null);
    }
  }

  function handleToggleComplete(assignment) {
    const assignmentId = assignment.assignment_id ?? assignment.id;
    const nextCompleted = !assignment.completed;
    Alert.alert(
      nextCompleted ? 'Mark complete?' : 'Reopen assignment?',
      nextCompleted
        ? 'This will mark the assignment as completed.'
        : 'This will mark the assignment as not completed.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: nextCompleted ? 'Mark complete' : 'Reopen',
          onPress: async () => {
            try {
              await api.post('/update_assignment/', {
                assignment_id: assignmentId,
                completed: nextCompleted,
              });
              setAssignments(prev =>
                sortAssignments(
                  prev.map(a =>
                    (a.assignment_id ?? a.id) === assignmentId ? { ...a, completed: nextCompleted } : a
                  )
                )
              );
            } catch (error) {
              console.error('Failed to update assignment', error);
              Alert.alert('Error', 'Could not update the assignment.');
            }
          },
        },
      ]
    );
  }

  function handleDeleteAssignment(assignment) {
    const assignmentId = assignment.assignment_id ?? assignment.id;
    Alert.alert(
      'Delete assignment?',
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.post('/delete_assignment/', { assignment_id: assignmentId });
              setAssignments(prev =>
                prev.filter(a => (a.assignment_id ?? a.id) !== assignmentId)
              );
              if (expandedId === assignmentId) setExpandedId(null);
            } catch (error) {
              console.error('Failed to delete assignment', error);
              Alert.alert('Error', 'Could not delete the assignment.');
            }
          },
        },
      ]
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      {/* Top bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <View style={styles.topBarCenter}>
          <Text style={styles.topBarTitle} numberOfLines={1}>Assignments</Text>
          <Text style={styles.topBarSub} numberOfLines={1}>{className}</Text>
        </View>
        <View style={styles.headerBadge}>
          <Ionicons name="book-outline" size={13} color={colors.primaryDark} />
          <Text style={styles.headerBadgeText}>{brand.portal}</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Student header */}
        <View style={styles.studentHeader}>
          <View style={styles.studentAvatar}>
            <Text style={styles.studentInitials}>
              {studentDisplayName.slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.studentName} numberOfLines={1}>{studentDisplayName}</Text>
            <Text style={styles.studentClass} numberOfLines={1}>{className}</Text>
          </View>
        </View>

        {/* Create assignment button — top of the assignment list */}
        <TouchableOpacity
          style={styles.createBtn}
          onPress={() => setShowCreateForm(true)}
          accessibilityRole="button"
          accessibilityLabel="Create a new assignment"
        >
          <Ionicons name="add-circle" size={18} color={colors.textOnPrimary} />
          <Text style={styles.createBtnText}>Create Assignment</Text>
        </TouchableOpacity>

        {/* Assignment list */}
        <View style={styles.sectionHeader}>
          <Text style={styles.h2}>Assignments</Text>
          <Text style={styles.subtext}>
            {assignments.length === 0
              ? 'None yet'
              : `${assignments.filter(a => !a.completed).length} open · ${assignments.length} total`}
          </Text>
        </View>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : assignments.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="clipboard-outline" size={30} color={colors.textMuted} />
            <Text style={styles.emptyText}>No assignments yet for this student.</Text>
            <TouchableOpacity style={styles.emptyCreateBtn} onPress={() => setShowCreateForm(true)}>
              <Text style={styles.emptyCreateBtnText}>Create the first one</Text>
            </TouchableOpacity>
          </View>
        ) : (
          assignments.map(assignment => {
            const assignmentId = assignment.assignment_id ?? assignment.id;
            return (
              <AssignmentCard
                key={assignmentId}
                assignment={assignment}
                todayIso={todayIso}
                expanded={expandedId === assignmentId}
                gradingRangeId={gradingRangeId}
                onToggleExpand={() =>
                  setExpandedId(prev => (prev === assignmentId ? null : assignmentId))
                }
                onGrade={handleGradeRange}
                onDelete={() => handleDeleteAssignment(assignment)}
                onToggleComplete={() => handleToggleComplete(assignment)}
              />
            );
          })
        )}

        <View style={{ height: spacing.xxl }} />
      </ScrollView>

      {/* Create assignment modal */}
      <Modal
        animationType="slide"
        transparent={false}
        visible={showCreateForm}
        onRequestClose={() => !submitting && setShowCreateForm(false)}
      >
        <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle}>New Assignment</Text>
              <Text style={styles.modalSub}>{studentDisplayName} · {className}</Text>
            </View>
            <TouchableOpacity
              onPress={() => !submitting && setShowCreateForm(false)}
              style={styles.closeModalBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>
          <CreateAssignmentForm
            studentName={studentDisplayName}
            submitting={submitting}
            onCancel={() => setShowCreateForm(false)}
            onSubmit={handleCreateAssignment}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, paddingBottom: 60 },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: { padding: spacing.xs },
  topBarCenter: { flex: 1 },
  topBarTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  topBarSub: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 1,
  },
  headerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
  },
  headerBadgeText: {
    color: colors.primaryDark,
    fontWeight: '700',
    fontSize: fonts.sizes.caption,
  },

  studentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    ...shadow,
  },
  studentAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  studentInitials: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  studentName: {
    fontSize: fonts.sizes.title,
    fontWeight: '800',
    color: colors.text,
  },
  studentClass: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 1,
  },

  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    marginTop: spacing.lg,
  },
  createBtnText: {
    color: colors.textOnPrimary,
    fontSize: fonts.sizes.body,
    fontWeight: '700',
  },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  h2: { fontSize: fonts.sizes.title, fontWeight: '800', color: colors.text },
  subtext: { fontSize: fonts.sizes.caption, color: colors.textMuted },

  loadingBox: { paddingVertical: spacing.xxl, alignItems: 'center' },

  emptyCard: {
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  emptyText: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  emptyCreateBtn: {
    marginTop: spacing.sm,
    backgroundColor: colors.primaryLight,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  emptyCreateBtnText: {
    color: colors.primaryDark,
    fontWeight: '700',
    fontSize: fonts.sizes.caption,
  },

  assignmentCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
    overflow: 'hidden',
    ...shadow,
  },
  assignmentCardOverdue: { borderColor: colors.danger },

  assignmentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  assignmentHeaderText: { flex: 1 },
  assignmentTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  assignmentTitle: {
    fontSize: fonts.sizes.body,
    fontWeight: '800',
    color: colors.text,
    flexShrink: 1,
  },
  assignmentMeta: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 3,
  },
  assignmentSubMeta: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 1,
  },
  assignmentHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconBtn: { padding: spacing.xs },

  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 2,
  },
  statusBadgeDone: { backgroundColor: colors.successBg },
  statusBadgeOverdue: { backgroundColor: colors.dangerBg },
  statusBadgeOpen: { backgroundColor: colors.warningBg },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },

  assignmentDetail: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    padding: spacing.lg,
  },
  detailDates: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginBottom: spacing.lg,
  },
  detailDateItem: { flex: 1 },
  detailDateLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  detailDateValue: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
    marginTop: 2,
  },

  gradingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  gradingText: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
  },

  rangesHeading: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.sm,
  },
  emptyRangesText: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    marginBottom: spacing.md,
  },

  rangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  rangeRowInfo: { flex: 1, minWidth: 0 },
  rangeRowText: {
    fontSize: fonts.sizes.body,
    fontWeight: '600',
    color: colors.text,
  },
  rangeRowMeta: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 1,
  },
  rangeStateBadge: {
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 2,
  },
  rangeStateText: {
    fontSize: 10,
    fontWeight: '800',
  },
  rangeGradeButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  gradeBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  gradeBtnPass: { borderColor: colors.success },
  gradeBtnFail: { borderColor: colors.danger },
  gradeBtnPassActive: { backgroundColor: colors.success },
  gradeBtnFailActive: { backgroundColor: colors.danger },

  completeToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
  },
  completeToggleText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.primaryDark,
  },

  modalSafe: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: fonts.sizes.title,
    fontWeight: '800',
    color: colors.text,
  },
  modalSub: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 1,
  },
  closeModalBtn: { padding: spacing.xs },
});