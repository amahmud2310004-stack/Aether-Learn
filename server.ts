import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  getDb,
  hasTutorAccount,
  saveDb,
  toPublicUser,
} from './server/db.ts';
import {
  clearAuthCookie,
  getOptionalAuth,
  requireAuth,
  requireTutor,
  setAuthCookie,
  signAuthToken,
  type AuthedRequest,
} from './server/auth.ts';
import {
  fetchDriveFileRange,
  getLocalFileStreamInfo,
  getTempUploadsDir,
  isGoogleDriveConfigured,
  uploadFileFromDiskPath,
  uploadFileToStorage,
} from './server/drive.ts';
import {
  generateChapterExamQuestions,
  generateInteractiveLabHtml,
  gradeStudentExamAnswer,
} from './server/gemini.ts';
import {
  buildSevenDayActivity,
  calculateAvgSessionSeconds,
  calculateExamXp,
  calculateWeeklyStudySeconds,
  computeSubjectBreakdown,
  isOnlineNow,
} from './src/utils/analytics.ts';
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_CHUNK_BYTES,
  parseByteRange,
} from './src/utils/pdfHelpers.ts';
import {
  normalizeTeachingDays,
  normalizeVideoTheme,
  resolveSubjectVideo,
} from './src/utils/subjectVideos.ts';
import { parseUploadedNoteToMarkdown } from './server/docParser.ts';
import type { ExamDifficulty, ExamQuestion, ExamTranscriptEntry, Subject } from './src/types/domain.ts';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const MAX_INLINE_PARSE_PDF_BYTES = 12 * 1024 * 1024; // Skip heavy RAM text extraction on giant PDFs > 12 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB for small HTML labs/exams & homework
});

const diskUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, getTempUploadsDir()),
    filename: (_req, _file, cb) =>
      cb(null, `up_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.part`),
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES }, // 500 MB max per single file
});

interface PendingChunkUpload {
  id: string;
  tutorId: number;
  chapterId: number;
  purpose: 'note' | 'file';
  fileName: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  tempPath: string;
  createdAt: number;
}

const pendingUploads = new Map<string, PendingChunkUpload>();

function cleanupStalePendingUploads() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, session] of pendingUploads.entries()) {
    if (session.createdAt < cutoff) {
      pendingUploads.delete(id);
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {
        // ignore
      }
    }
  }
}

async function finalizeChapterDocumentFromDisk(params: {
  chapterId: number;
  purpose: 'note' | 'file';
  tempPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}) {
  const db = getDb();
  const chapter = db.chapters.find((c) => c.id === params.chapterId);
  if (!chapter) {
    throw Object.assign(new Error('Chapter not found.'), { statusCode: 404 });
  }

  const lowerName = params.originalName.toLowerCase();
  const isPdf = lowerName.endsWith('.pdf') || params.mimeType === 'application/pdf';
  const resolvedMime = isPdf
    ? 'application/pdf'
    : params.mimeType || 'application/octet-stream';

  const subject = db.subjects.find((s) => s.id === chapter.subject_id);
  const subjectFolder = subject?.title || `Subject_${chapter.subject_id}`;
  const chapterFolder = `Chapter_${chapter.chapter_number}_${chapter.title.slice(0, 32)}`;

  if (params.purpose === 'file') {
    const storedMeta = await uploadFileFromDiskPath({
      tempPath: params.tempPath,
      originalName: params.originalName,
      mimeType: resolvedMime,
      subjectFolder,
      chapterFolder,
    });
    chapter.drive_files_json.push(storedMeta);
    saveDb();
    return { chapter, file: storedMeta, is_pdf: isPdf };
  }

  // Purpose: 'note' — extract text ONLY for non-PDF notes or modest PDFs <= 12 MB (never OOM on 500 MB PDFs)
  let extractedMarkdown = chapter.study_notes_markdown;
  if (!isPdf || params.sizeBytes <= MAX_INLINE_PARSE_PDF_BYTES) {
    try {
      const buf = fs.readFileSync(params.tempPath);
      const parsed = await parseUploadedNoteToMarkdown(buf, params.originalName, resolvedMime);
      if (parsed.trim()) {
        extractedMarkdown = parsed;
      }
    } catch (parseErr) {
      if (!isPdf) {
        throw parseErr;
      }
    }
  }
  if (isPdf && !extractedMarkdown.trim()) {
    extractedMarkdown = `# ${chapter.title}\n\nFull PDF document attached (${params.originalName}).`;
  }

  const storedMeta = await uploadFileFromDiskPath({
    tempPath: params.tempPath,
    originalName: params.originalName,
    mimeType: resolvedMime,
    subjectFolder,
    chapterFolder,
  });

  chapter.study_notes_markdown = extractedMarkdown;
  chapter.notes_source_file = {
    file_name: params.originalName,
    mime_type: resolvedMime,
    uploaded_at: new Date().toISOString(),
    file_id: storedMeta.file_id,
  };

  saveDb();
  return {
    chapter,
    file: storedMeta,
    is_pdf: isPdf,
    parsed_characters: extractedMarkdown.length,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(cookieParser());
app.use(express.json({ limit: '4mb' }));
// Support navigator.sendBeacon plain-text JSON payloads cleanly
app.use('/api/track/heartbeat', express.text({ type: 'text/plain', limit: '64kb' }));

// ============================================================================
// AUTHENTICATION & FIRST-RUN TUTOR BOOTSTRAP
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  res.json({
    needs_admin_setup: !hasTutorAccount(),
    drive_configured: isGoogleDriveConfigured(),
  });
});

app.post('/api/auth/setup-admin', (req, res) => {
  if (hasTutorAccount()) {
    res.status(409).json({ error: 'Tutor account is already initialized.' });
    return;
  }

  const fullName = String(req.body?.full_name || 'Lead Tutor').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!username || username.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters.' });
    return;
  }
  if (!password || password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  const db = getDb();
  if (db.users.some((u) => u.username.toLowerCase() === username)) {
    res.status(409).json({ error: 'Username is already taken.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const tutor = {
    id: db.nextIds.users++,
    full_name: fullName || 'Lead Tutor',
    username,
    password_hash: bcrypt.hashSync(password, 10),
    role: 'tutor' as const,
    grade_level: 'Faculty',
    xp_points: 0,
    is_active: true,
    login_count: 1,
    total_study_seconds: 0,
    last_login_at: nowIso,
    created_at: nowIso,
  };
  db.users.unshift(tutor);
  saveDb();

  const token = signAuthToken({
    sub: tutor.id,
    username: tutor.username,
    role: 'tutor',
    session_id: null,
  });
  setAuthCookie(res, token);
  res.status(201).json({
    user: toPublicUser(tutor, db),
    token,
    session_id: null,
  });
});

app.post('/api/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const db = getDb();
  const user = db.users.find((u) => u.username.toLowerCase() === username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'This student account has been deactivated by your tutor.' });
    return;
  }

  const nowIso = new Date().toISOString();
  user.login_count = (user.login_count || 0) + 1;
  user.last_login_at = nowIso;

  let sessionId: number | null = null;
  if (user.role === 'student') {
    const enrolled = db.enrollments.find((e) => e.student_id === user.id);
    const session = {
      id: db.nextIds.study_sessions++,
      student_id: user.id,
      login_at: nowIso,
      last_active_at: nowIso,
      duration_seconds: 0,
      current_subject_id: enrolled ? enrolled.subject_id : null,
    };
    db.study_sessions.push(session);
    sessionId = session.id;
  }

  saveDb();

  const token = signAuthToken({
    sub: user.id,
    username: user.username,
    role: user.role,
    session_id: sessionId,
  });
  setAuthCookie(res, token);

  res.json({
    user: toPublicUser(user, db),
    token,
    session_id: sessionId,
  });
});

