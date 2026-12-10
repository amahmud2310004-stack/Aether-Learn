import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSevenDayActivity,
  calculateAvgSessionSeconds,
  calculateExamXp,
  calculateWeeklyStudySeconds,
  computeSubjectBreakdown,
  formatDurationShort,
  formatHoursMinutes,
  IDLE_TIMEOUT_MS,
  isOnlineNow,
  ONLINE_NOW_THRESHOLD_MS,
  shouldCountActiveSecond,
} from './analytics';

test('formatHoursMinutes formats seconds into Xh Ym cleanly', () => {
  assert.equal(formatHoursMinutes(0), '0h 0m');
  assert.equal(formatHoursMinutes(3660), '1h 1m');
  assert.equal(formatHoursMinutes(7200), '2h 0m');
  assert.equal(formatHoursMinutes(-50), '0h 0m');
});

test('formatDurationShort handles seconds, minutes, and hours', () => {
  assert.equal(formatDurationShort(45), '45s');
  assert.equal(formatDurationShort(1500), '25m');
  assert.equal(formatDurationShort(3600), '1h');
  assert.equal(formatDurationShort(4500), '1h 15m');
});

test('isOnlineNow returns true only when active within 2 minutes', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const active30sAgo = new Date(now - 30_000).toISOString();
  const activeExactLimit = new Date(now - ONLINE_NOW_THRESHOLD_MS).toISOString();
  const inactive3mAgo = new Date(now - 181_000).toISOString();

  assert.equal(isOnlineNow(active30sAgo, now), true);
  assert.equal(isOnlineNow(activeExactLimit, now), true);
  assert.equal(isOnlineNow(inactive3mAgo, now), false);
  assert.equal(isOnlineNow(null, now), false);
});

test('shouldCountActiveSecond pauses when tab hidden or idle > 3 minutes', () => {
  const now = 1_000_000;
  assert.equal(shouldCountActiveSecond('visible', now - 10_000, now), true);
  assert.equal(shouldCountActiveSecond('visible', now - IDLE_TIMEOUT_MS, now), true);
  assert.equal(shouldCountActiveSecond('visible', now - IDLE_TIMEOUT_MS - 1, now), false);
  assert.equal(shouldCountActiveSecond('hidden', now - 1_000, now), false);
});

test('calculateAvgSessionSeconds and calculateWeeklyStudySeconds aggregate accurately', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const sessions = [
    {
      login_at: new Date(now - 2 * 86400_000).toISOString(),
      last_active_at: new Date(now - 2 * 86400_000 + 1800_000).toISOString(),
      duration_seconds: 1800,
    },
    {
      login_at: new Date(now - 10 * 86400_000).toISOString(),
      last_active_at: new Date(now - 10 * 86400_000 + 3600_000).toISOString(),
      duration_seconds: 3600,
    },
  ];
  assert.equal(calculateAvgSessionSeconds(sessions), 2700);
  assert.equal(calculateWeeklyStudySeconds(sessions, now), 1800);
});

test('computeSubjectBreakdown computes sorted percentages per subject', () => {
  const subjects = [
    { id: 1, title: 'Physics', color_accent: '#00F5D4' },
    { id: 2, title: 'Calculus', color_accent: '#7B2CBF' },
  ];
  const sessions = [
    { current_subject_id: 1, duration_seconds: 1800 },
    { current_subject_id: 2, duration_seconds: 600 },
  ];
  const breakdown = computeSubjectBreakdown(sessions, subjects);
  assert.equal(breakdown.length, 2);
  assert.equal(breakdown[0].subject_title, 'Physics');
  assert.equal(breakdown[0].percentage, 75);
  assert.equal(breakdown[1].percentage, 25);
});

test('calculateExamXp scales properly by difficulty and score', () => {
  assert.equal(calculateExamXp(10, 10, 'Starter'), 145);
  assert.equal(calculateExamXp(10, 10, 'Standard'), 193);
  assert.equal(calculateExamXp(10, 10, 'Boss Level'), 265);
  assert.equal(calculateExamXp(0, 10, 'Starter'), 25);
});

test('buildSevenDayActivity returns 7 daily buckets with student minute breakdowns', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const todayIso = new Date(now).toISOString();
  const names = new Map([[2, 'Maya Chen']]);
  const buckets = buildSevenDayActivity(
    [{ student_id: 2, login_at: todayIso, duration_seconds: 1500 }],
    names,
    now,
  );
  assert.equal(buckets.length, 7);
  const last = buckets[6];
  assert.equal(last.total_minutes, 25);
  assert.equal(last.login_events, 1);
  assert.equal(last.by_student['Maya Chen'], 25);
});
