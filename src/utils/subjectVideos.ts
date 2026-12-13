import type { SubjectVideoKey, WeekdayKey } from '../types/domain';

export interface SubjectVideoPreset {
  key: SubjectVideoKey;
  label: string;
  shortLabel: string;
  subtitle: string;
  videoUrl: string;
  accentColor: string;
}

export const SUBJECT_VIDEOS: readonly SubjectVideoPreset[] = [
  {
    key: 'physics',
    label: 'Physics & Space',
    shortLabel: 'Physics',
    subtitle: 'Voxel rocket launch, solar system, prism optics & atoms',
    videoUrl: '/assets/aistudio/physics_929b5f7b.mp4',
    accentColor: '#006673',
  },
  {
    key: 'math',
    label: 'Mathematics & Geometry',
    shortLabel: 'Math',
    subtitle: 'Compass geometry, sine waves, formulas & infinity grid',
    videoUrl: '/assets/aistudio/Math_3f2b2246.mp4',
    accentColor: '#0284C7',
  },
  {
    key: 'biology',
    label: 'Biology & Life Science',
    shortLabel: 'Biology',
    subtitle: 'Human heart, DNA helix, plant cell & circulatory flow',
    videoUrl: '/assets/aistudio/biology_36893eb5.mp4',
    accentColor: '#D5563E',
  },
  {
    key: 'bangla',
    label: 'Bangla & Heritage',
    shortLabel: 'Bangla',
    subtitle: 'Sundarbans Royal Bengal Tiger, Shaheed Minar & culture',
    videoUrl: '/assets/aistudio/Tiger_walking_in_mangrove_forest_ee0d6d5b_1080p_f40ab82e.mp4',
    accentColor: '#10B981',
  },
] as const;

export const VALID_VIDEO_KEYS = new Set<SubjectVideoKey>([
  'physics',
  'math',
  'biology',
  'bangla',
]);

export interface WeekdayMeta {
  key: WeekdayKey;
  fullName: string;
  jsDay: number; // 0 = Sunday .. 6 = Saturday
}

export const WEEKDAYS: readonly WeekdayMeta[] = [
  { key: 'Sat', fullName: 'Saturday', jsDay: 6 },
  { key: 'Sun', fullName: 'Sunday', jsDay: 0 },
  { key: 'Mon', fullName: 'Monday', jsDay: 1 },
  { key: 'Tue', fullName: 'Tuesday', jsDay: 2 },
  { key: 'Wed', fullName: 'Wednesday', jsDay: 3 },
  { key: 'Thu', fullName: 'Thursday', jsDay: 4 },
  { key: 'Fri', fullName: 'Friday', jsDay: 5 },
] as const;

const WEEKDAY_ORDER = new Map<WeekdayKey, number>(WEEKDAYS.map((d, idx) => [d.key, idx]));
const WEEKDAY_LOOKUP = new Map<string, WeekdayKey>([
  ['sat', 'Sat'],
  ['saturday', 'Sat'],
  ['sun', 'Sun'],
  ['sunday', 'Sun'],
  ['mon', 'Mon'],
  ['monday', 'Mon'],
  ['tue', 'Tue'],
  ['tues', 'Tue'],
  ['tuesday', 'Tue'],
  ['wed', 'Wed'],
  ['wednesday', 'Wed'],
  ['thu', 'Thu'],
  ['thur', 'Thu'],
  ['thurs', 'Thu'],
  ['thursday', 'Thu'],
  ['fri', 'Fri'],
  ['friday', 'Fri'],
]);

/**
 * Resolves any stored video_theme or legacy icon_theme into one of the 4 official
 * subject videos.
 */
export function resolveSubjectVideo(
  videoTheme?: string | null,
  iconTheme?: string | null,
): SubjectVideoPreset {
  const candidates = [videoTheme, iconTheme]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  for (const candidate of candidates) {
    const direct = SUBJECT_VIDEOS.find((v) => v.key === candidate);
    if (direct) return direct;
    if (candidate === 'literature' || candidate === 'bangladesh' || candidate === 'heritage') {
      return SUBJECT_VIDEOS[3];
    }
    if (candidate === 'chemistry') {
      return SUBJECT_VIDEOS[2];
    }
    if (candidate === 'cs') {
      return SUBJECT_VIDEOS[1];
    }
  }

  return SUBJECT_VIDEOS[0];
}

export function normalizeVideoTheme(input: unknown, fallback: SubjectVideoKey = 'physics'): SubjectVideoKey {
  const raw = String(input || '').trim().toLowerCase() as SubjectVideoKey;
  if (VALID_VIDEO_KEYS.has(raw)) return raw;
  return resolveSubjectVideo(raw, fallback).key;
}

/**
 * Validates, deduplicates, and sorts weekday keys in canonical Saturday-to-Friday order.
 */
export function normalizeTeachingDays(input: unknown): WeekdayKey[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<WeekdayKey>();
  for (const item of input) {
    const normalized = WEEKDAY_LOOKUP.get(String(item || '').trim().toLowerCase());
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen).sort(
    (a, b) => (WEEKDAY_ORDER.get(a) ?? 99) - (WEEKDAY_ORDER.get(b) ?? 99),
  );
}

/**
 * Formats an array of teaching days into a readable full-name list (e.g. "Sunday, Tuesday & Thursday").
 */
export function formatTeachingDaysList(days: WeekdayKey[] | undefined | null): string {
  const normalized = normalizeTeachingDays(days ?? []);
  if (normalized.length === 0) return 'Schedule not set yet';
  const fullNames = normalized.map(
    (k) => WEEKDAYS.find((w) => w.key === k)?.fullName ?? k,
  );
  if (fullNames.length === 1) return fullNames[0];
  if (fullNames.length === 2) return `${fullNames[0]} & ${fullNames[1]}`;
  return `${fullNames.slice(0, -1).join(', ')} & ${fullNames[fullNames.length - 1]}`;
}

/**
 * Parses a tutor's multi-line syllabus text into clean, stripped topic lines.
 */
export function parseSyllabusItems(syllabusText?: string | null): string[] {
  if (!syllabusText) return [];
  return syllabusText
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^([-*•▪◦]+|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Computes a friendly "Next class" label relative to the given date.
 */
export function getNextClassLabel(
  days: WeekdayKey[] | undefined | null,
  referenceDate: Date = new Date(),
): string | null {
  const normalized = normalizeTeachingDays(days ?? []);
  if (normalized.length === 0) return null;

  const todayJsDay = referenceDate.getDay();
  const activeJsDays = new Set(
    normalized
      .map((k) => WEEKDAYS.find((w) => w.key === k)?.jsDay)
      .filter((n): n is number => typeof n === 'number'),
  );

  for (let offset = 0; offset < 7; offset += 1) {
    const checkDay = (todayJsDay + offset) % 7;
    if (activeJsDays.has(checkDay)) {
      const meta = WEEKDAYS.find((w) => w.jsDay === checkDay);
      if (offset === 0) return `Class today (${meta?.fullName ?? ''})`;
      if (offset === 1) return `Next class tomorrow (${meta?.fullName ?? ''})`;
      return `Next class on ${meta?.fullName ?? ''}`;
    }
  }
  return null;
}
