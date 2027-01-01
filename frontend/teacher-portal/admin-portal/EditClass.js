// screens/EditClass.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Admin: Edit Class
//
// Opened from CourseView's Edit button. Editable fields: class name, program,
// schedule, room, status (active/inactive toggle), searchable teacher
// assignment, and searchable student assignment — pre-filled from the course
// passed via navigation params and hydrated from the latest class record,
// saved via PATCH /admin/update_class/<id>/.
// Also supports deleting the course (with a confirmation prompt) via
// DELETE /admin/update_class/<id>/.
//
// Layout/chrome (AdminSidebar, responsive breakpoint, mobile drawer, header)
// mirrors DashboardScreen via the shared useAdminLayout hook.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  Pressable,
  ScrollView,
  Animated,
  Switch,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../api.js';
import AdminSidebar from '../components/AdminSidebar';
import { brand, brandImages } from '../constants/brand';
import { colors, spacing, radii, fonts } from '../constants/theme.js';
import useAdminLayout, { DRAWER_WIDTH } from '../components/useAdminLayout';
import { getClassMode } from '../utils/classMode';

function confirmDialog(title, message) {
  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

function notify(title, message, onDismiss) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
    onDismiss?.();
  } else {
    Alert.alert(title, message, onDismiss ? [{ text: 'OK', onPress: onDismiss }] : undefined);
  }
}

function normalizeIdList(value) {
  let list = value;
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      list = trimmed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Object.values(list);
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (typeof item === 'object' && item !== null ? item.id : item))
    .filter((id) => id !== null && id !== undefined);
}

function isTeacherUser(u) {
  return u?.role === 0 || u?.role === 'Teacher';
}

function isStudentUser(u) {
  return u?.role === 2 || u?.role === 'Student';
}

function formatUserLabel(u) {
  const full = `${u?.first_name ?? ''} ${u?.last_name ?? ''}`.trim();
  return full || u?.username || u?.email || `User #${u?.id}`;
}

function findMatchingClass(rawClasses, courseId) {
  if (!Array.isArray(rawClasses) || courseId == null) return null;
  const target = String(courseId);
  return (
    rawClasses.find((c) => String(c.class_id ?? c.id ?? '') === target) || null
  );
}

