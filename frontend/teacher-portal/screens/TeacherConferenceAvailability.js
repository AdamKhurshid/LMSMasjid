// screens/TeacherConferenceAvailability.js
// -----------------------------------------------------------------------------
// Al-Hidaya — Teacher: Parent-Teacher Conference Availability
//
// Lets a teacher view their existing conference availability slots, add a new
// time window (or quick preset block), and delete unbooked slots.
//
// Endpoints:
//   GET    /conference/availability/          -> list current teacher's slots
//   POST   /conference/availability/          -> create { start_time, end_time }
//   DELETE /conference/availability/<slot_id>/ -> delete unbooked slot
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TextInput,
  Pressable,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../api.js';
import { brand, brandImages } from '../constants/brand';
import { colors, spacing, radii, fonts } from '../constants/theme.js';
import { confirmDialog, notify } from '../components/crossPlatformAlerts';

function toLocalDateInput(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function combineDateAndTimeToISO(dateStr, timeStr) {
  const cleanDate = (dateStr || '').trim();
  const cleanTime = (timeStr || '').trim();

  // Expect YYYY-MM-DD and HH:MM (24-hour)
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanDate);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(cleanTime);
  if (!dateMatch || !timeMatch) {
    return null;
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const localDate = new Date(year, month, day, hour, minute, 0, 0);
  if (
    localDate.getFullYear() !== year ||
    localDate.getMonth() !== month ||
    localDate.getDate() !== day ||
    Number.isNaN(localDate.getTime())
  ) {
    return null;
  }

  return localDate.toISOString();
}

function formatSlotRange(startIso, endIso) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startIso} - ${endIso}`;
  }

  const dateLabel = start.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const startTimeLabel = start.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const endTimeLabel = end.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return `${dateLabel} • ${startTimeLabel} – ${endTimeLabel}`;
}

export default function TeacherConferenceAvailability({ navigation, user, onSignOut }) {
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [dateInput, setDateInput] = useState(() => toLocalDateInput());
  const [startTimeInput, setStartTimeInput] = useState('15:30');
  const [endTimeInput, setEndTimeInput] = useState('16:00');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const fetchSlots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/conference/availability/');
      setSlots(Array.isArray(response.data) ? response.data : []);
    } catch (err) {
      console.error(err);
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Failed to load conference availability.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  function applyDurationMinutes(minutes) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((startTimeInput || '').trim());
    if (!match) {
      notify('Invalid start time', 'Enter a start time in HH:MM format first (e.g. 15:30).');
      return;
    }

    const totalMinutes = Number(match[1]) * 60 + Number(match[2]) + minutes;
    const clampedMinutes = Math.min(totalMinutes, 23 * 60 + 59);
    const endHour = String(Math.floor(clampedMinutes / 60)).padStart(2, '0');
    const endMin = String(clampedMinutes % 60).padStart(2, '0');
    setEndTimeInput(`${endHour}:${endMin}`);
  }

  async function handleAddSlot() {
    const startIso = combineDateAndTimeToISO(dateInput, startTimeInput);
    const endIso = combineDateAndTimeToISO(dateInput, endTimeInput);

    if (!startIso || !endIso) {
      notify(
        'Invalid date or time',
        'Use YYYY-MM-DD for the date and HH:MM (24-hour, e.g. 15:30) for start and end times.'
      );
      return;
    }

    if (new Date(endIso) <= new Date(startIso)) {
      notify('Invalid time range', 'End time must be later than start time.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.post('/conference/availability/', {
        start_time: startIso,
        end_time: endIso,
      });
      setSlots((prev) => [...prev, response.data]);
    } catch (err) {
      console.error(err?.response?.data || err);
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not save availability slot.';
      notify('Unable to add slot', message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteSlot(slot) {
    if (slot.is_booked) {
      notify('Slot booked', 'Booked conference slots cannot be removed here.');
      return;
    }

    const confirmed = await confirmDialog(
      'Remove Availability?',
      `Remove ${formatSlotRange(slot.start_time, slot.end_time)}?`
    );
    if (!confirmed) return;

    setDeletingId(slot.id);
    try {
      await api.delete(`/conference/availability/${slot.id}/`);
      setSlots((prev) => prev.filter((item) => item.id !== slot.id));
    } catch (err) {
      console.error(err?.response?.data || err);
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.detail ||
        'Could not remove availability slot.';
      notify('Unable to remove slot', message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {navigation?.canGoBack?.() ? (
            <Pressable onPress={() => navigation.goBack()} hitSlop={10} style={styles.backBtn}>
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Pressable>
          ) : null}
          <Image source={brandImages.logo} style={styles.logo} resizeMode="contain" />
          <Text style={styles.brandTitle}>{brand.name}</Text>
        </View>

        <View style={styles.headerRight}>
          {user?.first_name || user?.last_name ? (
            <Text style={styles.userLabel} numberOfLines={1}>
              {user?.first_name ?? ''} {user?.last_name ?? ''}
            </Text>
          ) : null}
          {onSignOut ? (
            <Pressable onPress={onSignOut} hitSlop={10} style={styles.iconBtn}>
              <Ionicons name="log-out-outline" size={22} color={colors.danger} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.maxWidth}>
          {/* Page Title */}
          <View style={styles.titleRow}>
            <View style={styles.titleBar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.pageTitle}>Conference Availability</Text>
              <Text style={styles.pageSubtitle}>
                Select the time slots when parents can book a conference with you.
              </Text>
            </View>
            <Pressable onPress={fetchSlots} hitSlop={8} style={styles.refreshBtn}>
              <Ionicons name="refresh" size={16} color={colors.primary} />
              <Text style={styles.refreshText}>Refresh</Text>
            </Pressable>
          </View>

          {/* Add Availability Form */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Add Time Slot</Text>

            <Text style={styles.fieldLabel}>Date (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={dateInput}
              onChangeText={setDateInput}
              placeholder="2026-12-22"
              placeholderTextColor={colors.placeholder}
              autoCapitalize="none"
            />

            <View style={styles.timeRow}>
              <View style={styles.timeCol}>
                <Text style={styles.fieldLabel}>Start Time (HH:MM)</Text>
                <TextInput
                  style={styles.input}
                  value={startTimeInput}
                  onChangeText={setStartTimeInput}
                  placeholder="15:30"
                  placeholderTextColor={colors.placeholder}
                  autoCapitalize="none"
                />
              </View>

              <View style={styles.timeCol}>
                <Text style={styles.fieldLabel}>End Time (HH:MM)</Text>
                <TextInput
                  style={styles.input}
                  value={endTimeInput}
                  onChangeText={setEndTimeInput}
                  placeholder="16:00"
                  placeholderTextColor={colors.placeholder}
                  autoCapitalize="none"
                />
              </View>
            </View>

            <View style={styles.presetRow}>
              <Text style={styles.presetHint}>Quick length:</Text>
              {[15, 20, 30, 45].map((mins) => (
                <Pressable
                  key={mins}
                  style={styles.presetChip}
                  onPress={() => applyDurationMinutes(mins)}
                >
                  <Text style={styles.presetChipText}>+{mins}m</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              style={[styles.primaryBtn, submitting && styles.btnDisabled]}
              onPress={handleAddSlot}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.textOnPrimary} />
              ) : (
                <>
                  <Ionicons name="add-circle-outline" size={18} color={colors.textOnPrimary} />
                  <Text style={styles.primaryBtnText}>Add Availability</Text>
                </>
              )}
            </Pressable>
          </View>

          {/* Existing Slots List */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Your Scheduled Slots ({slots.length})</Text>

            {loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : error ? (
              <View style={styles.centerBox}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={fetchSlots} style={styles.retryBtn}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </Pressable>
              </View>
            ) : slots.length === 0 ? (
              <View style={styles.centerBox}>
                <Ionicons name="calendar-outline" size={40} color={colors.textMuted} />
                <Text style={styles.emptyText}>No availability slots added yet.</Text>
              </View>
            ) : (
              slots.map((slot, index) => {
                const isLast = index === slots.length - 1;
                return (
                  <View
                    key={String(slot.id)}
                    style={[styles.slotRow, !isLast && styles.slotBorder]}
                  >
                    <View style={styles.slotInfo}>
                      <Text style={styles.slotRange}>
                        {formatSlotRange(slot.start_time, slot.end_time)}
                      </Text>
                      <View
                        style={[
                          styles.statusBadge,
                          slot.is_booked ? styles.bookedBadge : styles.openBadge,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusText,
                            { color: slot.is_booked ? colors.textMuted : colors.success },
                          ]}
                        >
                          {slot.is_booked ? 'Booked' : 'Available'}
                        </Text>
                      </View>
                    </View>

                    {!slot.is_booked ? (
                      <Pressable
                        onPress={() => handleDeleteSlot(slot)}
                        disabled={deletingId === slot.id}
                        hitSlop={8}
                        style={styles.deleteBtn}
                      >
                        {deletingId === slot.id ? (
                          <ActivityIndicator size="small" color={colors.danger} />
                        ) : (
                          <Ionicons name="trash-outline" size={20} color={colors.danger} />
                        )}
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  header: {
    height: 70,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: 3,
    borderBottomColor: colors.primary,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  backBtn: { padding: spacing.xs },
  logo: { width: 38, height: 38, borderRadius: radii.sm },
  brandTitle: { fontSize: fonts.sizes.title, fontWeight: '700', color: colors.text },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  userLabel: { fontSize: fonts.sizes.body, fontWeight: '600', color: colors.text },
  iconBtn: { padding: spacing.xs },

  scrollContent: {
    flexGrow: 1,
    backgroundColor: colors.background,
    padding: spacing.lg,
  },
  maxWidth: {
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
    gap: spacing.lg,
  },

  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titleBar: { width: 5, height: 36, backgroundColor: colors.accent, borderRadius: 3 },
  pageTitle: { fontSize: fonts.sizes.title + 2, fontWeight: '700', color: colors.text },
  pageSubtitle: { fontSize: fonts.sizes.caption + 1, color: colors.textMuted, marginTop: 2 },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  refreshText: { fontSize: fonts.sizes.caption, fontWeight: '700', color: colors.primary },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardTitle: { fontSize: fonts.sizes.subtitle, fontWeight: '700', color: colors.text },
  fieldLabel: { fontSize: fonts.sizes.caption + 1, fontWeight: '600', color: colors.textMuted },
  input: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    fontSize: fonts.sizes.body,
    color: colors.text,
  },
  timeRow: { flexDirection: 'row', gap: spacing.md },
  timeCol: { flex: 1, gap: spacing.xs },

  presetRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs + 2 },
  presetHint: { fontSize: fonts.sizes.caption, color: colors.textMuted, marginRight: 4 },
  presetChip: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  presetChipText: { fontSize: fonts.sizes.caption, fontWeight: '700', color: colors.primary },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    marginTop: spacing.xs,
  },
  btnDisabled: { opacity: 0.5 },
  primaryBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.subtitle - 1 },

  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  slotBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  slotInfo: { flex: 1, gap: spacing.xs },
  slotRange: { fontSize: fonts.sizes.body, fontWeight: '600', color: colors.text },
  statusBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  openBadge: { backgroundColor: colors.primaryLight },
  bookedBadge: { backgroundColor: colors.background },
  statusText: { fontSize: fonts.sizes.caption, fontWeight: '700' },
  deleteBtn: { padding: spacing.xs },

  centerBox: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  emptyText: { fontSize: fonts.sizes.body, color: colors.textMuted, textAlign: 'center' },
  errorText: { fontSize: fonts.sizes.body, color: colors.danger, textAlign: 'center' },
  retryBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
  },
  retryBtnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: fonts.sizes.caption + 1 },
});