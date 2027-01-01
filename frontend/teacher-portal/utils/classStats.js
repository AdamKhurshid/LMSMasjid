import { getClassMode } from './classMode';

const UNIFIED_METRICS = [
  {
    key: 'avg_unexcused_absence_pct',
    aliases: ['unexcused_absence_pct', 'avg_absence_pct'],
    label: 'Average Unexcused Absence',
    suffix: '%',
  },
  {
    key: 'avg_memorized_pages',
    aliases: ['memorized_pages'],
    label: 'Memorized Pages',
  },
  {
    key: 'avg_reviewed_pages',
    aliases: ['reviewed_pages'],
    label: 'Reviewed Pages',
  },
  {
    key: 'avg_behavior',
    aliases: ['behavior'],
    label: 'Behavior',
  },
  {
    key: 'avg_score',
    aliases: ['avg_assignment_score', 'assignment_score'],
    label: 'Average Score',
  },
];

export function formatMetric(value, suffix = '') {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'object' ||
    typeof value === 'boolean' ||
    Number.isNaN(Number(value))
  ) {
    return 'N/A';
  }
  return `${value}${suffix}`;
}

function readMetric(block, metric) {
  if (!block || typeof block !== 'object') return { found: false, value: null };
  const keys = [metric.key, ...(metric.aliases ?? [])];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(block, key)) {
      return { found: true, value: block[key] };
    }
  }
  return { found: false, value: null };
}

function readUnifiedValue(source, metric) {
  // The new flat response is authoritative. For older hybrid payloads, prefer
  // the log block for absence/behavior before considering assignment aliases.
  if (Object.prototype.hasOwnProperty.call(source, metric.key)) {
    return source[metric.key];
  }

  const log = readMetric(source.log_stats, metric);
  if (
    (metric.key === 'avg_unexcused_absence_pct' || metric.key === 'avg_behavior') &&
    log.found
  ) {
    return log.value;
  }

  const flat = readMetric(source, metric);
  if (flat.found) return flat.value;

  const assignment = readMetric(source.assignment_stats, metric);
  if (assignment.found) return assignment.value;

  return log.found ? log.value : null;
}

// Every consumer renders the same five tiles, regardless of class mode. Missing
// values remain N/A through formatMetric.
export function getUnifiedStats(stats) {
  const source = stats && typeof stats === 'object' ? stats : {};
  return UNIFIED_METRICS.map(metric => ({
    label: metric.label,
    value: formatMetric(readUnifiedValue(source, metric), metric.suffix ?? ''),
  }));
}

// Compatibility wrapper for callers that already expect a mode and groups.
// There is intentionally only one group; assignment/log panels are no longer
// used for statistics display.
export function getStatGroups(stats, fallbackSource) {
  const mode = getClassMode(stats, fallbackSource);
  return {
    mode,
    groups: [{ key: 'unified', title: 'Statistics', items: getUnifiedStats(stats) }],
  };
}

export function getCommonClassStats(stats, classId) {
  const source = stats && typeof stats === 'object' ? stats : {};
  return [
    { label: 'Class ID', value: formatMetric(source.class_id ?? classId) },
    { label: 'Total Students', value: formatMetric(source.student_count) },
    { label: 'Active Students', value: formatMetric(source.active_student_count) },
  ];
}
