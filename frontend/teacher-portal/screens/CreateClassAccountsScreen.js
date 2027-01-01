// screens/CreateClassAccountsScreen.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Create Class & Accounts
//
// Lets a user create a new Class and attach unlimited Teachers and Students,
// either by picking existing accounts (with live search filtering) or creating
// new ones (with collision/duplicate checks matching AddUser).
//
// The screen is organized into four sections: Class Details, Class Config,
// Teachers, and Students. Class Config is preset-driven (Hifz / Islamic
// Studies) with a Custom preset that reveals every setting. Presets only
// pre-fill the is_assignment_based / is_log_based flags the backend already
// accepts, so this is purely a frontend concern — no API changes needed.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import api from '../api.js';
import PasswordStrength from '../components/PasswordStrength';
import { isValidEmail, validatePassword } from '../constants/validation';

const BRONZE_COLORS = {
  bronzeDeep: '#3E3122',
  bronzeBright: '#B45309',
  bronzeAccent: '#9A6A3C',
  bgCanvas: '#FAF9F6',
  surfaceWhite: '#FFFFFF',
  textDark: '#111827',
  textMuted: '#4B5563',
  borderLight: '#E5E7EB',
  badgeBg: '#FEF3C7',
  badgeText: '#92400E',
  danger: '#DD0505',
  success: '#01885B',
};

// Class configuration presets. Each preset pre-fills the same flags the
// backend already accepts. When more configuration settings are added later,
// extend `settings` here and add matching rows to the Custom panel below.
const CLASS_PRESETS = [
  {
    id: 'hifz',
    title: 'Hifz Preset',
    icon: 'book-outline',
    description: 'Quran memorization tracked with daily progress logs.',
    settings: { is_assignment_based: false, is_log_based: true },
    tags: ['Log Based'],
  },
  {
    id: 'islamic_studies',
    title: 'Islamic Studies Preset',
    icon: 'school-outline',
    description: 'Homework, quizzes, and graded assignments.',
    settings: { is_assignment_based: true, is_log_based: false },
    tags: ['Assignment Based'],
  },
];

const CUSTOM_PRESET = {
  id: 'custom',
  title: 'Custom Preset',
  icon: 'options-outline',
  description: 'Reveal every setting and configure this class yourself.',
  tags: ['All Settings'],
};

const emptyTeacherRow = () => ({
  mode: 'existing', // 'existing' | 'new'
  existing: null,
  search: '',
  dropdownOpen: false,
  first_name: '',
  last_name: '',
  username: '',
  email: '',
  password: '',
  confirm: '',
  existingMatch: null,
  checking: false,
});

const emptyStudentRow = () => ({
  mode: 'existing', // 'existing' | 'new'
  existing: null,
  search: '',
  dropdownOpen: false,
  first_name: '',
  last_name: '',
  email: '',
  existingMatch: null,
  checking: false,
});

function isTeacherUser(u) {
  return u?.role === 0 || u?.role === 'Teacher';
}

function isStudentUser(u) {
  return u?.role === 2 || u?.role === 'Student';
}

function userDisplayName(u) {
  const full = `${u?.first_name ?? ''} ${u?.last_name ?? ''}`.trim();
  return full || u?.username || `User #${u?.id}`;
}

