import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  LogOut,
  Presentation,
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
import { AetherEmblem } from './AetherEmblem';
import { AnimatedCounter } from './AnimatedCounter';
import { TiltCard } from './TiltCard';
import { SubjectVideoShowcase } from './SubjectVideoShowcase';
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
    <div className="min-h-screen bg-[#F6FAFB] text-[#171C1E] flex flex-col">
      {/* Floating White Teen-Edition Top Navigation Bar */}
      <header className="sticky top-0 z-30 pt-3 px-4 sm:px-6 bg-[#F6FAFB]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto bg-white border border-[#BDC9CB] rounded-2xl px-4 sm:px-6 py-2.5 shadow-[0_10px_28px_-10px_rgba(0,31,36,0.14)] flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] rounded-lg"
          >
            <AetherEmblem size={32} />
            <span className="font-display text-lg font-bold tracking-tight text-[#171C1E]">
              AetherLearn
            </span>
          </button>

          <nav aria-label="Tutor navigation" className="flex items-center gap-4 sm:gap-7 overflow-x-auto">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`text-xs sm:text-sm font-semibold py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#006673] text-[#006673]'
                      : 'border-transparent text-[#3D494B] hover:text-[#006673]'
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
            className="px-3.5 py-2 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
        {loading ? (
          <div className="bento-surface rounded-2xl p-12 text-center text-sm text-[#3D494B]">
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
                  <div className="lg:col-span-5 bento-surface rounded-2xl overflow-hidden flex flex-col">
                    <div
                      className="h-2 w-full bg-gradient-to-r from-[#006673] via-[#D5563E] to-[#FFF56C]"
                      aria-hidden="true"
                    />
                    <div className="p-6 flex-1 flex flex-col justify-between gap-6">
                      <div className="space-y-2.5">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF56C] text-[#353200] text-xs font-semibold">
                          <Presentation className="w-3.5 h-3.5" />
                          <span>Tutor Studio · {user.full_name}</span>
                        </span>
                        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171C1E] leading-tight">
                          Your private classroom at a glance.
                        </h1>
                        <p className="text-sm text-[#3D494B] leading-relaxed">
                          Issue invite-only credentials, publish study readers &amp; interactive labs, review homework, and track live attendance in one calm workspace.
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] p-4">
                          <span className="text-xs font-medium text-[#3D494B]">Active Students</span>
                          <p className="mt-1 text-2xl font-bold text-[#171C1E]">
                            <AnimatedCounter value={students.filter((s) => s.is_active).length} />
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#D2F7FF]/65 border border-[#BDC9CB] p-4">
                          <span className="text-xs font-medium text-[#001F24]">Online Now</span>
                          <p className="mt-1 text-2xl font-bold text-[#006673]">
                            <AnimatedCounter value={analytics?.summary.online_count ?? 0} />
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FFDAD3]/75 border border-[#BDC9CB] p-4">
                          <span className="text-xs font-medium text-[#5B190E]">Pending Reviews</span>
                          <p className="mt-1 text-2xl font-bold text-[#D5563E]">
                            <AnimatedCounter
                              value={submissions.filter((s) => s.marks_awarded === null).length}
                            />
                          </p>
                        </div>
                        <div className="rounded-xl bg-[#FFF56C]/75 border border-[#BDC9CB] p-4">
                          <span className="text-xs font-medium text-[#353200]">Study Hours</span>
                          <p className="mt-1 text-2xl font-bold text-[#353200]">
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
                          className="px-4 py-2.5 rounded-[14px] bg-[#006673] text-white font-semibold text-xs hover:bg-[#005762] transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Open Chapter Lab</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('analytics')}
                          className="px-4 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] font-semibold text-xs hover:border-[#006673] hover:text-[#006673] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Attendance &amp; Study Time
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-7">
                    <SubjectVideoShowcase
                      subjects={subjects}
                      onSelectSubject={() => setActiveTab('chapters')}
                      actionLabel="Manage in Chapter Lab"
                      emptyMessage="Create your first subject in Chapter Lab to assign its intro video, syllabus, and teaching days."
                      className="w-full h-[300px] lg:h-full min-h-[340px]"
                    />
                  </div>
                </div>

                {/* Quick Bento Grid: Recent Submissions & Online Students */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <TiltCard className="lg:col-span-7 p-6" accentColor="#006673">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="font-display text-base font-bold text-[#171C1E]">
                          Recent Homework Submissions
                        </h2>
                        <p className="text-xs text-[#3D494B]">Latest uploads from enrolled students</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('gradebook')}
                        className="text-xs font-semibold text-[#006673] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <span>Gradebook</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {submissions.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[#6D797C]">
                        No homework submissions yet. Create a subject, add a chapter, and assign homework in Gradebook.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#EAEFF0]">
                        {submissions.slice(0, 4).map((sub) => (
                          <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#171C1E] truncate">
                                {sub.student_name} · {sub.homework_title}
                              </p>
                              <p className="text-[11px] text-[#3D494B] truncate">
                                {sub.file_name} · {sub.subject_title}
                              </p>
                            </div>
                            <span className="px-2.5 py-0.5 rounded-full bg-[#FFF56C] font-mono text-xs font-semibold tabular-nums shrink-0 text-[#353200]">
                              {sub.marks_awarded !== null
                                ? `${sub.marks_awarded}/${sub.max_marks}`
                                : 'Needs grade'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </TiltCard>

                  <TiltCard className="lg:col-span-5 p-6" accentColor="#D5563E">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="font-display text-base font-bold text-[#171C1E]">
                          Student Engagement Pulse
                        </h2>
                        <p className="text-xs text-[#3D494B]">Live attendance &amp; total focus time</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('roster')}
                        className="text-xs font-semibold text-[#006673] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Roster</span>
                      </button>
                    </div>
                    {(analytics?.students ?? []).length === 0 ? (
                      <p className="py-8 text-center text-xs text-[#6D797C]">
                        No students added yet. Open Roster to issue your first student account.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#EAEFF0]">
                        {(analytics?.students ?? []).slice(0, 4).map((stu) => (
                          <div key={stu.student_id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#171C1E] truncate">{stu.full_name}</p>
                              <p className="text-[11px] text-[#3D494B] font-mono tabular-nums">
                                {stu.login_count} logins · {formatHoursMinutes(stu.total_study_seconds)}
                              </p>
                            </div>
                            {stu.is_online_now ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#001F24] bg-[#D2F7FF] border border-[#006673]/30 px-2.5 py-0.5 rounded-full shrink-0">
                                <CheckCircle2 className="w-3 h-3 text-[#006673]" />
                                <span>Online Now</span>
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#6D797C] shrink-0">Offline</span>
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
