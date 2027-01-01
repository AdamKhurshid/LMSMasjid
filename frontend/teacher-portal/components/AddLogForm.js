// components/AddLogForm.js
// -----------------------------------------------------------------------------
// Multi-step form for logging or editing a student's recitation session.
// Locks into edit mode whenever a log already exists for today so duplicate
// creation cannot occur.
// -----------------------------------------------------------------------------

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { quranSurahs } from '../data/quran';
import { colors, spacing, radii } from '../constants/theme';

const theme = {
  background:        colors.background,
  backgroundElement: colors.surface,
  text:              colors.text,
};

const SURAH_BY_NUMBER = new Map(quranSurahs.map(s => [s.number, s]));
const REVERSED_SURAHS = [...quranSurahs].reverse();

function resolveSurahName(range) {
  if (range.surahName) return range.surahName;
  const surah = SURAH_BY_NUMBER.get(Number(range.surah));
  return surah ? surah.name : `Surah ${range.surah}`;
}

function normalizeRanges(rawRanges = []) {
  return rawRanges.map(range =>
    range.input_type === 'page'
      ? { ...range }
      : { ...range, surahName: resolveSurahName(range) }
  );
}

function normalizeAttendanceLabel(attendance) {
  if (attendance === 1 || attendance === 'Absent') return 'Absent';
  if (attendance === 2 || attendance === 'Excused Absence' || attendance === 'Excused') {
    return 'Excused Absence';
  }
  return 'Present';
}

export function getTodayLogSummary(logs = [], todayIsoDate) {
  const todayLog = logs.find(log => log.date === todayIsoDate);
  if (!todayLog) {
    return { hasLog: false, status: 'none', label: 'No logs for today', log: null };
  }

  const attendance = todayLog.attendance ?? 0;
  if (attendance === 'Absent' || attendance === 1) {
    return { hasLog: true, status: 'absent', label: 'Absent', log: todayLog };
  }
  if (attendance === 'Excused Absence' || attendance === 2) {
    return { hasLog: true, status: 'excused', label: 'Excused Absence', log: todayLog };
  }
  return { hasLog: true, status: 'present', label: 'Present', log: todayLog };
}

export function TodayLogStatusCard({ logs = [], todayIsoDate, onPressLog }) {
  const summary = getTodayLogSummary(logs, todayIsoDate);

  return (
    <TouchableOpacity
      disabled={!summary.hasLog || !onPressLog}
      onPress={() => summary.hasLog && onPressLog?.(summary.log)}
      style={[
        s.statusCard,
        {
          backgroundColor: theme.backgroundElement,
          borderColor:
            summary.status === 'absent'
              ? colors.error ?? '#B91C1C'
              : summary.status === 'excused'
              ? colors.warning ?? '#B45309'
              : colors.border,
        },
      ]}
    >
      <Text style={[s.statusTitle, { color: theme.text }]}>
        {summary.hasLog ? `Today: ${summary.label}` : 'No logs for today'}
      </Text>
      {summary.hasLog && (summary.status === 'absent' || summary.status === 'excused') && (
        <Text style={[s.statusSub, { color: colors.textMuted }]}>
          Attendance recorded — tap to edit today’s log.
        </Text>
      )}
    </TouchableOpacity>
  );
}

function PickerModal({ visible, items, labelFn, onSelect, onClose, title }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.pickerOverlay}>
        <View style={[s.pickerSheet, { backgroundColor: theme.background }]}>
          <View style={[s.pickerHeader, { borderBottomColor: colors.border }]}>
            <Text style={[s.pickerTitle, { color: theme.text }]}>{title}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8}>
              <Text style={[s.pickerDone, { color: colors.primary }]}>Done</Text>
            </TouchableOpacity>
          </View>
          <FlatList
            data={items}
            keyExtractor={(_, i) => String(i)}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[s.pickerItem, { borderBottomColor: colors.border }]}
                onPress={() => {
                  onSelect(item);
                  onClose();
                }}
              >
                <Text style={{ color: theme.text, fontSize: 16 }}>{labelFn(item)}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      </View>
    </Modal>
  );
}

