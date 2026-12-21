// screens/BulkClassLoaderScreen.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Admin: Bulk Class Loader (CSV Preview & Editable Staging)
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  Pressable,
  ScrollView,
  Animated,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../api.js';
import AdminSidebar from '../components/AdminSidebar';
import useAdminLayout, { DRAWER_WIDTH } from '../components/useAdminLayout';
import { notify } from '../components/crossPlatformAlerts';
import { brand, brandImages } from '../constants/brand';
import { colors, spacing, radii, fonts } from '../constants/theme.js';

const REQUIRED_HEADERS = [
  'class_name',
  'program',
  'schedule',
  'room',
  'role',
  'first_name',
  'last_name',
];

const SAMPLE_CSV = [
  'class_name,program,schedule,room,role,first_name,last_name,username,email',
  'Quran Memorization A,Weekend Hifz,Sat 10am-12pm,Room 204,Teacher,Ustadh,Bilal,,',
  'Quran Memorization A,Weekend Hifz,Sat 10am-12pm,Room 204,Student,Amina,Hassan,,',
  'Arabic Foundations,Weekday Evening,Tue 5pm-6pm,Room 101,Student,Omar,Ali,,',
].join('\n');

function generateRandomPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
      if (ch === '\r') i += 1;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function normalizeName(first, last) {
  return `${(first || '').trim().toLowerCase()}::${(last || '').trim().toLowerCase()}`;
}

function buildStagedClasses(csvText, existingClasses, existingUsers) {
  const parsed = parseCsvRows(csvText);
  if (parsed.length < 2) {
    return {
      error: 'CSV must include a header row and at least one data row.',
      classes: [],
    };
  }

  const headers = parsed[0].map((h) => h.trim().toLowerCase());
  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missingHeaders.length > 0) {
    return {
      error: `Missing required CSV column(s): ${missingHeaders.join(', ')}.`,
      classes: [],
    };
  }

  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
  const rowErrors = [];
  const classMap = new Map();

  const existingClassByName = new Map();
  for (const c of existingClasses) {
    const key = (c.class_name ?? c.title ?? c.name ?? '').trim().toLowerCase();
    if (key) existingClassByName.set(key, c);
  }

  const teachersByName = new Map();
  const studentsByName = new Map();
  for (const u of existingUsers) {
    const key = normalizeName(u.first_name, u.last_name);
    if (u.role === 0 || u.role === 'Teacher') teachersByName.set(key, u);
    if (u.role === 2 || u.role === 'Student') studentsByName.set(key, u);
  }

  parsed.slice(1).forEach((cols, zeroIdx) => {
    const lineNum = zeroIdx + 2;
    const className = (cols[idx.class_name] || '').trim();
    const program = (cols[idx.program] || '').trim();
    const schedule = (cols[idx.schedule] || '').trim();
    const room = (cols[idx.room] || '').trim();
    const roleRaw = (cols[idx.role] || '').trim();
    const firstName = (cols[idx.first_name] || '').trim();
    const lastName = (cols[idx.last_name] || '').trim();
    const rawUsername = idx.username !== undefined ? (cols[idx.username] || '').trim() : '';
    const rawEmail = idx.email !== undefined ? (cols[idx.email] || '').trim() : '';

    const normalizedRole =
      roleRaw.toLowerCase() === 'teacher'
        ? 'Teacher'
        : roleRaw.toLowerCase() === 'student'
          ? 'Student'
          : null;

    if (!className || !program || !schedule || !room || !normalizedRole || !firstName || !lastName) {
      rowErrors.push(
        `Row ${lineNum}: requires class_name, program, schedule, room, role (Teacher/Student), first_name, and last_name.`
      );
      return;
    }

    const classKey = className.toLowerCase();
    if (!classMap.has(classKey)) {
      const matchedExistingClass = existingClassByName.get(classKey) || null;
      classMap.set(classKey, {
        uid: `cls-${classKey}-${zeroIdx}`,
        existing_class_id: matchedExistingClass?.class_id ?? matchedExistingClass?.id ?? null,
        class_name: className,
        program,
        schedule,
        room,
        teachers: [],
        students: [],
      });
    }

    const entry = classMap.get(classKey);
    const personKey = normalizeName(firstName, lastName);

    if (normalizedRole === 'Teacher') {
      const existingTeacher = teachersByName.get(personKey);
      const baseHandle = `${firstName}${lastName}`.replace(/[^A-Za-z0-9]/g, '');
      const alreadyAdded = entry.teachers.some(
        (t) => normalizeName(t.first_name, t.last_name) === personKey
      );
      if (!alreadyAdded) {
        entry.teachers.push({
          uid: `t-${classKey}-${personKey}-${zeroIdx}`,
          is_existing: Boolean(existingTeacher),
          existing_id: existingTeacher?.id ?? null,
          first_name: firstName,
          last_name: lastName,
          username: existingTeacher?.username || rawUsername || baseHandle,
          email: existingTeacher?.email || rawEmail || `${baseHandle}@gmail.com`,
          password: existingTeacher ? '' : generateRandomPassword(),
          editingCredentials: false,
        });
      }
    } else {
      const existingStudent = studentsByName.get(personKey);
      const alreadyAdded = entry.students.some(
        (s) => normalizeName(s.first_name, s.last_name) === personKey
      );
      if (!alreadyAdded) {
        entry.students.push({
          uid: `s-${classKey}-${personKey}-${zeroIdx}`,
          is_existing: Boolean(existingStudent),
          existing_id: existingStudent?.id ?? null,
          first_name: firstName,
          last_name: lastName,
        });
      }
    }
  });

  if (rowErrors.length > 0) {
    return { error: rowErrors.join('\n'), classes: [] };
  }

  return { error: null, classes: Array.from(classMap.values()) };
}

