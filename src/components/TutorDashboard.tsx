import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  ExamAttempt,
  Subject,
  Submission,
  TutorAnalyticsPayload,
  UserPublic,
} from '../types/domain';
import { formatHoursMinutes } from '../utils/analytics';
import { AnimatedCounter } from './AnimatedCounter';
import { TiltCard } from './TiltCard';
import { TotemScene3D } from './TotemScene3D';
import { AttendanceAnalyticsPanel } from './tutor/AttendanceAnalyticsPanel';
import { ChapterLabPanel } from './tutor/ChapterLabPanel';
import { HomeworkGradebookPanel } from './tutor/HomeworkGradebookPanel';
import { RosterPanel, type RosterStudent } from './tutor/RosterPanel';

type TutorTab = 'overview' | 'roster' | 'chapters' | 'gradebook' | 'analytics';

interface TutorDashboardProps {
  user: UserPublic;
  driveConfigured: boolean;
  onLogout: () => Promise<void>;
}

export function TutorDashboard({
  user,
  driveConfigured,
  onLogout,
}: TutorDashboardProps) {
  const [activeTab, setActiveTab] = useState<TutorTab>('overview');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<RosterStudent[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [examAttempts, setExamAttempts] = useState<ExamAttempt[]>([]);
  const [analytics, setAnalytics] = useState<TutorAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshAll = useCallback(async () => {
    try {
      const [subjRes, stuRes, gbRes, anaRes] = await Promise.all([
        apiFetch<{ subjects: Subject[] }>('/api/subjects'),
        apiFetch<{ students: RosterStudent[] }>('/api/tutor/students'),
        apiFetch<{ submissions: Submission[]; exam_attempts: ExamAttempt[] }>(
          '/api/tutor/gradebook',
        ),
        apiFetch<TutorAnalyticsPayload>('/api/tutor/analytics'),
      ]);
      setSubjects(subjRes.subjects);
      setStudents(stuRes.students);
      setSubmissions(gbRes.submissions);
      setExamAttempts(gbRes.exam_attempts);
      setAnalytics(anaRes);
    } catch (err) {
      console.error('Tutor dashboard load failed:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const navItems: Array<{ id: TutorTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'roster', label: 'Roster' },
    { id: 'chapters', label: 'Chapter Lab' },
    { id: 'gradebook', label: 'Gradebook' },
    { id: 'analytics', label: 'Attendance' },
  ];

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#090D16]/95 border-b border-slate-800/80">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            AetherLearn
          </span>

          <nav aria-label="Tutor navigation" className="flex items-center gap-5 sm:gap-7 overflow-x-auto">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`text-xs sm:text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#00F5D4] text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="px-3.5 py-2 rounded-xl border border-slate-700/80 text-xs font-medium text-slate-200 hover:border-[#00F5D4]/60 hover:text-[#00F5D4] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-7 space-y-6">
        {loading ? (
          <div className="bento-surface rounded-2xl p-12 text-center text-sm text-slate-400">
            Loading your tutoring studio...
          </div>
        ) : (
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* Welcome Header + 3D Subject Hub */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                  <div className="lg:col-span-5 bento-surface rounded-2xl p-6 flex flex-col justify-between gap-6">
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#00F5D4]">
                        Tutor Command Center · {user.full_name}
                      </p>
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight">
                        Your private classroom at a glance.
                      </h1>
                      <p className="text-sm text-slate-400 leading-relaxed">
                        Manage student access, publish Gemini interactive simulations, review homework, and track real-time study engagement.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                        <span className="text-xs text-slate-400">Active Students</span>
                        <p className="mt-1 text-2xl font-bold text-white">
                          <AnimatedCounter value={students.filter((s) => s.is_active).length} />
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                        <span className="text-xs text-slate-400">Online Now</span>
                        <p className="mt-1 text-2xl font-bold text-emerald-400">
                          <AnimatedCounter value={analytics?.summary.online_count ?? 0} />
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                        <span className="text-xs text-slate-400">Pending Reviews</span>
                        <p className="mt-1 text-2xl font-bold text-[#FFBE0B]">
                          <AnimatedCounter
                            value={submissions.filter((s) => s.marks_awarded === null).length}
                          />
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                        <span className="text-xs text-slate-400">Study Hours</span>
                        <p className="mt-1 text-2xl font-bold text-[#00F5D4]">
                          <AnimatedCounter
                            value={analytics?.summary.total_study_hours_all ?? 0}
                            decimals={1}
                            suffix="h"
                          />
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveTab('chapters')}
                        className="px-4 py-2.5 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-xs hover:bg-[#22ffe0] transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>Open Chapter Lab</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('analytics')}
                        className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-200 font-medium text-xs hover:border-[#00F5D4] hover:text-[#00F5D4] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Attendance & Study Time
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-7">
                    <TotemScene3D
                      subjects={subjects}
                      onSelectSubject={() => setActiveTab('chapters')}
                      emptyMessage="Create your first subject in Chapter Lab to populate interactive 3D subject totems."
                      className="w-full h-[300px] lg:h-full min-h-[320px]"
                    />
                  </div>
                </div>

                {/* Quick Bento Grid: Recent Submissions & Online Students */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <TiltCard className="lg:col-span-7 p-6" accentColor="#00F5D4">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="font-display text-base font-semibold text-white">
                          Recent Homework Submissions
                        </h2>
                        <p className="text-xs text-slate-400">Latest uploads from enrolled students</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('gradebook')}
                        className="text-xs text-[#00F5D4] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <span>Gradebook</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {submissions.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No homework submissions yet. Create a subject, add a chapter, and assign homework in Gradebook.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800/80">
                        {submissions.slice(0, 4).map((sub) => (
                          <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">
                                {sub.student_name} · {sub.homework_title}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {sub.file_name} · {sub.subject_title}
                              </p>
                            </div>
                            <span className="font-mono text-xs tabular-nums shrink-0 text-[#FFBE0B]">
                              {sub.marks_awarded !== null
                                ? `${sub.marks_awarded}/${sub.max_marks}`
                                : 'Needs grade'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </TiltCard>

                  <TiltCard className="lg:col-span-5 p-6" accentColor="#9D4EDD">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="font-display text-base font-semibold text-white">
                          Student Engagement Pulse
                        </h2>
                        <p className="text-xs text-slate-400">Live attendance & total focus time</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('roster')}
                        className="text-xs text-[#00F5D4] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Roster</span>
                      </button>
                    </div>
                    {(analytics?.students ?? []).length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No students added yet. Open Roster to issue your first student account.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800/80">
                        {(analytics?.students ?? []).slice(0, 4).map((stu) => (
                          <div key={stu.student_id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">{stu.full_name}</p>
                              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                                {stu.login_count} logins · {formatHoursMinutes(stu.total_study_seconds)}
                              </p>
                            </div>
                            {stu.is_online_now ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-md shrink-0">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Online Now</span>
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500 shrink-0">Offline</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </TiltCard>
                </div>
              </div>
            )}

            {activeTab === 'roster' && (
              <RosterPanel students={students} subjects={subjects} onRefresh={refreshAll} />
            )}

            {activeTab === 'chapters' && (
              <ChapterLabPanel
                subjects={subjects}
                driveConfigured={driveConfigured}
                onSubjectsChanged={refreshAll}
              />
            )}

            {activeTab === 'gradebook' && (
              <HomeworkGradebookPanel
                subjects={subjects}
                submissions={submissions}
                examAttempts={examAttempts}
                onRefresh={refreshAll}
              />
            )}

            {activeTab === 'analytics' && (
              <AttendanceAnalyticsPanel analytics={analytics} onRefresh={refreshAll} />
            )}
          </motion.div>
        )}
      </main>
    </div>
  );
}
