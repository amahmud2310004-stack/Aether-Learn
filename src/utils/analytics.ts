import type { ExamDifficulty, StudySession } from '../types/domain';

export const IDLE_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes idle threshold
export const ONLINE_NOW_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes online badge threshold

/**
 * Formats seconds into human-readable "Xh Ym" string (or "0h 0m" when zero).
 */
export function formatHoursMinutes(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const totalMinutes = Math.floor(safeSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

/**
 * Formats average session length cleanly (e.g. "34m" or "1h 12m").
 */
export function formatDurationShort(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  if (safeSeconds < 60) {
    return `${safeSeconds}s`;
  }
  const totalMinutes = Math.round(safeSeconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/**
 * Checks whether a student was active within the last 2 minutes.
 */
export function isOnlineNow(lastActiveIso: string | null, nowMs: number = Date.now()): boolean {
  if (!lastActiveIso) return false;
  const parsed = Date.parse(lastActiveIso);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed <= ONLINE_NOW_THRESHOLD_MS && nowMs - parsed >= -60_000;
}

/**
 * Determines whether the study tracker should accumulate active seconds at a given tick.
 */
export function shouldCountActiveSecond(
  visibilityState: 'visible' | 'hidden',
  lastInteractionMs: number,
  nowMs: number,
  idleTimeoutMs: number = IDLE_TIMEOUT_MS,
): boolean {
  if (visibilityState !== 'visible') return false;
  return nowMs - lastInteractionMs <= idleTimeoutMs;
}

/**
 * Calculates average session duration in seconds across recorded study sessions.
 */
export function calculateAvgSessionSeconds(sessions: Pick<StudySession, 'duration_seconds'>[]): number {
  if (sessions.length === 0) return 0;
  const total = sessions.reduce((sum, s) => sum + Math.max(0, s.duration_seconds), 0);
  return Math.round(total / sessions.length);
}

/**
 * Calculates total study seconds recorded within the rolling last 7 days.
 */
export function calculateWeeklyStudySeconds(
  sessions: Pick<StudySession, 'login_at' | 'last_active_at' | 'duration_seconds'>[],
  nowMs: number = Date.now(),
): number {
  const cutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  return sessions.reduce((sum, session) => {
    const ts = Date.parse(session.last_active_at || session.login_at);
    if (!Number.isNaN(ts) && ts >= cutoffMs) {
      return sum + Math.max(0, session.duration_seconds);
    }
    return sum;
  }, 0);
}

/**
 * Computes subject-by-subject study breakdown percentages.
 */
export function computeSubjectBreakdown(
  sessions: Pick<StudySession, 'current_subject_id' | 'duration_seconds'>[],
  subjects: Array<{ id: number; title: string; color_accent: string }>,
): Array<{
  subject_id: number;
  subject_title: string;
  color_accent: string;
  seconds: number;
  percentage: number;
}> {
  const totalsBySubject = new Map<number, number>();
  let grandTotal = 0;

  for (const s of sessions) {
    if (s.current_subject_id != null && s.duration_seconds > 0) {
      const next = (totalsBySubject.get(s.current_subject_id) ?? 0) + s.duration_seconds;
      totalsBySubject.set(s.current_subject_id, next);
      grandTotal += s.duration_seconds;
    }
  }

  return subjects
    .map((subj) => {
      const seconds = totalsBySubject.get(subj.id) ?? 0;
      const percentage = grandTotal > 0 ? Math.round((seconds / grandTotal) * 100) : 0;
      return {
        subject_id: subj.id,
        subject_title: subj.title,
        color_accent: subj.color_accent,
        seconds,
        percentage,
      };
    })
    .filter((row) => row.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds);
}

/**
 * Calculates XP awarded for completing an interactive Gemini exam based on score & difficulty.
 */
export function calculateExamXp(
  score: number,
  totalMarks: number,
  difficulty: ExamDifficulty,
): number {
  if (totalMarks <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, score / totalMarks));
  const multiplier = difficulty === 'Boss Level' ? 2.0 : difficulty === 'Standard' ? 1.4 : 1.0;
  const baseXp = Math.round(ratio * 120 * multiplier);
  const completionBonus = 25;
  return baseXp + completionBonus;
}

/**
 * Builds 7-day daily activity buckets for the Tutor attendance analytics chart.
 */
export function buildSevenDayActivity(
  sessions: Array<Pick<StudySession, 'student_id' | 'login_at' | 'duration_seconds'>>,
  studentNames: Map<number, string>,
  nowMs: number = Date.now(),
): Array<{
  date: string;
  label: string;
  total_minutes: number;
  login_events: number;
  by_student: Record<string, number>;
}> {
  const buckets = new Map<
    string,
    { date: string; label: string; total_minutes: number; login_events: number; by_student: Record<string, number> }
  >();

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(nowMs - i * 24 * 60 * 60 * 1000);
    const isoDate = d.toISOString().slice(0, 10);
    const label = `${dayNames[d.getUTCDay()]} ${d.getUTCDate()}`;
    buckets.set(isoDate, {
      date: isoDate,
      label,
      total_minutes: 0,
      login_events: 0,
      by_student: {},
    });
  }

  for (const s of sessions) {
    const isoDate = (s.login_at || '').slice(0, 10);
    const bucket = buckets.get(isoDate);
    if (!bucket) continue;
    const mins = Math.round(Math.max(0, s.duration_seconds) / 60);
    bucket.total_minutes += mins;
    bucket.login_events += 1;
    const studentName = studentNames.get(s.student_id) ?? `Student ${s.student_id}`;
    bucket.by_student[studentName] = (bucket.by_student[studentName] ?? 0) + mins;
  }

  return Array.from(buckets.values());
}