app.post('/api/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.get('/api/session', (req, res) => {
  const active = getOptionalAuth(req);
  if (!active) {
    res.json({ authenticated: false, user: null, session_id: null, token: null });
    return;
  }
  const db = getDb();
  const freshToken = signAuthToken({
    sub: active.user.id,
    username: active.user.username,
    role: active.user.role,
    session_id: active.auth.session_id ?? null,
  });
  setAuthCookie(res, freshToken);
  res.json({
    authenticated: true,
    user: toPublicUser(active.user, db),
    session_id: active.auth.session_id ?? null,
    token: freshToken,
  });
});

app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  res.json({
    user: toPublicUser(req.currentUser!, db),
    session_id: req.auth?.session_id ?? null,
  });
});

// ============================================================================
// TUTOR ROSTER & STUDENT MANAGEMENT
// ============================================================================

app.get('/api/tutor/students', requireAuth, requireTutor, (_req, res) => {
  const db = getDb();
  const students = db.users
    .filter((u) => u.role === 'student')
    .map((u) => {
      const pub = toPublicUser(u, db);
      const attempts = db.exam_attempts.filter((a) => a.student_id === u.id);
      const avgExamPct =
        attempts.length > 0
          ? Math.round(
              attempts.reduce((s, a) => s + (a.total_marks > 0 ? (a.score / a.total_marks) * 100 : 0), 0) /
                attempts.length,
            )
          : null;
      const submissionCount = db.submissions.filter((s) => s.student_id === u.id).length;
      return {
        ...pub,
        avg_exam_pct: avgExamPct,
        submission_count: submissionCount,
      };
    });

  res.json({ students });
});

app.post('/api/tutor/students', requireAuth, requireTutor, (req, res) => {
  const fullName = String(req.body?.full_name || '').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const gradeLevel = String(req.body?.grade_level || 'Grade 10').trim();
  const password = String(req.body?.password || '');
  const subjectIds: number[] = Array.isArray(req.body?.subject_ids)
    ? req.body.subject_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
    : [];

  if (!fullName || !username || !password) {
    res.status(400).json({ error: 'Name, username, and password are required.' });
    return;
  }
  if (password.length < 4) {
    res.status(400).json({ error: 'Password or PIN must be at least 4 characters.' });
    return;
  }

  const db = getDb();
  if (db.users.some((u) => u.username.toLowerCase() === username)) {
    res.status(409).json({ error: `Username "${username}" is already in use.` });
    return;
  }

  const newUser = {
    id: db.nextIds.users++,
    full_name: fullName,
    username,
    password_hash: bcrypt.hashSync(password, 10),
    role: 'student' as const,
    grade_level: gradeLevel,
    xp_points: 0,
    is_active: true,
    login_count: 0,
    total_study_seconds: 0,
    last_login_at: null,
    created_at: new Date().toISOString(),
  };
  db.users.push(newUser);

  const validSubjectIds = new Set(db.subjects.map((s) => s.id));
  for (const sid of new Set(subjectIds)) {
    if (validSubjectIds.has(sid)) {
      db.enrollments.push({ student_id: newUser.id, subject_id: sid });
    }
  }
  saveDb();

  res.status(201).json({ student: toPublicUser(newUser, db) });
});

app.patch('/api/tutor/students/:id', requireAuth, requireTutor, (req, res) => {
  const studentId = Number(req.params.id);
  const db = getDb();
  const user = db.users.find((u) => u.id === studentId && u.role === 'student');
  if (!user) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  if (typeof req.body?.is_active === 'boolean') {
    user.is_active = req.body.is_active;
  }
  if (typeof req.body?.grade_level === 'string' && req.body.grade_level.trim()) {
    user.grade_level = req.body.grade_level.trim();
  }
  if (Array.isArray(req.body?.subject_ids)) {
    const validIds = new Set(db.subjects.map((s) => s.id));
    const nextIds = req.body.subject_ids
      .map(Number)
      .filter((id: number) => validIds.has(id));
    db.enrollments = db.enrollments.filter((e) => e.student_id !== studentId);
    for (const sid of new Set<number>(nextIds)) {
      db.enrollments.push({ student_id: studentId, subject_id: sid });
    }
  }

  saveDb();
  res.json({ student: toPublicUser(user, db) });
});

app.post('/api/tutor/students/:id/reset-password', requireAuth, requireTutor, (req, res) => {
  const studentId = Number(req.params.id);
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 4) {
    res.status(400).json({ error: 'New password must be at least 4 characters.' });
    return;
  }

  const db = getDb();
  const user = db.users.find((u) => u.id === studentId && u.role === 'student');
  if (!user) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  user.password_hash = bcrypt.hashSync(newPassword, 10);
  saveDb();
  res.json({ ok: true, message: `Password updated for ${user.full_name}.` });
});

// ============================================================================
// SUBJECTS & CHAPTERS
// ============================================================================

app.get('/api/subjects', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.currentUser!;
  let subjects = db.subjects;

  if (user.role === 'student') {
    const enrolledIds = new Set(
      db.enrollments.filter((e) => e.student_id === user.id).map((e) => e.subject_id),
    );
    subjects = subjects.filter((s) => enrolledIds.has(s.id));
  }

  const enriched = subjects.map((s) => ({
    ...s,
    video_theme: resolveSubjectVideo(s.video_theme, s.icon_theme).key,
    syllabus_text: s.syllabus_text ?? '',
    teaching_days: normalizeTeachingDays(s.teaching_days ?? []),
    teaching_time: s.teaching_time ?? '',
    chapter_count: db.chapters.filter((c) => c.subject_id === s.id).length,
  }));

  res.json({ subjects: enriched });
});

app.get('/api/subjects/:subjectId/chapters', requireAuth, (req: AuthedRequest, res) => {
  const subjectId = Number(req.params.subjectId);
  const db = getDb();
  const user = req.currentUser!;

  if (user.role === 'student') {
    const isEnrolled = db.enrollments.some(
      (e) => e.student_id === user.id && e.subject_id === subjectId,
    );
    if (!isEnrolled) {
      res.status(403).json({ error: 'Not enrolled in this subject.' });
      return;
    }
  }

  const chapters = db.chapters
    .filter((c) => c.subject_id === subjectId)
    .sort((a, b) => a.chapter_number - b.chapter_number);
  res.json({ chapters });
});

const VALID_ICON_THEMES = new Set<Subject['icon_theme']>([
  'physics',
  'math',
  'biology',
  'bangla',
  'cs',
  'chemistry',
  'literature',
]);

