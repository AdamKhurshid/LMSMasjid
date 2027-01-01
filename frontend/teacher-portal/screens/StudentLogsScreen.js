import { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import { AddLogForm, TodayLogStatusCard } from '../components/AddLogForm';
import { ReportGenerator } from '../components/ReportGenerator';
import { brand } from '../constants/brand';
import { colors, fonts, radii, shadow, spacing } from '../constants/theme';
import { quranSurahs } from '../data/quran';
import api from '../api.js';

function getLocalIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

const LOG_TYPE_LABELS = {
  0: 'Reading',
  1: 'Memorization',
  2: 'Review',
  reading: 'Reading',
  memorization: 'Memorization',
  review: 'Review',
};

const ATTENDANCE_LABELS = {
  0: 'Present',
  1: 'Absent',
  2: 'Excused Absence',
};

const LOG_TYPE_TO_INT = {
  reading: 0,
  memorization: 1,
  review: 2,
  0: 0,
  1: 1,
  2: 2,
};

function isPresentLog(log) {
  return !!log && (log.attendance === undefined || log.attendance === null || log.attendance === 0);
}

function isAbsentLog(log) {
  return !!log && log.attendance !== undefined && log.attendance !== null && log.attendance !== 0;
}

function getLogsForDate(logs, date) {
  return logs.filter(l => l.date === date);
}

function getLogId(log) {
  return log?.id ?? log?.log_id;
}

function isSameLogId(left, right) {
  return left != null && right != null && String(left) === String(right);
}

function surahName(number) {
  return quranSurahs.find(s => s.number === number)?.name ?? `Surah ${number}`;
}

function flattenRanges(logs) {
  return logs.flatMap(log =>
    (log.ranges ?? []).map(range => ({
      ...range,
      logId: log.id ?? log.log_id,
      date: log.date,
    }))
  );
}

function toAttendanceCode(attendance) {
  if (attendance === 1 || attendance === 'Absent') return 1;
  if (attendance === 2 || attendance === 'Excused Absence' || attendance === 'Excused') return 2;
  return 0;
}

function toRangeWritePayload(range) {
  const logType = LOG_TYPE_TO_INT[range.log_type] ?? 1;
  if (range.input_type === 'page') {
    return {
      input_type: 'page',
      log_type: logType,
      passed: Boolean(range.passed),
      page_init: Number(range.page_init),
      page_final: Number(range.page_final),
    };
  }
  return {
    input_type: 'ayah',
    log_type: logType,
    passed: Boolean(range.passed),
    surah: Number(range.surah),
    ayah_init: Number(range.ayah_init),
    ayah_final: Number(range.ayah_final),
  };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function RangeGroupSection({ title, ranges, highlighted = false, onEditRange, onDeleteRange }) {
  const groups = [];
  const groupsByType = {};
  ranges.forEach(range => {
    const key = range.log_type ?? 'unknown';
    if (!groupsByType[key]) {
      groupsByType[key] = { log_type: key, items: [] };
      groups.push(groupsByType[key]);
    }
    groupsByType[key].items.push(range);
  });

  return (
    <View style={[styles.rangesSection, highlighted && styles.rangesSectionHighlighted]}>
      <Text style={[styles.rangesSectionTitle, highlighted && styles.rangesSectionTitleHighlighted]}>
        {title}
      </Text>
      {groups.map(group => (
        <View key={group.log_type} style={styles.rangeTypeGroup}>
          <Text style={styles.rangeTypeLabel}>
            {LOG_TYPE_LABELS[group.log_type] ?? group.log_type}
          </Text>
          {group.items.map((range, idx) => (
            <View
              key={`${range.logId}-${idx}`}
              style={[styles.rangeItemRow, idx === group.items.length - 1 && { borderBottomWidth: 0 }]}
            >
              <Text style={styles.rangeItemText} numberOfLines={1}>
                {surahName(range.surah)} · {range.ayah_init}–{range.ayah_final}
              </Text>
              <View style={styles.rangeItemActions}>
                <View style={[
                  styles.rangeBadge,
                  { backgroundColor: range.passed ? colors.successBg : colors.dangerBg },
                ]}>
                  <Text style={[
                    styles.rangeBadgeText,
                    { color: range.passed ? colors.success : colors.danger },
                  ]}>
                    {range.passed ? 'PASS' : 'FAIL'}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => onEditRange(range.logId)} hitSlop={8} style={styles.rangeItemIconBtn}>
                  <Ionicons name="pencil-outline" size={16} color={colors.primary} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => onDeleteRange(range.logId)} hitSlop={8} style={styles.rangeItemIconBtn}>
                  <Ionicons name="trash-outline" size={16} color={colors.danger} />
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function StudentLogsScreen({ navigation, route }) {
  const {
    course,
    student,
    date,
    existingTodayLog: routeTodayLog = null,
    skipAttendanceStep: routeSkipAttendance = false,
  } = route.params ?? {};

  const classId = course?.class_id ?? course?.id ?? course?.classId ?? course?._id;
  const className = course?.title ?? course?.name ?? course?.class_name ?? 'Class';
  const targetDate = date ?? getLocalIsoDate();

  const [allLogs, setAllLogs] = useState({});
  const [selectedId] = useState(student?.id ?? student?.student_id ?? student?.user_id ?? student?._id);
  const [viewingHistory, setViewingHistory] = useState(false);
  const [viewingReport, setViewingReport] = useState(false);
  const [editingLogId, setEditingLogId] = useState(null);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState(null);
  const [deletedLogIds, setDeletedLogIds] = useState([]);

  const studentLogs = allLogs[selectedId] ?? [];
  const isDeletedLog = log => {
    const id = getLogId(log);
    return id != null && deletedLogIds.includes(String(id));
  };
  const visibleStudentLogs = studentLogs.filter(log => !isDeletedLog(log));
  const fetchedTodayLogs = getLogsForDate(visibleStudentLogs, targetDate);

  // Use fetched log if available, falling back to the route param passed from StudentViewScreen.
  // A successfully deleted route fallback must not reappear in the UI.
  const primaryTodayLog =
    fetchedTodayLogs[0] ??
    (routeTodayLog && routeTodayLog.date === targetDate && !isDeletedLog(routeTodayLog)
      ? routeTodayLog
      : null);

  const effectiveTodayLogs = primaryTodayLog ? [primaryTodayLog] : [];
  const todayPresentLogs = effectiveTodayLogs.filter(isPresentLog);

  // A partial log is created when Attendance marks a student "Present" with 0 ranges yet
  const isPartialTodayLog =
    Boolean(primaryTodayLog) &&
    isPresentLog(primaryTodayLog) &&
    (primaryTodayLog.ranges?.length ?? 0) === 0;

  const hasTodayLog = Boolean(primaryTodayLog);

  // Open the form automatically when:
  // 1) No log exists for today yet (creates today's log), OR
  // 2) Today's log is a partial Present log with no ranges yet (completes today's log), OR
  // 3) Teacher explicitly tapped Edit on today's log or a history entry.
  const showForm =
    !logsLoading && !logsError &&
    (!hasTodayLog || isPartialTodayLog || editingLogId != null);

  const activeEditLogId =
    editingLogId ??
    (isPartialTodayLog ? (primaryTodayLog?.id ?? primaryTodayLog?.log_id) : null);

  const editingLog = activeEditLogId != null
    ? visibleStudentLogs.find(log => isSameLogId(getLogId(log), activeEditLogId)) ??
      (primaryTodayLog && isSameLogId(getLogId(primaryTodayLog), activeEditLogId)
        ? primaryTodayLog
        : null)
    : null;

  const todaysRanges = flattenRanges(todayPresentLogs);

  const recentRanges = flattenRanges(
    visibleStudentLogs
      .filter(l => l.date !== targetDate && isPresentLog(l))
      .sort((a, b) => (a.date < b.date ? 1 : -1))
  ).slice(0, 4);

  const selectedStudent = student;
  const studentDisplayName = selectedStudent?.first_name
    ? `${selectedStudent.first_name} ${selectedStudent.last_name ?? ''}`.trim()
    : selectedStudent?.name ?? 'Student';

  const fetchLogs = useCallback(async () => {
    if (!classId) {
      setLogsLoading(false);
      setLogsError('Class ID is missing.');
      return;
    }

    setLogsLoading(true);
    setLogsError(null);
    try {
      const response = await api.get('/get_logs/', {
        params: { class_id: classId },
      });
      setAllLogs(response.data ?? {});
    } catch (error) {
      console.error(error);
      setLogsError('Could not load logs. Please retry.');
    } finally {
      setLogsLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    const refresh = () => {
      // The form owns unsaved attendance, ranges, behavior, and comments.
      // Refetching would replace its source and reset the draft, including
      // after a failed save.
      if (showForm) return;
      fetchLogs();
    };
    const unsubscribe = navigation.addListener('focus', refresh);
    return unsubscribe;
  }, [fetchLogs, navigation, showForm]);

  const normalizedInitialData = useMemo(() => {
    if (!editingLog) return undefined;
    return {
      id: editingLog.id ?? editingLog.log_id,
      log_id: editingLog.log_id ?? editingLog.id,
      attendance: isAbsentLog(editingLog)
        ? ATTENDANCE_LABELS[editingLog.attendance] ?? 'Absent'
        : 'Present',
      behavior: editingLog.behavior ?? 5,
      comments: editingLog.comments ?? '',
      ranges: (editingLog.ranges ?? []).map(r => ({
        input_type: 'ayah',
        ...r,
        log_type: LOG_TYPE_TO_INT[r.log_type] ?? 1,
        surahName: surahName(r.surah),
      })),
    };
  }, [editingLog]);

  async function handleAddLog(newLog) {
    // Hard guard: if a log already exists for today, update it instead of creating a duplicate
    if (hasTodayLog && activeEditLogId == null) {
      const existingId = primaryTodayLog?.id ?? primaryTodayLog?.log_id;
      if (existingId != null) {
        await handleUpdateLog(existingId, newLog);
      }
      return;
    }

    const attendanceCode = toAttendanceCode(newLog.attendance);
    const payload = {
      student_id: selectedId,
      class_id: classId,
      comments: newLog.comments ?? newLog.assignments ?? '',
      behavior: attendanceCode === 0 ? (newLog.behavior ?? 5) : null,
      date: targetDate,
      attendance: attendanceCode,
      ranges: attendanceCode === 0 ? (newLog.ranges ?? []).map(toRangeWritePayload) : [],
    };

    try {
      await api.post('/create_log/', payload);
      await fetchLogs();
      setEditingLogId(null);
      setViewingHistory(false);
      Alert.alert('Saved', 'Log created successfully.');
    } catch (error) {
      console.error('Failed to create log', error);
      Alert.alert('Error', 'Could not create log.');
      throw error;
    }
  }

  async function handleUpdateLog(logId, updatedFields) {
    const attendanceCode = toAttendanceCode(updatedFields.attendance);
    const payload = {
      log_id: logId,
      attendance: attendanceCode,
      behavior: attendanceCode === 0 ? (updatedFields.behavior ?? 5) : null,
      comments: updatedFields.comments ?? updatedFields.assignments ?? '',
      ranges: attendanceCode === 0 ? (updatedFields.ranges ?? []).map(toRangeWritePayload) : [],
    };

    try {
      await api.post('/update_log/', payload);
      await fetchLogs();
      setEditingLogId(null);
      setViewingHistory(false);
      Alert.alert('Saved', 'Log updated successfully.');
    } catch (error) {
      console.error('Failed to update log', error);
      Alert.alert('Error', 'Could not update log.');
      throw error;
    }
  }

  async function handleDeleteLog(logId) {
    try {
      await api.post('/delete_log/', { log_id: logId });
      if (logId != null) {
        const id = String(logId);
        setDeletedLogIds(prev => prev.includes(id) ? prev : [...prev, id]);
      }
      setAllLogs(prev => ({
        ...prev,
        [selectedId]: (prev[selectedId] ?? []).filter(log =>
          !isSameLogId(getLogId(log), logId)
        ),
      }));
      if (isSameLogId(editingLogId, logId)) {
        setEditingLogId(null);
      }
    } catch (error) {
      console.error(error);
      Alert.alert('Error', 'Could not delete log.');
    }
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
          <Text style={styles.topBarTitle} numberOfLines={1}>Daily Logs</Text>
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
        <View>
          <Text style={styles.h2}>{course?.title ?? course?.name ?? className}</Text>
        </View>

        {/* ── Log panel header ── */}
        <View style={styles.sectionHeader}>
          <View style={{ flex: 1, marginRight: spacing.sm }}>
            <Text style={styles.h2}>{studentDisplayName}</Text>

            <Text style={styles.subtext}>
              {logsLoading
                ? 'Loading logs…'
                : logsError
                  ? 'Logs unavailable'
                  : showForm
                    ? editingLogId != null
                      ? `Editing log from ${editingLog?.date ?? targetDate}`
                      : isPartialTodayLog
                        ? 'Attendance marked Present — complete recitation ranges'
                        : 'No log yet — record now'
                    : "Today's session"}
            </Text>

            <View style={styles.inlineButtonRow}>
              <TouchableOpacity
                style={styles.inlineRowBtn}
                onPress={() => setViewingReport(true)}
              >
                <MaterialCommunityIcons
                  name="chart-bar"
                  size={16}
                  color={colors.textOnPrimary}
                  style={{ marginRight: spacing.xs }}
                />
                <Text style={styles.inlineRowBtnText}>Generate Report</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.inlineRowBtn}
                onPress={() => setViewingHistory(true)}
              >
                <Ionicons
                  name="time-outline"
                  size={16}
                  color={colors.textOnPrimary}
                  style={{ marginRight: spacing.xs }}
                />
                <Text style={styles.inlineRowBtnText}>View Log History</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Status card — explicitly shows Absent / Excused / Present for today */}
        {!logsLoading && !logsError && (
          <TodayLogStatusCard
            logs={effectiveTodayLogs}
            todayIsoDate={targetDate}
            onPressLog={log => setEditingLogId(log.id ?? log.log_id)}
          />
        )}

        {logsLoading ? (
          <View style={styles.panelCard}>
            <Text style={styles.emptyHistoryText}>Loading logs…</Text>
          </View>
        ) : logsError ? (
          <View style={styles.panelCard}>
            <Text style={[styles.emptyHistoryText, { color: colors.danger }]}>
              {logsError}
            </Text>
            <TouchableOpacity style={styles.inlineRowBtn} onPress={fetchLogs}>
              <Text style={styles.inlineRowBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : showForm ? (
          <View style={styles.panelCard}>
            <AddLogForm
              key={activeEditLogId ?? `new-${targetDate}`}
              existingTodayLog={primaryTodayLog}
              todayLogs={effectiveTodayLogs}
              todayIsoDate={targetDate}
              initialData={normalizedInitialData}
              skipAttendanceStep={isPartialTodayLog || (routeSkipAttendance && !hasTodayLog)}
              onRequestEditTodayLog={log => setEditingLogId(log.id ?? log.log_id)}
              onSubmit={fields =>
                activeEditLogId != null
                  ? handleUpdateLog(activeEditLogId, fields)
                  : handleAddLog(fields)
              }
            />
          </View>
        ) : (
          <View>
            <TouchableOpacity
              style={[styles.inlineRowBtn, { marginBottom: spacing.lg }]}
              onPress={() => {
                const existingId = primaryTodayLog?.id ?? primaryTodayLog?.log_id;
                if (existingId != null) setEditingLogId(existingId);
              }}
            >
              <Ionicons
                name="pencil-outline"
                size={16}
                color={colors.textOnPrimary}
                style={{ marginRight: spacing.xs }}
              />
              <Text style={styles.inlineRowBtnText}>Edit Today&apos;s Log</Text>
            </TouchableOpacity>

            {todaysRanges.length > 0 && (
              <RangeGroupSection
                title="Today's Ranges"
                ranges={todaysRanges}
                highlighted
                onEditRange={logId => setEditingLogId(logId)}
                onDeleteRange={handleDeleteLog}
              />
            )}

            {recentRanges.length > 0 && (
              <RangeGroupSection
                title="Recent Ranges"
                ranges={recentRanges}
                onEditRange={logId => setEditingLogId(logId)}
                onDeleteRange={handleDeleteLog}
              />
            )}
          </View>
        )}

        {editingLogId != null && (
          <TouchableOpacity
            style={styles.cancelAddBtn}
            onPress={() => setEditingLogId(null)}
          >
            <Text style={styles.cancelAddBtnText}>Cancel</Text>
          </TouchableOpacity>
        )}

        <View style={{ height: spacing.xxl }} />
      </ScrollView>

      {/* Log history modal */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={viewingHistory}
        onRequestClose={() => setViewingHistory(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Log History</Text>
                <Text style={styles.modalSub}>{studentDisplayName}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setViewingHistory(false)}
                style={styles.closeModalBtn}
              >
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: spacing.xl }}
            >
              {visibleStudentLogs.length === 0 ? (
                <Text style={styles.emptyHistoryText}>No logs found for this student.</Text>
              ) : (
                [...visibleStudentLogs]
                  .sort((a, b) => (a.date < b.date ? 1 : -1))
                  .map(log => {
                    const logId = log.id ?? log.log_id;
                    return (
                      <View key={logId} style={styles.historyCard}>
                        <View style={styles.historyCardHeader}>
                          <Text style={styles.historyDate}>{log.date}</Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                            {isAbsentLog(log) && (
                              <View style={[styles.historyBadge, { backgroundColor: colors.dangerBg }]}>
                                <Text style={[styles.historyBadgeText, { color: colors.danger }]}>
                                  {(ATTENDANCE_LABELS[log.attendance] ?? 'Absent').toUpperCase()}
                                </Text>
                              </View>
                            )}
                            <TouchableOpacity
                              onPress={() => {
                                setEditingLogId(logId);
                                setViewingHistory(false);
                              }}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel="Edit log"
                              style={styles.editLogBtn}
                            >
                              <Ionicons name="pencil-outline" size={18} color={colors.primary} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => handleDeleteLog(logId)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel="Delete log"
                              style={styles.deleteLogBtn}
                            >
                              <Ionicons name="trash-outline" size={18} color={colors.danger} />
                            </TouchableOpacity>
                          </View>
                        </View>

                        {isPresentLog(log) && (
                          <View style={styles.historyCardBody}>
                            {(log.ranges ?? []).map((range, idx) => (
                              <View
                                key={idx}
                                style={{
                                  flexDirection: 'row',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  marginBottom: spacing.xs,
                                }}
                              >
                                <Text style={styles.historyMainText} numberOfLines={1}>
                                  {surahName(range.surah)} · Ayahs {range.ayah_init}–{range.ayah_final}
                                </Text>
                                <View style={[
                                  styles.historyBadge,
                                  { backgroundColor: range.passed ? colors.successBg : colors.dangerBg },
                                ]}>
                                  <Text style={[
                                    styles.historyBadgeText,
                                    { color: range.passed ? colors.success : colors.danger },
                                  ]}>
                                    {LOG_TYPE_LABELS[range.log_type] ?? range.log_type} · {range.passed ? 'PASS' : 'FAIL'}
                                  </Text>
                                </View>
                              </View>
                            ))}
                            <Text style={styles.historySubText}>Behavior: {log.behavior ?? '—'}/5</Text>
                            {log.comments ? (
                              <View style={styles.historyNotesBox}>
                                <Text style={styles.historyNotesText}>{log.comments}</Text>
                              </View>
                            ) : null}
                          </View>
                        )}
                      </View>
                    );
                  })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Report Generator Modal */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={viewingReport}
        onRequestClose={() => setViewingReport(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Performance Report</Text>
                <Text style={styles.modalSub}>{studentDisplayName}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setViewingReport(false)}
                style={styles.closeModalBtn}
              >
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: spacing.xl }}
            >
              <ReportGenerator
                studentId={selectedId}
                studentName={studentDisplayName}
                logs={visibleStudentLogs}
                classroomId={classId}
              />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: colors.background },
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
  backBtn:      { padding: spacing.xs },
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

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    marginTop: spacing.lg,
  },
  h2:      { fontSize: fonts.sizes.title, fontWeight: '800', color: colors.text },
  subtext: { fontSize: fonts.sizes.body,  color: colors.textMuted, marginTop: spacing.xs },

  rosterCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.primaryLight,
  },
  chipAvatar: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipAvatarSelected: {
    backgroundColor: colors.primary,
  },
  chipInitials: {
    fontSize: fonts.sizes.caption,
    fontWeight: '800',
    color: colors.textMuted,
  },
  chipInitialsSelected: {
    color: colors.textOnPrimary,
  },
  chipName: {
    flex: 1,
    fontSize: fonts.sizes.body,
    fontWeight: '600',
    color: colors.text,
  },
  chipNameSelected: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: radii.pill,
  },

  legend:     { flexDirection: 'row', gap: spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  legendDot:  { width: 8, height: 8, borderRadius: radii.pill },
  legendText: { fontSize: fonts.sizes.caption, color: colors.textMuted },

  inlineButtonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.md,
    width: '100%',
  },
  inlineRowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    ...shadow,
  },
  inlineRowBtnText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.textOnPrimary,
  },

  panelCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    ...shadow,
  },

  loggedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.successBg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  loggedBadgeText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.success,
  },

  loggedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.successBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  loggedBannerText: {
    fontSize: fonts.sizes.body,
    fontWeight: '600',
    color: colors.success,
  },
  detailCard: {
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    marginBottom: spacing.md,
  },
  detailRow: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  detailLabel: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    color: colors.textMuted,
    marginBottom: spacing.xs,
  },
  detailValue: {
    fontSize: fonts.sizes.subtitle,
    color: colors.text,
    fontWeight: '500',
  },
  assignmentBox: {
    backgroundColor: colors.background,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  assignmentText: {
    fontSize: fonts.sizes.body,
    color: colors.text,
    lineHeight: 20,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    padding: spacing.lg,
    borderRadius: radii.lg,
  },
  viewHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    padding: spacing.lg,
    borderRadius: radii.lg,
    marginTop: spacing.sm,
  },
  viewHistoryBtnText: {
    color: colors.textOnPrimary,
    fontSize: fonts.sizes.body,
    fontWeight: '700',
  },
  editBtnText: {
    color: colors.textOnPrimary,
    fontSize: fonts.sizes.body,
    fontWeight: '700',
  },
  cancelAddBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  cancelAddBtnText: {
    color: colors.textMuted,
    fontSize: fonts.sizes.body,
    fontWeight: '600',
  },
  deleteLogBtn: {
    padding: spacing.xs,
  },
  editLogBtn: {
    padding: spacing.xs,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    height: '80%',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.md,
    marginBottom: spacing.md,
  },
  modalTitle: {
    fontSize: fonts.sizes.title,
    fontWeight: '800',
    color: colors.text,
  },
  modalSub: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
  },
  closeModalBtn: {
    padding: spacing.xs,
  },
  emptyHistoryText: {
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: fonts.sizes.body,
    marginTop: spacing.xl,
  },
  historyCard: {
    backgroundColor: colors.background,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  historyCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  historyDate: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
  },
  historyBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  historyBadgeText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
  },
  historyCardBody: {
    marginTop: spacing.xs,
  },
  historyMainText: {
    fontSize: fonts.sizes.body,
    fontWeight: '600',
    color: colors.text,
    flex: 1,
    marginRight: spacing.sm,
  },
  historySubText: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  historyNotesBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  historyNotesText: {
    fontSize: fonts.sizes.caption,
    color: colors.text,
    lineHeight: 16,
  },

  rangesSection: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
    ...shadow,
  },
  rangesSectionHighlighted: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
  },
  rangesSectionTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
    marginBottom: spacing.sm,
  },
  rangesSectionTitleHighlighted: {
    color: colors.primaryDark,
  },
  rangeTypeGroup: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    marginBottom: spacing.sm,
  },
  rangeTypeLabel: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  rangeItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rangeItemText: {
    fontSize: fonts.sizes.body,
    fontWeight: '600',
    color: colors.text,
    flex: 1,
    marginRight: spacing.sm,
  },
  rangeItemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rangeBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  rangeBadgeText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
  },
  rangeItemIconBtn: {
    padding: spacing.xs,
  },
});