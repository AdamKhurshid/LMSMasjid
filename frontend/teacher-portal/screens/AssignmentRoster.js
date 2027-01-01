// screens/StudentRoster.js
// -----------------------------------------------------------------------------
// Student roster for a class + bulk attendance mode (Present / Absent /
// Excused Absence per student per day, tracked via /log_attendance/ and
// /attendance/ — fully separate from assignments).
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
  { label: 'P', fullLabel: 'Present',         value: 'Present' },
  { label: 'A', fullLabel: 'Absent',          value: 'Absent' },
  { label: 'E', fullLabel: 'Excused',         value: 'Excused Absence' },
  { label: '—', fullLabel: 'Unmarked',        value: null },
];

function getLocalIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function getStudentId(student) {
  return student.id ?? student._id ?? student.user_id ?? student.student_id;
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
  hasRecord,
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
          {hasRecord && (
            <View style={styles.loggedBadge}>
              <Text style={styles.loggedBadgeText}>Recorded</Text>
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
                  active && opt.value === 'Present' && styles.pillBtnActive,
                  active && opt.value === 'Absent' && styles.pillBtnAbsent,
                  active && opt.value === 'Excused Absence' && styles.pillBtnExcused,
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

export default function AssignmentRoster({ route, navigation }) {
  const course = route.params?.course ?? {};
  const classId = course.class_id ?? course.id ?? course.classId ?? course._id;

  const [students, setStudents]                 = useState([]);
  const [loading, setLoading]                   = useState(true);
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [error, setError]                       = useState(null);
  const [search, setSearch]                     = useState('');

  const [attendanceMode, setAttendanceMode]         = useState(false);
  // studentId -> existing attendance record for today ({ attendance, attendance_log_id })
  const [attendanceByStudent, setAttendanceByStudent] = useState({});
  const [attendanceMap, setAttendanceMap]       = useState({}); // 'Present' | 'Absent' | 'Excused Absence' | null
  const [dirtyMap, setDirtyMap]                   = useState({});
  const [submissionMap, setSubmissionMap]         = useState({});
  const [submitting, setSubmitting]               = useState(false);
  const dirtyMapRef = useRef(dirtyMap);

  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const getAuthHeaders = useCallback(async () => {
    const token = await AsyncStorage.getItem('authToken');
    return token ? { Authorization: `Bearer ${token}` } : undefined;
  }, []);

  const fetchAttendanceForClass = useCallback(
    async roster => {
      setLoadingAttendance(true);
      try {
        const headers = await getAuthHeaders();
        const response = await api.get('/attendance/', {
          params: { class_id: classId, date: todayIso },
          headers,
        });

        const byStudent = response.data && typeof response.data === 'object'
          ? response.data
          : {};
        setAttendanceByStudent(byStudent);

        const nextAttendance = {};
        roster.forEach(student => {
          const sid = getStudentId(student);
          if (sid == null) return;
          const existing = byStudent[String(sid)];
          nextAttendance[sid] = existing?.attendance ?? null;
        });
        setAttendanceMap(nextAttendance);
        setDirtyMap({});
        setSubmissionMap({});
      } catch (err) {
        console.error('Failed to load today\'s attendance:', err);
        Alert.alert(
          'Could Not Load Today’s Attendance',
          'Students without records stay unmarked. Saving may overwrite existing records for the day.'
        );
      } finally {
        setLoadingAttendance(false);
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
      await fetchAttendanceForClass(list);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to fetch student roster.');
    } finally {
      setLoading(false);
    }
  }, [classId, fetchAttendanceForClass, getAuthHeaders]);

  useEffect(() => {
    dirtyMapRef.current = dirtyMap;
  }, [dirtyMap]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  useEffect(() => {
    const refresh = () => {
      // Do not overwrite attendance selections that have not been saved yet,
      // including selections retained after a failed save.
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
    await fetchAttendanceForClass(students);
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
      if (val === 'Present') present += 1;
      else if (val === 'Absent') absent += 1;
      else if (val === 'Excused Absence') excused += 1;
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
      nextAttendance[sid] = 'Present';
      const existing = attendanceByStudent[String(sid)];
      if (!existing || existing.attendance !== 'Present') {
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
      if (selected === null) return false; // Never record attendance for unmarked students
      const existing = attendanceByStudent[String(sid)];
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

          const response = await api.post(
            '/log_attendance/',
            {
              student_id: sid,
              classroom_id: classId,
              attendance,
              date: todayIso,
            },
            { headers }
          );

          return {
            sid,
            record: {
              attendance_log_id: response.data?.attendance_log_id,
              student_id: sid,
              classroom_id: classId,
              attendance,
              date: todayIso,
            },
          };
        })
      );

      const nextStatus = { ...submissionMap };
      const nextAttendanceByStudent = { ...attendanceByStudent };
      const nextDirty = { ...dirtyMap };

      let savedCount = 0;
      let failCount = 0;

      results.forEach((res, idx) => {
        const sid = getStudentId(targets[idx]);
        if (res.status === 'fulfilled') {
          nextStatus[sid] = 'saved';
          nextAttendanceByStudent[String(sid)] = res.value.record;
          delete nextDirty[sid];
          savedCount += 1;
        } else {
          nextStatus[sid] = 'error';
          failCount += 1;
        }
      });

      setSubmissionMap(nextStatus);
      setAttendanceByStudent(nextAttendanceByStudent);
      setDirtyMap(nextDirty);

      if (failCount === 0) {
        Alert.alert(
          'Attendance Saved',
          `Saved attendance for ${savedCount} student${savedCount === 1 ? '' : 's'} for ${todayIso}.`
        );
        setAttendanceMode(false);
      } else {
        Alert.alert(
          'Partial Save',
          `${savedCount} saved, ${failCount} failed. Tap Save Attendance again to retry failed students.`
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
            {attendanceMode ? 'Done' : 'Attendance'}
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
            {loadingAttendance && <ActivityIndicator size="small" color={colors.primary} />}
            <TouchableOpacity onPress={markAllPresent} style={styles.markAllBtn}>
              <Text style={styles.markAllText}>All Present</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={[styles.saveBtn, (submitting || loadingAttendance) && styles.saveBtnDisabled]}
            onPress={handleSubmitAttendance}
            disabled={submitting || loadingAttendance}
          >
            <Text style={styles.saveBtnText}>
              {submitting ? 'Saving…' : 'Save Attendance'}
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
            const existingRecord = attendanceByStudent[String(sid)] ?? null;
            return (
              <StudentRow
                student={item}
                attendanceMode={attendanceMode}
                selectedValue={attendanceMap[sid] ?? null}
                hasRecord={Boolean(existingRecord)}
                submittedStatus={submissionMap[sid]}
                onSelectAttendance={val => setStudentAttendance(sid, val)}
                onPress={() =>
                  navigation.navigate('StudentView', {
                    course,
                    student: item,
                    initialTab: 'assignments',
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