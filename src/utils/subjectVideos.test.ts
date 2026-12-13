import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUBJECT_VIDEOS,
  formatTeachingDaysList,
  getNextClassLabel,
  normalizeTeachingDays,
  normalizeVideoTheme,
  parseSyllabusItems,
  resolveSubjectVideo,
} from './subjectVideos';

test('SUBJECT_VIDEOS exposes all 4 uploaded subject videos', () => {
  assert.equal(SUBJECT_VIDEOS.length, 4);
  const keys = SUBJECT_VIDEOS.map((v) => v.key);
  assert.deepEqual(keys, ['physics', 'math', 'biology', 'bangla']);
  for (const preset of SUBJECT_VIDEOS) {
    assert.ok(preset.videoUrl.startsWith('/assets/aistudio/'));
    assert.ok(preset.videoUrl.endsWith('.mp4'));
  }
});

test('resolveSubjectVideo maps direct video keys and legacy icon themes cleanly', () => {
  assert.equal(resolveSubjectVideo('physics').key, 'physics');
  assert.equal(resolveSubjectVideo('math').key, 'math');
  assert.equal(resolveSubjectVideo('biology').key, 'biology');
  assert.equal(resolveSubjectVideo('bangla').key, 'bangla');

  // Legacy icon_theme fallbacks
  assert.equal(resolveSubjectVideo(undefined, 'literature').key, 'bangla');
  assert.equal(resolveSubjectVideo(undefined, 'chemistry').key, 'biology');
  assert.equal(resolveSubjectVideo(undefined, 'cs').key, 'math');
  assert.equal(resolveSubjectVideo(undefined, 'unknown').key, 'physics');
});

test('normalizeVideoTheme clamps unknown values safely', () => {
  assert.equal(normalizeVideoTheme('bangla'), 'bangla');
  assert.equal(normalizeVideoTheme('MATH'), 'math');
  assert.equal(normalizeVideoTheme('literature'), 'bangla');
  assert.equal(normalizeVideoTheme('invalid', 'biology'), 'biology');
});

test('normalizeTeachingDays deduplicates, validates, and sorts Saturday to Friday', () => {
  assert.deepEqual(
    normalizeTeachingDays(['Thursday', 'sun', 'Tue', 'sun', 'invalid', 'Sat']),
    ['Sat', 'Sun', 'Tue', 'Thu'],
  );
  assert.deepEqual(normalizeTeachingDays(null), []);
});

test('formatTeachingDaysList formats readable class day strings', () => {
  assert.equal(formatTeachingDaysList([]), 'Schedule not set yet');
  assert.equal(formatTeachingDaysList(['Sun']), 'Sunday');
  assert.equal(formatTeachingDaysList(['Sun', 'Wed']), 'Sunday & Wednesday');
  assert.equal(
    formatTeachingDaysList(['Thu', 'Sun', 'Tue']),
    'Sunday, Tuesday & Thursday',
  );
});

test('parseSyllabusItems strips bullets, numbers, and blank lines', () => {
  const raw = `
    - Chapter 1: Kinematics & Motion
    2. Newton's Laws of Motion
    • Work, Energy & Power

    3) Gravitation & Orbits
  `;
  assert.deepEqual(parseSyllabusItems(raw), [
    'Chapter 1: Kinematics & Motion',
    "Newton's Laws of Motion",
    'Work, Energy & Power',
    'Gravitation & Orbits',
  ]);
});

test('getNextClassLabel detects today, tomorrow, and upcoming weekday', () => {
  // 2026-12-13 is a Sunday (jsDay = 0)
  const sunday = new Date(2026, 11, 13, 12, 0, 0);
  assert.equal(getNextClassLabel(['Sun', 'Tue', 'Thu'], sunday), 'Class today (Sunday)');
  assert.equal(getNextClassLabel(['Mon', 'Wed'], sunday), 'Next class tomorrow (Monday)');
  assert.equal(getNextClassLabel(['Wed', 'Fri'], sunday), 'Next class on Wednesday');
  assert.equal(getNextClassLabel([], sunday), null);
});
