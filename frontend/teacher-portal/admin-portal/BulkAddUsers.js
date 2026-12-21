// screens/BulkUserLoaderScreen.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Admin: Bulk User Loader (CSV Preview & Editable Staging)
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

const REQUIRED_HEADERS = ['role', 'first_name', 'last_name'];

const ROLE_OPTIONS = [
  { code: 0, label: 'Teacher' },
  { code: 1, label: 'Admin' },
  { code: 2, label: 'Student' },
  { code: 3, label: 'Parent' },
];

const SAMPLE_CSV = [
  'role,first_name,last_name,username,email,password,children',
  'Teacher,Ustadh,Bilal,,,,',
  'Admin,Amina,Mansoor,amansoor,amina@al-hidaya.org,TempPass123!,',
  'Student,Yusuf,Hassan,,,,',
  'Parent,Tariq,Hassan,thassan,tariq@example.com,TempPass123!,Yusuf Hassan',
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

function normalizeRole(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === '0' || val === 'teacher') return 0;
  if (val === '1' || val === 'admin') return 1;
  if (val === '2' || val === 'student') return 2;
  if (val === '3' || val === 'parent') return 3;
  return null;
}

function roleLabel(roleCode) {
  return ROLE_OPTIONS.find((r) => r.code === roleCode)?.label ?? 'User';
}

function normalizeName(first, last) {
  return `${(first || '').trim().toLowerCase()}::${(last || '').trim().toLowerCase()}`;
}