export default function BulkClassLoaderScreen({ navigation }) {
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

  const [existingClasses, setExistingClasses] = useState([]);
  const [existingUsers, setExistingUsers] = useState([]);
  const [loadingDirectory, setLoadingDirectory] = useState(true);

  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [csvError, setCsvError] = useState(null);
  const [stagedClasses, setStagedClasses] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoadingDirectory(true);
    try {
      const [clsRes, usrRes] = await Promise.allSettled([
        api.get('/admin/classes/'),
        api.get('/admin/users/'),
      ]);
      if (clsRes.status === 'fulfilled') {
        setExistingClasses(Array.isArray(clsRes.value.data) ? clsRes.value.data : []);
      }
      if (usrRes.status === 'fulfilled') {
        const raw = usrRes.value.data;
        setExistingUsers(Array.isArray(raw) ? raw : raw?.users ?? []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingDirectory(false);
    }
  }, []);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const applyCsvText = useCallback(
    (text, label = '') => {
      setCsvText(text);
      setFileName(label);
      const { error, classes } = buildStagedClasses(text, existingClasses, existingUsers);
      setCsvError(error);
      setStagedClasses(classes);
    },
    [existingClasses, existingUsers]
  );

  async function handlePickCsvFile() {
    try {
      const DocumentPicker = await import('expo-document-picker');
      const res = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', '*/*'],
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];

      let content = '';
      if (asset.file && typeof asset.file.text === 'function') {
        content = await asset.file.text();
      } else {
        const FileSystem = await import('expo-file-system');
        content = await FileSystem.readAsStringAsync(asset.uri);
      }
      applyCsvText(content, asset.name || 'uploaded.csv');
    } catch (err) {
      console.error(err);
      notify(
        'File picker unavailable',
        'Paste your CSV contents into the box below to preview and stage classes.'
      );
    }
  }

  function updateClassField(classUid, field, value) {
    setStagedClasses((prev) =>
      prev.map((c) => (c.uid === classUid ? { ...c, [field]: value } : c))
    );
  }

  function removeClass(classUid) {
    setStagedClasses((prev) => prev.filter((c) => c.uid !== classUid));
  }

  function updateTeacher(classUid, teacherUid, patch) {
    setStagedClasses((prev) =>
      prev.map((c) => {
        if (c.uid !== classUid) return c;
        return {
          ...c,
          teachers: c.teachers.map((t) => (t.uid === teacherUid ? { ...t, ...patch } : t)),
        };
      })
    );
  }

  function addTeacherToClass(classUid) {
    const base = 'NewTeacher';
    setStagedClasses((prev) =>
      prev.map((c) => {
        if (c.uid !== classUid) return c;
        return {
          ...c,
          teachers: [
            ...c.teachers,
            {
              uid: `t-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              is_existing: false,
              existing_id: null,
              first_name: '',
              last_name: '',
              username: base,
              email: `${base}@gmail.com`,
              password: generateRandomPassword(),
              editingCredentials: true,
            },
          ],
        };
      })
    );
  }

  function removeTeacherFromClass(classUid, teacherUid) {
    setStagedClasses((prev) =>
      prev.map((c) =>
        c.uid === classUid
          ? { ...c, teachers: c.teachers.filter((t) => t.uid !== teacherUid) }
          : c
      )
    );
  }

  function updateStudent(classUid, studentUid, patch) {
    setStagedClasses((prev) =>
      prev.map((c) => {
        if (c.uid !== classUid) return c;
        return {
          ...c,
          students: c.students.map((s) => (s.uid === studentUid ? { ...s, ...patch } : s)),
        };
      })
    );
  }

  function addStudentToClass(classUid) {
    setStagedClasses((prev) =>
      prev.map((c) => {
        if (c.uid !== classUid) return c;
        return {
          ...c,
          students: [
            ...c.students,
            {
              uid: `s-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              is_existing: false,
              existing_id: null,
              first_name: '',
              last_name: '',
            },
          ],
        };
      })
    );
  }

  function removeStudentFromClass(classUid, studentUid) {
    setStagedClasses((prev) =>
      prev.map((c) =>
        c.uid === classUid
          ? { ...c, students: c.students.filter((s) => s.uid !== studentUid) }
          : c
      )
    );
  }

  const classConflictsByUid = useMemo(() => {
    const nameCounts = new Map();
    for (const c of stagedClasses) {
      const key = (c.class_name || '').trim().toLowerCase();
      if (!key) continue;
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }

    const dbByName = new Map();
    const dbById = new Map();
    for (const c of existingClasses) {
      const id = c.class_id ?? c.id;
      if (id != null) dbById.set(String(id), c);
      const label = (c.class_name ?? c.title ?? c.name ?? '').trim().toLowerCase();
      if (label) dbByName.set(label, c);
    }

    const conflicts = {};
    for (const c of stagedClasses) {
      const key = (c.class_name || '').trim().toLowerCase();
      const dbMatch =
        (c.existing_class_id != null ? dbById.get(String(c.existing_class_id)) : null) ||
        (key ? dbByName.get(key) : null) ||
        null;
      const batchDuplicate = key ? (nameCounts.get(key) || 0) > 1 : false;

      if (dbMatch || batchDuplicate) {
        conflicts[c.uid] = { dbMatch, batchDuplicate };
      }
    }
    return conflicts;
  }, [stagedClasses, existingClasses]);

  const hasClassConflicts = Object.keys(classConflictsByUid).length > 0;

  const summary = useMemo(() => {
    let teacherCount = 0;
    let newTeacherCount = 0;
    let studentCount = 0;
    let existingStudentCount = 0;
    let newStudentCount = 0;

    for (const c of stagedClasses) {
      teacherCount += c.teachers.length;
      for (const t of c.teachers) if (!t.is_existing) newTeacherCount += 1;
      studentCount += c.students.length;
      for (const s of c.students) {
        if (s.is_existing) existingStudentCount += 1;
        else newStudentCount += 1;
      }
    }

    return {
      classes: stagedClasses.length,
      teacherCount,
      newTeacherCount,
      studentCount,
      existingStudentCount,
      newStudentCount,
    };
  }, [stagedClasses]);

  async function handleBulkCreate() {
    if (stagedClasses.length === 0) {
      notify('Nothing to create', 'Upload or parse a valid CSV first.');
      return;
    }

    if (hasClassConflicts) {
      notify(
        'Duplicate class names found',
        'Remove or rename duplicate classes before importing. Existing classes must be edited separately in Edit Class.'
      );
      return;
    }

    for (const c of stagedClasses) {
      if (!c.class_name.trim() || !c.program.trim() || !c.schedule.trim() || !c.room.trim()) {
        notify('Incomplete class info', `Check class fields for "${c.class_name || 'Untitled'}".`);
        return;
      }
      for (const t of c.teachers) {
        if (!t.first_name.trim() || !t.last_name.trim()) {
          notify('Missing teacher name', `Every teacher in "${c.class_name}" needs a first and last name.`);
          return;
        }
        if (!t.is_existing && (!t.username.trim() || !t.email.trim() || !t.password.trim())) {
          notify('Missing credentials', `New teacher ${t.first_name} ${t.last_name} needs username, email, and password.`);
          return;
        }
      }
      for (const s of c.students) {
        if (!s.first_name.trim() || !s.last_name.trim()) {
          notify('Missing student name', `Every student in "${c.class_name}" needs a first and last name.`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        classes: stagedClasses.map((c) => ({
          existing_class_id: c.existing_class_id,
          class_name: c.class_name.trim(),
          program: c.program.trim(),
          schedule: c.schedule.trim(),
          room: c.room.trim(),
          teachers: c.teachers.map((t) => ({
            is_existing: t.is_existing,
            existing_id: t.existing_id,
            first_name: t.first_name.trim(),
            last_name: t.last_name.trim(),
            username: t.username.trim(),
            email: t.email.trim(),
            password: t.password,
          })),
          students: c.students.map((s) => ({
            is_existing: s.is_existing,
            existing_id: s.existing_id,
            first_name: s.first_name.trim(),
            last_name: s.last_name.trim(),
          })),
        })),
      };

      await api.post('/admin/classes/bulk-import/', payload);
      notify(
        'Bulk import complete',
        `${stagedClasses.length} class${stagedClasses.length === 1 ? '' : 'es'} created and synced.`,
        () => navigation.goBack()
      );
    } catch (err) {
      console.error(err?.response?.data || err);
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not create the classes. Check for duplicate usernames/emails.';
      notify('Import failed', msg);
    } finally {
      setSubmitting(false);
    }
  }

  function handleNavigateClass(course) {
    navigation.navigate('CourseView', { course });
    setMenuOpen(false);
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.hubHeader}>
        <View style={styles.headerLeft}>
          {isWide ? (
            <Pressable onPress={() => setSidebarVisible(!sidebarVisible)} style={styles.menuIconButton} hitSlop={12}>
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
        {isWide && sidebarVisible && (
          <View style={styles.desktopNavWrapper}>
            <AdminSidebar
              activeId="users"
              courses={courses}
              onNavigate={handleNavigateClass}
              onSignOut={handleSignOut}
              onClose={() => setSidebarVisible(false)}
            />
          </View>
        )}

        <ScrollView contentContainerStyle={styles.scrollCanvas} keyboardShouldPersistTaps="handled">
          <View style={styles.sectionHeaderRow}>
            <Pressable onPress={() => navigation.goBack()} hitSlop={8}>
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.sectionTitleIndicator} />
            <Text style={styles.sectionTitleText}>Bulk Class Loader (CSV)</Text>
          </View>

          <View style={styles.contentMaxWidth}>
            {/* Upload / Format card */}
            <View style={styles.card}>
              <View style={styles.uploadRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Upload CSV File</Text>
                  <Text style={styles.hintText}>
                    Required columns: class_name, program, schedule, room, role, first_name, last_name (optional: username, email)
                  </Text>
                </View>
                <Pressable style={styles.secondaryButton} onPress={handlePickCsvFile}>
                  <Ionicons name="cloud-upload-outline" size={18} color={colors.primary} />
                  <Text style={styles.secondaryButtonText}>Choose CSV</Text>
                </Pressable>
              </View>

              {fileName ? <Text style={styles.fileBadge}>Loaded: {fileName}</Text> : null}

              <Text style={[styles.fieldLabel, { marginTop: spacing.md }]}>
                Or paste CSV directly
              </Text>
              <TextInput
                style={styles.csvTextarea}
                value={csvText}
                onChangeText={(t) => applyCsvText(t, fileName || 'pasted.csv')}
                placeholder={SAMPLE_CSV}
                placeholderTextColor={colors.placeholder}
                multiline
                numberOfLines={6}
                autoCapitalize="none"
              />

              <View style={styles.actionRow}>
                <Pressable
                  style={styles.linkButton}
                  onPress={() => applyCsvText(SAMPLE_CSV, 'sample_classes.csv')}
                >
                  <Text style={styles.linkButtonText}>Load sample CSV</Text>
                </Pressable>
                {loadingDirectory && (
                  <View style={styles.inlineLoading}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.hintText}>Syncing directory…</Text>
                  </View>
                )}
              </View>

              {csvError && (
                <View style={styles.errorBox}>
                  <Ionicons name="warning" size={20} color={colors.danger} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.errorTitle}>CSV Format Issue</Text>
                    <Text style={styles.errorBody}>{csvError}</Text>
                    <Text style={styles.formatSnippet}>{SAMPLE_CSV}</Text>
                  </View>
                </View>
              )}
            </View>

            {/* Staged preview */}
            {stagedClasses.length > 0 && (
              <>
                <View style={styles.summaryBar}>
                  <Text style={styles.summaryText}>
                    {summary.classes} classes · {summary.teacherCount} teachers ({summary.newTeacherCount} new) ·{' '}
                    {summary.studentCount} students ({summary.existingStudentCount} existing, {summary.newStudentCount} new)
                  </Text>
                </View>

                {stagedClasses.map((cls, cIdx) => {
                  const conflict = classConflictsByUid[cls.uid];

                  return (
                    <View key={cls.uid} style={styles.card}>
                      <View style={styles.classHeader}>
                        <View>
                          <Text style={styles.classIndex}>Class {cIdx + 1}</Text>
                          {cls.existing_class_id ? (
                            <Text style={styles.existingClassTag}>
                              Matches existing class #{cls.existing_class_id}
                            </Text>
                          ) : null}
                        </View>
                        <Pressable onPress={() => removeClass(cls.uid)} hitSlop={8}>
                          <Ionicons name="trash-outline" size={20} color={colors.danger} />
                        </Pressable>
                      </View>

                      {conflict && (
                        <View style={styles.conflictBanner}>
                          <Ionicons name="alert-circle" size={20} color={colors.danger} />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.conflictTitle}>
                              {conflict.dbMatch
                                ? 'This class already exists'
                                : 'Duplicate class name in CSV'}
                            </Text>
                            <Text style={styles.conflictBody}>
                              {conflict.dbMatch
                                ? 'Creation is blocked. Edit this class separately after importing the others, or remove it from this batch.'
                                : 'Two classes in this upload share the same name. Rename one or remove the duplicate before creating.'}
                            </Text>
                            {conflict.dbMatch && (
                              <Pressable
                                style={styles.editClassLinkBtn}
                                onPress={() =>
                                  navigation.navigate('EditClass', { course: conflict.dbMatch })
                                }
                              >
                                <Text style={styles.editClassLinkText}>Open in Edit Class</Text>
                                <Ionicons name="arrow-forward" size={14} color={colors.primary} />
                              </Pressable>
                            )}
                          </View>
                        </View>
                      )}

                      <View style={styles.grid2}>
                        <MiniField
                          label="Class Name"
                          value={cls.class_name}
                          onChangeText={(v) => updateClassField(cls.uid, 'class_name', v)}
                        />
                        <MiniField
                          label="Program"
                          value={cls.program}
                          onChangeText={(v) => updateClassField(cls.uid, 'program', v)}
                        />
                        <MiniField
                          label="Schedule"
                          value={cls.schedule}
                          onChangeText={(v) => updateClassField(cls.uid, 'schedule', v)}
                        />
                        <MiniField
                          label="Room"
                          value={cls.room}
                          onChangeText={(v) => updateClassField(cls.uid, 'room', v)}
                        />
                      </View>

                      {/* Teachers */}
                      <View style={styles.subSection}>
                        <View style={styles.subHeader}>
                          <Text style={styles.subTitle}>Teachers ({cls.teachers.length})</Text>
                          <Pressable onPress={() => addTeacherToClass(cls.uid)}>
                            <Text style={styles.linkButtonText}>+ Add Teacher</Text>
                          </Pressable>
                        </View>

                        {cls.teachers.map((t) => (
                          <View key={t.uid} style={styles.personBox}>
                            <View style={styles.personTop}>
                              <View style={styles.grid2Flex}>
                                <TextInput
                                  style={styles.smallInput}
                                  value={t.first_name}
                                  placeholder="First name"
                                  onChangeText={(v) => updateTeacher(cls.uid, t.uid, { first_name: v })}
                                />
                                <TextInput
                                  style={styles.smallInput}
                                  value={t.last_name}
                                  placeholder="Last name"
                                  onChangeText={(v) => updateTeacher(cls.uid, t.uid, { last_name: v })}
                                />
                              </View>
                              <View style={[styles.badge, t.is_existing ? styles.badgeExisting : styles.badgeNew]}>
                                <Text style={styles.badgeText}>{t.is_existing ? 'Existing' : 'New'}</Text>
                              </View>
                              <Pressable onPress={() => removeTeacherFromClass(cls.uid, t.uid)} hitSlop={6}>
                                <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                              </Pressable>
                            </View>

                            {!t.is_existing && (
                              <View style={styles.credsBox}>
                                <View style={styles.credsRow}>
                                  <Text style={styles.credsSummary}>
                                    User: <Text style={styles.mono}>{t.username}</Text> · Email:{' '}
                                    <Text style={styles.mono}>{t.email}</Text> · Pass:{' '}
                                    <Text style={styles.mono}>{t.password}</Text>
                                  </Text>
                                  <Pressable
                                    onPress={() =>
                                      updateTeacher(cls.uid, t.uid, {
                                        editingCredentials: !t.editingCredentials,
                                      })
                                    }
                                  >
                                    <Text style={styles.linkButtonText}>
                                      {t.editingCredentials ? 'Done' : 'Edit'}
                                    </Text>
                                  </Pressable>
                                </View>

                                {t.editingCredentials && (
                                  <View style={{ marginTop: spacing.xs, gap: spacing.xs }}>
                                    <TextInput
                                      style={styles.smallInput}
                                      value={t.username}
                                      placeholder="Username"
                                      autoCapitalize="none"
                                      onChangeText={(v) => updateTeacher(cls.uid, t.uid, { username: v })}
                                    />
                                    <TextInput
                                      style={styles.smallInput}
                                      value={t.email}
                                      placeholder="Email"
                                      keyboardType="email-address"
                                      autoCapitalize="none"
                                      onChangeText={(v) => updateTeacher(cls.uid, t.uid, { email: v })}
                                    />
                                    <View style={styles.credsRow}>
                                      <TextInput
                                        style={[styles.smallInput, { flex: 1 }]}
                                        value={t.password}
                                        placeholder="Password"
                                        autoCapitalize="none"
                                        onChangeText={(v) => updateTeacher(cls.uid, t.uid, { password: v })}
                                      />
                                      <Pressable
                                        style={styles.regenBtn}
                                        onPress={() =>
                                          updateTeacher(cls.uid, t.uid, {
                                            password: generateRandomPassword(),
                                          })
                                        }
                                      >
                                        <Text style={styles.regenText}>Regenerate</Text>
                                      </Pressable>
                                    </View>
                                  </View>
                                )}
                              </View>
                            )}
                          </View>
                        ))}
                      </View>

                      {/* Students */}
                      <View style={styles.subSection}>
                        <View style={styles.subHeader}>
                          <Text style={styles.subTitle}>Students ({cls.students.length})</Text>
                          <Pressable onPress={() => addStudentToClass(cls.uid)}>
                            <Text style={styles.linkButtonText}>+ Add Student</Text>
                          </Pressable>
                        </View>

                        {cls.students.map((s) => (
                          <View key={s.uid} style={styles.personTop}>
                            <View style={styles.grid2Flex}>
                              <TextInput
                                style={styles.smallInput}
                                value={s.first_name}
                                placeholder="First name"
                                onChangeText={(v) => updateStudent(cls.uid, s.uid, { first_name: v })}
                              />
                              <TextInput
                                style={styles.smallInput}
                                value={s.last_name}
                                placeholder="Last name"
                                onChangeText={(v) => updateStudent(cls.uid, s.uid, { last_name: v })}
                              />
                            </View>
                            <View style={[styles.badge, s.is_existing ? styles.badgeExisting : styles.badgeNew]}>
                              <Text style={styles.badgeText}>{s.is_existing ? 'Existing' : 'New'}</Text>
                            </View>
                            <Pressable onPress={() => removeStudentFromClass(cls.uid, s.uid)} hitSlop={6}>
                              <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                            </Pressable>
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                })}

                <Pressable
                  style={[
                    styles.primaryButton,
                    (submitting || hasClassConflicts) && { opacity: 0.5 },
                  ]}
                  onPress={handleBulkCreate}
                  disabled={submitting || hasClassConflicts}
                >
                  {submitting ? (
                    <ActivityIndicator color={colors.textOnPrimary} />
                  ) : hasClassConflicts ? (
                    <Text style={styles.primaryButtonText}>
                      Resolve Duplicate Classes to Continue
                    </Text>
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Create All {stagedClasses.length} Class{stagedClasses.length === 1 ? '' : 'es'}
                    </Text>
                  )}
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </View>

      {!isWide && (
        <View style={StyleSheet.absoluteFill} pointerEvents={menuOpen ? 'auto' : 'none'}>
          <Animated.View style={[styles.mobileBackdropLayer, { opacity: backdrop }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenuOpen(false)} />
          </Animated.View>
          <Animated.View style={[styles.mobileDrawerContainer, { transform: [{ translateX }] }]}>
            <AdminSidebar
              activeId="users"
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

function MiniField({ label, value, onChangeText }) {
  return (
    <View style={{ flex: 1, minWidth: '46%' }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput style={styles.smallInput} value={value} onChangeText={onChangeText} />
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
  menuIconButton: { padding: spacing.xs, marginRight: spacing.xs },
  hubLogo: { width: 46, height: 46, borderRadius: radii.sm },
  hubTitle: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  adminBadgeContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primaryLight, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radii.pill, gap: spacing.sm },
  onlineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success },
  adminBadgeText: { color: colors.text, fontSize: fonts.sizes.subtitle, fontWeight: '600' },
  logoutButton: { padding: spacing.sm, backgroundColor: colors.danger, borderRadius: radii.sm },

  scrollCanvas: { padding: 32, maxWidth: 1200, width: '100%', alignSelf: 'center', paddingBottom: 64 },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xl, maxWidth: 860, width: '100%', alignSelf: 'center' },
  sectionTitleIndicator: { width: 6, height: 24, backgroundColor: colors.accent, borderRadius: 3 },
  sectionTitleText: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text },
  contentMaxWidth: { maxWidth: 860, width: '100%', alignSelf: 'center' },

  card: { backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.lg + 4, marginBottom: spacing.lg },
  cardTitle: { fontSize: fonts.sizes.subtitle, fontWeight: '700', color: colors.text },
  uploadRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap' },
  fileBadge: { marginTop: spacing.sm, fontSize: fonts.sizes.caption, fontWeight: '700', color: colors.primary },

  secondaryButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.primaryLight },
  secondaryButtonText: { color: colors.primary, fontWeight: '700', fontSize: fonts.sizes.body },

  fieldLabel: { fontSize: fonts.sizes.caption, fontWeight: '600', color: colors.textMuted, marginBottom: 4 },
  hintText: { fontSize: fonts.sizes.caption, color: colors.textMuted, marginTop: 4 },
  csvTextarea: { borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.md, padding: spacing.md, minHeight: 130, fontFamily: 'monospace', fontSize: 13, color: colors.text, backgroundColor: colors.background, textAlignVertical: 'top' },
  actionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  inlineLoading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  linkButtonText: { color: colors.primary, fontWeight: '700', fontSize: fonts.sizes.body },

  errorBox: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: radii.md, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: colors.danger },
  errorTitle: { color: colors.danger, fontWeight: '700', fontSize: fonts.sizes.body },
  errorBody: { color: colors.danger, fontSize: fonts.sizes.caption, marginTop: 2 },
  formatSnippet: { marginTop: spacing.sm, fontFamily: 'monospace', fontSize: 11, color: colors.text, backgroundColor: colors.surface, padding: spacing.sm, borderRadius: radii.sm },

  summaryBar: { backgroundColor: colors.primaryLight, borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.md },
  summaryText: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.body },

  classHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  classIndex: { fontSize: fonts.sizes.subtitle, fontWeight: '800', color: colors.text },
  existingClassTag: { fontSize: fonts.sizes.caption, color: '#B45309', fontWeight: '600', marginTop: 2 },

  conflictBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: colors.danger,
    marginBottom: spacing.md,
  },
  conflictTitle: { fontSize: fonts.sizes.body, fontWeight: '800', color: colors.danger },
  conflictBody: { fontSize: fonts.sizes.caption, color: colors.text, marginTop: 2 },
  editClassLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: spacing.xs + 2,
    alignSelf: 'flex-start',
  },
  editClassLinkText: { fontSize: fonts.sizes.caption, fontWeight: '700', color: colors.primary },

  grid2: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  grid2Flex: { flexDirection: 'row', gap: spacing.sm, flex: 1 },

  subSection: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  subHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  subTitle: { fontSize: fonts.sizes.body, fontWeight: '700', color: colors.text },

  personBox: { marginBottom: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  personTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  smallInput: { flex: 1, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.sm, paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.sm, fontSize: fonts.sizes.body, color: colors.text, backgroundColor: colors.surface },

  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill },
  badgeExisting: { backgroundColor: '#DCFCE7' },
  badgeNew: { backgroundColor: '#FEF3C7' },
  badgeText: { fontSize: 11, fontWeight: '700', color: colors.text },

  credsBox: { marginTop: 4, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  credsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  credsSummary: { flex: 1, fontSize: 12, color: colors.textMuted },
  mono: { fontFamily: 'monospace', color: colors.text },
  regenBtn: { paddingHorizontal: spacing.sm, paddingVertical: 8, borderRadius: radii.sm, backgroundColor: colors.primaryLight },
  regenText: { fontSize: 12, fontWeight: '700', color: colors.primary },

  primaryButton: { backgroundColor: colors.primary, borderRadius: radii.md, paddingVertical: spacing.lg, alignItems: 'center', marginTop: spacing.xs },
  primaryButtonText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.subtitle },

  mobileBackdropLayer: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(43, 33, 23, 0.4)' },
  mobileDrawerContainer: { position: 'absolute', top: 62, bottom: 0, left: 0, width: DRAWER_WIDTH, backgroundColor: colors.surface },
});