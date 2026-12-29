// components/CreateAssignmentForm.js
// -----------------------------------------------------------------------------
// Form for creating a new assignment for a student.
//
// Replaces the old AddLogForm now that sessions are tracked as Assignments
// (see backend /create_assignment/). The teacher picks one of two assignment
// types — "Quran Memorization" or "Quran Review" — a start date and a due
// date, then adds one or more Quran ranges (ayah ranges or page ranges).
//
// The backend stores both types as assignment_type "QuranRange"; the chosen
// type is applied to every range as its `log_type` (1 = memorization,
// 2 = review) so each range can be graded individually later.
// -----------------------------------------------------------------------------

import { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { quranSurahs } from '../data/quran';
import { colors, fonts, radii, spacing } from '../constants/theme';

// The two assignment types the UI offers. `log_type` matches the backend's
// QuranRange.log_type encoding (1 = Memorization, 2 = Review).
const ASSIGNMENT_TYPES = [
  { value: 'memorization', label: 'Quran Memorization', log_type: 1 },
  { value: 'review', label: 'Quran Review', log_type: 2 },
];

const MAX_PAGE = 604;

function getLocalIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function addDaysToIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const SURAH_BY_NUMBER = new Map(quranSurahs.map(s => [s.number, s]));

let nextRangeKey = 1;
function makeEmptyRange() {
  return {
    key: nextRangeKey++,
    inputType: 'ayah',
    surah: null,
    ayahInit: '',
    ayahFinal: '',
    pageInit: '',
    pageFinal: '',
  };
}

function toInt(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
}

// Validates one range row. Returns an error string or null when valid.
function validateRange(range) {
  if (range.inputType === 'page') {
    const init = toInt(range.pageInit);
    const final = toInt(range.pageFinal);
    if (!Number.isInteger(init) || !Number.isInteger(final)) return 'Enter start and end pages.';
    if (init < 1 || final < 1 || init > MAX_PAGE || final > MAX_PAGE) {
      return `Pages must be between 1 and ${MAX_PAGE}.`;
    }
    if (final < init) return 'End page must be on or after start page.';
    return null;
  }

  if (range.surah == null) return 'Pick a surah.';
  const surah = SURAH_BY_NUMBER.get(range.surah);
  const init = toInt(range.ayahInit);
  const final = toInt(range.ayahFinal);
  if (!Number.isInteger(init) || !Number.isInteger(final)) return 'Enter start and end ayahs.';
  if (init < 1 || final < 1) return 'Ayahs must be 1 or greater.';
  if (surah && (init > surah.ayahs || final > surah.ayahs)) {
    return `${surah.name} only has ${surah.ayahs} ayahs.`;
  }
  if (final < init) return 'End ayah must be on or after start ayah.';
  return null;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function FieldLabel({ children }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}

function SurahPicker({ value, onChange }) {
  const [visible, setVisible] = useState(false);
  const selected = value != null ? SURAH_BY_NUMBER.get(value) : null;

  return (
    <View>
      <TouchableOpacity
        style={styles.pickerButton}
        onPress={() => setVisible(true)}
        accessibilityRole="button"
        accessibilityLabel="Pick a surah"
      >
        <Text style={[styles.pickerButtonText, !selected && styles.pickerPlaceholder]} numberOfLines={1}>
          {selected ? `${selected.number}. ${selected.name}` : 'Select surah…'}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.textMuted} />
      </TouchableOpacity>

      <Modal
        animationType="slide"
        transparent
        visible={visible}
        onRequestClose={() => setVisible(false)}
      >
        <Pressable style={styles.pickerOverlay} onPress={() => setVisible(false)}>
          <View style={styles.pickerSheet}>
            <View style={styles.pickerHeader}>
              <Text style={styles.pickerTitle}>Select Surah</Text>
              <TouchableOpacity onPress={() => setVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.text} />
              </TouchableOpacity>
            </View>
            <FlatList
              data={quranSurahs}
              keyExtractor={item => String(item.number)}
              initialNumToRender={20}
              windowSize={15}
              ItemSeparatorComponent={() => <View style={styles.pickerSeparator} />}
              renderItem={({ item }) => {
                const isSelected = item.number === value;
                return (
                  <TouchableOpacity
                    style={[styles.pickerRow, isSelected && styles.pickerRowSelected]}
                    onPress={() => {
                      onChange(item.number);
                      setVisible(false);
                    }}
                  >
                    <Text style={[styles.pickerRowText, isSelected && styles.pickerRowTextSelected]}>
                      {item.number}. {item.name}
                    </Text>
                    <Text style={styles.pickerRowMeta}>{item.ayahs} ayahs</Text>
                    {isSelected && <Ionicons name="checkmark" size={18} color={colors.primary} />}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function RangeEditor({ range, index, typeLabel, onChange, onRemove, canRemove }) {
  const setField = (field, fieldValue) => onChange({ ...range, [field]: fieldValue });

  return (
    <View style={styles.rangeCard}>
      <View style={styles.rangeCardHeader}>
        <Text style={styles.rangeCardTitle}>Range {index + 1}</Text>
        <View style={styles.rangeCardActions}>
          <View style={styles.typeChip}>
            <Text style={styles.typeChipText}>{typeLabel}</Text>
          </View>
          {canRemove && (
            <TouchableOpacity
              onPress={onRemove}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Remove range ${index + 1}`}
              style={styles.removeBtn}
            >
              <Ionicons name="trash-outline" size={17} color={colors.danger} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Ayah / Page toggle */}
      <View style={styles.toggleRow}>
        {['ayah', 'page'].map(mode => (
          <TouchableOpacity
            key={mode}
            style={[styles.toggleBtn, range.inputType === mode && styles.toggleBtnActive]}
            onPress={() => setField('inputType', mode)}
            accessibilityRole="button"
          >
            <Text style={[styles.toggleBtnText, range.inputType === mode && styles.toggleBtnTextActive]}>
              {mode === 'ayah' ? 'Ayahs' : 'Pages'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {range.inputType === 'ayah' ? (
        <View>
          <FieldLabel>Surah</FieldLabel>
          <SurahPicker value={range.surah} onChange={surahNumber => setField('surah', surahNumber)} />
          <View style={styles.ayahRow}>
            <View style={styles.ayahField}>
              <FieldLabel>From ayah</FieldLabel>
              <TextInput
                style={styles.input}
                value={range.ayahInit}
                onChangeText={text => setField('ayahInit', text.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                placeholder="e.g. 1"
                placeholderTextColor={colors.placeholder}
              />
            </View>
            <View style={styles.ayahField}>
              <FieldLabel>To ayah</FieldLabel>
              <TextInput
                style={styles.input}
                value={range.ayahFinal}
                onChangeText={text => setField('ayahFinal', text.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                placeholder="e.g. 5"
                placeholderTextColor={colors.placeholder}
              />
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.ayahRow}>
          <View style={styles.ayahField}>
            <FieldLabel>From page</FieldLabel>
            <TextInput
              style={styles.input}
              value={range.pageInit}
              onChangeText={text => setField('pageInit', text.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              placeholder="1–604"
              placeholderTextColor={colors.placeholder}
            />
          </View>
          <View style={styles.ayahField}>
            <FieldLabel>To page</FieldLabel>
            <TextInput
              style={styles.input}
              value={range.pageFinal}
              onChangeText={text => setField('pageFinal', text.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              placeholder="1–604"
              placeholderTextColor={colors.placeholder}
            />
          </View>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Main form
// ---------------------------------------------------------------------------
export function CreateAssignmentForm({ studentName, onSubmit, onCancel, submitting = false }) {
  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const [typeValue, setTypeValue] = useState('memorization');
  const [typeModalVisible, setTypeModalVisible] = useState(false);
  const [dateAssigned, setDateAssigned] = useState(todayIso);
  const [dateDue, setDateDue] = useState(addDaysToIso(todayIso, 7));
  const [ranges, setRanges] = useState(() => [makeEmptyRange()]);
  const [errors, setErrors] = useState({});

  const selectedType = ASSIGNMENT_TYPES.find(t => t.value === typeValue) ?? ASSIGNMENT_TYPES[0];

  const updateRange = updated => {
    setRanges(prev => prev.map(r => (r.key === updated.key ? updated : r)));
  };

  const addRange = () => setRanges(prev => [...prev, makeEmptyRange()]);

  const removeRange = key => {
    setRanges(prev => (prev.length > 1 ? prev.filter(r => r.key !== key) : prev));
  };

  const setQuickDate = days => {
    setDateDue(addDaysToIso(todayIso, days));
    setErrors(prev => ({ ...prev, dateDue: null }));
  };

  async function handleSubmit() {
    const nextErrors = {};

    if (!isValidIsoDate(dateAssigned)) nextErrors.dateAssigned = 'Use the format YYYY-MM-DD.';
    if (!isValidIsoDate(dateDue)) nextErrors.dateDue = 'Use the format YYYY-MM-DD.';
    if (
      !nextErrors.dateAssigned &&
      !nextErrors.dateDue &&
      dateDue < dateAssigned
    ) {
      nextErrors.dateDue = 'Due date must be on or after the assigned date.';
    }

    const rangeErrs = {};
    ranges.forEach(range => {
      const message = validateRange(range);
      if (message) rangeErrs[range.key] = message;
    });

    setErrors({ ...nextErrors, rangeErrs });
    if (
      Object.keys(nextErrors).length > 0 ||
      Object.keys(rangeErrs).length > 0 ||
      submitting
    ) {
      return;
    }

    const payload = {
      assignment_type: 'QuranRange',
      date_assigned: dateAssigned,
      date_due: dateDue,
      ranges: ranges.map(range => {
        const base = { input_type: range.inputType, log_type: selectedType.log_type };
        if (range.inputType === 'page') {
          return {
            ...base,
            page_init: toInt(range.pageInit),
            page_final: toInt(range.pageFinal),
          };
        }
        return {
          ...base,
          surah: Number(range.surah),
          ayah_init: toInt(range.ayahInit),
          ayah_final: toInt(range.ayahFinal),
        };
      }),
    };

    await onSubmit(payload);
  }

  return (
    <ScrollView
      style={styles.formScroll}
      contentContainerStyle={styles.formContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.formSubtitle}>
        New assignment for <Text style={styles.formSubtitleStrong}>{studentName}</Text>
      </Text>

      {/* Assignment type dropdown */}
      <FieldLabel>Assignment type</FieldLabel>
      <TouchableOpacity
        style={styles.pickerButton}
        onPress={() => setTypeModalVisible(true)}
        accessibilityRole="button"
        accessibilityLabel="Choose assignment type"
      >
        <Text style={styles.pickerButtonText}>{selectedType.label}</Text>
        <Ionicons name="chevron-down" size={16} color={colors.textMuted} />
      </TouchableOpacity>

      <Modal
        animationType="fade"
        transparent
        visible={typeModalVisible}
        onRequestClose={() => setTypeModalVisible(false)}
      >
        <Pressable style={styles.pickerOverlay} onPress={() => setTypeModalVisible(false)}>
          <View style={styles.typeSheet}>
            <Text style={styles.pickerTitle}>Assignment Type</Text>
            {ASSIGNMENT_TYPES.map(option => (
              <TouchableOpacity
                key={option.value}
                style={[styles.typeOptionRow, option.value === typeValue && styles.typeOptionRowSelected]}
                onPress={() => {
                  setTypeValue(option.value);
                  setTypeModalVisible(false);
                }}
              >
                <Text
                  style={[
                    styles.typeOptionText,
                    option.value === typeValue && styles.typeOptionTextSelected,
                  ]}
                >
                  {option.label}
                </Text>
                {option.value === typeValue && (
                  <Ionicons name="checkmark" size={18} color={colors.primary} />
                )}
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>

      {/* Dates */}
      <View style={styles.dueRow}>
        <View style={styles.dueField}>
          <FieldLabel>Start date</FieldLabel>
          <TextInput
            style={[styles.input, errors.dateAssigned && styles.inputError]}
            value={dateAssigned}
            onChangeText={text => {
              setDateAssigned(text);
              setErrors(prev => ({ ...prev, dateAssigned: null }));
            }}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.placeholder}
            autoCapitalize="none"
          />
        </View>
        <View style={styles.dueField}>
          <FieldLabel>Due date</FieldLabel>
          <TextInput
            style={[styles.input, errors.dateDue && styles.inputError]}
            value={dateDue}
            onChangeText={text => {
              setDateDue(text);
              setErrors(prev => ({ ...prev, dateDue: null }));
            }}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.placeholder}
            autoCapitalize="none"
          />
        </View>
      </View>

      <View style={styles.quickDateRow}>
        {[
          { label: 'Today', days: 0 },
          { label: 'Tomorrow', days: 1 },
          { label: '+1 week', days: 7 },
        ].map(preset => (
          <TouchableOpacity
            key={preset.label}
            style={styles.quickDateBtn}
            onPress={() => setQuickDate(preset.days)}
          >
            <Text style={styles.quickDateBtnText}>{preset.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {errors.dateAssigned || errors.dateDue ? (
        <Text style={styles.errorText}>{errors.dateAssigned ?? errors.dateDue}</Text>
      ) : null}

      {/* Ranges */}
      <View style={styles.rangesHeader}>
        <Text style={styles.fieldLabel}>Quran ranges</Text>
        <TouchableOpacity onPress={addRange} style={styles.addRangeBtn} accessibilityRole="button">
          <Ionicons name="add" size={16} color={colors.textOnPrimary} />
          <Text style={styles.addRangeBtnText}>Add range</Text>
        </TouchableOpacity>
      </View>

      {ranges.map((range, idx) => (
        <View key={range.key}>
          <RangeEditor
            range={range}
            index={idx}
            typeLabel={selectedType.label.replace('Quran ', '')}
            onChange={updateRange}
            onRemove={() => removeRange(range.key)}
            canRemove={ranges.length > 1}
          />
          {errors.rangeErrs?.[range.key] ? (
            <Text style={styles.errorText}>{`Range ${idx + 1}: ${errors.rangeErrs[range.key]}`}</Text>
          ) : null}
        </View>
      ))}

      {/* Actions */}
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={styles.cancelBtn}
          onPress={onCancel}
          disabled={submitting}
          accessibilityRole="button"
        >
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
          onPress={handleSubmit}
          disabled={submitting}
          accessibilityRole="button"
        >
          {submitting ? (
            <Text style={styles.submitBtnText}>Saving…</Text>
          ) : (
            <Text style={styles.submitBtnText}>Create Assignment</Text>
          )}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  formScroll: { flex: 1 },
  formContent: { paddingBottom: spacing.xxl },
  formSubtitle: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    marginBottom: spacing.lg,
  },
  formSubtitleStrong: {
    color: colors.text,
    fontWeight: '700',
  },

  fieldLabel: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.textMuted,
    marginBottom: spacing.xs,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },

  input: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    fontSize: fonts.sizes.body,
    color: colors.text,
  },
  inputError: { borderColor: colors.danger },

  pickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  pickerButtonText: {
    fontSize: fonts.sizes.body,
    color: colors.text,
    flex: 1,
  },
  pickerPlaceholder: { color: colors.placeholder },

  pickerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(42, 33, 24, 0.45)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  pickerSheet: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    maxHeight: '75%',
    overflow: 'hidden',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pickerTitle: {
    fontSize: fonts.sizes.subtitle,
    fontWeight: '800',
    color: colors.text,
    marginBottom: 0,
  },
  pickerSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  pickerRowSelected: { backgroundColor: colors.primaryLight },
  pickerRowText: {
    flex: 1,
    fontSize: fonts.sizes.body,
    color: colors.text,
  },
  pickerRowTextSelected: { fontWeight: '700', color: colors.primaryDark },
  pickerRowMeta: {
    fontSize: fonts.sizes.caption,
    color: colors.textMuted,
  },

  typeSheet: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.lg,
  },
  typeOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    marginTop: spacing.sm,
  },
  typeOptionRowSelected: { backgroundColor: colors.primaryLight },
  typeOptionText: {
    fontSize: fonts.sizes.body,
    color: colors.text,
  },
  typeOptionTextSelected: { fontWeight: '700', color: colors.primaryDark },

  dueRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  dueField: { flex: 1 },

  quickDateRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  quickDateBtn: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    backgroundColor: colors.surface,
  },
  quickDateBtnText: {
    fontSize: fonts.sizes.caption,
    color: colors.primaryDark,
    fontWeight: '600',
  },

  errorText: {
    color: colors.danger,
    fontSize: fonts.sizes.caption,
    marginTop: spacing.sm,
  },

  rangesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  addRangeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.primary,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  addRangeBtnText: {
    color: colors.textOnPrimary,
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
  },

  rangeCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  rangeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  rangeCardTitle: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
  },
  rangeCardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  typeChip: {
    backgroundColor: colors.primaryLight,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 2,
  },
  typeChipText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  removeBtn: { padding: spacing.xs },

  toggleRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  toggleBtn: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs + 2,
    backgroundColor: colors.surface,
  },
  toggleBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  toggleBtnText: {
    fontSize: fonts.sizes.caption,
    fontWeight: '600',
    color: colors.textMuted,
  },
  toggleBtnTextActive: { color: colors.primaryDark },

  ayahRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  ayahField: { flex: 1 },

  actionRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  cancelBtnText: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.text,
  },
  submitBtn: {
    flex: 2,
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  submitBtnDisabled: { opacity: 0.6 },
  submitBtnText: {
    fontSize: fonts.sizes.body,
    fontWeight: '700',
    color: colors.textOnPrimary,
  },
});

export default CreateAssignmentForm;