export default function CreateClassAccountsScreen({ navigation }) {
  // --- Class fields ---
  const [className, setClassName] = useState('');
  const [program, setProgram] = useState('');
  const [schedule, setSchedule] = useState('');
  const [room, setRoom] = useState('');
  const [isAssignmentBased, setIsAssignmentBased] = useState(true);
  const [isLogBased, setIsLogBased] = useState(false);

  // --- Class config preset ---
  // 'hifz' | 'islamic_studies' | 'custom'. Defaults to the preset that matches
  // the original switch defaults (assignment on, log off), so behavior is
  // unchanged until the user interacts with the presets.
  const [presetMode, setPresetMode] = useState('islamic_studies');

  // Duplicate class detection
  const [allClasses, setAllClasses] = useState([]);
  const [duplicateClass, setDuplicateClass] = useState(null);
  const [checkingClassName, setCheckingClassName] = useState(false);

  // Directory users for searchable dropdowns
  const [allUsers, setAllUsers] = useState([]);
  const [allTeachers, setAllTeachers] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);

  // --- Teacher & Student rows ---
  const [teachers, setTeachers] = useState([emptyTeacherRow()]);
  const [students, setStudents] = useState([emptyStudentRow()]);

  // --- UI state ---
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState({});
  const [result, setResult] = useState(null);


  // Current user's role (1 = Admin)
  const [role, setRole] = useState(null);

  useEffect(() => {
    let isMounted = true;

    async function fetchUser() {
      try {
        const response = await api.get('/current_user/');
        if (isMounted) {
          setRole(Number(response.data?.role_id));
        }
      } catch (error) {
        console.error('Failed to fetch user:', error);
      }
    }

    fetchUser();

    return () => {
      isMounted = false;
    };
  }, []);

  // Used for duplicate-user lookup tracking
  const lookupSeqRef = useRef({});

  const loadDirectory = useCallback(async () => {
    setDirectoryLoading(true);
    try {
      const [classesRes, usersRes] = await Promise.allSettled([
        api.get('/admin/classes/'),
        api.get('/admin/users/'),
      ]);

      if (classesRes.status === 'fulfilled') {
        setAllClasses(Array.isArray(classesRes.value.data) ? classesRes.value.data : []);
      }
      if (usersRes.status === 'fulfilled') {
        const raw = usersRes.value.data;
        const list = Array.isArray(raw) ? raw : raw?.users ?? raw?.results ?? [];
        setAllUsers(list);
        setAllTeachers(list.filter(isTeacherUser));
        setAllStudents(list.filter(isStudentUser));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setDirectoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  // Check if className already exists
  useEffect(() => {
    const target = className.trim().toLowerCase();
    if (!target) {
      setDuplicateClass(null);
      setCheckingClassName(false);
      return;
    }

    setCheckingClassName(true);
    const timer = setTimeout(() => {
      const match = allClasses.find((c) => {
        const label = (c?.class_name ?? c?.title ?? c?.name ?? '').trim().toLowerCase();
        return label === target;
      });
      setDuplicateClass(match ?? null);
      setCheckingClassName(false);
    }, 200);

    return () => clearTimeout(timer);
  }, [className, allClasses]);

  // Apply a class config preset. 'custom' keeps the current flag values and
  // just reveals the full settings panel; named presets snap the flags to the
  // preset's values. Either way the submitted payload shape is unchanged.
  const applyPreset = useCallback((presetId) => {
    setPresetMode(presetId);

    if (presetId === 'custom') return;

    const preset = CLASS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;

    setIsAssignmentBased(preset.settings.is_assignment_based);
    setIsLogBased(preset.settings.is_log_based);
    setErrors((prev) => ({ ...prev, mode: undefined }));
  }, []);

  const runDuplicateLookup = useCallback((group, index, role, first, last) => {
    const key = `${group}-${index}`;
    const trimmedFirst = (first || '').trim();
    const trimmedLast = (last || '').trim();

    if (!trimmedFirst || !trimmedLast) {
      const setter = group === 'teacher' ? setTeachers : setStudents;
      setter((prev) =>
        prev.map((row, i) => (i === index ? { ...row, existingMatch: null, checking: false } : row))
      );
      return;
    }

    const seq = (lookupSeqRef.current[key] || 0) + 1;
    lookupSeqRef.current[key] = seq;

    const setter = group === 'teacher' ? setTeachers : setStudents;
    setter((prev) => prev.map((row, i) => (i === index ? { ...row, checking: true } : row)));

    setTimeout(async () => {
      try {
        const res = await api.get('/admin/users/lookup/', {
          params: { first_name: trimmedFirst, last_name: trimmedLast, role },
        });
        if (lookupSeqRef.current[key] !== seq) return;
        const match = res.data?.exists ? res.data.user ?? { id: res.data.id } : null;
        setter((prev) =>
          prev.map((row, i) => (i === index ? { ...row, existingMatch: match, checking: false } : row))
        );
      } catch (err) {
        if (lookupSeqRef.current[key] !== seq) return;
        console.error('Lookup failed:', err);
        setter((prev) =>
          prev.map((row, i) => (i === index ? { ...row, existingMatch: null, checking: false } : row))
        );
      }
    }, 350);
  }, []);

  function updateTeacherRow(index, patch) {
    setTeachers((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addTeacherRow() {
    setTeachers((prev) => [...prev, emptyTeacherRow()]);
  }

  function removeTeacherRow(index) {
    setTeachers((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
  }

  function updateStudentRow(index, patch) {
    setStudents((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addStudentRow() {
    setStudents((prev) => [...prev, emptyStudentRow()]);
  }

  function removeStudentRow(index) {
    setStudents((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
  }

  const filterUsers = useCallback((list, query) => {
    const q = (query || '').trim().toLowerCase();
    if (!q) return list;
    return list.filter((u) => {
      const hay = `${u.first_name ?? ''} ${u.last_name ?? ''} ${u.username ?? ''} ${u.email ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, []);

  const teacherErrorsList = useMemo(() => errors.teachers || [], [errors.teachers]);
  const studentErrorsList = useMemo(() => errors.students || [], [errors.students]);

  function validate() {
    const next = {};

    if (!className.trim()) next.className = 'Class name is required.';
    if (duplicateClass) next.className = 'A class with this name already exists.';
    if (!program.trim()) next.program = 'Program is required.';
    if (!schedule.trim()) next.schedule = 'Schedule is required.';
    if (!room.trim()) next.room = 'Room is required.';
    if (!isAssignmentBased && !isLogBased) {
      next.mode = 'Select Assignment Based, Log Based, or both.';
    }

    const newEmailRows = [
      ...teachers.map((row, index) => ({ group: 'teacher', index, row })),
      ...students.map((row, index) => ({ group: 'student', index, row })),
    ];
    const hasEmailCollision = (group, index, email, existingMatch = null) => {
      const normalizedEmail = email.trim().toLowerCase();
      const duplicateInForm = newEmailRows.some(
        (other) =>
          (other.group !== group || other.index !== index) &&
          other.row.mode === 'new' &&
          (other.row.email || '').trim().toLowerCase() === normalizedEmail
      );
      const emailOwner = allUsers.find(
        (user) => (user.email || '').trim().toLowerCase() === normalizedEmail
      );
      return (
        duplicateInForm ||
        (emailOwner &&
          String(emailOwner.id) !== String(existingMatch?.id))
      );
    };

    const tErrs = teachers.map((t, index) => {
      const e = {};
      if (t.mode === 'existing') {
        if (!t.existing) e.existing = 'Select an existing teacher.';
      } else {
        if (!t.first_name.trim()) e.first_name = 'Required';
        if (!t.last_name.trim()) e.last_name = 'Required';
        if (!t.username.trim()) e.username = 'Username is required.';
        if (!t.email.trim()) {
          e.email = 'Email is required.';
        } else if (!isValidEmail(t.email.trim())) {
          e.email = 'Enter a valid email.';
        } else if (hasEmailCollision('teacher', index, t.email, t.existingMatch)) {
          e.email = 'That email is already in use.';
        }
        const pwErr = validatePassword(t.password);
        if (pwErr) e.password = pwErr;
        if (!t.confirm) {
          e.confirm = 'Confirm password.';
        } else if (t.confirm !== t.password) {
          e.confirm = 'Passwords do not match.';
        }
      }
      return e;
    });
    if (tErrs.some((e) => Object.keys(e).length > 0)) next.teachers = tErrs;

    const sErrs = students.map((s, index) => {
      const e = {};
      if (s.mode === 'existing') {
        if (!s.existing) e.existing = 'Select an existing student.';
      } else {
        if (!s.first_name.trim()) e.first_name = 'Required';
        if (!s.last_name.trim()) e.last_name = 'Required';
        if (s.email.trim() && !isValidEmail(s.email.trim())) {
          e.email = 'Enter a valid email.';
        } else if (s.email.trim() && hasEmailCollision('student', index, s.email)) {
          e.email = 'That email is already in use.';
        }
      }
      return e;
    });
    if (sErrs.some((e) => Object.keys(e).length > 0)) next.students = sErrs;

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit() {
    if (duplicateClass) {
      Alert.alert(
        'Class already exists',
        'This class already exists! Click here to edit it!',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Edit Class', onPress: () => navigation.navigate('EditClass', { course: duplicateClass }) },
        ]
      );
      return;
    }

    if (!validate()) return;

    setSubmitting(true);
    setResult(null);
    let creatingTeacherIndex = null;
    let newStudentRowIndexes = [];

    try {
      // 1. Upsert any new teachers first so we have their IDs
      const resolvedTeacherIds = [];
      for (let i = 0; i < teachers.length; i++) {
        const t = teachers[i];
        if (t.mode === 'existing') {
          resolvedTeacherIds.push(t.existing.id);
        } else {
          creatingTeacherIndex = i;
          const payload = {
            role: 'Teacher',
            first_name: t.first_name.trim(),
            last_name: t.last_name.trim(),
            username: t.username.trim(),
            email: t.email.trim(),
            password: t.password,
          };
          const endpoint = t.existingMatch ? '/admin/users/upsert/' : '/admin/users/create/';
          const res = t.existingMatch
            ? await api.put(endpoint, payload)
            : await api.post(endpoint, payload);
          resolvedTeacherIds.push(res.data.id);
          creatingTeacherIndex = null;
        }
      }

      // 2. Separate existing student IDs and new students to bulk-create
      const existingStudentIds = students
        .filter((s) => s.mode === 'existing' && s.existing)
        .map((s) => s.existing.id);

      const newStudentEntries = students
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => row.mode === 'new');
      newStudentRowIndexes = newStudentEntries.map(({ index }) => index);
      const newStudents = newStudentEntries.map(({ row }) => row);

      const payload = {
        class_name: className.trim(),
        program: program.trim(),
        schedule: schedule.trim(),
        room: room.trim(),
        is_assignment_based: isAssignmentBased,
        is_log_based: isLogBased,
        teacher_ids: resolvedTeacherIds,
        existing_student_ids: existingStudentIds,
        first_names: newStudents.map((s) => s.first_name.trim()),
        last_names: newStudents.map((s) => s.last_name.trim()),
        emails: newStudents.map((s) => s.email.trim()),
      };

      const response = await api.post('/create_class_accounts/', payload);
      setResult(response.data?.created || []);
    } catch (err) {
      console.error(err?.response?.data || err);
      const fieldErrors = err?.response?.data?.errors;
      const firstError = (value) =>
        Array.isArray(value) ? value[0] : value;
      if (fieldErrors && creatingTeacherIndex != null) {
        setErrors((prev) => {
          const teacherErrors = [...(prev.teachers ?? [])];
          teacherErrors[creatingTeacherIndex] = {
            ...(teacherErrors[creatingTeacherIndex] ?? {}),
            ...(fieldErrors.email
              ? { email: firstError(fieldErrors.email) }
              : {}),
            ...(fieldErrors.username
              ? { username: firstError(fieldErrors.username) }
              : {}),
          };
          return { ...prev, teachers: teacherErrors };
        });
      }
      if (fieldErrors?.students) {
        setErrors((prev) => {
          const studentErrors = students.map(
            (_, index) => prev.students?.[index] ?? {}
          );
          Object.entries(fieldErrors.students).forEach(([index, rowErrors]) => {
            // The API indexes only new students; the form also contains rows
            // for students selected from the existing-account directory.
            const newStudentIndex = Number(index);
            const rowIndex = newStudentRowIndexes[newStudentIndex];
            if (!Number.isInteger(rowIndex)) return;
            const normalizedRowErrors = Object.fromEntries(
              Object.entries(rowErrors).map(([field, value]) => [
                field,
                firstError(value),
              ])
            );
            studentErrors[rowIndex] = {
              ...studentErrors[rowIndex],
              ...normalizedRowErrors,
            };
          });
          return { ...prev, students: studentErrors };
        });
      }
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        (fieldErrors ? 'Please check for duplicate username or email collisions.' : 'Could not create the class and accounts.');
      Alert.alert('Something went wrong', message);
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={styles.backButton} hitSlop={12}>
            <Ionicons name="arrow-back" size={26} color={BRONZE_COLORS.bronzeAccent} />
          </Pressable>
          <Text style={styles.headerTitle}>Accounts Created</Text>
          <View style={{ width: 26 }} />
        </View>

        <ScrollView contentContainerStyle={styles.scrollCanvas}>
          <View style={styles.successBanner}>
            <MaterialCommunityIcons name="check-circle" size={40} color={BRONZE_COLORS.success} />
            <Text style={styles.successTitle}>Class &amp; accounts created</Text>
            <Text style={styles.successSubtitle}>
              {result.length} new student {result.length === 1 ? 'account' : 'accounts'} created for {className}.
            </Text>
          </View>

          <View style={styles.resultCard}>
            <Text style={styles.resultCardTitle}>Login credentials</Text>
            <Text style={styles.resultCardHint}>
              Share these with each new student. Default password: studentpass
            </Text>

            {result.map((r, i) => (
              <View key={r.student_id ?? i} style={styles.resultRow}>
                <View style={styles.resultRowIcon}>
                  <Ionicons name="person" size={18} color={BRONZE_COLORS.bronzeDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultUsername}>{r.username}</Text>
                  <Text style={styles.resultMeta}>Student ID: {r.student_id}</Text>
                </View>
              </View>
            ))}
          </View>

          <Pressable style={styles.primaryButton} onPress={() => navigation.goBack()}>
            <Text style={styles.primaryButtonText}>Done</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backButton} hitSlop={12}>
          <Ionicons name="arrow-back" size={26} color={BRONZE_COLORS.bronzeAccent} />
        </Pressable>
        <Text style={styles.headerTitle}>Create Class &amp; Accounts</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollCanvas} keyboardShouldPersistTaps="handled">
        {/* ─────────────────────────── 1. Class Details ─────────────────────────── */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleIndicator} />
          <Text style={styles.sectionTitleText}>Class Details</Text>
        </View>

        <View style={styles.card}>
          <Field
            label="Class Name"
            value={className}
            onChangeText={setClassName}
            placeholder="e.g. Quran Memorization A"
            error={errors.className}
          />
          {checkingClassName && (
            <View style={styles.lookupRow}>
              <ActivityIndicator size="small" color={BRONZE_COLORS.bronzeBright} />
              <Text style={styles.hintText}>Checking class name…</Text>
            </View>
          )}
          {duplicateClass && role == 1 && (
            console.log("Admin found duplicate"),
            <Pressable
              style={styles.duplicateBanner}
              onPress={() => navigation.navigate('EditClass', { course: duplicateClass })}
            >
              <Ionicons name="alert-circle" size={20} color={BRONZE_COLORS.badgeText} />
              <Text style={styles.duplicateBannerText}>
                This class already exists! Click here to edit it!
              </Text>
              <Ionicons name="chevron-forward" size={18} color={BRONZE_COLORS.badgeText} />
            </Pressable>
          )}
          {duplicateClass && role != 1 && (
            <Pressable
              style={styles.duplicateBanner}
              onPress={() => navigation.navigate('CreateClassAccounts', { course: duplicateClass })}
            >
              <Ionicons name="alert-circle" size={20} color={BRONZE_COLORS.badgeText} />
              <Text style={styles.duplicateBannerText}>
                This class already exists
              </Text>
              <Ionicons name="chevron-forward" size={18} color={BRONZE_COLORS.badgeText} />
            </Pressable>
          )}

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
        </View>

        {/* ─────────────────────────── 2. Class Config ─────────────────────────── */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleIndicator} />
          <Text style={styles.sectionTitleText}>Class Config</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.presetIntro}>
            Start from a preset, or choose Custom to see every setting.
          </Text>

          {CLASS_PRESETS.map((preset) => (
            <PresetCard
              key={preset.id}
              active={presetMode === preset.id}
              icon={preset.icon}
              title={preset.title}
              description={preset.description}
              tags={preset.tags}
              onPress={() => applyPreset(preset.id)}
            />
          ))}

          <PresetCard
            active={presetMode === CUSTOM_PRESET.id}
            icon={CUSTOM_PRESET.icon}
            title={CUSTOM_PRESET.title}
            description={CUSTOM_PRESET.description}
            tags={CUSTOM_PRESET.tags}
            onPress={() => applyPreset(CUSTOM_PRESET.id)}
          />

          {presetMode === 'custom' && (
            <View style={styles.customPanel}>
              <Text style={styles.customPanelTitle}>All Settings</Text>
              <Text style={styles.customPanelHint}>
                Turn on everything this class should use.
              </Text>

              <View style={styles.switchRow}>
                <View style={styles.switchLabelWrap}>
                  <Text style={styles.switchLabel}>Assignment Based</Text>
                  <Text style={styles.switchHint}>Show and manage assignments.</Text>
                </View>
                <Switch
                  value={isAssignmentBased}
                  onValueChange={value => {
                    setIsAssignmentBased(value);
                    setErrors(prev => ({ ...prev, mode: undefined }));
                  }}
                  trackColor={{ false: BRONZE_COLORS.borderLight, true: BRONZE_COLORS.bronzeBright }}
                  thumbColor={BRONZE_COLORS.surfaceWhite}
                />
              </View>
              <View style={styles.switchRow}>
                <View style={styles.switchLabelWrap}>
                  <Text style={styles.switchLabel}>Log Based</Text>
                  <Text style={styles.switchHint}>Show and manage daily logs.</Text>
                </View>
                <Switch
                  value={isLogBased}
                  onValueChange={value => {
                    setIsLogBased(value);
                    setErrors(prev => ({ ...prev, mode: undefined }));
                  }}
                  trackColor={{ false: BRONZE_COLORS.borderLight, true: BRONZE_COLORS.bronzeBright }}
                  thumbColor={BRONZE_COLORS.surfaceWhite}
                />
              </View>
              {errors.mode ? <Text style={styles.fieldErrorText}>{errors.mode}</Text> : null}
            </View>
          )}
        </View>

        {/* ───────────────────────────── 3. Teachers ───────────────────────────── */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleIndicator} />
          <Text style={styles.sectionTitleText}>Teachers</Text>
        </View>

        {teachers.map((teacher, index) => {
          const rowErr = teacherErrorsList[index] || {};
          const matches = filterUsers(allTeachers, teacher.search);
          const fullName = `${teacher.first_name.trim()} ${teacher.last_name.trim()}`.trim();

          return (
            <View key={`teacher-${index}`} style={styles.personCard}>
              <View style={styles.personCardHeader}>
                <Text style={styles.personCardHeading}>Teacher {index + 1}</Text>
                {teachers.length > 1 && (
                  <Pressable onPress={() => removeTeacherRow(index)} hitSlop={10}>
                    <Ionicons name="trash-outline" size={20} color={BRONZE_COLORS.danger} />
                  </Pressable>
                )}
              </View>

              <ModeToggle
                mode={teacher.mode}
                existingLabel="Existing Teacher"
                newLabel="New Teacher"
                onChange={(mode) =>
                  updateTeacherRow(index, {
                    mode,
                    existing: null,
                    dropdownOpen: false,
                    existingMatch: null,
                  })
                }
              />

              {teacher.mode === 'existing' ? (
                <SearchableUserPicker
                  placeholder="Type to filter teachers..."
                  valueText={teacher.existing ? userDisplayName(teacher.existing) : teacher.search}
                  open={teacher.dropdownOpen}
                  loading={directoryLoading}
                  items={matches}
                  error={rowErr.existing}
                  onToggleOpen={() => updateTeacherRow(index, { dropdownOpen: !teacher.dropdownOpen })}
                  onChangeSearch={(text) =>
                    updateTeacherRow(index, { search: text, existing: null, dropdownOpen: true })
                  }
                  onSelect={(user) =>
                    updateTeacherRow(index, {
                      existing: user,
                      search: userDisplayName(user),
                      dropdownOpen: false,
                    })
                  }
                />
              ) : (
                <>
                  <View style={styles.row2}>
                    <View style={styles.row2Item}>
                      <Field
                        label="First Name"
                        value={teacher.first_name}
                        onChangeText={(t) => {
                          updateTeacherRow(index, { first_name: t });
                          runDuplicateLookup('teacher', index, 'Teacher', t, teacher.last_name);
                        }}
                        placeholder="First name"
                        error={rowErr.first_name}
                      />
                    </View>
                    <View style={styles.row2Item}>
                      <Field
                        label="Last Name"
                        value={teacher.last_name}
                        onChangeText={(t) => {
                          updateTeacherRow(index, { last_name: t });
                          runDuplicateLookup('teacher', index, 'Teacher', teacher.first_name, t);
                        }}
                        placeholder="Last name"
                        error={rowErr.last_name}
                      />
                    </View>
                  </View>

                  {teacher.existingMatch && (
                    <View style={styles.updateBanner}>
                      <Ionicons name="information-circle" size={18} color={BRONZE_COLORS.badgeText} />
                      <Text style={styles.updateBannerText}>
                        {fullName} already exists! Filling this out will update their email, password, etc. Try to use the existing account instead!
                      </Text>
                    </View>
                  )}

                  <Field
                    label="Username"
                    value={teacher.username}
                    onChangeText={(t) => updateTeacherRow(index, { username: t })}
                    placeholder="Username"
                    autoCapitalize="none"
                    error={rowErr.username}
                  />
                  <Field
                    label="Email"
                    value={teacher.email}
                    onChangeText={(t) => updateTeacherRow(index, { email: t })}
                    placeholder="teacher@al-hidaya.org"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    error={rowErr.email}
                  />
                  <Field
                    label="Password"
                    value={teacher.password}
                    onChangeText={(t) => updateTeacherRow(index, { password: t })}
                    placeholder="Create a strong password"
                    secureTextEntry
                    autoCapitalize="none"
                    error={rowErr.password}
                  />
                  {teacher.password ? <PasswordStrength password={teacher.password} /> : null}
                  <Field
                    label="Confirm Password"
                    value={teacher.confirm}
                    onChangeText={(t) => updateTeacherRow(index, { confirm: t })}
                    placeholder="Re-enter password"
                    secureTextEntry
                    autoCapitalize="none"
                    error={rowErr.confirm}
                  />
                </>
              )}
            </View>
          );
        })}

        <Pressable style={styles.addRowButton} onPress={addTeacherRow}>
          <Ionicons name="add-circle-outline" size={20} color={BRONZE_COLORS.bronzeBright} />
          <Text style={styles.addRowButtonText}>Add Teacher</Text>
        </Pressable>

        {/* ───────────────────────────── 4. Students ───────────────────────────── */}
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleIndicator} />
          <Text style={styles.sectionTitleText}>Students</Text>
        </View>

        {students.map((student, index) => {
          const rowErr = studentErrorsList[index] || {};
          const matches = filterUsers(allStudents, student.search);
          const fullName = `${student.first_name.trim()} ${student.last_name.trim()}`.trim();

          return (
            <View key={`student-${index}`} style={styles.personCard}>
              <View style={styles.personCardHeader}>
                <Text style={styles.personCardHeading}>Student {index + 1}</Text>
                {students.length > 1 && (
                  <Pressable onPress={() => removeStudentRow(index)} hitSlop={10}>
                    <Ionicons name="trash-outline" size={20} color={BRONZE_COLORS.danger} />
                  </Pressable>
                )}
              </View>

              <ModeToggle
                mode={student.mode}
                existingLabel="Existing Student"
                newLabel="New Student"
                onChange={(mode) =>
                  updateStudentRow(index, {
                    mode,
                    existing: null,
                    dropdownOpen: false,
                    existingMatch: null,
                  })
                }
              />

              {student.mode === 'existing' ? (
                <SearchableUserPicker
                  placeholder="Type to filter students..."
                  valueText={student.existing ? userDisplayName(student.existing) : student.search}
                  open={student.dropdownOpen}
                  loading={directoryLoading}
                  items={matches}
                  error={rowErr.existing}
                  onToggleOpen={() => updateStudentRow(index, { dropdownOpen: !student.dropdownOpen })}
                  onChangeSearch={(text) =>
                    updateStudentRow(index, { search: text, existing: null, dropdownOpen: true })
                  }
                  onSelect={(user) =>
                    updateStudentRow(index, {
                      existing: user,
                      search: userDisplayName(user),
                      dropdownOpen: false,
                    })
                  }
                />
              ) : (
                <>
                  <View style={styles.row2}>
                    <View style={styles.row2Item}>
                      <Field
                        label="First Name"
                        value={student.first_name}
                        onChangeText={(t) => {
                          updateStudentRow(index, { first_name: t });
                          runDuplicateLookup('student', index, 'Student', t, student.last_name);
                        }}
                        placeholder="First name"
                        error={rowErr.first_name}
                      />
                    </View>
                    <View style={styles.row2Item}>
                      <Field
                        label="Last Name"
                        value={student.last_name}
                        onChangeText={(t) => {
                          updateStudentRow(index, { last_name: t });
                          runDuplicateLookup('student', index, 'Student', student.first_name, t);
                        }}
                        placeholder="Last name"
                        error={rowErr.last_name}
                      />
                    </View>
                  </View>

                  {student.existingMatch && (
                    <View style={styles.updateBanner}>
                      <Ionicons name="information-circle" size={18} color={BRONZE_COLORS.badgeText} />
                      <Text style={styles.updateBannerText}>
                        {fullName} already exists! Updating what classes they are assigned to.
                      </Text>
                    </View>
                  )}

                  <Field
                    label="Email (optional)"
                    value={student.email}
                    onChangeText={(t) => updateStudentRow(index, { email: t })}
                    placeholder="student@al-hidaya.org"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    error={rowErr.email}
                  />
                </>
              )}
            </View>
          );
        })}

        <Pressable style={styles.addRowButton} onPress={addStudentRow}>
          <Ionicons name="add-circle-outline" size={20} color={BRONZE_COLORS.bronzeBright} />
          <Text style={styles.addRowButtonText}>Add Student</Text>
        </Pressable>

        <Pressable
          style={[
            styles.primaryButton,
            (submitting || Boolean(duplicateClass)) && styles.primaryButtonDisabled,
          ]}
          onPress={handleSubmit}
          disabled={submitting || Boolean(duplicateClass)}
        >
          {submitting ? (
            <ActivityIndicator color={BRONZE_COLORS.surfaceWhite} />
          ) : (
            <Text style={styles.primaryButtonText}>Create Class &amp; Accounts</Text>
          )}
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function ModeToggle({ mode, existingLabel, newLabel, onChange }) {
  return (
    <View style={styles.modeRow}>
      <Pressable
        style={[styles.modeChip, mode === 'existing' && styles.modeChipActive]}
        onPress={() => onChange('existing')}
      >
        <Text style={[styles.modeChipText, mode === 'existing' && styles.modeChipTextActive]}>
          {existingLabel}
        </Text>
      </Pressable>
      <Pressable
        style={[styles.modeChip, mode === 'new' && styles.modeChipActive]}
        onPress={() => onChange('new')}
      >
        <Text style={[styles.modeChipText, mode === 'new' && styles.modeChipTextActive]}>
          {newLabel}
        </Text>
      </Pressable>
    </View>
  );
}

function PresetCard({ active, icon, title, description, tags, onPress }) {
  return (
    <Pressable
      style={[styles.presetCard, active && styles.presetCardActive]}
      onPress={onPress}
    >
      <View style={[styles.presetIconWrap, active && styles.presetIconWrapActive]}>
        <Ionicons
          name={icon}
          size={20}
          color={active ? BRONZE_COLORS.surfaceWhite : BRONZE_COLORS.bronzeBright}
        />
      </View>

      <View style={{ flex: 1 }}>
        <View style={styles.presetTitleRow}>
          <Text style={[styles.presetTitle, active && styles.presetTitleActive]}>{title}</Text>
          {active && (
            <Ionicons name="checkmark-circle" size={18} color={BRONZE_COLORS.success} />
          )}
        </View>
        <Text style={styles.presetDescription}>{description}</Text>
        {tags && tags.length > 0 && (
          <View style={styles.presetTagsRow}>
            {tags.map((tag) => (
              <View key={tag} style={styles.presetTag}>
                <Text style={styles.presetTagText}>{tag}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </Pressable>
  );
}

function SearchableUserPicker({
  placeholder,
  valueText,
  open,
  loading,
  items,
  error,
  onToggleOpen,
  onChangeSearch,
  onSelect,
}) {
  return (
    <View style={styles.fieldGroup}>
      <View style={[styles.searchInputWrap, error && styles.fieldInputError]}>
        <Ionicons name="search" size={18} color={BRONZE_COLORS.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={valueText}
          onChangeText={onChangeSearch}
          placeholder={placeholder}
          placeholderTextColor="#9CA3AF"
        />
        <Pressable onPress={onToggleOpen} hitSlop={8}>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={BRONZE_COLORS.textMuted} />
        </Pressable>
      </View>

      {open && (
        <View style={styles.dropdownBox}>
          {loading ? (
            <ActivityIndicator color={BRONZE_COLORS.bronzeBright} style={{ padding: 12 }} />
          ) : items.length === 0 ? (
            <Text style={styles.dropdownEmpty}>No matching users.</Text>
          ) : (
            items.slice(0, 8).map((u) => (
              <Pressable key={u.id} style={styles.dropdownItem} onPress={() => onSelect(u)}>
                <Text style={styles.dropdownItemTitle}>{userDisplayName(u)}</Text>
                {u.username ? <Text style={styles.dropdownItemSub}>@{u.username}</Text> : null}
              </Pressable>
            ))
          )}
        </View>
      )}

      {error ? <Text style={styles.fieldErrorText}>{error}</Text> : null}
    </View>
  );
}

function Field({ label, error, ...inputProps }) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={[styles.fieldInput, error && styles.fieldInputError]}
        placeholderTextColor="#9CA3AF"
        {...inputProps}
      />
      {error ? <Text style={styles.fieldErrorText}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BRONZE_COLORS.bgCanvas },

  header: {
    height: 64,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    borderBottomWidth: 4,
    borderBottomColor: BRONZE_COLORS.bronzeAccent,
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: BRONZE_COLORS.textDark },

  scrollCanvas: {
    padding: 24,
    maxWidth: 800,
    width: '100%',
    alignSelf: 'center',
    paddingBottom: 48,
  },

  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16, marginTop: 8 },
  sectionTitleIndicator: { width: 6, height: 22, backgroundColor: BRONZE_COLORS.bronzeBright, borderRadius: 3 },
  sectionTitleText: { fontSize: 18, fontWeight: '700', color: BRONZE_COLORS.textDark },

  card: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    padding: 20,
    marginBottom: 24,
  },

  personCard: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    padding: 20,
    marginBottom: 14,
  },
  personCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  personCardHeading: { fontSize: 15, fontWeight: '700', color: BRONZE_COLORS.bronzeAccent },

  modeRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  modeChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.bronzeBright,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
  },
  modeChipActive: { backgroundColor: BRONZE_COLORS.bronzeBright },
  modeChipText: { fontSize: 13, fontWeight: '700', color: BRONZE_COLORS.bronzeBright },
  modeChipTextActive: { color: BRONZE_COLORS.surfaceWhite },

  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: BRONZE_COLORS.bgCanvas,
  },
  searchInput: { flex: 1, paddingVertical: 12, fontSize: 15, color: BRONZE_COLORS.textDark },

  dropdownBox: {
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    borderRadius: 10,
    marginTop: 6,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    overflow: 'hidden',
  },
  dropdownItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: BRONZE_COLORS.borderLight,
  },
  dropdownItemTitle: { fontSize: 14, fontWeight: '600', color: BRONZE_COLORS.textDark },
  dropdownItemSub: { fontSize: 12, color: BRONZE_COLORS.textMuted },
  dropdownEmpty: { padding: 12, fontSize: 13, color: BRONZE_COLORS.textMuted },

  lookupRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  duplicateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEE2E2',
    borderColor: BRONZE_COLORS.danger,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  duplicateBannerText: { flex: 1, color: BRONZE_COLORS.danger, fontSize: 13, fontWeight: '700' },

  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: BRONZE_COLORS.badgeBg,
    borderColor: BRONZE_COLORS.bronzeBright,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  updateBannerText: { flex: 1, color: BRONZE_COLORS.badgeText, fontSize: 13, fontWeight: '600' },

  row2: { flexDirection: 'row', gap: 16 },
  row2Item: { flex: 1 },

  presetIntro: { fontSize: 13, color: BRONZE_COLORS.textMuted, marginBottom: 14 },

  presetCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: 1.5,
    borderColor: BRONZE_COLORS.borderLight,
    borderRadius: 12,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    padding: 14,
    marginBottom: 10,
  },
  presetCardActive: {
    borderColor: BRONZE_COLORS.bronzeBright,
    backgroundColor: BRONZE_COLORS.badgeBg,
  },
  presetIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: BRONZE_COLORS.badgeBg,
  },
  presetIconWrapActive: { backgroundColor: BRONZE_COLORS.bronzeBright },
  presetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  presetTitle: { fontSize: 15, fontWeight: '700', color: BRONZE_COLORS.textDark },
  presetTitleActive: { color: BRONZE_COLORS.bronzeDeep },
  presetDescription: { fontSize: 13, color: BRONZE_COLORS.textMuted, marginTop: 2 },
  presetTagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  presetTag: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  presetTagText: { fontSize: 11, fontWeight: '700', color: BRONZE_COLORS.bronzeAccent },

  customPanel: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: BRONZE_COLORS.bronzeBright,
    borderRadius: 12,
    backgroundColor: BRONZE_COLORS.bgCanvas,
    padding: 14,
  },
  customPanelTitle: { fontSize: 14, fontWeight: '700', color: BRONZE_COLORS.bronzeDeep },
  customPanelHint: { fontSize: 12, color: BRONZE_COLORS.textMuted, marginBottom: 6 },

  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
  },
  switchLabelWrap: { flex: 1 },
  switchLabel: { fontSize: 14, fontWeight: '700', color: BRONZE_COLORS.textDark },
  switchHint: { fontSize: 12, color: BRONZE_COLORS.textMuted, marginTop: 2 },

  fieldGroup: { marginBottom: 14 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: BRONZE_COLORS.textMuted, marginBottom: 6 },
  fieldInput: {
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: BRONZE_COLORS.textDark,
    backgroundColor: BRONZE_COLORS.bgCanvas,
  },
  fieldInputError: { borderColor: BRONZE_COLORS.danger },
  fieldErrorText: { color: BRONZE_COLORS.danger, fontSize: 12, marginTop: 4 },
  hintText: { fontSize: 12, color: BRONZE_COLORS.textMuted },

  addRowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: BRONZE_COLORS.bronzeBright,
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingVertical: 14,
    marginBottom: 24,
  },
  addRowButtonText: { color: BRONZE_COLORS.bronzeBright, fontWeight: '700', fontSize: 15 },

  primaryButton: {
    backgroundColor: BRONZE_COLORS.bronzeBright,
    borderRadius: 10,
    paddingVertical: 16,
    alignItems: 'center',
  },
  primaryButtonDisabled: { opacity: 0.6 },
  primaryButtonText: { color: BRONZE_COLORS.surfaceWhite, fontWeight: '700', fontSize: 16 },

  successBanner: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    padding: 28,
    alignItems: 'center',
    marginBottom: 24,
    gap: 8,
  },
  successTitle: { fontSize: 20, fontWeight: '800', color: BRONZE_COLORS.textDark, marginTop: 4 },
  successSubtitle: { fontSize: 14, color: BRONZE_COLORS.textMuted, textAlign: 'center' },

  resultCard: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    padding: 20,
    marginBottom: 28,
  },
  resultCardTitle: { fontSize: 16, fontWeight: '700', color: BRONZE_COLORS.textDark, marginBottom: 4 },
  resultCardHint: { fontSize: 13, color: BRONZE_COLORS.textMuted, marginBottom: 16 },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: BRONZE_COLORS.borderLight,
  },
  resultRowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: BRONZE_COLORS.badgeBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultUsername: { fontSize: 15, fontWeight: '700', color: BRONZE_COLORS.textDark },
  resultMeta: { fontSize: 13, color: BRONZE_COLORS.textMuted, marginTop: 2 },
});