// screens/AddUser.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Admin: Add / Update User
//
// Roles:
//   - Teacher / Admin → first/last name, username, email, password + strength
//   - Parent → first/last name, username, email, password + strength,
//     multi-select children (0 or more), and 3 report email checkboxes
//   - Student → first/last name, optional class assignment (auto credentials)
//
// Duplicate matching is keyed on (first_name, last_name, role) case-insensitively.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  Pressable,
  ScrollView,
  Modal,
  FlatList,
  Animated,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../api.js';
import AdminSidebar from '../components/AdminSidebar';
import PasswordStrength from '../components/PasswordStrength';
import { isValidEmail, validatePassword } from '../constants/validation';
import { brand, brandImages } from '../constants/brand';
import { colors, spacing, radii, fonts } from '../constants/theme.js';
import useAdminLayout, { DRAWER_WIDTH } from '../components/useAdminLayout';
import { notify } from '../components/crossPlatformAlerts';

const ROLES = [
  { key: 'Teacher', label: 'Teacher', icon: 'school-outline' },
  { key: 'Admin', label: 'Admin', icon: 'shield-checkmark-outline' },
  { key: 'Parent', label: 'Parent', icon: 'people-outline' },
  { key: 'Student', label: 'Student', icon: 'book-outline' },
];

function isStudentUser(user) {
  return user?.role === 2 || user?.role === 'Student';
}