app.post('/api/tutor/subjects', requireAuth, requireTutor, (req, res) => {
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const rawVideo = req.body?.video_theme ?? req.body?.icon_theme ?? 'physics';
  const videoTheme = normalizeVideoTheme(rawVideo, 'physics');
  const rawTheme = String(req.body?.icon_theme || videoTheme).trim() as Subject['icon_theme'];
  const rawColor = String(req.body?.color_accent || '#006673').trim();
  const syllabusText = String(req.body?.syllabus_text || '').trim().slice(0, 6000);
  const teachingDays = normalizeTeachingDays(req.body?.teaching_days ?? []);
  const teachingTime = String(req.body?.teaching_time || '').trim().slice(0, 80);

  if (!title || title.length < 2 || title.length > 80) {
    res.status(400).json({ error: 'Subject title must be between 2 and 80 characters.' });
    return;
  }
  const iconTheme = VALID_ICON_THEMES.has(rawTheme) ? rawTheme : videoTheme;
  const colorAccent = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#006673';

  const db = getDb();
  const subject: Subject = {
    id: db.nextIds.subjects++,
    title,
    icon_theme: iconTheme,
    video_theme: videoTheme,
    color_accent: colorAccent,
    description: description.slice(0, 220) || 'Custom tutoring subject curriculum.',
    syllabus_text: syllabusText,
    teaching_days: teachingDays,
    teaching_time: teachingTime,
  };
  db.subjects.push(subject);
  saveDb();

  res.status(201).json({ subject: { ...subject, chapter_count: 0 } });
});

app.patch('/api/tutor/subjects/:subjectId', requireAuth, requireTutor, (req, res) => {
  const subjectId = Number(req.params.subjectId);
  const db = getDb();
  const subject = db.subjects.find((s) => s.id === subjectId);
  if (!subject) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }

  if (req.body?.title !== undefined) {
    const title = String(req.body.title).trim();
    if (!title || title.length < 2 || title.length > 80) {
      res.status(400).json({ error: 'Subject title must be between 2 and 80 characters.' });
      return;
    }
    subject.title = title;
  }
  if (req.body?.description !== undefined) {
    subject.description = String(req.body.description).trim().slice(0, 220);
  }
  if (req.body?.video_theme !== undefined) {
    const nextVideo = normalizeVideoTheme(
      req.body.video_theme,
      resolveSubjectVideo(subject.video_theme, subject.icon_theme).key,
    );
    subject.video_theme = nextVideo;
    subject.icon_theme = nextVideo;
  } else if (req.body?.icon_theme !== undefined) {
    const nextVideo = normalizeVideoTheme(req.body.icon_theme, 'physics');
    subject.video_theme = nextVideo;
    subject.icon_theme = nextVideo;
  }
  if (req.body?.color_accent !== undefined) {
    const rawColor = String(req.body.color_accent).trim();
    if (/^#[0-9a-fA-F]{6}$/.test(rawColor)) {
      subject.color_accent = rawColor;
    }
  }
  if (req.body?.syllabus_text !== undefined) {
    subject.syllabus_text = String(req.body.syllabus_text).trim().slice(0, 6000);
  }
  if (req.body?.teaching_days !== undefined) {
    subject.teaching_days = normalizeTeachingDays(req.body.teaching_days);
  }
  if (req.body?.teaching_time !== undefined) {
    subject.teaching_time = String(req.body.teaching_time).trim().slice(0, 80);
  }

  saveDb();
  res.json({
    subject: {
      ...subject,
      video_theme: resolveSubjectVideo(subject.video_theme, subject.icon_theme).key,
      syllabus_text: subject.syllabus_text ?? '',
      teaching_days: normalizeTeachingDays(subject.teaching_days ?? []),
      teaching_time: subject.teaching_time ?? '',
      chapter_count: db.chapters.filter((c) => c.subject_id === subject.id).length,
    },
  });
});

app.delete('/api/tutor/subjects/:subjectId', requireAuth, requireTutor, (req, res) => {
  const subjectId = Number(req.params.subjectId);
  const db = getDb();
  const exists = db.subjects.some((s) => s.id === subjectId);
  if (!exists) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }

  const chapterIds = new Set(
    db.chapters.filter((c) => c.subject_id === subjectId).map((c) => c.id),
  );
  const homeworkIds = new Set(
    db.homework.filter((h) => chapterIds.has(h.chapter_id)).map((h) => h.id),
  );

  db.subjects = db.subjects.filter((s) => s.id !== subjectId);
  db.enrollments = db.enrollments.filter((e) => e.subject_id !== subjectId);
  db.chapters = db.chapters.filter((c) => c.subject_id !== subjectId);
  db.homework = db.homework.filter((h) => !chapterIds.has(h.chapter_id));
  db.submissions = db.submissions.filter((sub) => !homeworkIds.has(sub.homework_id));
  db.exam_attempts = db.exam_attempts.filter((a) => !chapterIds.has(a.chapter_id));
  saveDb();

  res.json({ ok: true });
});

app.post('/api/tutor/chapters', requireAuth, requireTutor, (req, res) => {
  const subjectId = Number(req.body?.subject_id);
  const title = String(req.body?.title || '').trim();
  const studyNotes = String(req.body?.study_notes_markdown || '').trim();

  const db = getDb();
  if (!db.subjects.some((s) => s.id === subjectId)) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  if (!title) {
    res.status(400).json({ error: 'Chapter title is required.' });
    return;
  }

  const existingCount = db.chapters.filter((c) => c.subject_id === subjectId).length;
  const chapter = {
    id: db.nextIds.chapters++,
    subject_id: subjectId,
    chapter_number: existingCount + 1,
    title,
    study_notes_markdown: studyNotes,
    notes_source_file: null,
    gemini_interactive_html: '',
    lab_source_name: null,
    exam_html: '',
    exam_html_title: null,
    exam_source_name: null,
    exam_max_marks: 100,
    drive_files_json: [],
  };
  db.chapters.push(chapter);
  saveDb();

  res.status(201).json({ chapter });
});

app.delete('/api/tutor/chapters/:chapterId', requireAuth, requireTutor, (req, res) => {
  const chapterId = Number(req.params.chapterId);
  const db = getDb();
  const exists = db.chapters.some((c) => c.id === chapterId);
  if (!exists) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }
  const hwIds = new Set(db.homework.filter((h) => h.chapter_id === chapterId).map((h) => h.id));
  db.chapters = db.chapters.filter((c) => c.id !== chapterId);
  db.homework = db.homework.filter((h) => h.chapter_id !== chapterId);
  db.submissions = db.submissions.filter((s) => !hwIds.has(s.homework_id));
  db.exam_attempts = db.exam_attempts.filter((a) => a.chapter_id !== chapterId);
  saveDb();
  res.json({ ok: true });
});

