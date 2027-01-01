// Shared class-mode helpers. Classes created before mode flags were introduced
// retain the original assignment-only behavior.
const FLAT_ASSIGNMENT_KEYS = [
  'avg_attendance_pct',
  'attendance_pct',
  'avg_score',
  'avg_assignment_score',
];
const FLAT_LOG_KEYS = [
  'avg_unexcused_absence_pct',
  'unexcused_absence_pct',
  'avg_behavior',
  'behavior',
];

function hasAnyKey(source, keys) {
  return keys.some(key => Object.prototype.hasOwnProperty.call(source, key));
}

export function getClassMode(...sources) {
  const validSources = sources.filter(source => source && typeof source === 'object');

  let assignmentBased;
  let logBased;

  // Explicit API flags are the most reliable source of truth.
  for (const source of validSources) {
    if (assignmentBased === undefined && typeof source.is_assignment_based === 'boolean') {
      assignmentBased = source.is_assignment_based;
    }
    if (logBased === undefined && typeof source.is_log_based === 'boolean') {
      logBased = source.is_log_based;
    }
  }

  // Some API serializers expose class_type instead of the two booleans.
  if (assignmentBased === undefined && logBased === undefined) {
    for (const source of validSources) {
      const classType = source.class_type ?? source.classType;
      if (classType === 'hybrid') {
        assignmentBased = true;
        logBased = true;
        break;
      }
      if (classType === 'log' || classType === 'log_based') {
        assignmentBased = false;
        logBased = true;
        break;
      }
      if (classType === 'assignment' || classType === 'assignment_based') {
        assignmentBased = true;
        logBased = false;
        break;
      }
    }
  }

  // Nested stats explicitly identify the available modes. Flat stats are a
  // legacy fallback: the current assignment API can also return absence
  // metrics, so a mixture of flat assignment and log keys is not enough to
  // claim a hybrid class. A flat payload with only log-specific metrics can
  // still identify a log-only legacy class.
  const statsSources = validSources.filter(source =>
    Object.prototype.hasOwnProperty.call(source, 'assignment_stats') ||
    Object.prototype.hasOwnProperty.call(source, 'log_stats')
  );
  const hasAssignmentStats = statsSources.some(source => source.assignment_stats != null);
  const hasLogStats = statsSources.some(source => source.log_stats != null);
  const hasNestedStats = hasAssignmentStats || hasLogStats;
  const hasFlatAssignmentStats = validSources.some(source =>
    hasAnyKey(source, FLAT_ASSIGNMENT_KEYS)
  );
  const hasFlatLogStats = validSources.some(source =>
    hasAnyKey(source, FLAT_LOG_KEYS)
  );
  const hasAssignmentEvidence =
    hasAssignmentStats || (!hasNestedStats && hasFlatAssignmentStats);
  const hasLogEvidence =
    hasLogStats || (!hasNestedStats && hasFlatLogStats && !hasFlatAssignmentStats);

  if (assignmentBased === undefined && hasAssignmentEvidence) assignmentBased = true;
  if (logBased === undefined && hasLogEvidence) logBased = true;

  // If only one flag is known and there is no evidence for the other mode,
  // use the legacy single-flag complement.
  if (assignmentBased === undefined && logBased !== undefined) {
    assignmentBased = !logBased;
  }
  if (logBased === undefined && assignmentBased !== undefined) {
    logBased = !assignmentBased;
  }

  // If neither flag nor evidence is available, retain the legacy default.
  if (assignmentBased === undefined) assignmentBased = hasAssignmentEvidence;
  if (logBased === undefined) logBased = hasLogEvidence;

  // The API requires at least one mode. Keep the UI usable if a malformed old
  // payload contains two false flags.
  if (!assignmentBased && !logBased) assignmentBased = true;

  const mode = assignmentBased && logBased ? 'hybrid' : logBased ? 'log' : 'assignment';
  const label = mode === 'hybrid' ? 'Hybrid' : mode === 'log' ? 'Log' : 'Assignment';

  return { assignmentBased, logBased, mode, label };
}