function SegmentControl({ options, value, onChange }) {
  return (
    <View style={[s.segment, { backgroundColor: theme.backgroundElement }]}>
      {options.map(opt => {
        const active = value === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            style={[
              s.segmentBtn,
              active && { backgroundColor: theme.background, ...segmentActiveShadow },
            ]}
            onPress={() => onChange(opt.value)}
          >
            <Text style={[s.segmentLabel, { color: active ? theme.text : colors.textMuted }]}>
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const segmentActiveShadow = {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.08,
  shadowRadius: 2,
  elevation: 2,
};

function SectionLabel({ text }) {
  return <Text style={s.label}>{text}</Text>;
}

function PrimaryButton({ label, onPress, disabled = false }) {
  return (
    <TouchableOpacity
      style={[s.primaryBtn, disabled && s.primaryBtnDisabled]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={s.primaryBtnText}>{label}</Text>
    </TouchableOpacity>
  );
}

function OutlineButton({ label, onPress }) {
  return (
    <TouchableOpacity style={s.outlineBtn} onPress={onPress}>
      <Text style={s.outlineBtnText}>{label}</Text>
    </TouchableOpacity>
  );
}

export function AddLogForm({
  onSubmit,
  initialData,
  existingTodayLog = null,
  todayLogs = [],
  todayIsoDate = null,
  onRequestEditTodayLog,
  skipAttendanceStep = false,
}) {
  const lockedTodayLog = useMemo(() => {
    // An explicit edit source is authoritative, especially for historical logs.
    if (initialData) return null;
    if (existingTodayLog) return existingTodayLog;
    if (todayIsoDate && Array.isArray(todayLogs) && todayLogs.length > 0) {
      return getTodayLogSummary(todayLogs, todayIsoDate).log;
    }
    return null;
  }, [existingTodayLog, todayLogs, todayIsoDate, initialData]);

  const activeSource = initialData ?? lockedTodayLog ?? null;
  const isEditLocked = Boolean(initialData || lockedTodayLog);
  const lockedLogId = activeSource?.log_id ?? activeSource?.id ?? null;

  const [currentStep, setCurrentStep] = useState(skipAttendanceStep ? 2 : 1);
  const [attendance, setAttendance] = useState(
    normalizeAttendanceLabel(activeSource?.attendance ?? 0)
  );

  const initialSurahObj = activeSource?.surah
    ? SURAH_BY_NUMBER.get(activeSource.surah) ?? null
    : null;

  const [selectedSurah, setSelectedSurah] = useState(initialSurahObj);
  const [ayahStart, setAyahStart]         = useState(activeSource?.ayahStart ?? null);
  const [ayahEnd, setAyahEnd]             = useState(activeSource?.ayahEnd ?? null);
  const [inputType, setInputType]         = useState('ayah');
  const [pageStart, setPageStart]         = useState('');
  const [pageEnd, setPageEnd]             = useState('');
  const [readingType, setReadingType]     = useState(activeSource?.type ?? 'Memorization');
  const [selectedGrade, setGrade]         = useState(activeSource?.grade ?? 'pass');
  const [behavior, setBehavior]           = useState(activeSource?.behavior ?? 5);
  const [assignments, setAssignments]     = useState(
    activeSource?.comments ?? activeSource?.assignments ?? ''
  );
  const [ranges, setRanges]                 = useState(() => normalizeRanges(activeSource?.ranges));

  const [surahModalVisible,     setSurahModalVisible]     = useState(false);
  const [startAyahModalVisible, setStartAyahModalVisible] = useState(false);
  const [endAyahModalVisible,   setEndAyahModalVisible]   = useState(false);
  const [isSubmitting,          setIsSubmitting]          = useState(false);

  useEffect(() => {
    const nextAttendance = normalizeAttendanceLabel(activeSource?.attendance ?? 0);
    const nextIsAbsent =
      nextAttendance === 'Absent' || nextAttendance === 'Excused Absence';

    setCurrentStep(skipAttendanceStep && !nextIsAbsent ? 2 : 1);
    setAttendance(nextAttendance);
    setSelectedSurah(
      activeSource?.surah ? SURAH_BY_NUMBER.get(activeSource.surah) ?? null : null
    );
    setAyahStart(activeSource?.ayahStart ?? null);
    setAyahEnd(activeSource?.ayahEnd ?? null);
    setInputType('ayah');
    setPageStart('');
    setPageEnd('');
    setReadingType(activeSource?.type ?? 'Memorization');
    setGrade(activeSource?.grade ?? 'pass');
    setBehavior(activeSource?.behavior ?? 5);
    setAssignments(activeSource?.comments ?? activeSource?.assignments ?? '');
    setRanges(normalizeRanges(activeSource?.ranges));
  }, [activeSource, skipAttendanceStep]);

  const ayahStartOptions = useMemo(() => {
    if (!selectedSurah) return [];
    return Array.from({ length: selectedSurah.ayahs }, (_, i) => i + 1);
  }, [selectedSurah]);

  const ayahEndOptions = useMemo(() => {
    if (!selectedSurah) return [];
    const start = ayahStart ?? 1;
    return Array.from({ length: selectedSurah.ayahs - start + 1 }, (_, i) => start + i);
  }, [selectedSurah, ayahStart]);

  const isAbsent = attendance === 'Absent' || attendance === 'Excused Absence';
  const canStep2 = ranges.length > 0;

  const canAddRangeAyah =
    selectedSurah !== null &&
    ayahStart !== null &&
    ayahEnd !== null &&
    ayahEnd >= ayahStart;

  const isValidPageNumber = val => {
    if (val === '' || val === null || val === undefined) return false;
    const n = Number(val);
    return Number.isInteger(n) && n >= 1 && n <= 604;
  };

  const pageStartNum = Number(pageStart);
  const pageEndNum = Number(pageEnd);
  const canAddRangePage =
    isValidPageNumber(pageStart) &&
    isValidPageNumber(pageEnd) &&
    pageEndNum >= pageStartNum;

  const pageValidationError = useMemo(() => {
    if (inputType !== 'page' || (!pageStart && !pageEnd)) return null;
    if (pageStart && !isValidPageNumber(pageStart)) return 'Starting page must be 1–604.';
    if (pageEnd && !isValidPageNumber(pageEnd)) return 'Ending page must be 1–604.';
    if (pageStart && pageEnd && pageEndNum < pageStartNum) {
      return 'Ending page must be greater than or equal to starting page.';
    }
    return null;
  }, [inputType, pageStart, pageEnd, pageStartNum, pageEndNum]);

  const canAddRange = inputType === 'ayah' ? canAddRangeAyah : canAddRangePage;

  const hasPendingRangeInput =
    inputType === 'ayah'
      ? Boolean(selectedSurah || ayahStart || ayahEnd)
      : Boolean(pageStart || pageEnd);

  const buildPendingRange = () =>
    inputType === 'ayah'
      ? {
          input_type: 'ayah',
          log_type: readingType === 'Memorization' ? 1 : 2,
          passed: selectedGrade === 'pass',
          surah: selectedSurah.number,
          surahName: selectedSurah.name,
          ayah_init: ayahStart,
          ayah_final: ayahEnd,
        }
      : {
          input_type: 'page',
          log_type: readingType === 'Memorization' ? 1 : 2,
          passed: selectedGrade === 'pass',
          page_init: pageStartNum,
          page_final: pageEndNum,
        };

  const clearRangeInputs = () => {
    setSelectedSurah(null);
    setAyahStart(null);
    setAyahEnd(null);
    setPageStart('');
    setPageEnd('');
    setReadingType('Memorization');
    setGrade('pass');
  };

  const handleAddRange = () => {
    if (!canAddRange) return;
    setRanges(prev => [buildPendingRange(), ...prev]);
    clearRangeInputs();
  };

  const removeRange = index => {
    setRanges(prev => prev.filter((_, i) => i !== index));
  };

  function resetForm() {
    clearRangeInputs();
    setInputType('ayah');
    setBehavior(5);
    setAttendance('Present');
    setAssignments('');
    setCurrentStep(skipAttendanceStep ? 2 : 1);
  }

  async function submitPayload(overrideAttendance = attendance) {
    if (isSubmitting) return;

    if (!isEditLocked && lockedTodayLog) {
      Alert.alert(
        'Log Already Exists',
        'A log already exists for today. Editing the existing log instead.'
      );
      onRequestEditTodayLog?.(lockedTodayLog);
      return;
    }

    const absent =
      overrideAttendance === 'Absent' || overrideAttendance === 'Excused Absence';

    setIsSubmitting(true);
    try {
      await onSubmit({
        mode: isEditLocked ? 'update' : 'create',
        log_id: lockedLogId,
        attendance: overrideAttendance,
        behavior: absent ? null : behavior,
        type: readingType,
        comments: assignments.trim(),
        ranges: absent ? [] : ranges,
      });
      if (!isEditLocked) {
        resetForm();
      }
    } catch {
      // The screen reports the error. Keep the entered values so the teacher
      // can correct the request and retry without losing work.
    } finally {
      setIsSubmitting(false);
    }
  }

  function proceedFromStep2() {
    setCurrentStep(3);
  }

  function handleNext() {
    if (currentStep === 1) {
      if (isAbsent) {
        submitPayload(attendance);
      } else {
        setCurrentStep(2);
      }
      return;
    }

    if (currentStep === 2) {
      if (hasPendingRangeInput && canAddRange) {
        Alert.alert(
          'Unadded Range',
          'You have a completed range that has not been added yet. Include it before continuing?',
          [
            {
              text: 'Discard Draft',
              style: 'destructive',
              onPress: () => {
                clearRangeInputs();
                if (canStep2) proceedFromStep2();
              },
            },
            {
              text: 'Add & Continue',
              onPress: () => {
                setRanges(prev => [buildPendingRange(), ...prev]);
                clearRangeInputs();
                proceedFromStep2();
              },
            },
          ]
        );
        return;
      }

      if (canStep2) {
        proceedFromStep2();
      }
    }
  }

  function handleBack() {
    if (currentStep === 2 && !skipAttendanceStep) setCurrentStep(1);
    if (currentStep === 3) setCurrentStep(2);
  }

  function StepDots() {
    return (
      <View style={s.stepDots}>
        {[1, 2, 3].map(n => (
          <View
            key={n}
            style={[
              s.dot,
              {
                backgroundColor:
                  n === currentStep
                    ? colors.primary
                    : n < currentStep
                    ? colors.primaryLight
                    : colors.border,
                width: n === currentStep ? 20 : 8,
              },
            ]}
          />
        ))}
      </View>
    );
  }

  return (
    <View>
      {lockedTodayLog && (
        <View style={[s.lockBanner, { borderColor: colors.primary, backgroundColor: theme.backgroundElement }]}>
          <Text style={[s.lockBannerTitle, { color: theme.text }]}>
            Today’s log already exists
          </Text>
          <Text style={[s.lockBannerBody, { color: colors.textMuted }]}>
            The student was already marked as {normalizeAttendanceLabel(lockedTodayLog.attendance)}. You can edit the existing log instead of creating a new one.
          </Text>
        </View>
      )}

      {!isAbsent && <StepDots />}

      {currentStep === 1 && (
        <View>
          <SectionLabel text="Attendance" />
          <SegmentControl
            options={[
              { label: 'Present', value: 'Present' },
              { label: 'Absent',  value: 'Absent' },
              { label: 'Excused', value: 'Excused Absence' },
            ]}
            value={attendance}
            onChange={setAttendance}
          />
          <PrimaryButton
            label={
              isSubmitting
                ? 'Saving…'
                : isAbsent
                ? isEditLocked
                  ? 'Save Changes'
                  : 'Submit Log'
                : 'Next →'
            }
            disabled={isSubmitting}
            onPress={handleNext}
          />
        </View>
      )}

      {currentStep === 2 && !isAbsent && (
        <View>
          {ranges.length > 0 && (
            <View style={{ marginBottom: spacing.md }}>
              <SectionLabel text={`Ranges Added (${ranges.length})`} />
              {ranges.map((range, index) => (
                <View
                  key={`${range.input_type}-${range.surah ?? range.page_init}-${index}`}
                  style={[
                    s.rangeCard,
                    { backgroundColor: theme.backgroundElement, borderColor: colors.border },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[s.rangeCardTitle, { color: theme.text }]}>
                      {range.input_type === 'page'
                        ? `Page ${range.page_init}-${range.page_final}`
                        : `${resolveSurahName(range)} · ${range.ayah_init}-${range.ayah_final}`}
                    </Text>
                    <Text style={[s.rangeCardSubtitle, { color: colors.textMuted }]}>
                      {range.log_type === 1 ? 'Memorization' : 'Review'} ·{' '}
                      {range.passed ? 'Pass ✓' : 'Fail ✗'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={s.rangeCardRemove}
                    onPress={() => removeRange(index)}
                    hitSlop={8}
                  >
                    <Text style={s.rangeCardRemoveText}>✕</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          <View style={[s.rangeFormBox, { borderColor: colors.border }]}>
            <SectionLabel text="Log By" />
            <SegmentControl
              options={[
                { label: 'Ayah', value: 'ayah' },
                { label: 'Page', value: 'page' },
              ]}
              value={inputType}
              onChange={setInputType}
            />

            {inputType === 'ayah' ? (
              <>
                <SectionLabel text="Surah" />
                <TouchableOpacity
                  style={[
                    s.picker,
                    { backgroundColor: theme.backgroundElement, borderColor: colors.border },
                  ]}
                  onPress={() => setSurahModalVisible(true)}
                >
                  <Text style={{ color: selectedSurah ? theme.text : colors.textMuted, fontSize: 15 }}>
                    {selectedSurah
                      ? `${selectedSurah.number}. ${selectedSurah.name}`
                      : 'Select Surah'}
                  </Text>
                  <Text style={{ color: colors.textMuted }}>›</Text>
                </TouchableOpacity>

                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <SectionLabel text="Ayah Start" />
                    <TouchableOpacity
                      style={[
                        s.picker,
                        { backgroundColor: theme.backgroundElement, borderColor: colors.border },
                        !selectedSurah && s.pickerDisabled,
                      ]}
                      onPress={() => selectedSurah && setStartAyahModalVisible(true)}
                      disabled={!selectedSurah}
                    >
                      <Text style={{ color: ayahStart ? theme.text : colors.textMuted, fontSize: 15 }}>
                        {ayahStart ?? 'Select'}
                      </Text>
                      <Text style={{ color: colors.textMuted }}>›</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={{ flex: 1 }}>
                    <SectionLabel text="Ayah End" />
                    <TouchableOpacity
                      style={[
                        s.picker,
                        { backgroundColor: theme.backgroundElement, borderColor: colors.border },
                        !ayahStart && s.pickerDisabled,
                      ]}
                      onPress={() => ayahStart && setEndAyahModalVisible(true)}
                      disabled={!ayahStart}
                    >
                      <Text style={{ color: ayahEnd ? theme.text : colors.textMuted, fontSize: 15 }}>
                        {ayahEnd ?? 'Select'}
                      </Text>
                      <Text style={{ color: colors.textMuted }}>›</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </>
            ) : (
              <>
                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <SectionLabel text="Starting Page" />
                    <TextInput
                      style={[
                        s.pageInput,
                        {
                          backgroundColor: theme.backgroundElement,
                          color: theme.text,
                          borderColor: colors.border,
                        },
                      ]}
                      placeholder="1–604"
                      placeholderTextColor={colors.textMuted}
                      keyboardType="number-pad"
                      maxLength={3}
                      value={pageStart}
                      onChangeText={t => setPageStart(t.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <SectionLabel text="Ending Page" />
                    <TextInput
                      style={[
                        s.pageInput,
                        {
                          backgroundColor: theme.backgroundElement,
                          color: theme.text,
                          borderColor: colors.border,
                        },
                      ]}
                      placeholder="1–604"
                      placeholderTextColor={colors.textMuted}
                      keyboardType="number-pad"
                      maxLength={3}
                      value={pageEnd}
                      onChangeText={t => setPageEnd(t.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                </View>
                {pageValidationError && (
                  <Text style={s.validationText}>{pageValidationError}</Text>
                )}
              </>
            )}

            <SectionLabel text="Session Type" />
            <SegmentControl
              options={[
                { label: 'Memorization', value: 'Memorization' },
                { label: 'Review', value: 'Review' },
              ]}
              value={readingType}
              onChange={setReadingType}
            />

            <SectionLabel text="Grade" />
            <SegmentControl
              options={[
                { label: 'Pass ✓', value: 'pass' },
                { label: 'Fail ✗', value: 'fail' },
              ]}
              value={selectedGrade}
              onChange={setGrade}
            />

            <TouchableOpacity
              style={[s.addRangeBtn, !canAddRange && s.addRangeBtnDisabled]}
              onPress={handleAddRange}
              disabled={!canAddRange}
            >
              <Text style={[s.addRangeBtnText, !canAddRange && s.addRangeBtnTextDisabled]}>
                + Add Range
              </Text>
            </TouchableOpacity>
          </View>

          <SectionLabel text="Behavior" />
          <View style={s.behaviorRow}>
            {[1, 2, 3, 4, 5].map(score => (
              <TouchableOpacity
                key={score}
                style={[
                  s.behaviorBtn,
                  {
                    backgroundColor:
                      behavior === score ? colors.primary : theme.backgroundElement,
                    borderColor: behavior === score ? colors.primary : colors.border,
                  },
                ]}
                onPress={() => setBehavior(score)}
              >
                <Text
                  style={[
                    s.behaviorLabel,
                    { color: behavior === score ? '#fff' : colors.textMuted },
                  ]}
                >
                  {score}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={[s.row, { marginTop: spacing.xl }]}>
            {!skipAttendanceStep && <OutlineButton label="← Back" onPress={handleBack} />}
            <View style={{ flex: 2 }}>
              <PrimaryButton
                label="Next →"
                onPress={handleNext}
                disabled={!canStep2 && !canAddRange}
              />
            </View>
          </View>
        </View>
      )}

      {currentStep === 3 && !isAbsent && (
        <View>
          <SectionLabel text="Assignments & Comments" />
          <TextInput
            style={[
              s.textArea,
              {
                backgroundColor: theme.backgroundElement,
                color: theme.text,
                borderColor: colors.border,
              },
            ]}
            placeholder="Enter homework, targets, or observations…"
            placeholderTextColor={colors.textMuted}
            multiline
            numberOfLines={5}
            value={assignments}
            onChangeText={setAssignments}
          />

          <View style={[s.row, { marginTop: spacing.xl }]}>
            <OutlineButton label="← Back" onPress={handleBack} />
            <View style={{ flex: 2 }}>
              <PrimaryButton
                label={
                  isSubmitting
                    ? 'Saving…'
                    : isEditLocked
                    ? 'Save Changes'
                    : 'Submit Log'
                }
                disabled={isSubmitting}
                onPress={() => submitPayload(attendance)}
              />
            </View>
          </View>
        </View>
      )}

      <PickerModal
        visible={surahModalVisible}
        items={REVERSED_SURAHS}
        labelFn={s2 => `${s2.number}. ${s2.name}`}
        onSelect={s2 => {
          setSelectedSurah(s2);
          setAyahStart(null);
          setAyahEnd(null);
        }}
        onClose={() => setSurahModalVisible(false)}
        title="Select Surah"
      />
      <PickerModal
        visible={startAyahModalVisible}
        items={ayahStartOptions}
        labelFn={n => String(n)}
        onSelect={n => {
          setAyahStart(n);
          setAyahEnd(null);
        }}
        onClose={() => setStartAyahModalVisible(false)}
        title="Select Starting Ayah"
      />
      <PickerModal
        visible={endAyahModalVisible}
        items={ayahEndOptions}
        labelFn={n => String(n)}
        onSelect={setAyahEnd}
        onClose={() => setEndAyahModalVisible(false)}
        title="Select Ending Ayah"
      />
    </View>
  );
}

const s = StyleSheet.create({
  lockBanner: { borderWidth: 1, borderRadius: radii.lg, padding: spacing.md, marginBottom: spacing.md },
  lockBannerTitle: { fontSize: 14, fontWeight: '700' },
  lockBannerBody: { fontSize: 12, marginTop: 2 },
  statusCard: { borderWidth: 1, borderRadius: radii.lg, padding: spacing.md, marginBottom: spacing.md },
  statusTitle: { fontSize: 15, fontWeight: '700' },
  statusSub: { fontSize: 13, marginTop: 4 },
  stepDots: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.lg, alignSelf: 'center' },
  dot: { height: 8, borderRadius: radii.pill },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  segment: { flexDirection: 'row', borderRadius: radii.lg, padding: 4 },
  segmentBtn: { flex: 1, paddingVertical: 10, borderRadius: radii.md, alignItems: 'center' },
  segmentLabel: { fontSize: 14, fontWeight: '600' },
  picker: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
    borderRadius: radii.lg,
    borderWidth: 1,
  },
  pickerDisabled: { opacity: 0.4 },
  row: { flexDirection: 'row', gap: spacing.md },
  pageInput: { padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, fontSize: 15 },
  validationText: { color: colors.error ?? '#B91C1C', fontSize: 12, marginTop: spacing.xs ?? 4 },
  rangeFormBox: { borderWidth: 1, borderRadius: radii.lg, padding: spacing.md, marginTop: spacing.sm },
  addRangeBtn: {
    marginTop: spacing.lg,
    paddingVertical: 12,
    borderRadius: radii.lg,
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
  },
  addRangeBtnDisabled: { backgroundColor: colors.disabled },
  addRangeBtnText: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  addRangeBtnTextDisabled: { color: colors.textMuted },
  rangeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rangeCardTitle: { fontSize: 15, fontWeight: '700' },
  rangeCardSubtitle: { fontSize: 13, marginTop: 2 },
  rangeCardRemove: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.sm,
  },
  rangeCardRemoveText: { color: colors.textMuted, fontSize: 16, fontWeight: '700' },
  behaviorRow: { flexDirection: 'row', gap: spacing.sm },
  behaviorBtn: { flex: 1, paddingVertical: 12, borderRadius: radii.lg, alignItems: 'center', borderWidth: 1 },
  behaviorLabel: { fontSize: 16, fontWeight: '700' },
  textArea: {
    borderRadius: radii.lg,
    padding: spacing.md,
    minHeight: 120,
    textAlignVertical: 'top',
    fontSize: 15,
    borderWidth: 1,
    lineHeight: 22,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    padding: spacing.lg,
    borderRadius: radii.lg,
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  primaryBtnDisabled: { backgroundColor: colors.disabled },
  primaryBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  outlineBtn: {
    flex: 1,
    padding: spacing.lg,
    borderRadius: radii.lg,
    alignItems: 'center',
    marginTop: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  outlineBtnText: { color: colors.textMuted, fontSize: 16, fontWeight: '600' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  pickerSheet: { maxHeight: '60%', borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl },
  pickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTitle: { fontSize: 17, fontWeight: '700' },
  pickerDone: { fontSize: 16, fontWeight: '600' },
  pickerItem: { padding: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
});