function parseChildrenTokens(rawChildren, studentsList) {
  if (!rawChildren) return [];
  const parts = String(rawChildren)
    .split(/[;|]/)
    .map((p) => p.trim())
    .filter(Boolean);

  return parts.map((token) => {
    const asNum = Number(token);
    const byId =
      Number.isInteger(asNum) && asNum > 0
        ? studentsList.find((s) => Number(s.id) === asNum)
        : null;
    if (byId) {
      return {
        id: byId.id,
        label: `${byId.first_name ?? ''} ${byId.last_name ?? ''}`.trim() || byId.username,
      };
    }
    const lower = token.toLowerCase();
    const byName = studentsList.find(
      (s) => `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim().toLowerCase() === lower
    );
    if (byName) {
      return {
        id: byName.id,
        label: `${byName.first_name ?? ''} ${byName.last_name ?? ''}`.trim() || byName.username,
      };
    }
    return { id: null, label: token };
  });
}

function buildStagedUsers(csvText, existingUsers) {
  const parsed = parseCsvRows(csvText);
  if (parsed.length < 2) {
    return {
      error: 'CSV must include a header row and at least one data row.',
      users: [],
    };
  }

  const headers = parsed[0].map((h) => h.trim().toLowerCase());
  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
  if (missingHeaders.length > 0) {
    return {
      error: `Missing required CSV column(s): ${missingHeaders.join(', ')}.`,
      users: [],
    };
  }

  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
  const rowErrors = [];
  const staged = [];

  const studentsList = existingUsers.filter((u) => u.role === 2 || u.role === 'Student');

  const byUsername = new Map();
  const byEmail = new Map();
  const byNameRole = new Map();

  for (const u of existingUsers) {
    if (u.username) byUsername.set(String(u.username).trim().toLowerCase(), u);
    if (u.email) byEmail.set(String(u.email).trim().toLowerCase(), u);
    const rCode = typeof u.role === 'number' ? u.role : normalizeRole(u.role);
    if (rCode !== null) {
      byNameRole.set(`${rCode}::${normalizeName(u.first_name, u.last_name)}`, u);
    }
  }

  parsed.slice(1).forEach((cols, zeroIdx) => {
    const lineNum = zeroIdx + 2;
    const roleCode = normalizeRole(cols[idx.role]);
    const firstName = (cols[idx.first_name] || '').trim();
    const lastName = (cols[idx.last_name] || '').trim();
    const rawUsername = idx.username !== undefined ? (cols[idx.username] || '').trim() : '';
    const rawEmail = idx.email !== undefined ? (cols[idx.email] || '').trim() : '';
    const rawPassword = idx.password !== undefined ? (cols[idx.password] || '').trim() : '';
    const rawChildren = idx.children !== undefined ? (cols[idx.children] || '').trim() : '';

    if (roleCode === null || !firstName || !lastName) {
      rowErrors.push(
        `Row ${lineNum}: requires valid role (Teacher, Admin, Student, Parent), first_name, and last_name.`
      );
      return;
    }

    const matchedExisting =
      (rawUsername && byUsername.get(rawUsername.toLowerCase())) ||
      (rawEmail && byEmail.get(rawEmail.toLowerCase())) ||
      byNameRole.get(`${roleCode}::${normalizeName(firstName, lastName)}`) ||
      null;

    const handle = `${firstName}${lastName}`.replace(/[^A-Za-z0-9]/g, '') || `user${lineNum}`;

    staged.push({
      uid: `usr-${lineNum}-${Math.random().toString(36).slice(2, 6)}`,
      role: roleCode,
      is_existing: Boolean(matchedExisting),
      existing_id: matchedExisting?.id ?? null,
      first_name: firstName,
      last_name: lastName,
      username: matchedExisting?.username || rawUsername || handle,
      email: matchedExisting?.email || rawEmail || `${handle}@gmail.com`,
      password: matchedExisting ? '' : rawPassword || generateRandomPassword(),
      children: roleCode === 3 ? parseChildrenTokens(rawChildren, studentsList) : [],
      editingCredentials: false,
    });
  });

  if (rowErrors.length > 0) {
    return { error: rowErrors.join('\n'), users: [] };
  }

  return { error: null, users: staged };
}

export default function BulkUserLoaderScreen({ navigation }) {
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

  const [existingUsers, setExistingUsers] = useState([]);
  const [loadingDirectory, setLoadingDirectory] = useState(true);

  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [csvError, setCsvError] = useState(null);
  const [stagedUsers, setStagedUsers] = useState([]);
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [submitting, setSubmitting] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoadingDirectory(true);
    try {
      const res = await api.get('/admin/users/');
      const raw = res.data;
      setExistingUsers(Array.isArray(raw) ? raw : raw?.users ?? raw?.results ?? []);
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
      const { error, users } = buildStagedUsers(text, existingUsers);
      setCsvError(error);
      setStagedUsers(users);
    },
    [existingUsers]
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
      applyCsvText(content, asset.name || 'users.csv');
    } catch (err) {
      console.error(err);
      notify(
        'File picker unavailable',
        'Paste your CSV contents into the box below to preview and stage users.'
      );
    }
  }

  function updateUser(uid, patch) {
    setStagedUsers((prev) =>
      prev.map((u) => {
        if (u.uid !== uid) return u;
        const next = { ...u, ...patch };
        if (patch.role !== undefined && patch.role !== 3) {
          next.children = [];
        }
        return next;
      })
    );
  }

  function addManualUser(roleCode = 2) {
    const base = `New${roleLabel(roleCode)}`;
    setStagedUsers((prev) => [
      ...prev,
      {
        uid: `usr-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: roleCode,
        is_existing: false,
        existing_id: null,
        first_name: '',
        last_name: '',
        username: base,
        email: `${base}@gmail.com`,
        password: generateRandomPassword(),
        children: [],
        editingCredentials: true,
      },
    ]);
  }

  function removeUser(uid) {
    setStagedUsers((prev) => prev.filter((u) => u.uid !== uid));
  }

  const studentDirectory = useMemo(
    () => existingUsers.filter((u) => u.role === 2 || u.role === 'Student'),
    [existingUsers]
  );

  const collisionsByUid = useMemo(() => {
    const usernameOwners = new Map();
    const emailOwners = new Map();

    for (const u of existingUsers) {
      if (u.username) usernameOwners.set(String(u.username).trim().toLowerCase(), u.id);
      if (u.email) emailOwners.set(String(u.email).trim().toLowerCase(), u.id);
    }

    const batchUsernames = new Map();
    const batchEmails = new Map();
    for (const u of stagedUsers) {
      const un = (u.username || '').trim().toLowerCase();
      const em = (u.email || '').trim().toLowerCase();
      if (un) batchUsernames.set(un, (batchUsernames.get(un) || 0) + 1);
      if (em) batchEmails.set(em, (batchEmails.get(em) || 0) + 1);
    }

    const map = {};
    for (const u of stagedUsers) {
      const un = (u.username || '').trim().toLowerCase();
      const em = (u.email || '').trim().toLowerCase();
      const reasons = [];

      const dbUserOwner = un ? usernameOwners.get(un) : null;
      if (dbUserOwner != null && dbUserOwner !== u.existing_id) {
        reasons.push(`Username "${u.username}" is already taken`);
      }
      const dbEmailOwner = em ? emailOwners.get(em) : null;
      if (dbEmailOwner != null && dbEmailOwner !== u.existing_id) {
        reasons.push(`Email "${u.email}" is already taken`);
      }
      if (un && (batchUsernames.get(un) || 0) > 1) {
        reasons.push(`Duplicate username "${u.username}" in batch`);
      }
      if (em && (batchEmails.get(em) || 0) > 1) {
        reasons.push(`Duplicate email "${u.email}" in batch`);
      }

      if (reasons.length > 0) map[u.uid] = reasons;
    }
    return map;
  }, [existingUsers, stagedUsers]);

  const hasCollisions = Object.keys(collisionsByUid).length > 0;

  const counts = useMemo(() => {
    const byRole = { 0: 0, 1: 0, 2: 0, 3: 0 };
    let existingCount = 0;
    for (const u of stagedUsers) {
      byRole[u.role] = (byRole[u.role] || 0) + 1;
      if (u.is_existing) existingCount += 1;
    }
    return {
      total: stagedUsers.length,
      existing: existingCount,
      fresh: stagedUsers.length - existingCount,
      byRole,
    };
  }, [stagedUsers]);

  const visibleUsers = useMemo(() => {
    if (roleFilter === 'ALL') return stagedUsers;
    return stagedUsers.filter((u) => u.role === roleFilter);
  }, [stagedUsers, roleFilter]);

  async function handleBulkImport() {
    if (stagedUsers.length === 0) {
      notify('Nothing to import', 'Upload or parse a valid CSV first.');
      return;
    }
    if (hasCollisions) {
      notify('Duplicate credentials', 'Resolve username or email collisions before importing.');
      return;
    }

    for (const u of stagedUsers) {
      if (!u.first_name.trim() || !u.last_name.trim()) {
        notify('Missing name', 'Every staged user needs a first and last name.');
        return;
      }
      if (!u.is_existing && (!u.username.trim() || !u.email.trim() || !u.password.trim())) {
        notify(
          'Missing credentials',
          `New user ${u.first_name} ${u.last_name} requires username, email, and password.`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        users: stagedUsers.map((u) => ({
          existing_id: u.existing_id,
          is_existing: u.is_existing,
          role: u.role,
          first_name: u.first_name.trim(),
          last_name: u.last_name.trim(),
          username: u.username.trim(),
          email: u.email.trim(),
          password: u.password,
          children_ids: u.children.map((c) => c.id).filter((id) => id != null),
          children_names: u.children.filter((c) => c.id == null).map((c) => c.label),
        })),
      };

      await api.post('/admin/users/bulk-import/', payload);
      notify(
        'Bulk user import complete',
        `${stagedUsers.length} user${stagedUsers.length === 1 ? '' : 's'} created or updated.`,
        () => navigation.goBack()
      );
    } catch (err) {
      console.error(err?.response?.data || err);
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not import users. Check for duplicate usernames or emails.';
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
            <Text style={styles.sectionTitleText}>Bulk User Loader (CSV)</Text>
          </View>

          <View style={styles.contentMaxWidth}>
            <View style={styles.card}>
              <View style={styles.uploadRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Upload Users CSV</Text>
                  <Text style={styles.hintText}>
                    Required: role (Teacher, Admin, Student, Parent), first_name, last_name · Optional: username, email, password, children
                  </Text>
                </View>
                <Pressable style={styles.secondaryButton} onPress={handlePickCsvFile}>
                  <Ionicons name="cloud-upload-outline" size={18} color={colors.primary} />
                  <Text style={styles.secondaryButtonText}>Choose CSV</Text>
                </Pressable>
              </View>

              {fileName ? <Text style={styles.fileBadge}>Loaded: {fileName}</Text> : null}

              <Text style={[styles.fieldLabel, { marginTop: spacing.md }]}>Or paste CSV directly</Text>
              <TextInput
                style={styles.csvTextarea}
                value={csvText}
                onChangeText={(t) => applyCsvText(t, fileName || 'pasted_users.csv')}
                placeholder={SAMPLE_CSV}
                placeholderTextColor={colors.placeholder}
                multiline
                numberOfLines={6}
                autoCapitalize="none"
              />

              <View style={styles.actionRow}>
                <Pressable onPress={() => applyCsvText(SAMPLE_CSV, 'sample_users.csv')}>
                  <Text style={styles.linkButtonText}>Load sample CSV</Text>
                </Pressable>
                {loadingDirectory && (
                  <View style={styles.inlineLoading}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.hintText}>Syncing users…</Text>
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

            {stagedUsers.length > 0 && (
              <>
                <View style={styles.summaryBar}>
                  <Text style={styles.summaryText}>
                    {counts.total} total ({counts.fresh} new, {counts.existing} existing) ·{' '}
                    {counts.byRole[0]} Teachers · {counts.byRole[1]} Admins · {counts.byRole[2]} Students ·{' '}
                    {counts.byRole[3]} Parents
                  </Text>
                </View>

                <View style={styles.filterToolbar}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {['ALL', ...ROLE_OPTIONS.map((r) => r.code)].map((key) => {
                      const active = roleFilter === key;
                      const label = key === 'ALL' ? `All (${stagedUsers.length})` : `${roleLabel(key)}s (${counts.byRole[key] || 0})`;
                      return (
                        <Pressable
                          key={String(key)}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setRoleFilter(key)}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                  <Pressable onPress={() => addManualUser(roleFilter === 'ALL' ? 2 : roleFilter)}>
                    <Text style={styles.linkButtonText}>+ Add Row</Text>
                  </Pressable>
                </View>

                {visibleUsers.map((u) => {
                  const rowCollisions = collisionsByUid[u.uid] || [];
                  return (
                    <View key={u.uid} style={styles.card}>
                      <View style={styles.userTopRow}>
                        <View style={styles.rolePillRow}>
                          {ROLE_OPTIONS.map((opt) => {
                            const selected = u.role === opt.code;
                            return (
                              <Pressable
                                key={opt.code}
                                style={[styles.roleChip, selected && styles.roleChipActive]}
                                onPress={() => updateUser(u.uid, { role: opt.code })}
                              >
                                <Text style={[styles.roleChipText, selected && styles.roleChipTextActive]}>
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <View style={styles.rightBadges}>
                          <View style={[styles.badge, u.is_existing ? styles.badgeExisting : styles.badgeNew]}>
                            <Text style={styles.badgeText}>{u.is_existing ? 'Existing' : 'New'}</Text>
                          </View>
                          <Pressable onPress={() => removeUser(u.uid)} hitSlop={6}>
                            <Ionicons name="trash-outline" size={20} color={colors.danger} />
                          </Pressable>
                        </View>
                      </View>

                      <View style={styles.grid2Flex}>
                        <TextInput
                          style={styles.smallInput}
                          value={u.first_name}
                          placeholder="First name"
                          onChangeText={(v) => updateUser(u.uid, { first_name: v })}
                        />
                        <TextInput
                          style={styles.smallInput}
                          value={u.last_name}
                          placeholder="Last name"
                          onChangeText={(v) => updateUser(u.uid, { last_name: v })}
                        />
                      </View>

                      {rowCollisions.length > 0 && (
                        <View style={styles.collisionBanner}>
                          <Ionicons name="alert-circle" size={18} color={colors.danger} />
                          <Text style={styles.collisionText}>{rowCollisions.join(' · ')}</Text>
                        </View>
                      )}

                      <View style={styles.credsBox}>
                        <View style={styles.credsRow}>
                          <Text style={styles.credsSummary}>
                            User: <Text style={styles.mono}>{u.username}</Text> · Email:{' '}
                            <Text style={styles.mono}>{u.email}</Text>
                            {!u.is_existing ? (
                              <>
                                {' '}· Pass: <Text style={styles.mono}>{u.password}</Text>
                              </>
                            ) : null}
                          </Text>
                          <Pressable
                            onPress={() =>
                              updateUser(u.uid, { editingCredentials: !u.editingCredentials })
                            }
                          >
                            <Text style={styles.linkButtonText}>
                              {u.editingCredentials ? 'Done' : 'Edit'}
                            </Text>
                          </Pressable>
                        </View>

                        {u.editingCredentials && (
                          <View style={{ marginTop: spacing.xs, gap: spacing.xs }}>
                            <TextInput
                              style={styles.smallInput}
                              value={u.username}
                              placeholder="Username"
                              autoCapitalize="none"
                              onChangeText={(v) => updateUser(u.uid, { username: v })}
                            />
                            <TextInput
                              style={styles.smallInput}
                              value={u.email}
                              placeholder="Email"
                              keyboardType="email-address"
                              autoCapitalize="none"
                              onChangeText={(v) => updateUser(u.uid, { email: v })}
                            />
                            {!u.is_existing && (
                              <View style={styles.credsRow}>
                                <TextInput
                                  style={[styles.smallInput, { flex: 1 }]}
                                  value={u.password}
                                  placeholder="Password"
                                  autoCapitalize="none"
                                  onChangeText={(v) => updateUser(u.uid, { password: v })}
                                />
                                <Pressable
                                  style={styles.regenBtn}
                                  onPress={() =>
                                    updateUser(u.uid, { password: generateRandomPassword() })
                                  }
                                >
                                  <Text style={styles.regenText}>Regenerate</Text>
                                </Pressable>
                              </View>
                            )}
                          </View>
                        )}
                      </View>

                      {u.role === 3 && (
                        <View style={styles.childrenBox}>
                          <Text style={styles.fieldLabel}>Linked Children (Parents)</Text>
                          <View style={styles.childrenChips}>
                            {studentDirectory.slice(0, 12).map((stu) => {
                              const picked = u.children.some((c) => c.id === stu.id);
                              const label =
                                `${stu.first_name ?? ''} ${stu.last_name ?? ''}`.trim() || stu.username;
                              return (
                                <Pressable
                                  key={stu.id}
                                  style={[styles.childChip, picked && styles.childChipActive]}
                                  onPress={() => {
                                    const next = picked
                                      ? u.children.filter((c) => c.id !== stu.id)
                                      : [...u.children, { id: stu.id, label }];
                                    updateUser(u.uid, { children: next });
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.childChipText,
                                      picked && styles.childChipTextActive,
                                    ]}
                                  >
                                    {picked ? '✓ ' : '+ '}
                                    {label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}

                <Pressable
                  style={[
                    styles.primaryButton,
                    (submitting || hasCollisions) && { opacity: 0.5 },
                  ]}
                  onPress={handleBulkImport}
                  disabled={submitting || hasCollisions}
                >
                  {submitting ? (
                    <ActivityIndicator color={colors.textOnPrimary} />
                  ) : hasCollisions ? (
                    <Text style={styles.primaryButtonText}>Resolve Collisions to Import</Text>
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Import All {stagedUsers.length} User{stagedUsers.length === 1 ? '' : 's'}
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

  card: { backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.lg + 4, marginBottom: spacing.md + 4 },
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

  summaryBar: { backgroundColor: colors.primaryLight, borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.sm },
  summaryText: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.body },

  filterToolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginBottom: spacing.md },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.text },
  chipTextActive: { color: colors.textOnPrimary },

  userTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
  rolePillRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  roleChip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.sm, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  roleChipActive: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  roleChipText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  roleChipTextActive: { color: colors.primary, fontWeight: '700' },

  rightBadges: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill },
  badgeExisting: { backgroundColor: '#DCFCE7' },
  badgeNew: { backgroundColor: '#FEF3C7' },
  badgeText: { fontSize: 11, fontWeight: '700', color: colors.text },

  grid2Flex: { flexDirection: 'row', gap: spacing.sm },
  smallInput: { flex: 1, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.sm, paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.sm, fontSize: fonts.sizes.body, color: colors.text, backgroundColor: colors.background },

  collisionBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm, padding: spacing.sm, borderRadius: radii.sm, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: colors.danger },
  collisionText: { flex: 1, fontSize: 12, fontWeight: '700', color: colors.danger },

  credsBox: { marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  credsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  credsSummary: { flex: 1, fontSize: 12, color: colors.textMuted },
  mono: { fontFamily: 'monospace', color: colors.text },
  regenBtn: { paddingHorizontal: spacing.sm, paddingVertical: 8, borderRadius: radii.sm, backgroundColor: colors.primaryLight },
  regenText: { fontSize: 12, fontWeight: '700', color: colors.primary },

  childrenBox: { marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  childrenChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  childChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radii.pill, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  childChipActive: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  childChipText: { fontSize: 12, color: colors.text },
  childChipTextActive: { color: colors.primary, fontWeight: '700' },

  primaryButton: { backgroundColor: colors.primary, borderRadius: radii.md, paddingVertical: spacing.lg, alignItems: 'center', marginTop: spacing.xs },
  primaryButtonText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.subtitle },

  mobileBackdropLayer: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(43, 33, 23, 0.4)' },
  mobileDrawerContainer: { position: 'absolute', top: 62, bottom: 0, left: 0, width: DRAWER_WIDTH, backgroundColor: colors.surface },
});