app.patch('/api/tutor/chapters/:chapterId', requireAuth, requireTutor, (req, res) => {
  const chapterId = Number(req.params.chapterId);
  const db = getDb();
  const chapter = db.chapters.find((c) => c.id === chapterId);
  if (!chapter) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }

  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    chapter.title = req.body.title.trim();
  }
  if (typeof req.body?.study_notes_markdown === 'string') {
    chapter.study_notes_markdown = req.body.study_notes_markdown;
  }
  if (typeof req.body?.gemini_interactive_html === 'string') {
    chapter.gemini_interactive_html = req.body.gemini_interactive_html;
    if (typeof req.body?.lab_source_name === 'string') {
      chapter.lab_source_name = req.body.lab_source_name.trim() || null;
    } else if (req.body.gemini_interactive_html.trim()) {
      chapter.lab_source_name = 'AI Generated Lab';
    } else {
      chapter.lab_source_name = null;
    }
  }
  if (typeof req.body?.exam_html === 'string') {
    chapter.exam_html = req.body.exam_html;
  }
  if (typeof req.body?.exam_html_title === 'string') {
    chapter.exam_html_title = req.body.exam_html_title.trim() || null;
  }
  if (typeof req.body?.exam_max_marks === 'number' && Number.isFinite(req.body.exam_max_marks)) {
    chapter.exam_max_marks = Math.max(0, Math.min(1000, Math.round(req.body.exam_max_marks)));
  }

  saveDb();
  res.json({ chapter });
});

// Chunked upload protocol supporting single files up to 500 MB across any reverse proxy (Cloud Run / Vercel / Nginx)
app.post('/api/tutor/uploads/init', requireAuth, requireTutor, (req: AuthedRequest, res) => {
  cleanupStalePendingUploads();

  const chapterId = Number(req.body?.chapter_id);
  const purpose = req.body?.purpose === 'file' ? 'file' : 'note';
  const fileName = String(req.body?.file_name || '').trim();
  const mimeType = String(req.body?.mime_type || 'application/octet-stream').trim();
  const totalSize = Number(req.body?.total_size);

  const db = getDb();
  const chapter = db.chapters.find((c) => c.id === chapterId);
  if (!chapter) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }
  if (!fileName || !Number.isFinite(totalSize) || totalSize <= 0) {
    res.status(400).json({ error: 'Valid file_name and total_size are required.' });
    return;
  }
  if (totalSize > MAX_UPLOAD_BYTES) {
    res.status(413).json({ error: 'File exceeds the 500 MB single-file upload limit.' });
    return;
  }

  const lower = fileName.toLowerCase();
  const allowedNoteExt = ['.pdf', '.docx', '.doc', '.txt', '.md'];
  const allowedFileExt = ['.pdf', '.docx', '.doc', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp', '.pptx'];
  const allowedList = purpose === 'note' ? allowedNoteExt : allowedFileExt;
  if (!allowedList.some((ext) => lower.endsWith(ext))) {
    res.status(400).json({
      error:
        purpose === 'note'
          ? 'Unsupported note format. Upload a .pdf, .docx, .doc, .txt, or .md file.'
          : 'Unsupported file format. Upload PDF, DOCX, PPTX, TXT, MD, PNG, or JPG.',
    });
    return;
  }

  const uploadId = `chk_${crypto.randomBytes(12).toString('hex')}`;
  const tmpDir = getTempUploadsDir();
  const tempPath = path.resolve(tmpDir, `${uploadId}.part`);
  if (!tempPath.startsWith(tmpDir + path.sep)) {
    res.status(400).json({ error: 'Invalid upload session path.' });
    return;
  }
  fs.writeFileSync(tempPath, Buffer.alloc(0));

  pendingUploads.set(uploadId, {
    id: uploadId,
    tutorId: req.currentUser!.id,
    chapterId,
    purpose,
    fileName,
    mimeType,
    totalSize: Math.round(totalSize),
    receivedBytes: 0,
    tempPath,
    createdAt: Date.now(),
  });

  res.status(201).json({
    upload_id: uploadId,
    chunk_size: UPLOAD_CHUNK_BYTES,
    max_bytes: MAX_UPLOAD_BYTES,
  });
});

app.post(
  '/api/tutor/uploads/:uploadId/chunk',
  requireAuth,
  requireTutor,
  express.raw({ type: 'application/octet-stream', limit: '8mb' }),
  (req: AuthedRequest, res) => {
    const uploadId = String(req.params.uploadId || '');
    const session = pendingUploads.get(uploadId);
    if (!session || session.tutorId !== req.currentUser!.id) {
      res.status(404).json({ error: 'Upload session expired or not found.' });
      return;
    }

    const chunkBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (chunkBuf.length === 0) {
      res.status(400).json({ error: 'Empty upload chunk.' });
      return;
    }

    if (session.receivedBytes + chunkBuf.length > MAX_UPLOAD_BYTES) {
      pendingUploads.delete(uploadId);
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {
        // ignore
      }
      res.status(413).json({ error: 'File exceeds the 500 MB single-file upload limit.' });
      return;
    }

    fs.appendFileSync(session.tempPath, chunkBuf);
    session.receivedBytes += chunkBuf.length;

    res.json({
      ok: true,
      received_bytes: session.receivedBytes,
      total_size: session.totalSize,
    });
  },
);

app.post(
  '/api/tutor/uploads/:uploadId/complete',
  requireAuth,
  requireTutor,
  async (req: AuthedRequest, res) => {
    const uploadId = String(req.params.uploadId || '');
    const session = pendingUploads.get(uploadId);
    if (!session || session.tutorId !== req.currentUser!.id) {
      res.status(404).json({ error: 'Upload session expired or not found.' });
      return;
    }
    pendingUploads.delete(uploadId);

    try {
      const result = await finalizeChapterDocumentFromDisk({
        chapterId: session.chapterId,
        purpose: session.purpose,
        tempPath: session.tempPath,
        originalName: session.fileName,
        mimeType: session.mimeType,
        sizeBytes: session.receivedBytes,
      });
      res.status(201).json(result);
    } catch (err) {
      try {
        if (fs.existsSync(session.tempPath)) fs.unlinkSync(session.tempPath);
      } catch {
        // ignore
      }
      console.error('Chunked upload finalize error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not finalize uploaded file.',
      });
    }
  },
);

// Direct single-request note upload (disk-backed up to 500 MB; frontend uses chunked upload above for proxy resilience)
app.post(
  '/api/tutor/chapters/:chapterId/upload-note',
  requireAuth,
  requireTutor,
  diskUpload.single('file'),
  async (req, res) => {
    const file = req.file;
    try {
      const chapterId = Number(req.params.chapterId);
      if (!file) {
        res.status(400).json({ error: 'Please select a PDF, DOCX, TXT, or MD file.' });
        return;
      }

      const lowerName = file.originalname.toLowerCase();
      const validExt =
        lowerName.endsWith('.pdf') ||
        lowerName.endsWith('.docx') ||
        lowerName.endsWith('.doc') ||
        lowerName.endsWith('.txt') ||
        lowerName.endsWith('.md');
      if (!validExt) {
        if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        res.status(400).json({
          error: 'Unsupported note format. Upload a .pdf, .docx, .doc, .txt, or .md file.',
        });
        return;
      }

      const result = await finalizeChapterDocumentFromDisk({
        chapterId,
        purpose: 'note',
        tempPath: file.path,
        originalName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes: file.size,
      });
      res.status(201).json(result);
    } catch (err) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      console.error('Note upload & parse error:', err);
      const status =
        err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number'
          ? err.statusCode
          : 500;
      res.status(status).json({
        error:
          err instanceof Error
            ? `Could not upload note: ${err.message}`
            : 'Could not upload note.',
      });
    }
  },
);

