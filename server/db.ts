import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import type {
  Chapter,
  ExamAttempt,
  Homework,
  StudySession,
  Subject,
  Submission,
  UserPublic,
  UserRole,
} from '../src/types/domain.ts';

export interface DbUser {
  id: number;
  full_name: string;
  username: string;
  password_hash: string;
  role: UserRole;
  grade_level: string;
  xp_points: number;
  is_active: boolean;
  login_count: number;
  total_study_seconds: number;
  last_login_at: string | null;
  created_at: string;
}

export interface DbEnrollment {
  student_id: number;
  subject_id: number;
}

export interface DatabaseSchema {
  nextIds: {
    users: number;
    subjects: number;
    chapters: number;
    homework: number;
    submissions: number;
    exam_attempts: number;
    study_sessions: number;
  };
  users: DbUser[];
  subjects: Subject[];
  enrollments: DbEnrollment[];
  chapters: Chapter[];
  homework: Homework[];
  submissions: Submission[];
  exam_attempts: ExamAttempt[];
  study_sessions: StudySession[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'aetherlearn.json');
const FILES_DIR = path.join(DATA_DIR, 'files');

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(FILES_DIR)) {
    fs.mkdirSync(FILES_DIR, { recursive: true });
  }
}

/**
 * Starts completely clean from the very beginning: no pre-seeded demo students,
 * subjects, chapters, homework, or exam attempts. Only seeds the Tutor account
 * if ADMIN_USERNAME and ADMIN_PASSWORD are provided via environment variables.
 */
function createCleanDatabase(): DatabaseSchema {
  const users: DbUser[] = [];
  let nextUserId = 1;

  const envAdminUser = process.env.ADMIN_USERNAME?.trim();
  const envAdminPass = process.env.ADMIN_PASSWORD?.trim();
  if (envAdminUser && envAdminPass) {
    users.push({
      id: nextUserId++,
      full_name: 'Lead Tutor',
      username: envAdminUser.toLowerCase(),
      password_hash: bcrypt.hashSync(envAdminPass, 10),
      role: 'tutor',
      grade_level: 'Faculty',
      xp_points: 0,
      is_active: true,
      login_count: 0,
      total_study_seconds: 0,
      last_login_at: null,
      created_at: new Date().toISOString(),
    });
  }

  return {
    nextIds: {
      users: nextUserId,
      subjects: 1,
      chapters: 1,
      homework: 1,
      submissions: 1,
      exam_attempts: 1,
      study_sessions: 1,
    },
    users,
    subjects: [],
    enrollments: [],
    chapters: [],
    homework: [],
    submissions: [],
    exam_attempts: [],
    study_sessions: [],
  };
}

let cachedDb: DatabaseSchema | null = null;

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      cachedDb = JSON.parse(raw) as DatabaseSchema;
      syncEnvAdmin(cachedDb);
      return cachedDb;
    } catch (err) {
      console.error('Failed to read DB file, initializing clean store:', err);
    }
  }
  cachedDb = createCleanDatabase();
  saveDb();
  return cachedDb;
}

function syncEnvAdmin(db: DatabaseSchema) {
  const envUser = process.env.ADMIN_USERNAME?.trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (!envUser || !envPass) return;

  const existingTutor = db.users.find((u) => u.role === 'tutor');
  if (!existingTutor) {
    db.users.unshift({
      id: db.nextIds.users++,
      full_name: 'Lead Tutor',
      username: envUser,
      password_hash: bcrypt.hashSync(envPass, 10),
      role: 'tutor',
      grade_level: 'Faculty',
      xp_points: 0,
      is_active: true,
      login_count: 0,
      total_study_seconds: 0,
      last_login_at: null,
      created_at: new Date().toISOString(),
    });
    saveDb();
  } else if (
    existingTutor.username !== envUser ||
    !bcrypt.compareSync(envPass, existingTutor.password_hash)
  ) {
    existingTutor.username = envUser;
    existingTutor.password_hash = bcrypt.hashSync(envPass, 10);
    saveDb();
  }
}

export function saveDb() {
  if (!cachedDb) return;
  ensureDirs();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(cachedDb, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function toPublicUser(user: DbUser, db: DatabaseSchema): UserPublic {
  const enrolled_subject_ids = db.enrollments
    .filter((e) => e.student_id === user.id)
    .map((e) => e.subject_id);

  return {
    id: user.id,
    full_name: user.full_name,
    username: user.username,
    role: user.role,
    grade_level: user.grade_level,
    xp_points: user.xp_points,
    is_active: user.is_active,
    login_count: user.login_count,
    total_study_seconds: user.total_study_seconds,
    last_login_at: user.last_login_at,
    created_at: user.created_at,
    enrolled_subject_ids,
  };
}

export function hasTutorAccount(): boolean {
  const db = getDb();
  return db.users.some((u) => u.role === 'tutor');
}

export function getFilesDir(): string {
  ensureDirs();
  return FILES_DIR;
}
