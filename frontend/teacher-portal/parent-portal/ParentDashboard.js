// parent-portal/ParentDashboard.js
// -----------------------------------------------------------------------------
// Parent home: lists the parent's children. Each child card shows the classes
// they're in with per-class performance stats (the same overview the admin
// sees). Tapping a class opens that child's assignments for the class.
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
import AsyncStorage from '@react-native-async-storage/async-storage';

import api from '../api';
import { useAuth } from '../context/AuthContext';
import ParentHeader from './ParentHeader';
import ClassModeBadge from '../components/ClassModeBadge';
import { getUnifiedStats } from '../utils/classStats';
import { colors, spacing, radii, fonts, shadow } from '../constants/theme';

function metricIcon(label) {
  if (label.includes('Absence')) return 'calendar-outline';
  if (label.includes('Score')) return 'stats-chart-outline';
  if (label.includes('Memorized')) return 'star-outline';
  if (label.includes('Reviewed')) return 'refresh-circle-outline';
  if (label.includes('Behavior')) return 'heart-outline';
  return 'person-outline';
}

function StatTile({ icon, label, value }) {
  return (
    <View style={styles.statTile}>
      <Ionicons name={icon} size={16} color={colors.primary} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function ClassRow({ classroom, onPress }) {
  const stats = classroom?.stats ?? {};
  const modeSource = { ...classroom, ...stats };
  const statItems = getUnifiedStats(stats);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.classRow, pressed && styles.pressed]}
    >
      <View style={styles.classHeader}>
        <View style={styles.classIconBadge}>
          <Ionicons name="book" size={16} color={colors.primaryDark} />
        </View>
        <Text style={styles.className} numberOfLines={1}>
          {classroom.class_name || 'Untitled class'}
        </Text>
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </View>

      <ClassModeBadge course={modeSource} style={styles.modeBadge} />
      <View style={styles.statGrid}>
        {statItems.map((item) => (
          <StatTile
            key={item.label}
            icon={metricIcon(item.label)}
            label={item.label}
            value={item.value}
          />
        ))}
      </View>
    </Pressable>
  );
}

function ChildCard({ child, onPressClass }) {
  const fullName = [child.first_name, child.last_name]
    .filter(Boolean)
    .join(' ');

  return (
    <View style={styles.childCard}>
      <View style={styles.childHeader}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(child.first_name?.[0] ?? '?').toUpperCase()}
          </Text>
        </View>
        <View style={styles.childHeaderText}>
          <Text style={styles.childName}>{fullName || 'Student'}</Text>
          <Text style={styles.childMeta}>
            {child.classes?.length ?? 0}{' '}
            {child.classes?.length === 1 ? 'class' : 'classes'}
          </Text>
        </View>
      </View>

      {child.classes?.length ? (
        <View style={styles.classList}>
          {child.classes.map((classroom) => (
            <ClassRow
              key={classroom.class_id}
              classroom={classroom}
              onPress={() => onPressClass(child, classroom)}
            />
          ))}
        </View>
      ) : (
        <Text style={styles.emptyText}>No classes yet.</Text>
      )}
    </View>
  );
}

export default function ParentDashboard({ navigation }) {
  const { setAuthenticated } = useAuth();
  const [children, setChildren] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchChildren = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/parent/children/');
      setChildren(response.data ?? []);
    } catch (err) {
      console.error(err);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Failed to load your children.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const refresh = () => fetchChildren();
    refresh();
    const unsubscribe = navigation.addListener('focus', refresh);
    return unsubscribe;
  }, [fetchChildren, navigation]);

  async function handleSignOut() {
    await AsyncStorage.multiRemove(['authToken', 'refreshToken', 'rememberMe']);
    setAuthenticated(false);
  }

  function openAssignments(child, classroom) {
    navigation.navigate('ParentAssignments', { child, classroom });
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ParentHeader
        title="Parent Portal"
        subtitle="Your children's progress at a glance"
        rightAction={
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => navigation.navigate('ParentNotificationSettings')}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              hitSlop={8}
            >
              <Ionicons name="notifications-outline" size={20} color={colors.text} />
            </Pressable>
            <Pressable
              onPress={handleSignOut}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              hitSlop={8}
            >
              <Ionicons name="log-out-outline" size={20} color={colors.danger} />
            </Pressable>
          </View>
        }
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryBtn} onPress={fetchChildren}>
            <Text style={styles.retryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={children}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="people-outline" size={40} color={colors.textMuted} />
              <Text style={styles.emptyText}>
                No children are linked to your account yet.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <ChildCard child={item} onPressClass={openAssignments} />
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  headerActions: { flexDirection: 'row', gap: spacing.xs },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: colors.primaryLight },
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
  listContent: { padding: spacing.lg, gap: spacing.lg },
  childCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
    overflow: 'hidden',
  },
  childHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  childHeaderText: { flex: 1 },
  childName: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
  },
  childMeta: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  classList: { padding: spacing.md, gap: spacing.md },
  classRow: {
    backgroundColor: colors.background,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  classHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  classIconBadge: {
    width: 28,
    height: 28,
    borderRadius: radii.sm,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  className: {
    flex: 1,
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
  },
  modeBadge: { marginBottom: spacing.md },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  statTile: {
    flexGrow: 1,
    flexBasis: '40%',
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    alignItems: 'center',
    gap: 2,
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
  emptyText: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
});