app.delete(
  '/api/tutor/chapters/:chapterId/note-file',
  requireAuth,
  requireTutor,
  (req, res) => {
    const chapterId = Number(req.params.chapterId);
    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    const oldFileId = chapter.notes_source_file?.file_id;
    chapter.notes_source_file = null;
    if (oldFileId) {
      chapter.drive_files_json = chapter.drive_files_json.filter((f) => f.file_id !== oldFileId);
    }
    saveDb();
    res.json({ chapter });
  },
);

// Upload an interactive HTML file for either a Chapter Lab OR an auto-graded HTML Exam
app.post(
  '/api/tutor/chapters/:chapterId/upload-html',
  requireAuth,
  requireTutor,
  upload.single('file'),
  (req, res) => {
    const chapterId = Number(req.params.chapterId);
    const kind = String(req.body?.kind || 'lab').trim().toLowerCase();
    if (kind !== 'lab' && kind !== 'exam') {
      res.status(400).json({ error: 'Specify kind as either "lab" or "exam".' });
      return;
    }

    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach an .html file.' });
      return;
    }
    const lowerName = file.originalname.toLowerCase();
    if (!lowerName.endsWith('.html') && !lowerName.endsWith('.htm')) {
      res.status(400).json({ error: 'Only .html or .htm interactive files are supported.' });
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      res.status(400).json({ error: 'Interactive HTML file must be under 4 MB.' });
      return;
    }

    const htmlContent = file.buffer.toString('utf8').trim();
    if (!htmlContent) {
      res.status(400).json({ error: 'Uploaded HTML file is empty.' });
      return;
    }

    // Extract HTML <title> as a friendly default title
    const titleMatch = htmlContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const extractedTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 100) : '';

    if (kind === 'lab') {
      chapter.gemini_interactive_html = htmlContent;
      chapter.lab_source_name = file.originalname;
    } else {
      chapter.exam_html = htmlContent;
      chapter.exam_source_name = file.originalname;
      const customTitle = String(req.body?.exam_title || '').trim();
      chapter.exam_html_title = customTitle || extractedTitle || file.originalname.replace(/\.html?$/i, '');
      const rawMax = Number(req.body?.exam_max_marks);
      chapter.exam_max_marks =
        Number.isFinite(rawMax) && rawMax >= 0 && rawMax <= 1000 ? Math.round(rawMax) : 0;
    }

    saveDb();
    res.status(201).json({ chapter });
  },
);

app.delete(
  '/api/tutor/chapters/:chapterId/html/:kind',
  requireAuth,
  requireTutor,
  (req, res) => {
    const chapterId = Number(req.params.chapterId);
    const kind = String(req.params.kind || '').toLowerCase();
    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (kind === 'lab') {
      chapter.gemini_interactive_html = '';
      chapter.lab_source_name = null;
    } else if (kind === 'exam') {
      chapter.exam_html = '';
      chapter.exam_html_title = null;
      chapter.exam_source_name = null;
      chapter.exam_max_marks = 0;
    } else {
      res.status(400).json({ error: 'Invalid kind.' });
      return;
    }
    saveDb();
    res.json({ chapter });
  },
);

// ============================================================================
// GOOGLE DRIVE / FILE PROXY ROUTES
// ============================================================================

app.post(
  '/api/tutor/chapters/:chapterId/files',
  requireAuth,
  requireTutor,
  diskUpload.single('file'),
  async (req, res) => {
    const file = req.file;
    try {
      const chapterId = Number(req.params.chapterId);
      if (!file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
        if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        res.status(400).json({
          error: 'Unsupported file type. Upload PDF, TXT, MD, PNG, JPG, DOCX, or PPTX.',
        });
        return;
      }

      const result = await finalizeChapterDocumentFromDisk({
        chapterId,
        purpose: 'file',
        tempPath: file.path,
        originalName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size,
      });
      res.status(201).json(result);
    } catch (err) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      console.error('Chapter file upload error:', err);
      res.status(500).json({ error: 'File upload failed.' });
    }
  },
);

app.delete(
  '/api/tutor/chapters/:chapterId/files/:fileId',
  requireAuth,
  requireTutor,
  (req, res) => {
    const chapterId = Number(req.params.chapterId);
    const fileId = String(req.params.fileId);
    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    chapter.drive_files_json = chapter.drive_files_json.filter((f) => f.file_id !== fileId);
    saveDb();
    res.json({ chapter });
  },
);

app.get('/api/files/:fileId', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const fileId = String(req.params.fileId);
    const db = getDb();
    const user = req.currentUser!;

    // Authorization check: verify file belongs to an enrolled chapter or student's own submission (tutors access all)
    if (user.role === 'student') {
      const enrolledSubjectIds = new Set(
        db.enrollments.filter((e) => e.student_id === user.id).map((e) => e.subject_id),
      );
      const inChapter = db.chapters.some(
        (c) =>
          enrolledSubjectIds.has(c.subject_id) &&
          (c.notes_source_file?.file_id === fileId ||
            c.drive_files_json.some((f) => f.file_id === fileId)),
      );
      const inOwnSubmission = db.submissions.some(
        (s) => s.student_id === user.id && s.drive_file_id === fileId,
      );
      if (!inChapter && !inOwnSubmission) {
        res.status(403).json({ error: 'You do not have access to this file.' });
        return;
      }
    }

    // Students are strictly view-only: never emit attachment download headers for students
    const allowDownload = user.role === 'tutor' && req.query.download === '1';
    const disposition = allowDownload ? 'attachment' : 'inline';
    const setCommonHeaders = (fileName: string, mimeType: string) => {
      res.setHeader('Content-Type', mimeType);
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${fileName.replace(/"/g, '')}"`,
      );
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', allowDownload ? 'no-store, private' : 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    };

    // Fast zero-RAM disk streaming with HTTP 206 byte ranges (for huge 500 MB PDFs)
    const localInfo = getLocalFileStreamInfo(fileId);
    if (localInfo) {
      setCommonHeaders(localInfo.fileName, localInfo.mimeType);
      if (req.method === 'HEAD') {
        res.setHeader('Content-Length', String(localInfo.sizeBytes));
        res.status(200).end();
        return;
      }
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const parsedRange = parseByteRange(rangeHeader, localInfo.sizeBytes);
        if (!parsedRange) {
          res.status(416).setHeader('Content-Range', `bytes */${localInfo.sizeBytes}`).end();
          return;
        }
        const { start, end } = parsedRange;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${localInfo.sizeBytes}`);
        res.setHeader('Content-Length', String(end - start + 1));
        const stream = fs.createReadStream(localInfo.filePath, { start, end });
        res.on('close', () => stream.destroy());
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).json({ error: 'Unable to read file.' });
          else res.end();
        });
        stream.pipe(res);
        return;
      }
      res.setHeader('Content-Length', String(localInfo.sizeBytes));
      const fullStream = fs.createReadStream(localInfo.filePath);
      res.on('close', () => fullStream.destroy());
      fullStream.on('error', () => {
        if (!res.headersSent) res.status(500).json({ error: 'Unable to read file.' });
        else res.end();
      });
      fullStream.pipe(res);
      return;
    }

    // Google Drive range proxy fallback (single HTTP call for inline range streaming)
    const remote = await fetchDriveFileRange(fileId, req.headers.range, allowDownload);
    if (!remote) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    setCommonHeaders(remote.fileName, remote.mimeType);
    if (remote.status === 206 && remote.contentRange) {
      res.status(206);
      res.setHeader('Content-Range', remote.contentRange);
    }
    res.setHeader('Content-Length', String(remote.buffer.length));
    res.send(remote.buffer);
  } catch (err) {
    console.error('File proxy error:', err);
    res.status(500).json({ error: 'Unable to retrieve file.' });
  }
});