export default function AddUser({ navigation }) {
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

  const [role, setRole] = useState(null);

  // Shared
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // Teacher / Admin / Parent
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  // Parent-specific
  const [selectedChildren, setSelectedChildren] = useState([]); // [{ id, first_name, last_name, ... }]
  const [emailDailyReports, setEmailDailyReports] = useState(false);
  const [emailTrimesterReports, setEmailTrimesterReports] = useState(false);
  const [emailReportCards, setEmailReportCards] = useState(false);

  // Children picker modal
  const [childrenPickerVisible, setChildrenPickerVisible] = useState(false);
  const [allStudents, setAllStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');

  // Student-only class assignment
  const [classPickerVisible, setClassPickerVisible] = useState(false);
  const [selectedClass, setSelectedClass] = useState(null);
  const [allCourses, setAllCourses] = useState([]);
  const [coursesLoading, setCoursesLoading] = useState(false);

  // Existing user match state for (first_name, last_name, role)
  const [existingUser, setExistingUser] = useState(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const checkSeqRef = useRef(0);

  const trimmedFirst = firstName.trim();
  const trimmedLast = lastName.trim();
  const fullName = `${trimmedFirst} ${trimmedLast}`.trim();
  const isUpdating = Boolean(existingUser);

  const fetchCourses = useCallback(async () => {
    setCoursesLoading(true);
    try {
      const response = await api.get('/admin/classes/');
      setAllCourses(response.data ?? []);
    } catch (err) {
      console.error(err);
    } finally {
      setCoursesLoading(false);
    }
  }, []);

  const fetchStudents = useCallback(async () => {
    setStudentsLoading(true);
    try {
      const response = await api.get('/admin/users/');
      const list = Array.isArray(response.data) ? response.data : response.data?.users ?? [];
      setAllStudents(list.filter(isStudentUser));
    } catch (err) {
      console.error(err);
    } finally {
      setStudentsLoading(false);
    }
  }, []);

  function openClassPicker() {
    setClassPickerVisible(true);
    if (allCourses.length === 0) fetchCourses();
  }

  function openChildrenPicker() {
    setChildrenPickerVisible(true);
    if (allStudents.length === 0) fetchStudents();
  }

  function toggleChild(student) {
    setSelectedChildren((prev) => {
      const exists = prev.some((s) => s.id === student.id);
      if (exists) return prev.filter((s) => s.id !== student.id);
      return [...prev, student];
    });
  }

  const filteredStudents = useMemo(() => {
    const studentsOnly = allStudents.filter(isStudentUser);
    const q = studentSearch.trim().toLowerCase();
    if (!q) return studentsOnly;
    return studentsOnly.filter((s) => {
      const name = `${s.first_name ?? ''} ${s.last_name ?? ''} ${s.username ?? ''}`.toLowerCase();
      return name.includes(q);
    });
  }, [allStudents, studentSearch]);

  // Debounced duplicate check on (first_name, last_name, role)
  useEffect(() => {
    if (!role || !trimmedFirst || !trimmedLast) {
      setExistingUser(null);
      setCheckingDuplicate(false);
      return;
    }

    const seq = ++checkSeqRef.current;
    setCheckingDuplicate(true);

    const timer = setTimeout(async () => {
      try {
        const res = await api.get('/admin/users/lookup/', {
          params: {
            first_name: trimmedFirst,
            last_name: trimmedLast,
            role,
          },
        });
        if (checkSeqRef.current !== seq) return;
        const match = res.data?.exists ? res.data.user ?? { id: res.data.id } : null;
        setExistingUser(match);
      } catch (err) {
        if (checkSeqRef.current !== seq) return;
        console.error('Duplicate lookup failed:', err);
        setExistingUser(null);
      } finally {
        if (checkSeqRef.current === seq) setCheckingDuplicate(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [role, trimmedFirst, trimmedLast]);

  function selectRole(newRole) {
    setRole(newRole);
    setErrors({});
    setExistingUser(null);

    if (newRole === 'Student') {
      setUsername('');
      setEmail('');
      setPassword('');
      setConfirm('');
      setSelectedChildren([]);
      setEmailDailyReports(false);
      setEmailTrimesterReports(false);
      setEmailReportCards(false);
    } else {
      setSelectedClass(null);
      if (newRole !== 'Parent') {
        setSelectedChildren([]);
        setEmailDailyReports(false);
        setEmailTrimesterReports(false);
        setEmailReportCards(false);
      }
    }
  }

  function validate() {
    const next = {};
    if (!trimmedFirst) next.firstName = 'First name is required.';
    if (!trimmedLast) next.lastName = 'Last name is required.';

    if (role === 'Teacher' || role === 'Admin' || role === 'Parent') {
      if (!username.trim()) next.username = 'Username is required.';
      if (!email.trim()) {
        next.email = 'Email is required.';
      } else if (!isValidEmail(email.trim())) {
        next.email = 'Enter a valid email address.';
      }

      const requiresPassword = !isUpdating || Boolean(password);
      if (!isUpdating && !password) {
        next.password = 'Password is required.';
      } else if (requiresPassword) {
        const pwError = validatePassword(password);
        if (pwError) next.password = pwError;
      }

      if (requiresPassword) {
        if (!confirm) {
          next.confirm = 'Please confirm the password.';
        } else if (confirm !== password) {
          next.confirm = 'Passwords do not match.';
        }
      }
    }

    return next;
  }

  async function handleSubmit() {
    if (!role) {
      notify('Select a role', 'Choose Teacher, Admin, Parent, or Student before continuing.');
      return;
    }

    const validationErrors = validate();
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;

    setSubmitting(true);
    try {
      const basePayload = {
        role,
        first_name: trimmedFirst,
        last_name: trimmedLast,
      };

      let payload;
      if (role === 'Student') {
        payload = {
          ...basePayload,
          class_id: selectedClass?.id ?? null,
        };
      } else if (role === 'Parent') {
        payload = {
          ...basePayload,
          username: username.trim(),
          email: email.trim(),
          ...(password ? { password } : {}),
          children_ids: selectedChildren.map((c) => c.id),
          email_daily_report: emailDailyReports,
          email_trimester_report: emailTrimesterReports,
          email_report_card: emailReportCards,
        };
      } else {
        payload = {
          ...basePayload,
          username: username.trim(),
          email: email.trim(),
          ...(password ? { password } : {}),
        };
      }

      if (isUpdating) {
        await api.put('/admin/users/upsert/', payload);
        notify(
          'User updated',
          `${fullName} (${role}) has been updated.`,
          () => navigation.goBack()
        );
      } else {
        await api.post('/admin/users/create/', payload);
        notify(
          'User created',
          `${fullName} has been added.`,
          () => navigation.goBack()
        );
      }
    } catch (err) {
      console.error(err?.response?.data || err);
      const fieldErrors = err?.response?.data?.errors;
      if (fieldErrors) {
        setErrors((prev) => ({
          ...prev,
          ...(fieldErrors.username ? { username: fieldErrors.username[0] } : {}),
          ...(fieldErrors.email ? { email: fieldErrors.email[0] } : {}),
        }));
      }
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        (isUpdating ? 'Could not update this user.' : 'Could not create this user.');
      notify('Something went wrong', message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleNavigateClass(course) {
    navigation.navigate('CourseView', { course });
    setMenuOpen(false);
  }

  const submitLabel = !role
    ? 'Create User'
    : isUpdating
      ? `Updating ${fullName || 'User'}`
      : 'Create User';

  const updateBannerText =
    role === 'Student'
      ? `${fullName} already exists! Updating what classes they are assigned to.`
      : `${fullName} already exists! Updating their email, password, etc.`;

  const showAccountFields = role === 'Teacher' || role === 'Admin' || role === 'Parent';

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
            <Text style={styles.adminBadgeText}>{admin?.first_name} {admin?.last_name}</Text>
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
            <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={{ marginRight: 4 }}>
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Pressable>
            <View style={styles.sectionTitleIndicator} />
            <Text style={styles.sectionTitleText}>{isUpdating ? `Update ${fullName}` : 'Add User'}</Text>
          </View>

          <View style={styles.contentMaxWidth}>
            {/* Role selector */}
            <View style={styles.card}>
              <Text style={styles.fieldLabel}>Role *</Text>
              <View style={styles.roleRow}>
                {ROLES.map((r) => {
                  const selected = role === r.key;
                  return (
                    <Pressable
                      key={r.key}
                      style={[styles.roleChip, selected && styles.roleChipSelected]}
                      onPress={() => selectRole(r.key)}
                    >
                      <Ionicons name={r.icon} size={18} color={selected ? colors.textOnPrimary : colors.primary} />
                      <Text style={[styles.roleChipText, selected && styles.roleChipTextSelected]}>{r.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {role && (
              <View style={styles.card}>
                <Field
                  label="First Name"
                  value={firstName}
                  onChangeText={setFirstName}
                  placeholder="First name"
                  error={errors.firstName}
                  autoCapitalize="words"
                />
                <Field
                  label="Last Name"
                  value={lastName}
                  onChangeText={setLastName}
                  placeholder="Last name"
                  error={errors.lastName}
                  autoCapitalize="words"
                />

                {checkingDuplicate && (
                  <View style={styles.lookupRow}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.hintText}>Checking if {fullName} already exists…</Text>
                  </View>
                )}

                {isUpdating && (
                  <View style={styles.updateBanner}>
                    <Ionicons name="information-circle" size={20} color={colors.warning ?? '#B45309'} />
                    <Text style={styles.updateBannerText}>{updateBannerText}</Text>
                  </View>
                )}

                {role === 'Student' ? (
                  <View style={{ marginTop: spacing.xs }}>
                    <Text style={styles.fieldLabel}>Assign to a Class (optional)</Text>
                    <Pressable style={styles.classPickerBtn} onPress={openClassPicker}>
                      <Ionicons name="book-outline" size={18} color={colors.primary} />
                      <Text style={styles.classPickerBtnText}>
                        {selectedClass ? (selectedClass.title ?? selectedClass.name) : 'Not assigned'}
                      </Text>
                      {selectedClass ? (
                        <Pressable onPress={() => setSelectedClass(null)} hitSlop={8}>
                          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                        </Pressable>
                      ) : (
                        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                      )}
                    </Pressable>
                    <Text style={styles.hintText}>
                      A username and default password are generated automatically for students.
                    </Text>
                  </View>
                ) : (
                  showAccountFields && (
                    <>
                      <Field
                        label="Username"
                        value={username}
                        onChangeText={setUsername}
                        placeholder="Username"
                        error={errors.username}
                        autoCapitalize="none"
                      />
                      <Field
                        label="Email"
                        value={email}
                        onChangeText={setEmail}
                        placeholder="you@al-hidaya.org"
                        error={errors.email}
                        keyboardType="email-address"
                        autoCapitalize="none"
                      />
                      <Field
                        label={isUpdating ? 'New Password (optional)' : 'Password'}
                        value={password}
                        onChangeText={setPassword}
                        placeholder={isUpdating ? 'Leave blank to keep current password' : 'Create a strong password'}
                        error={errors.password}
                        secureTextEntry
                        autoCapitalize="none"
                      />
                      {password ? <PasswordStrength password={password} /> : null}
                      <Field
                        label="Confirm Password"
                        value={confirm}
                        onChangeText={setConfirm}
                        placeholder="Re-enter password"
                        error={errors.confirm}
                        secureTextEntry
                        autoCapitalize="none"
                      />

                      {role === 'Parent' && (
                        <View style={styles.parentSection}>
                          <Text style={styles.fieldLabel}>Children (optional)</Text>
                          <Pressable style={styles.classPickerBtn} onPress={openChildrenPicker}>
                            <Ionicons name="people-outline" size={18} color={colors.primary} />
                            <Text style={styles.classPickerBtnText}>
                              {selectedChildren.length === 0
                                ? 'No children selected'
                                : `${selectedChildren.length} child${selectedChildren.length === 1 ? '' : 'ren'} selected`}
                            </Text>
                            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                          </Pressable>

                          {selectedChildren.length > 0 && (
                            <View style={styles.chipsWrap}>
                              {selectedChildren.map((child) => (
                                <Pressable
                                  key={child.id}
                                  style={styles.selectedChip}
                                  onPress={() => toggleChild(child)}
                                >
                                  <Text style={styles.selectedChipText}>
                                    {child.first_name} {child.last_name}
                                  </Text>
                                  <Ionicons name="close" size={14} color={colors.primary} />
                                </Pressable>
                              ))}
                            </View>
                          )}

                          <Text style={[styles.fieldLabel, { marginTop: spacing.lg }]}>
                            Email Notifications
                          </Text>
                          <CheckboxRow
                            label="Email for each daily report"
                            checked={emailDailyReports}
                            onToggle={() => setEmailDailyReports((v) => !v)}
                          />
                          <CheckboxRow
                            label="Email for each trimester report"
                            checked={emailTrimesterReports}
                            onToggle={() => setEmailTrimesterReports((v) => !v)}
                          />
                          <CheckboxRow
                            label="Email for each report card"
                            checked={emailReportCards}
                            onToggle={() => setEmailReportCards((v) => !v)}
                          />
                        </View>
                      )}
                    </>
                  )
                )}
              </View>
            )}

            <Pressable
              style={[styles.primaryButton, (!role || submitting) && styles.primaryButtonDisabled]}
              onPress={handleSubmit}
              disabled={!role || submitting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <Text style={styles.primaryButtonText}>{submitLabel}</Text>
              )}
            </Pressable>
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

      {/* Class picker modal */}
      <Modal
        visible={classPickerVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setClassPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Assign to a Class</Text>
              <Pressable onPress={() => setClassPickerVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={24} color={colors.text} />
              </Pressable>
            </View>

            {coursesLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.lg }} />
            ) : (
              <FlatList
                data={allCourses}
                keyExtractor={(item) => String(item.id)}
                style={{ maxHeight: 360 }}
                renderItem={({ item }) => (
                  <Pressable
                    style={styles.pickerRow}
                    onPress={() => {
                      setSelectedClass(item);
                      setClassPickerVisible(false);
                    }}
                  >
                    <Ionicons name="book-outline" size={18} color={colors.primary} />
                    <Text style={styles.pickerRowText}>{item.title ?? item.name}</Text>
                  </Pressable>
                )}
                ItemSeparatorComponent={() => <View style={styles.separator} />}
                ListEmptyComponent={<Text style={styles.hintText}>No courses found.</Text>}
              />
            )}
          </View>
        </View>
      </Modal>

      {/* Parent children multi-select modal */}
      <Modal
        visible={childrenPickerVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setChildrenPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Children</Text>
              <Pressable onPress={() => setChildrenPickerVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={24} color={colors.text} />
              </Pressable>
            </View>

            <TextInput
              style={[styles.fieldInput, { marginBottom: spacing.md }]}
              value={studentSearch}
              onChangeText={setStudentSearch}
              placeholder="Search students by name..."
              placeholderTextColor={colors.placeholder}
            />

            {studentsLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.lg }} />
            ) : (
              <FlatList
                data={filteredStudents}
                keyExtractor={(item) => String(item.id)}
                style={{ maxHeight: 360 }}
                renderItem={({ item }) => {
                  const checked = selectedChildren.some((s) => s.id === item.id);
                  return (
                    <Pressable style={styles.pickerRow} onPress={() => toggleChild(item)}>
                      <Ionicons
                        name={checked ? 'checkbox' : 'square-outline'}
                        size={20}
                        color={checked ? colors.primary : colors.textMuted}
                      />
                      <Text style={styles.pickerRowText}>
                        {item.first_name} {item.last_name}
                      </Text>
                    </Pressable>
                  );
                }}
                ItemSeparatorComponent={() => <View style={styles.separator} />}
                ListEmptyComponent={<Text style={styles.hintText}>No students found.</Text>}
              />
            )}

            <Pressable
              style={[styles.primaryButton, { marginTop: spacing.md }]}
              onPress={() => setChildrenPickerVisible(false)}
            >
              <Text style={styles.primaryButtonText}>Done ({selectedChildren.length})</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function CheckboxRow({ label, checked, onToggle }) {
  return (
    <Pressable style={styles.checkboxRow} onPress={onToggle}>
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={22}
        color={checked ? colors.primary : colors.textMuted}
      />
      <Text style={styles.checkboxLabel}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, error, ...inputProps }) {
  return (
    <View style={{ marginBottom: spacing.md }}>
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

  roleRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  roleChipSelected: { backgroundColor: colors.primary },
  roleChipText: { fontSize: fonts.sizes.body, fontWeight: '700', color: colors.primary },
  roleChipTextSelected: { color: colors.textOnPrimary },

  lookupRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  updateBannerText: { flex: 1, color: '#92400E', fontSize: fonts.sizes.body, fontWeight: '600' },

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

  classPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.md,
    backgroundColor: colors.background,
  },
  classPickerBtnText: { flex: 1, fontSize: fonts.sizes.subtitle - 1, fontWeight: '600', color: colors.text },
  hintText: { fontSize: fonts.sizes.caption, color: colors.textMuted, marginTop: spacing.sm },

  parentSection: { marginTop: spacing.xs },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs + 2, marginTop: spacing.sm },
  selectedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
  },
  selectedChipText: { fontSize: fonts.sizes.caption + 1, fontWeight: '600', color: colors.primary },

  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs + 2 },
  checkboxLabel: { fontSize: fonts.sizes.body, color: colors.text, fontWeight: '500' },

  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  primaryButtonDisabled: { opacity: 0.5 },
  primaryButtonText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.subtitle },

  mobileBackdropLayer: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(43, 33, 23, 0.4)' },
  mobileDrawerContainer: { position: 'absolute', top: 62, bottom: 0, left: 0, width: DRAWER_WIDTH, backgroundColor: colors.surface },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(43, 33, 23, 0.5)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg + 4,
    borderTopRightRadius: radii.lg + 4,
    padding: spacing.lg + 4,
    maxWidth: 600,
    width: '100%',
    alignSelf: 'center',
    maxHeight: '85%',
  },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.lg },
  modalTitle: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text },

  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2, paddingVertical: spacing.sm + 2 },
  pickerRowText: { fontSize: fonts.sizes.subtitle - 1, fontWeight: '600', color: colors.text },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
});