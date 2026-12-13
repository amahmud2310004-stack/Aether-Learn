export type UserRole = 'tutor' | 'student';

export interface UserPublic {
  id: number;
  full_name: string;
  username: string;
  role: UserRole;
  grade_level: string;
  xp_points: number;
  is_active: boolean;
  login_count: number;
  total_study_seconds: number;
  last_login_at: string | null;
  created_at: string;
  enrolled_subject_ids: number[];
}

export type SubjectVideoKey = 'physics' | 'math' | 'biology' | 'bangla';
export type WeekdayKey = 'Sat' | 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';

export interface Subject {
  id: number;
  title: string;
  icon_theme: 'physics' | 'math' | 'biology' | 'bangla' | 'cs' | 'chemistry' | 'literature';
  video_theme?: SubjectVideoKey;
  color_accent: string;
  description: string;
  syllabus_text?: string;
  teaching_days?: WeekdayKey[];
  teaching_time?: string;
  chapter_count?: number;
}

export interface DriveFileMeta {
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes?: number;
  uploaded_at?: string;
  storage_backend?: 'google_drive' | 'local';
}

export interface NoteSourceMeta {
  file_name: string;
  mime_type: string;
  uploaded_at: string;
  file_id?: string;
}

export interface Chapter {
  id: number;
  subject_id: number;
  chapter_number: number;
  title: string;
  study_notes_markdown: string;
  notes_source_file?: NoteSourceMeta | null;
  gemini_interactive_html: string;
  lab_source_name?: string | null;
  exam_html?: string;
  exam_html_title?: string | null;
  exam_source_name?: string | null;
  exam_max_marks?: number;
  drive_files_json: DriveFileMeta[];
}

export interface Homework {
  id: number;
  chapter_id: number;
  title: string;
  instructions: string;
  due_date: string;
  max_marks: number;
}

export interface Submission {
  id: number;
  homework_id: number;
  student_id: number;
  student_name?: string;
  homework_title?: string;
  max_marks?: number;
  chapter_title?: string;
  subject_title?: string;
  drive_file_id: string;
  file_name: string;
  submitted_at: string;
  marks_awarded: number | null;
  tutor_feedback: string | null;
}

export type ExamDifficulty = 'Starter' | 'Standard' | 'Boss Level';
export type QuestionType = 'mcq' | 'fill_blank' | 'short_answer';

export interface ExamQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  options?: string[];
  correct_answer: string;
  max_marks: number;
  topic_tag: string;
}

export interface ExamTranscriptEntry {
  question_id: string;
  question_type: QuestionType;
  prompt: string;
  student_answer: string;
  hint_given?: string;
  second_attempt?: string;
  marks_awarded: number;
  max_marks: number;
  is_correct: boolean;
  feedback: string;
}

export interface ExamAttempt {
  id: number;
  chapter_id: number;
  chapter_title?: string;
  subject_id?: number;
  subject_title?: string;
  student_id: number;
  student_name?: string;
  score: number;
  total_marks: number;
  difficulty: ExamDifficulty;
  source?: 'gemini_exam' | 'html_exam';
  attempt_key?: string;
  exam_title?: string;
  accuracy_pct?: number;
  questions_attempted?: number;
  xp_awarded?: number;
  conversation_transcript_json: ExamTranscriptEntry[];
  completed_at: string;
}

export interface StudySession {
  id: number;
  student_id: number;
  login_at: string;
  last_active_at: string;
  duration_seconds: number;
  current_subject_id: number | null;
}

export interface StudentAttendanceRow {
  student_id: number;
  full_name: string;
  username: string;
  grade_level: string;
  login_count: number;
  total_study_seconds: number;
  weekly_study_seconds: number;
  avg_session_seconds: number;
  last_active_at: string | null;
  is_online_now: boolean;
  subject_breakdown: Array<{
    subject_id: number;
    subject_title: string;
    color_accent: string;
    seconds: number;
    percentage: number;
  }>;
}

export interface DailyActivityPoint {
  date: string;
  label: string;
  total_minutes: number;
  login_events: number;
  by_student: Record<string, number>;
}

export interface TutorAnalyticsPayload {
  students: StudentAttendanceRow[];
  daily_activity: DailyActivityPoint[];
  summary: {
    online_count: number;
    total_students: number;
    total_study_hours_all: number;
    total_logins_all: number;
  };
}

export interface StudentProgressStats {
  total_study_seconds: number;
  weekly_study_seconds: number;
  xp_points: number;
  streak_days: number;
  login_count: number;
  subject_mastery: Array<{
    subject_id: number;
    subject_title: string;
    color_accent: string;
    avg_score_pct: number;
    study_minutes: number;
    exams_completed: number;
  }>;
  exam_trend: Array<{
    label: string;
    score_pct: number;
    difficulty: ExamDifficulty;
    chapter_title: string;
    source?: 'gemini_exam' | 'html_exam';
  }>;
}

export interface AuthSessionResponse {
  user: UserPublic;
  token: string;
  session_id: number | null;
}
