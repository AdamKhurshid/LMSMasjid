// screens/StudentViewScreen.js
// -----------------------------------------------------------------------------
// Student roster for a class + bulk attendance mode.
// Navigates here from Dashboard with:  navigation.navigate('StudentRoster', { course })
// Tapping a student navigates to:      navigation.navigate('StudentView', { course, student })
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '../api.js';
import { colors, radii, shadow, spacing } from '../constants/theme.js';

const ATTENDANCE_OPTIONS = [
  { label: 'P', fullLabel: 'Present',  value: 0 },
  { label: 'A', fullLabel: 'Absent',   value: 1 },
  { label: 'E', fullLabel: 'Excused',  value: 2 },
  { label: '—', fullLabel: 'Unmarked', value: null },
];

function getLocalIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function getStudentId(student) {
  return student.id ?? student._id ?? student.user_id ?? student.student_id;
}

function normalizeAttendanceCode(attendance) {
  if (attendance === undefined || attendance === null) return null;
  if (attendance === 0 || attendance === 'Present' || attendance === 'present') return 0;
  if (attendance === 1 || attendance === 'Absent' || attendance === 'absent') return 1;
  if (
    attendance === 2 ||
    attendance === 'Excused Absence' ||
    attendance === 'Excused' ||
    attendance === 'excused'
  ) {
    return 2;
  }
  return null;
}

function extractLogStudentId(log) {
  return log.student_id ?? log.student?.id ?? log.student;
}

function extractLogId(log) {
  return log.log_id ?? log.id;
}

function extractLogsForDate(data, targetDate) {
  const flatLogs = [];

  if (Array.isArray(data)) {
    data.forEach(log => flatLogs.push(log));
  } else if (data && typeof data === 'object') {
    Object.entries(data).forEach(([studentId, entries]) => {
      if (!Array.isArray(entries)) return;
      entries.forEach(entry => {
        flatLogs.push({
          ...entry,
          student_id: extractLogStudentId(entry) ?? Number(studentId),
          attendance: entry.attendance ?? 0,
        });
      });
    });
  }

  return flatLogs.filter(log => !targetDate || log.date === targetDate);
}

function getStudentName(student) {
  if (student.first_name && student.last_name) {
    return `${student.first_name} ${student.last_name}`;
  }
  return student.name ?? 'Unknown Student';
}

function getInitials(student) {
  if (student.first_name && student.last_name) {
    return (student.first_name.charAt(0) + student.last_name.charAt(0)).toUpperCase();
  }
  const parts = (student.name ?? '').trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
  return parts[0]?.charAt(0)?.toUpperCase() || '?';
}