// ============================================================================
// GEMINI AI INTERACTIVE LAB GENERATOR (TUTOR)
// ============================================================================

app.post('/api/tutor/gemini/generate-lab', requireAuth, requireTutor, async (req, res) => {
  try {
    const chapterId = Number(req.body?.chapter_id);
    const conceptPrompt = String(req.body?.concept_prompt || '').trim();
    const existingHtml = typeof req.body?.existing_html === 'string' ? req.body.existing_html : undefined;
    const refinementPrompt =
      typeof req.body?.refinement_prompt === 'string' ? req.body.refinement_prompt.trim() : undefined;

    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    const subject = db.subjects.find((s) => s.id === chapter.subject_id);

    const html = await generateInteractiveLabHtml({
      subjectTitle: subject?.title || 'STEM',
      chapterTitle: chapter.title,
      studyNotes: chapter.study_notes_markdown,
      conceptPrompt,
      existingHtml,
      refinementPrompt,
    });

    res.json({ html });
  } catch (err) {
    console.error('Gemini lab generation failed:', err);
    const message = err instanceof Error ? err.message : 'Failed to generate interactive lab.';
    res.status(502).json({ error: message });
  }
});

// ============================================================================
// HOMEWORK & GRADEBOOK
// ============================================================================

app.get('/api/homework', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.currentUser!;
  const chapterId = req.query.chapter_id ? Number(req.query.chapter_id) : null;

  let tasks = db.homework;
  if (chapterId) {
    tasks = tasks.filter((h) => h.chapter_id === chapterId);
  }

  if (user.role === 'student') {
    const enrolledSubjectIds = new Set(
      db.enrollments.filter((e) => e.student_id === user.id).map((e) => e.subject_id),
    );
    const allowedChapterIds = new Set(
      db.chapters.filter((c) => enrolledSubjectIds.has(c.subject_id)).map((c) => c.id),
    );
    tasks = tasks.filter((h) => allowedChapterIds.has(h.chapter_id));

    const enriched = tasks.map((h) => {
      const mySubmission =
        db.submissions.find((s) => s.homework_id === h.id && s.student_id === user.id) || null;
      return { ...h, my_submission: mySubmission };
    });
    res.json({ homework: enriched });
    return;
  }

  const enriched = tasks.map((h) => {
    const chapter = db.chapters.find((c) => c.id === h.chapter_id);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subject_id) : null;
    return {
      ...h,
      chapter_title: chapter?.title || '',
      subject_title: subject?.title || '',
    };
  });
  res.json({ homework: enriched });
});

app.post('/api/tutor/homework', requireAuth, requireTutor, (req, res) => {
  const chapterId = Number(req.body?.chapter_id);
  const title = String(req.body?.title || '').trim();
  const instructions = String(req.body?.instructions || '').trim();
  const dueDate = String(req.body?.due_date || '').trim();
  const maxMarks = Math.max(1, Math.min(200, Number(req.body?.max_marks) || 20));

  const db = getDb();
  if (!db.chapters.some((c) => c.id === chapterId)) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }
  if (!title || !instructions || !dueDate) {
    res.status(400).json({ error: 'Title, instructions, and due date are required.' });
    return;
  }

  const hw = {
    id: db.nextIds.homework++,
    chapter_id: chapterId,
    title,
    instructions,
    due_date: dueDate,
    max_marks: maxMarks,
  };
  db.homework.push(hw);
  saveDb();
  res.status(201).json({ homework: hw });
});

app.post(
  '/api/student/homework/:homeworkId/submit',
  requireAuth,
  upload.single('file'),
  async (req: AuthedRequest, res) => {
    try {
      const user = req.currentUser!;
      if (user.role !== 'student') {
        res.status(403).json({ error: 'Only students can submit homework.' });
        return;
      }

      const homeworkId = Number(req.params.homeworkId);
      const db = getDb();
      const hw = db.homework.find((h) => h.id === homeworkId);
      if (!hw) {
        res.status(404).json({ error: 'Homework task not found.' });
        return;
      }

      const chapter = db.chapters.find((c) => c.id === hw.chapter_id);
      const subject = chapter ? db.subjects.find((s) => s.id === chapter.subject_id) : null;
      const isEnrolled =
        chapter &&
        db.enrollments.some(
          (e) => e.student_id === user.id && e.subject_id === chapter.subject_id,
        );
      if (!isEnrolled) {
        res.status(403).json({ error: 'Not enrolled in this subject.' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a homework file to upload.' });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
        res.status(400).json({ error: 'Unsupported file format.' });
        return;
      }

      const stored = await uploadFileToStorage({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
        subjectFolder: subject?.title || 'Homework',
        chapterFolder: `Submissions_HW_${hw.id}`,
      });

      const existing = db.submissions.find(
        (s) => s.homework_id === hw.id && s.student_id === user.id,
      );
      if (existing) {
        existing.drive_file_id = stored.file_id;
        existing.file_name = stored.file_name;
        existing.submitted_at = new Date().toISOString();
        saveDb();
        res.json({ submission: existing });
        return;
      }

      const submission = {
        id: db.nextIds.submissions++,
        homework_id: hw.id,
        student_id: user.id,
        drive_file_id: stored.file_id,
        file_name: stored.file_name,
        submitted_at: new Date().toISOString(),
        marks_awarded: null,
        tutor_feedback: null,
      };
      db.submissions.push(submission);
      user.xp_points += 40;
      saveDb();

      res.status(201).json({ submission, xp_awarded: 40 });
    } catch (err) {
      console.error('Homework submission error:', err);
      res.status(500).json({ error: 'Homework upload failed.' });
    }
  },
);

app.get('/api/tutor/gradebook', requireAuth, requireTutor, (_req, res) => {
  const db = getDb();

  const submissions = db.submissions
    .map((sub) => {
      const student = db.users.find((u) => u.id === sub.student_id);
      const hw = db.homework.find((h) => h.id === sub.homework_id);
      const chapter = hw ? db.chapters.find((c) => c.id === hw.chapter_id) : null;
      const subject = chapter ? db.subjects.find((s) => s.id === chapter.subject_id) : null;
      return {
        ...sub,
        student_name: student?.full_name || 'Unknown Student',
        homework_title: hw?.title || 'Homework',
        max_marks: hw?.max_marks || 20,
        chapter_title: chapter?.title || '',
        subject_title: subject?.title || '',
      };
    })
    .sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at));

  const exam_attempts = db.exam_attempts
    .map((att) => {
      const student = db.users.find((u) => u.id === att.student_id);
      const chapter = db.chapters.find((c) => c.id === att.chapter_id);
      const subject = chapter ? db.subjects.find((s) => s.id === chapter.subject_id) : null;
      return {
        ...att,
        student_name: student?.full_name || 'Unknown Student',
        chapter_title: chapter?.title || '',
        subject_id: subject?.id,
        subject_title: subject?.title || '',
      };
    })
    .sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));

  res.json({ submissions, exam_attempts });
});