export default function EditClass({ route, navigation }) {
  const { course } = route.params;
  const courseId = course.class_id ?? course.id;

  const layout = useAdminLayout();
  const {
    isWide,
    sidebarVisible,
    setSidebarVisible,
    menuOpen,
    setMenuOpen,
    translateX,
    backdrop,
    admin,
    courses,
    handleSignOut,
  } = layout;

  const [className, setClassName] = useState(course.class_name ?? course.title ?? course.name ?? '');
  const [program, setProgram] = useState(course.program ?? '');
  const [schedule, setSchedule] = useState(course.schedule ?? '');
  const [room, setRoom] = useState(course.room ?? '');
  const [isActive, setIsActive] = useState(course.status === 'active' || course.status === true);
  const [isAssignmentBased, setIsAssignmentBased] = useState(
    () => getClassMode(course, course?.stats).assignmentBased
  );
  const [isLogBased, setIsLogBased] = useState(
    () => getClassMode(course, course?.stats).logBased
  );

  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState({});

  // Track whether the admin manually toggled rosters so late fetches don't clobber edits.
  const userTouchedTeachersRef = useRef(false);
  const userTouchedStudentsRef = useRef(false);
  const classModeTouchedRef = useRef(false);

  // Teachers state + search
  const [allTeachers, setAllTeachers] = useState([]);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState(() =>
    normalizeIdList(course.teachers ?? course.teacher_ids)
  );
  const [teacherSearch, setTeacherSearch] = useState('');
  const [teachersLoading, setTeachersLoading] = useState(true);
  const [teachersError, setTeachersError] = useState(null);

  // Students state + search
  const [allStudents, setAllStudents] = useState([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState(() =>
    normalizeIdList(course.student_ids ?? course.students ?? course.enrolled_students)
  );
  const [studentSearch, setStudentSearch] = useState('');
  const [studentsLoading, setStudentsLoading] = useState(true);
  const [studentsError, setStudentsError] = useState(null);

  const fetchRoster = useCallback(async () => {
    setTeachersLoading(true);
    setStudentsLoading(true);
    setTeachersError(null);
    setStudentsError(null);

    try {
      const [teachersRes, usersRes, classDetailRes, classesListRes] = await Promise.allSettled([
        api.get('/admin/teachers/'),
        api.get('/admin/users/'),
        courseId != null ? api.get(`/admin/update_class/${courseId}/`) : Promise.reject(),
        api.get('/admin/classes/'),
      ]);

      const rawUsers =
        usersRes.status === 'fulfilled'
          ? Array.isArray(usersRes.value.data)
            ? usersRes.value.data
            : usersRes.value.data?.users ?? usersRes.value.data?.results ?? []
          : [];

      if (teachersRes.status === 'fulfilled') {
        const list = Array.isArray(teachersRes.value.data)
          ? teachersRes.value.data
          : teachersRes.value.data?.results ?? [];
        setAllTeachers(list);
      } else if (rawUsers.length > 0) {
        setAllTeachers(rawUsers.filter(isTeacherUser));
      } else {
        setTeachersError('Failed to load teacher list.');
      }

      if (usersRes.status === 'fulfilled') {
        setAllStudents(rawUsers.filter(isStudentUser));
      } else {
        setStudentsError('Failed to load student list.');
      }

      const detailFromEndpoint =
        classDetailRes.status === 'fulfilled' && classDetailRes.value?.data
          ? classDetailRes.value.data
          : null;

      const listData =
        classesListRes.status === 'fulfilled'
          ? Array.isArray(classesListRes.value.data)
            ? classesListRes.value.data
            : classesListRes.value.data?.classes ?? classesListRes.value.data?.results ?? []
          : [];

      const latestClass = detailFromEndpoint || findMatchingClass(listData, courseId);

      if (latestClass) {
        const serverTeachers = normalizeIdList(latestClass.teachers ?? latestClass.teacher_ids);
        const serverStudents = normalizeIdList(
          latestClass.student_ids ?? latestClass.students ?? latestClass.enrolled_students
        );

        if (!userTouchedTeachersRef.current) {
          setSelectedTeacherIds(serverTeachers);
        }
        if (!userTouchedStudentsRef.current) {
          setSelectedStudentIds(serverStudents);
        }
        if (!classModeTouchedRef.current) {
          const latestMode = getClassMode(latestClass, latestClass?.stats);
          setIsAssignmentBased(latestMode.assignmentBased);
          setIsLogBased(latestMode.logBased);
        }
      }
    } catch (err) {
      console.error(err);
      setTeachersError('Failed to load teacher list.');
      setStudentsError('Failed to load student list.');
    } finally {
      setTeachersLoading(false);
      setStudentsLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    fetchRoster();
  }, [fetchRoster]);

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return allTeachers;
    return allTeachers.filter((t) => {
      const hay = `${t.first_name ?? ''} ${t.last_name ?? ''} ${t.username ?? ''} ${t.email ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allTeachers, teacherSearch]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return allStudents;
    return allStudents.filter((s) => {
      const hay = `${s.first_name ?? ''} ${s.last_name ?? ''} ${s.username ?? ''} ${s.email ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allStudents, studentSearch]);

  function toggleTeacher(teacherId) {
    userTouchedTeachersRef.current = true;
    setSelectedTeacherIds((prev) => {
      const current = normalizeIdList(prev);
      const key = String(teacherId);
      const exists = current.some((id) => String(id) === key);
      return exists
        ? current.filter((id) => String(id) !== key)
        : [...current, teacherId];
    });
  }

  function toggleStudent(studentId) {
    userTouchedStudentsRef.current = true;
    setSelectedStudentIds((prev) => {
      const current = normalizeIdList(prev);
      const key = String(studentId);
      const exists = current.some((id) => String(id) === key);
      return exists
        ? current.filter((id) => String(id) !== key)
        : [...current, studentId];
    });
  }

  function validate() {
    const newErrors = {};
    if (!className.trim()) newErrors.className = 'Class name is required.';
    if (!program.trim()) newErrors.program = 'Program is required.';
    if (!schedule.trim()) newErrors.schedule = 'Schedule is required.';
    if (!room.trim()) newErrors.room = 'Room is required.';
    if (!isAssignmentBased && !isLogBased) {
      newErrors.mode = 'Select Assignment Based, Log Based, or both.';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  async function handleSubmit() {
    if (!validate()) return;

    setSubmitting(true);

    const payload = {
      class_name: className.trim(),
      program: program.trim(),
      schedule: schedule.trim(),
      room: room.trim(),
      status: isActive,
      is_assignment_based: isAssignmentBased,
      is_log_based: isLogBased,
      teachers: normalizeIdList(selectedTeacherIds),
      students: normalizeIdList(selectedStudentIds),
    };

    try {
      await api.patch(`/admin/update_class/${courseId}/`, payload);
      notify('Saved', 'Course details updated.', () => navigation.goBack());
    } catch (err) {
      console.error(err?.response?.data || err);
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not save changes. Please try again.';
      notify('Something went wrong', message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleNavigateClass(nextCourse) {
    navigation.navigate('CourseView', { course: nextCourse });
    setMenuOpen(false);
  }

  async function handleDeletePress() {
    const confirmed = await confirmDialog(
      'Delete Course?',
      `This will permanently delete "${className || course.title || course.name}". This can't be undone.`
    );
    if (confirmed) {
      handleConfirmDelete();
    }
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await api.delete(`/admin/update_class/${courseId}/`);
      navigation.reset({ index: 0, routes: [{ name: 'ManageCourses' }] });
    } catch (err) {
      console.error(err?.response?.data || err);
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not delete this course. Please try again.';
      notify('Something went wrong', message);
    } finally {
      setDeleting(false);
    }
  }

  const normalizedTeacherIds = normalizeIdList(selectedTeacherIds);
  const normalizedStudentIds = normalizeIdList(selectedStudentIds);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      {/* Top Header Bar */}
      <View style={styles.hubHeader}>
        <View style={styles.headerLeft}>
          {isWide ? (
            <Pressable
              onPress={() => setSidebarVisible(!sidebarVisible)}
              style={styles.menuIconButton}
              hitSlop={12}
            >
              <Ionicons name={sidebarVisible ? 'close' : 'menu'} size={28} color={colors.primary} />
            </Pressable>
          ) : (
            <Pressable onPress={() => setMenuOpen(true)} style={styles.menuIconButton} hitSlop={12}>
              <Ionicons name="menu" size={28} color={colors.primary} />
            </Pressable>
          )}
          <Image source={brandImages.logo} style={styles.hubLogo} resizeMode="contain" />
          <Text style={styles.hubTitle}>{brand.name}</Text>
        </View>

        <View style={styles.headerRight}>
          <View style={styles.adminBadgeContainer}>
            <View style={styles.onlineDot} />
            <Text style={styles.adminBadgeText}>
              {admin?.first_name} {admin?.last_name}
            </Text>
          </View>
          <Pressable onPress={handleSignOut} style={styles.logoutButton}>
            <Ionicons name="log-out-outline" size={26} color={colors.textOnPrimary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.mainLayout}>
        {/* Desktop AdminSidebar */}
        {isWide && sidebarVisible && (
          <View style={styles.desktopNavWrapper}>
            <AdminSidebar
              activeId="courses"
              courses={courses}
              onNavigate={handleNavigateClass}
              onSignOut={handleSignOut}
              onClose={() => setSidebarVisible(false)}
            />
          </View>
        )}

        {/* Content */}
        <ScrollView contentContainerStyle={styles.scrollCanvas} keyboardShouldPersistTaps="handled">
          <View style={styles.sectionHeaderRow}>
            <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={{ marginRight: 4 }}>
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.sectionTitleIndicator} />
            <Text style={styles.sectionTitleText}>Edit Class</Text>
          </View>

          <View style={styles.contentMaxWidth}>
            <View style={styles.card}>
              <Field
                label="Class Name"
                value={className}
                onChangeText={setClassName}
                placeholder="e.g. Quran Memorization A"
                error={errors.className}
              />
              <Field
                label="Program"
                value={program}
                onChangeText={setProgram}
                placeholder="e.g. Weekend Hifz Program"
                error={errors.program}
              />
              <View style={styles.row2}>
                <View style={styles.row2Item}>
                  <Field
                    label="Schedule"
                    value={schedule}
                    onChangeText={setSchedule}
                    placeholder="e.g. Sat 10am–12pm"
                    error={errors.schedule}
                  />
                </View>
                <View style={styles.row2Item}>
                  <Field
                    label="Room"
                    value={room}
                    onChangeText={setRoom}
                    placeholder="e.g. Room 204"
                    error={errors.room}
                  />
                </View>
              </View>

              <View style={styles.statusRow}>
                <View>
                  <Text style={styles.fieldLabel}>Status</Text>
                  <Text style={styles.statusHint}>{isActive ? 'Active' : 'Inactive'}</Text>
                </View>
                <Switch
                  value={isActive}
                  onValueChange={setIsActive}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor={colors.textOnPrimary}
                />
              </View>

              <View style={styles.modeSection}>
                <Text style={styles.fieldLabel}>Class Mode</Text>
                <View style={styles.statusRow}>
                  <View>
                    <Text style={styles.fieldLabel}>Assignment Based</Text>
                    <Text style={styles.statusHint}>Assignments UI</Text>
                  </View>
                  <Switch
                    value={isAssignmentBased}
                    onValueChange={value => {
                      classModeTouchedRef.current = true;
                      setIsAssignmentBased(value);
                      setErrors(prev => ({ ...prev, mode: undefined }));
                    }}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor={colors.textOnPrimary}
                  />
                </View>
                <View style={styles.statusRow}>
                  <View>
                    <Text style={styles.fieldLabel}>Log Based</Text>
                    <Text style={styles.statusHint}>Daily logs UI</Text>
                  </View>
                  <Switch
                    value={isLogBased}
                    onValueChange={value => {
                      classModeTouchedRef.current = true;
                      setIsLogBased(value);
                      setErrors(prev => ({ ...prev, mode: undefined }));
                    }}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor={colors.textOnPrimary}
                  />
                </View>
                {errors.mode ? <Text style={styles.fieldErrorText}>{errors.mode}</Text> : null}
                <View style={styles.modeWarning}>
                  <Ionicons name="information-circle-outline" size={18} color={colors.warning ?? colors.primary} />
                  <Text style={styles.modeWarningText}>
                    Changing modes preserves existing data, but hides or shows the corresponding UI.
                  </Text>
                </View>
              </View>
            </View>

            {/* Teachers */}
            <RosterSection
              title="Teachers"
              selectedCount={normalizedTeacherIds.length}
              search={teacherSearch}
              onChangeSearch={setTeacherSearch}
              searchPlaceholder="Search teachers by name or username..."
              loading={teachersLoading}
              error={teachersError}
              items={filteredTeachers}
              selectedIds={normalizedTeacherIds}
              onToggle={toggleTeacher}
              emptyText={teacherSearch ? 'No teachers match your search.' : 'No teachers found.'}
            />

            {/* Students */}
            <RosterSection
              title="Students"
              selectedCount={normalizedStudentIds.length}
              search={studentSearch}
              onChangeSearch={setStudentSearch}
              searchPlaceholder="Search students by name or username..."
              loading={studentsLoading}
              error={studentsError}
              items={filteredStudents}
              selectedIds={normalizedStudentIds}
              onToggle={toggleStudent}
              emptyText={studentSearch ? 'No students match your search.' : 'No students found.'}
            />

            <Pressable
              style={[styles.primaryButton, submitting && styles.primaryButtonDisabled]}
              onPress={handleSubmit}
              disabled={submitting || deleting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <Text style={styles.primaryButtonText}>Save Changes</Text>
              )}
            </Pressable>

            <Pressable
              style={[styles.deleteButton, deleting && styles.primaryButtonDisabled]}
              onPress={handleDeletePress}
              disabled={submitting || deleting}
            >
              {deleting ? (
                <ActivityIndicator color={colors.danger} />
              ) : (
                <>
                  <Ionicons name="trash-outline" size={18} color={colors.danger} />
                  <Text style={styles.deleteButtonText}>Delete Course</Text>
                </>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </View>

      {/* Slide-out Mobile Drawer */}
      {!isWide && (
        <View style={StyleSheet.absoluteFill} pointerEvents={menuOpen ? 'auto' : 'none'}>
          <Animated.View style={[styles.mobileBackdropLayer, { opacity: backdrop }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenuOpen(false)} />
          </Animated.View>

          <Animated.View style={[styles.mobileDrawerContainer, { transform: [{ translateX }] }]}>
            <AdminSidebar
              activeId="courses"
              courses={courses}
              onNavigate={handleNavigateClass}
              onSignOut={handleSignOut}
              onClose={() => setMenuOpen(false)}
            />
          </Animated.View>
        </View>
      )}
    </SafeAreaView>
  );
}

function RosterSection({
  title,
  selectedCount,
  search,
  onChangeSearch,
  searchPlaceholder,
  loading,
  error,
  items,
  selectedIds,
  onToggle,
  emptyText,
}) {
  const selectedSet = useMemo(
    () => new Set(normalizeIdList(selectedIds).map((id) => String(id))),
    [selectedIds]
  );

  return (
    <View style={styles.card}>
      <View style={styles.rosterHeader}>
        <Text style={styles.fieldLabel}>
          {title} ({selectedCount} selected)
        </Text>
        {search ? (
          <Pressable onPress={() => onChangeSearch('')} hitSlop={8}>
            <Text style={styles.clearLink}>Clear</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={onChangeSearch}
          placeholder={searchPlaceholder}
          placeholderTextColor={colors.placeholder}
          autoCapitalize="none"
        />
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 12 }} />
      ) : error ? (
        <Text style={styles.fieldErrorText}>{error}</Text>
      ) : items.length === 0 ? (
        <Text style={styles.emptyRosterText}>{emptyText}</Text>
      ) : (
        <ScrollView style={styles.rosterList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {items.map((person) => {
            const selected = selectedSet.has(String(person.id));
            return (
              <Pressable
                key={person.id}
                onPress={() => onToggle(person.id)}
                style={[styles.personRow, selected && styles.personRowSelected]}
              >
                <Ionicons
                  name={selected ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={selected ? colors.primary : colors.textMuted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.personName}>{formatUserLabel(person)}</Text>
                  {person.username ? (
                    <Text style={styles.personSub}>@{person.username}</Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

function Field({ label, error, ...inputProps }) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={[styles.fieldInput, error && styles.fieldInputError]}
        placeholderTextColor={colors.placeholder}
        {...inputProps}
      />
      {error ? <Text style={styles.fieldErrorText}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  mainLayout: { flex: 1, flexDirection: 'row', backgroundColor: colors.background },
  desktopNavWrapper: { width: DRAWER_WIDTH, backgroundColor: colors.surface, borderRightWidth: 1, borderRightColor: colors.border },

  hubHeader: {
    height: 76,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    borderBottomWidth: 4,
    borderBottomColor: colors.primary,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  menuIconButton: { padding: spacing.xs, marginRight: spacing.xs, justifyContent: 'center', alignItems: 'center' },
  hubLogo: { width: 46, height: 46, borderRadius: radii.sm },
  hubTitle: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text, letterSpacing: 0.3 },

  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg + 4 },
  adminBadgeContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primaryLight, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radii.pill, gap: spacing.sm },
  onlineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success },
  adminBadgeText: { color: colors.text, fontSize: fonts.sizes.subtitle, fontWeight: '600' },
  logoutButton: { padding: spacing.sm, backgroundColor: colors.danger, borderRadius: radii.sm },

  scrollCanvas: { padding: 32, maxWidth: 1200, width: '100%', alignSelf: 'center', paddingBottom: 48 },

  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xl, maxWidth: 700, width: '100%', alignSelf: 'center' },
  sectionTitleIndicator: { width: 6, height: 24, backgroundColor: colors.accent, borderRadius: 3 },
  sectionTitleText: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text },

  contentMaxWidth: { maxWidth: 700, width: '100%', alignSelf: 'center' },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg + 4,
    marginBottom: spacing.lg,
  },

  row2: { flexDirection: 'row', gap: spacing.lg },
  row2Item: { flex: 1 },

  fieldGroup: { marginBottom: spacing.md + 2 },
  fieldLabel: { fontSize: fonts.sizes.caption + 1, fontWeight: '600', color: colors.textMuted, marginBottom: spacing.xs + 2 },
  fieldInput: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.md,
    fontSize: fonts.sizes.subtitle - 1,
    color: colors.text,
    backgroundColor: colors.background,
  },
  fieldInputError: { borderColor: colors.danger },
  fieldErrorText: { color: colors.danger, fontSize: fonts.sizes.caption, marginTop: spacing.xs },

  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    marginTop: spacing.sm - 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  statusHint: { fontSize: fonts.sizes.subtitle - 1, fontWeight: '700', color: colors.text, marginTop: 2 },

  modeSection: { marginTop: spacing.md },
  modeWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningBg ?? colors.primaryLight,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  modeWarningText: { flex: 1, fontSize: fonts.sizes.caption, color: colors.textMuted, lineHeight: 18 },

  rosterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xs },
  clearLink: { fontSize: fonts.sizes.caption, fontWeight: '700', color: colors.primary },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
    marginBottom: spacing.sm,
  },
  searchInput: { flex: 1, paddingVertical: spacing.sm + 2, fontSize: fonts.sizes.body, color: colors.text },
  rosterList: { maxHeight: 260 },
  emptyRosterText: { fontSize: fonts.sizes.body, color: colors.textMuted, paddingVertical: spacing.sm },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.sm,
  },
  personRowSelected: { backgroundColor: colors.primaryLight },
  personName: { fontSize: fonts.sizes.subtitle - 1, fontWeight: '600', color: colors.text },
  personSub: { fontSize: fonts.sizes.caption, color: colors.textMuted },

  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  primaryButtonDisabled: { opacity: 0.6 },
  primaryButtonText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.subtitle },

  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    paddingVertical: spacing.md + 2,
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.dangerBg,
  },
  deleteButtonText: { color: colors.danger, fontWeight: '700', fontSize: fonts.sizes.subtitle - 1 },

  mobileBackdropLayer: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(43, 33, 23, 0.4)' },
  mobileDrawerContainer: { position: 'absolute', top: 62, bottom: 0, left: 0, width: DRAWER_WIDTH, backgroundColor: colors.surface },
});