function StudentRow({
  student,
  attendanceMode,
  selectedValue,
  hasExistingTodayLog,
  submittedStatus,
  onSelectAttendance,
  onPress,
}) {
  const fullName = getStudentName(student);
  const initials = getInitials(student);

  return (
    <TouchableOpacity
      style={styles.row}
      onPress={onPress}
      activeOpacity={attendanceMode ? 1 : 0.7}
      disabled={attendanceMode}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials}</Text>
      </View>

      <View style={styles.rowBody}>
        <View style={styles.nameLine}>
          <Text style={styles.studentName} numberOfLines={1}>
            {fullName}
          </Text>
          {hasExistingTodayLog && (
            <View style={styles.loggedBadge}>
              <Text style={styles.loggedBadgeText}>Logged</Text>
            </View>
          )}
          {submittedStatus === 'saved' && (
            <View style={styles.savedBadge}>
              <Text style={styles.savedBadgeText}>Saved</Text>
            </View>
          )}
          {submittedStatus === 'error' && (
            <View style={styles.errorBadge}>
              <Text style={styles.errorBadgeText}>Failed</Text>
            </View>
          )}
        </View>
        {student.level ? (
          <Text style={styles.studentSub}>{student.level}</Text>
        ) : null}
      </View>

      {attendanceMode ? (
        <View style={styles.attendanceGroup}>
          {ATTENDANCE_OPTIONS.map(opt => {
            const active = selectedValue === opt.value;
            return (
              <TouchableOpacity
                key={String(opt.value)}
                onPress={() => onSelectAttendance(opt.value)}
                accessibilityLabel={opt.fullLabel}
                style={[
                  styles.pillBtn,
                  active && opt.value === 0 && styles.pillBtnActive,
                  active && opt.value === 1 && styles.pillBtnAbsent,
                  active && opt.value === 2 && styles.pillBtnExcused,
                  active && opt.value === null && styles.pillBtnUnmarked,
                ]}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      )}
    </TouchableOpacity>
  );
}

export default function LogRoster({ route, navigation }) {
  const course = route.params?.course ?? {};
  const classId = course.class_id ?? course.id ?? course.classId ?? course._id;

  const [students, setStudents]             = useState([]);
  const [loading, setLoading]               = useState(true);
  const [loadingLogs, setLoadingLogs]       = useState(false);
  const [error, setError]                   = useState(null);
  const [search, setSearch]                 = useState('');

  const [attendanceMode, setAttendanceMode] = useState(false);
  const [todayLogsByStudent, setTodayLogsByStudent] = useState({});
  const [attendanceMap, setAttendanceMap]   = useState({}); // 0 | 1 | 2 | null
  const [dirtyMap, setDirtyMap]             = useState({});
  const [submissionMap, setSubmissionMap]   = useState({});
  const [submitting, setSubmitting]         = useState(false);
  const dirtyMapRef = useRef(dirtyMap);

  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const getAuthHeaders = useCallback(async () => {
    const token = await AsyncStorage.getItem('authToken');
    return token ? { Authorization: `Bearer ${token}` } : undefined;
  }, []);

  const fetchTodayLogsForClass = useCallback(
    async roster => {
      setLoadingLogs(true);
      try {
        const headers = await getAuthHeaders();
        let logs = [];

        try {
          const response = await api.get(`/class_logs/${classId}/`, {
            params: { date: todayIso },
            headers,
          });
          logs = extractLogsForDate(response.data, todayIso);
        } catch (classLogsErr) {
          const fallback = await api.get('/get_logs/', {
            params: { class_id: classId, date: todayIso },
            headers,
          });
          logs = extractLogsForDate(fallback.data, todayIso);
        }

        const byStudent = {};
        logs.forEach(log => {
          const sid = extractLogStudentId(log);
          if (sid != null) byStudent[String(sid)] = log;
        });
        setTodayLogsByStudent(byStudent);

        const nextAttendance = {};
        roster.forEach(student => {
          const sid = getStudentId(student);
          if (sid == null) return;
          const existing = byStudent[String(sid)];
          nextAttendance[sid] = existing
            ? normalizeAttendanceCode(existing.attendance)
            : null;
        });
        setAttendanceMap(nextAttendance);
        setDirtyMap({});
        setSubmissionMap({});
      } catch (err) {
        console.error('Failed to load today logs for attendance:', err);
        Alert.alert(
          'Could Not Load Today’s Logs',
          'Students without confirmed records stay unmarked. Saving may replace existing logs if a collision occurs.'
        );
      } finally {
        setLoadingLogs(false);
      }
    },
    [classId, getAuthHeaders, todayIso]
  );

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const response = await api.get(`/select_students/${classId}/`, { headers });
      const list = Array.isArray(response.data) ? response.data : [];
      setStudents(list);

      const defaults = {};
      list.forEach(s => {
        const sid = getStudentId(s);
        if (sid != null) defaults[sid] = null;
      });
      setAttendanceMap(defaults);
      await fetchTodayLogsForClass(list);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to fetch student roster.');
    } finally {
      setLoading(false);
    }
  }, [classId, fetchTodayLogsForClass, getAuthHeaders]);

  useEffect(() => {
    dirtyMapRef.current = dirtyMap;
  }, [dirtyMap]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  useEffect(() => {
    const refresh = () => {
      // Keep unsaved bulk-attendance selections when returning to this screen.
      if (Object.values(dirtyMapRef.current).some(Boolean)) return;
      fetchStudents();
    };
    const unsubscribe = navigation.addListener('focus', refresh);
    return unsubscribe;
  }, [fetchStudents, navigation]);

  const handleToggleAttendanceMode = async () => {
    if (attendanceMode) {
      setAttendanceMode(false);
      return;
    }
    setAttendanceMode(true);
    await fetchTodayLogsForClass(students);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter(s => getStudentName(s).toLowerCase().includes(q));
  }, [students, search]);

  const counts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let excused = 0;
    let unmarked = 0;
    students.forEach(s => {
      const sid = getStudentId(s);
      const val = attendanceMap[sid] ?? null;
      if (val === 0) present += 1;
      else if (val === 1) absent += 1;
      else if (val === 2) excused += 1;
      else unmarked += 1;
    });
    return { present, absent, excused, unmarked };
  }, [students, attendanceMap]);

  const setStudentAttendance = (studentId, value) => {
    setAttendanceMap(prev => ({ ...prev, [studentId]: value }));
    setDirtyMap(prev => ({ ...prev, [studentId]: true }));
    setSubmissionMap(prev => {
      if (!prev[studentId]) return prev;
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
  };

  const markAllPresent = () => {
    const nextAttendance = {};
    const nextDirty = {};
    students.forEach(s => {
      const sid = getStudentId(s);
      if (sid == null) return;
      nextAttendance[sid] = 0;
      const existing = todayLogsByStudent[String(sid)];
      if (!existing || normalizeAttendanceCode(existing.attendance) !== 0) {
        nextDirty[sid] = true;
      }
    });
    setAttendanceMap(nextAttendance);
    setDirtyMap(nextDirty);
    setSubmissionMap({});
  };

  const handleSubmitAttendance = async () => {
    if (submitting || students.length === 0) return;

    const targets = students.filter(student => {
      const sid = getStudentId(student);
      if (sid == null) return false;
      if (submissionMap[sid] === 'saved') return false;
      const selected = attendanceMap[sid] ?? null;
      if (selected === null) return false; // Never create/update logs for unmarked students
      const existing = todayLogsByStudent[String(sid)];
      return !existing || Boolean(dirtyMap[sid]);
    });

    if (targets.length === 0) {
      Alert.alert(
        'Nothing to Save',
        'Mark at least one student as P, A, or E, or check that changes are not already saved.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const headers = await getAuthHeaders();

      const results = await Promise.allSettled(
        targets.map(async student => {
          const sid = getStudentId(student);
          const attendance = attendanceMap[sid];
          const existing = todayLogsByStudent[String(sid)];
          const existingId = existing ? extractLogId(existing) : null;

          if (existing && existingId != null) {
            const response = await api.post(
              '/update_log/',
              {
                log_id: existingId,
                attendance,
              },
              { headers }
            );
            const updatedId = response.data?.log_id ?? response.data?.id ?? existingId;
            return {
              sid,
              action: 'updated',
              log: {
                ...existing,
                id: updatedId,
                log_id: updatedId,
                attendance,
              },
            };
          }

          const response = await api.post(
            '/create_log/',
            {
              student_id: sid,
              class_id: classId,
              attendance,
              behavior: null,
              comments: '',
              date: todayIso,
              ranges: [],
            },
            { headers }
          );

          const createdId = response.data?.log_id ?? response.data?.id ?? null;
          return {
            sid,
            action: 'created',
            log: {
              id: createdId,
              log_id: createdId,
              student_id: sid,
              class_id: classId,
              date: todayIso,
              attendance,
              ranges: [],
            },
          };
        })
      );

      const nextStatus = { ...submissionMap };
      const nextLogsByStudent = { ...todayLogsByStudent };
      const nextDirty = { ...dirtyMap };

      let createdCount = 0;
      let updatedCount = 0;
      let failCount = 0;

      results.forEach((res, idx) => {
        const sid = getStudentId(targets[idx]);
        if (res.status === 'fulfilled') {
          nextStatus[sid] = 'saved';
          nextLogsByStudent[String(sid)] = res.value.log;
          delete nextDirty[sid];
          if (res.value.action === 'created') createdCount += 1;
          else updatedCount += 1;
        } else {
          nextStatus[sid] = 'error';
          failCount += 1;
        }
      });

      setSubmissionMap(nextStatus);
      setTodayLogsByStudent(nextLogsByStudent);
      setDirtyMap(nextDirty);

      if (failCount === 0) {
        Alert.alert(
          'Logs Saved',
          `Created ${createdCount} new log${createdCount === 1 ? '' : 's'} and updated ${updatedCount} existing log${updatedCount === 1 ? '' : 's'} for ${todayIso}.`
        );
        setAttendanceMode(false);
      } else {
        Alert.alert(
          'Partial Save',
          `${createdCount + updatedCount} saved, ${failCount} failed. Tap Save Logs again to retry failed students.`
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {course.name ?? course.title ?? course.class_name ?? 'Class'}
        </Text>
        <TouchableOpacity
          onPress={handleToggleAttendanceMode}
          style={[styles.modeBtn, attendanceMode && styles.modeBtnActive]}
        >
          <Text style={[styles.modeBtnText, attendanceMode && styles.modeBtnTextActive]}>
            {attendanceMode ? 'Done' : 'Logs'}
          </Text>
        </TouchableOpacity>
      </View>

      {attendanceMode && (
        <View style={styles.attendanceBar}>
          <View style={styles.countsRow}>
            <Text style={styles.countText}>P: {counts.present}</Text>
            <Text style={styles.countText}>A: {counts.absent}</Text>
            <Text style={styles.countText}>E: {counts.excused}</Text>
            <Text style={styles.countText}>U: {counts.unmarked}</Text>
            {loadingLogs && <ActivityIndicator size="small" color={colors.primary} />}
            <TouchableOpacity onPress={markAllPresent} style={styles.markAllBtn}>
              <Text style={styles.markAllText}>All Present</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={[styles.saveBtn, (submitting || loadingLogs) && styles.saveBtnDisabled]}
            onPress={handleSubmitAttendance}
            disabled={submitting || loadingLogs}
          >
            <Text style={styles.saveBtnText}>
              {submitting ? 'Saving Logs…' : 'Save Logs'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.searchWrap}>
        <Ionicons name="search" size={16} color={colors.textMuted} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search students…"
          placeholderTextColor={colors.textMuted}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity onPress={fetchStudents} style={styles.retryBtn}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={item => String(getStudentId(item))}
          renderItem={({ item }) => {
            const sid = getStudentId(item);
            const existingTodayLog = todayLogsByStudent[String(sid)] ?? null;
            return (
              <StudentRow
                student={item}
                attendanceMode={attendanceMode}
                selectedValue={attendanceMap[sid] ?? null}
                hasExistingTodayLog={Boolean(existingTodayLog)}
                submittedStatus={submissionMap[sid]}
                onSelectAttendance={val => setStudentAttendance(sid, val)}
                onPress={() =>
                  navigation.navigate('StudentView', {
                    course,
                    student: item,
                    initialTab: 'logs',
                    date: todayIso,
                    existingTodayLog,
                    skipAttendanceStep: Boolean(existingTodayLog),
                  })
                }
              />
            );
          }}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="people-outline" size={48} color={colors.textMuted} />
              <Text style={styles.emptyText}>
                {search ? 'No students match your search' : 'No students in this class'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface ?? colors.background,
    gap: spacing.sm,
  },
  backBtn: { width: 36, alignItems: 'flex-start' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.text },
  modeBtn: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  modeBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modeBtnText: { fontSize: 13, fontWeight: '700', color: colors.text },
  modeBtnTextActive: { color: '#fff' },
  attendanceBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface ?? '#fff',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  countsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  countText: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  markAllBtn: {
    marginLeft: 'auto',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.md,
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  markAllText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  saveBtn: { backgroundColor: colors.primary, paddingVertical: spacing.sm + 2, borderRadius: radii.lg, alignItems: 'center' },
  saveBtnDisabled: { backgroundColor: colors.disabled ?? colors.textMuted },
  saveBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    margin: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface ?? '#fff',
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...shadow.sm,
  },
  searchIcon: { marginRight: spacing.sm },
  searchInput: { flex: 1, paddingVertical: spacing.sm + 2, fontSize: 15, color: colors.text },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl * 2 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md, gap: spacing.md },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 56 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  rowBody: { flex: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs ?? 6 },
  studentName: { fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 },
  studentSub: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  loggedBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radii.sm ?? 4, backgroundColor: '#E0E7FF' },
  loggedBadgeText: { fontSize: 11, fontWeight: '700', color: '#3730A3' },
  savedBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radii.sm ?? 4, backgroundColor: '#DCFCE7' },
  savedBadgeText: { fontSize: 11, fontWeight: '700', color: '#166534' },
  errorBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radii.sm ?? 4, backgroundColor: '#FEE2E2' },
  errorBadgeText: { fontSize: 11, fontWeight: '700', color: '#991B1B' },
  attendanceGroup: { flexDirection: 'row', gap: 5 },
  pillBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface ?? '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillBtnAbsent: { backgroundColor: colors.error ?? '#B91C1C', borderColor: colors.error ?? '#B91C1C' },
  pillBtnExcused: { backgroundColor: colors.warning ?? '#B45309', borderColor: colors.warning ?? '#B45309' },
  pillBtnUnmarked: { backgroundColor: colors.textMuted ?? '#6B7280', borderColor: colors.textMuted ?? '#6B7280' },
  pillText: { fontSize: 12, fontWeight: '700', color: colors.textMuted },
  pillTextActive: { color: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  emptyText: { fontSize: 15, color: colors.textMuted, textAlign: 'center' },
  errorText: { fontSize: 15, color: colors.error ?? '#C0392B', textAlign: 'center' },
  retryBtn: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.primary },
  retryText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});