app.patch('/api/tutor/submissions/:submissionId/grade', requireAuth, requireTutor, (req, res) => {
  const submissionId = Number(req.params.submissionId);
  const db = getDb();
  const sub = db.submissions.find((s) => s.id === submissionId);
  if (!sub) {
    res.status(404).json({ error: 'Submission not found.' });
    return;
  }

  const hw = db.homework.find((h) => h.id === sub.homework_id);
  const maxMarks = hw?.max_marks ?? 100;
  const marks = Number(req.body?.marks_awarded);
  if (Number.isNaN(marks) || marks < 0 || marks > maxMarks) {
    res.status(400).json({ error: `Marks must be between 0 and ${maxMarks}.` });
    return;
  }

  sub.marks_awarded = marks;
  sub.tutor_feedback = String(req.body?.tutor_feedback || '').trim();
  saveDb();

  res.json({ submission: sub });
});

// ============================================================================
// GEMINI INTERACTIVE EXAM & Q&A ARENA (STUDENT)
// ============================================================================

app.post('/api/student/exams/start', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const chapterId = Number(req.body?.chapter_id);
    const difficulty = (['Starter', 'Standard', 'Boss Level'].includes(req.body?.difficulty)
      ? req.body.difficulty
      : 'Standard') as ExamDifficulty;

    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    const subject = db.subjects.find((s) => s.id === chapter.subject_id);

    const questions = await generateChapterExamQuestions({
      subjectTitle: subject?.title || 'STEM',
      chapterTitle: chapter.title,
      studyNotes: chapter.study_notes_markdown,
      difficulty,
    });

    res.json({ questions, difficulty, chapter_id: chapterId });
  } catch (err) {
    console.error('Exam generation failed:', err);
    const message = err instanceof Error ? err.message : 'Unable to start Gemini exam right now.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/student/exams/grade-answer', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const chapterId = Number(req.body?.chapter_id);
    const question = req.body?.question as ExamQuestion | undefined;
    const studentAnswer = String(req.body?.student_answer || '').trim();
    const difficulty = (req.body?.difficulty || 'Standard') as ExamDifficulty;
    const isRetryAfterHint = Boolean(req.body?.is_retry_after_hint);

    if (!question || !studentAnswer) {
      res.status(400).json({ error: 'Question and student answer are required.' });
      return;
    }

    const db = getDb();
    const chapter = db.chapters.find((c) => c.id === chapterId);
    const result = await gradeStudentExamAnswer({
      question,
      studentAnswer,
      chapterTitle: chapter?.title || 'Chapter Exam',
      difficulty,
      isRetryAfterHint,
    });

    res.json(result);
  } catch (err) {
    console.error('Exam grading failed:', err);
    const message = err instanceof Error ? err.message : 'Unable to grade answer right now.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/student/exams/complete', requireAuth, (req: AuthedRequest, res) => {
  const user = req.currentUser!;
  const chapterId = Number(req.body?.chapter_id);
  const difficulty = (['Starter', 'Standard', 'Boss Level'].includes(req.body?.difficulty)
    ? req.body.difficulty
    : 'Standard') as ExamDifficulty;
  const transcript = Array.isArray(req.body?.transcript)
    ? (req.body.transcript as ExamTranscriptEntry[])
    : [];

  const db = getDb();
  if (!db.chapters.some((c) => c.id === chapterId)) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }

  const score = transcript.reduce((s, e) => s + Math.max(0, Number(e.marks_awarded) || 0), 0);
  const totalMarks = Math.max(
    1,
    transcript.reduce((s, e) => s + Math.max(1, Number(e.max_marks) || 0), 0),
  );
  const xpEarned = calculateExamXp(score, totalMarks, difficulty);

  const attempt = {
    id: db.nextIds.exam_attempts++,
    chapter_id: chapterId,
    student_id: user.id,
    score,
    total_marks: totalMarks,
    difficulty,
    conversation_transcript_json: transcript,
    completed_at: new Date().toISOString(),
  };

  db.exam_attempts.push(attempt);
  user.xp_points += xpEarned;
  saveDb();

  res.status(201).json({
    attempt,
    xp_earned: xpEarned,
    new_xp_total: user.xp_points,
  });
});

// Auto-sync marks from uploaded interactive HTML exams directly to student dashboard & gradebook
app.post('/api/student/chapters/:chapterId/html-exam-sync', requireAuth, (req: AuthedRequest, res) => {
  const chapterId = Number(req.params.chapterId);
  const db = getDb();
  const user = req.currentUser!;
  const chapter = db.chapters.find((c) => c.id === chapterId);
  if (!chapter) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }

  if (user.role === 'student') {
    const enrolled = db.enrollments.some(
      (e) => e.student_id === user.id && e.subject_id === chapter.subject_id,
    );
    if (!enrolled) {
      res.status(403).json({ error: 'Not enrolled in this subject.' });
      return;
    }
  }

  const rawTotal = Number(req.body?.total_marks);
  const rawScore = Number(req.body?.score);
  const rawAttempted = Number(req.body?.attempted_count || 0);
  const rawAccuracy = Number(req.body?.accuracy_pct);

  if (!Number.isFinite(rawTotal) || rawTotal <= 0 || rawTotal > 10000) {
    res.status(400).json({ error: 'Invalid total marks.' });
    return;
  }
  const totalMarks = Math.max(1, Math.min(10000, Math.round(rawTotal)));
  const score = Math.max(0, Math.min(totalMarks, Math.round(Number.isFinite(rawScore) ? rawScore : 0)));
  const accuracyPct =
    Number.isFinite(rawAccuracy) && rawAccuracy >= 0 && rawAccuracy <= 100
      ? Math.round(rawAccuracy)
      : Math.round((score / totalMarks) * 100);
  const attemptedCount = Math.max(0, Math.min(1000, Math.round(rawAttempted)));

  const attemptKey =
    typeof req.body?.attempt_key === 'string' && req.body.attempt_key.trim()
      ? req.body.attempt_key.trim().slice(0, 64)
      : `html-${chapterId}-${Date.now()}`;
  const examTitle =
    (typeof req.body?.exam_title === 'string' && req.body.exam_title.trim().slice(0, 120)) ||
    chapter.exam_html_title ||
    chapter.title;

  const targetXp = calculateExamXp(score, totalMarks, 'Standard');
  const nowIso = new Date().toISOString();

  let existing = db.exam_attempts.find(
    (a) =>
      a.student_id === user.id &&
      a.chapter_id === chapterId &&
      a.source === 'html_exam' &&
      a.attempt_key === attemptKey,
  );

  let xpDelta = 0;
  if (existing) {
    existing.score = score;
    existing.total_marks = totalMarks;
    existing.accuracy_pct = accuracyPct;
    existing.questions_attempted = attemptedCount;
    existing.exam_title = examTitle;
    existing.completed_at = nowIso;
    const prevXp = existing.xp_awarded ?? 0;
    if (targetXp > prevXp) {
      xpDelta = targetXp - prevXp;
      existing.xp_awarded = targetXp;
      user.xp_points += xpDelta;
    }
  } else {
    xpDelta = targetXp;
    existing = {
      id: db.nextIds.exam_attempts++,
      chapter_id: chapterId,
      student_id: user.id,
      score,
      total_marks: totalMarks,
      difficulty: 'Standard',
      source: 'html_exam',
      attempt_key: attemptKey,
      exam_title: examTitle,
      accuracy_pct: accuracyPct,
      questions_attempted: attemptedCount,
      xp_awarded: targetXp,
      conversation_transcript_json: [],
      completed_at: nowIso,
    };
    db.exam_attempts.push(existing);
    user.xp_points += xpDelta;
  }

  saveDb();
  res.json({
    attempt: existing,
    xp_earned: xpDelta,
    new_xp_total: user.xp_points,
  });
});

// ============================================================================
// ATTENDANCE, STUDY-TIME HEARTBEAT & ANALYTICS (SECTION 8)
// ============================================================================

app.post('/api/track/heartbeat', (req, res, next) => {
  // Parse sendBeacon text/plain JSON body before requireAuth checks req.body.token
  if (typeof req.body === 'string' && req.body.trim().startsWith('{')) {
    try {
      req.body = JSON.parse(req.body);
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }
  }
  next();
}, requireAuth, (req: AuthedRequest, res) => {
  const user = req.currentUser!;
  if (user.role !== 'student') {
    res.json({ ok: true, ignored: true });
    return;
  }

  const sessionId = Number(req.body?.session_id || req.auth?.session_id);
  const rawDelta = Number(req.body?.delta_seconds || 0);
  const deltaSeconds = Math.max(0, Math.min(300, Math.round(rawDelta)));
  const subjectId =
    req.body?.subject_id != null && !Number.isNaN(Number(req.body.subject_id))
      ? Number(req.body.subject_id)
      : null;

  const db = getDb();
  const nowIso = new Date().toISOString();

  let session = db.study_sessions.find(
    (s) => s.id === sessionId && s.student_id === user.id,
  );
  if (!session) {
    session = {
      id: db.nextIds.study_sessions++,
      student_id: user.id,
      login_at: nowIso,
      last_active_at: nowIso,
      duration_seconds: 0,
      current_subject_id: subjectId,
    };
    db.study_sessions.push(session);
  }

  session.last_active_at = nowIso;
  if (subjectId !== null) {
    session.current_subject_id = subjectId;
  }
  if (deltaSeconds > 0) {
    session.duration_seconds += deltaSeconds;
    user.total_study_seconds = (user.total_study_seconds || 0) + deltaSeconds;
  }
  user.last_login_at = nowIso;

  saveDb();
  res.json({
    ok: true,
    session_id: session.id,
    session_duration_seconds: session.duration_seconds,
    total_study_seconds: user.total_study_seconds,
  });
});

app.get('/api/tutor/analytics', requireAuth, requireTutor, (_req, res) => {
  const db = getDb();
  const nowMs = Date.now();
  const students = db.users.filter((u) => u.role === 'student');
  const studentNames = new Map(students.map((s) => [s.id, s.full_name]));

  const rows = students.map((student) => {
    const sessions = db.study_sessions.filter((s) => s.student_id === student.id);
    const latestSession = sessions
      .slice()
      .sort((a, b) => Date.parse(b.last_active_at) - Date.parse(a.last_active_at))[0];

    const lastActiveAt = latestSession?.last_active_at || student.last_login_at || null;
    const avgSessionSec = calculateAvgSessionSeconds(sessions);
    const weeklySec = calculateWeeklyStudySeconds(sessions, nowMs);
    const subjectBreakdown = computeSubjectBreakdown(sessions, db.subjects);

    return {
      student_id: student.id,
      full_name: student.full_name,
      username: student.username,
      grade_level: student.grade_level,
      login_count: student.login_count,
      total_study_seconds: student.total_study_seconds,
      weekly_study_seconds: weeklySec,
      avg_session_seconds: avgSessionSec,
      last_active_at: lastActiveAt,
      is_online_now: isOnlineNow(lastActiveAt, nowMs),
      subject_breakdown: subjectBreakdown,
    };
  });

  const dailyActivity = buildSevenDayActivity(db.study_sessions, studentNames, nowMs);

  res.json({
    students: rows,
    daily_activity: dailyActivity,
    summary: {
      online_count: rows.filter((r) => r.is_online_now).length,
      total_students: rows.length,
      total_study_hours_all: Number(
        (rows.reduce((sum, r) => sum + r.total_study_seconds, 0) / 3600).toFixed(1),
      ),
      total_logins_all: rows.reduce((sum, r) => sum + r.login_count, 0),
    },
  });
});

app.get('/api/student/progress', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const user = req.currentUser!;
  const nowMs = Date.now();

  const sessions = db.study_sessions.filter((s) => s.student_id === user.id);
  const weeklyStudySeconds = calculateWeeklyStudySeconds(sessions, nowMs);

  // Distinct active days in last 14 days for streak count
  const activeDays = new Set(
    sessions.map((s) => (s.last_active_at || s.login_at).slice(0, 10)),
  );

  const enrolledIds = new Set(
    db.enrollments.filter((e) => e.student_id === user.id).map((e) => e.subject_id),
  );
  const enrolledSubjects = db.subjects.filter((s) => enrolledIds.has(s.id));

  const studentAttempts = db.exam_attempts
    .filter((a) => a.student_id === user.id)
    .sort((a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at));

  const subjectMastery = enrolledSubjects.map((subj) => {
    const subjChapterIds = new Set(
      db.chapters.filter((c) => c.subject_id === subj.id).map((c) => c.id),
    );
    const subjAttempts = studentAttempts.filter((a) => subjChapterIds.has(a.chapter_id));
    const avgPct =
      subjAttempts.length > 0
        ? Math.round(
            subjAttempts.reduce(
              (sum, a) => sum + (a.total_marks > 0 ? (a.score / a.total_marks) * 100 : 0),
              0,
            ) / subjAttempts.length,
          )
        : 0;
    const studySeconds = sessions
      .filter((s) => s.current_subject_id === subj.id)
      .reduce((sum, s) => sum + s.duration_seconds, 0);

    return {
      subject_id: subj.id,
      subject_title: subj.title,
      color_accent: subj.color_accent,
      avg_score_pct: avgPct,
      study_minutes: Math.round(studySeconds / 60),
      exams_completed: subjAttempts.length,
    };
  });

  const examTrend = studentAttempts.slice(-8).map((att, idx) => {
    const chapter = db.chapters.find((c) => c.id === att.chapter_id);
    return {
      label: `Exam ${idx + 1}`,
      score_pct: att.total_marks > 0 ? Math.round((att.score / att.total_marks) * 100) : 0,
      difficulty: att.difficulty,
      chapter_title: chapter?.title || `Chapter ${att.chapter_id}`,
    };
  });

  res.json({
    total_study_seconds: user.total_study_seconds,
    weekly_study_seconds: weeklyStudySeconds,
    xp_points: user.xp_points,
    streak_days: Math.max(1, activeDays.size),
    login_count: user.login_count,
    subject_mastery: subjectMastery,
    exam_trend: examTrend,
  });
});

// Global JSON error handler for all /api/* routes (prevents HTML error pages from Multer or Express)
app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'File exceeds the 500 MB single-file upload limit.' });
      return;
    }
    res.status(400).json({ error: `Upload error: ${err.message}` });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(500).json({ error: msg });
});

// ============================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC HOSTING
// ============================================================================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`AetherLearn server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
