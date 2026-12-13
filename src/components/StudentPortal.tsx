import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, CalendarDays, Clock, Flame, LogOut, Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useStudyTracker } from '../hooks/useStudyTracker';
import type { StudentProgressStats, Subject, UserPublic } from '../types/domain';
import { formatHoursMinutes } from '../utils/analytics';
import { formatTeachingDaysList, resolveSubjectVideo } from '../utils/subjectVideos';
import { AetherEmblem } from './AetherEmblem';
import { AnimatedCounter } from './AnimatedCounter';
import { TiltCard } from './TiltCard';
import { SubjectVideoShowcase } from './SubjectVideoShowcase';
import { ChapterWorkspace } from './student/ChapterWorkspace';

interface StudentPortalProps {
  user: UserPublic;
  sessionId: number | null;
  onLogout: () => Promise<void>;
}

export function StudentPortal({ user, sessionId, onLogout }: StudentPortalProps) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const [progress, setProgress] = useState<StudentProgressStats | null>(null);
  const [xpPoints, setXpPoints] = useState(user.xp_points);
  const [totalStudySeconds, setTotalStudySeconds] = useState(user.total_study_seconds);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [subjRes, progRes] = await Promise.all([
        apiFetch<{ subjects: Subject[] }>('/api/subjects'),
        apiFetch<StudentProgressStats>('/api/student/progress'),
      ]);
      setSubjects(subjRes.subjects);
      setProgress(progRes);
      setXpPoints(progRes.xp_points);
      setTotalStudySeconds(progRes.total_study_seconds);
    } catch (err) {
      console.error('Failed to load student portal:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Idle-safe active study-time tracker with 60s heartbeat + sendBeacon on tab hide/close
  const { liveSessionSeconds, isPausedIdle } = useStudyTracker({
    enabled: user.role === 'student',
    sessionId,
    activeSubjectId: selectedSubject?.id ?? subjects[0]?.id ?? null,
    onSynced: (syncedTotal) => setTotalStudySeconds(syncedTotal),
  });

  const displayTotalSeconds = totalStudySeconds + (liveSessionSeconds % 60);
  const displayWeeklySeconds = (progress?.weekly_study_seconds ?? 0) + (liveSessionSeconds % 60);

  return (
    <div className="min-h-screen bg-[#F6FAFB] text-[#171C1E] flex flex-col">
      {/* Floating White Teen-Edition Top Navigation Bar */}
      <header className="sticky top-0 z-30 pt-3 px-4 sm:px-6 bg-[#F6FAFB]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto bg-white border border-[#BDC9CB] rounded-2xl px-4 sm:px-6 py-2.5 shadow-[0_10px_28px_-10px_rgba(0,31,36,0.14)] flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setSelectedSubject(null)}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] rounded-lg"
          >
            <AetherEmblem size={32} />
            <span className="font-display text-lg font-bold tracking-tight text-[#171C1E]">
              AetherLearn
            </span>
          </button>

          <nav aria-label="Student subjects" className="hidden md:flex items-center gap-6 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSelectedSubject(null)}
              className={`text-sm font-semibold py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedSubject === null
                  ? 'border-[#006673] text-[#006673]'
                  : 'border-transparent text-[#3D494B] hover:text-[#006673]'
              }`}
            >
              Subject Hub
            </button>
            {subjects.map((subj) => (
              <button
                key={subj.id}
                type="button"
                onClick={() => setSelectedSubject(subj)}
                className={`text-sm font-semibold py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedSubject?.id === subj.id
                    ? 'border-[#006673] text-[#006673]'
                    : 'border-transparent text-[#3D494B] hover:text-[#006673]'
                }`}
              >
                {subj.title}
              </button>
            ))}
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

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-7">
        {loading ? (
          <div className="bento-surface rounded-2xl p-12 text-center text-sm text-[#3D494B]">
            Loading your subjects and progress...
          </div>
        ) : selectedSubject ? (
          <motion.div
            key={`subject-${selectedSubject.id}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            <ChapterWorkspace
              subject={selectedSubject}
              studentUsername={user.username}
              onBack={() => {
                setSelectedSubject(null);
                void loadData();
              }}
              onXpUpdated={(newTotal) => {
                setXpPoints(newTotal);
                void loadData();
              }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="student-hub"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="space-y-7"
          >
            {/* Hero Split: Welcome + Study-Time Profile Widgets + 3D Subject Hub */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-5 bento-surface rounded-2xl overflow-hidden flex flex-col">
                <div
                  className="h-2 w-full bg-gradient-to-r from-[#006673] via-[#D5563E] to-[#FFF56C]"
                  aria-hidden="true"
                />
                <div className="p-6 flex-1 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D2F7FF] text-[#001F24] text-xs font-semibold">
                      {user.grade_level} · {isPausedIdle ? 'Timer paused (idle)' : 'Active study session'}
                    </span>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171C1E] leading-tight">
                      Welcome back, {user.full_name.split(' ')[0]}.
                    </h1>
                    <p className="text-sm text-[#3D494B] leading-relaxed">
                      Pick any subject below to watch its intro video, check your syllabus &amp; tutor class days, and dive into protected study notes, labs, and chapter exams.
                    </p>
                  </div>

                  {/* Student Profile Study-Time & XP Stat Cards */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#D2F7FF]/55 border border-[#BDC9CB] p-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#001F24]">
                        <span>Study Time This Week</span>
                        <Clock className="w-3.5 h-3.5 text-[#006673]" />
                      </div>
                      <p className="mt-1.5 font-mono text-xl font-bold text-[#006673] tabular-nums">
                        {formatHoursMinutes(displayWeeklySeconds)}
                      </p>
                    </div>

                    <div className="rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] p-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#3D494B]">
                        <span>Total Hours</span>
                        <Clock className="w-3.5 h-3.5 text-[#006673]" />
                      </div>
                      <p className="mt-1.5 font-mono text-xl font-bold text-[#171C1E] tabular-nums">
                        {formatHoursMinutes(displayTotalSeconds)}
                      </p>
                    </div>

                    <div className="rounded-xl bg-[#FFF56C]/75 border border-[#BDC9CB] p-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#353200]">
                        <span>Total XP</span>
                        <Trophy className="w-3.5 h-3.5 text-[#666000]" />
                      </div>
                      <p className="mt-1.5 text-xl font-bold text-[#353200]">
                        <AnimatedCounter value={xpPoints} />
                      </p>
                    </div>

                    <div className="rounded-xl bg-[#FFDAD3]/75 border border-[#BDC9CB] p-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#5B190E]">
                        <span>Active Streak</span>
                        <Flame className="w-3.5 h-3.5 text-[#D5563E]" />
                      </div>
                      <p className="mt-1.5 text-xl font-bold text-[#5B190E]">
                        <AnimatedCounter value={progress?.streak_days ?? 1} suffix="d" />
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Subject Video Showcase */}
              <div className="lg:col-span-7">
                <SubjectVideoShowcase
                  subjects={subjects}
                  onSelectSubject={(subj) => setSelectedSubject(subj)}
                  actionLabel="Open Subject"
                  className="w-full h-[300px] lg:h-full min-h-[340px]"
                />
              </div>
            </div>

            {/* Enrolled Subjects Video Card Grid */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#171C1E]">
                  Your Enrolled Subjects ({subjects.length})
                </h2>
                <span className="text-xs font-medium text-[#3D494B]">
                  Open a subject to view its video, syllabus &amp; class days
                </span>
              </div>

              {subjects.length === 0 ? (
                <div className="bento-surface rounded-2xl p-8 text-center text-sm text-[#3D494B]">
                  Your tutor has not enrolled you in any subjects yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {subjects.map((subj) => {
                    const mastery = progress?.subject_mastery.find(
                      (m) => m.subject_id === subj.id,
                    );
                    const videoPreset = resolveSubjectVideo(subj.video_theme, subj.icon_theme);
                    return (
                      <TiltCard key={subj.id} accentColor={subj.color_accent || '#006673'}>
                        <button
                          type="button"
                          onClick={() => setSelectedSubject(subj)}
                          className="w-full h-full text-left flex flex-col justify-between cursor-pointer overflow-hidden rounded-[inherit]"
                        >
                          {/* Subject Intro Video Thumbnail (plays smoothly on hover) */}
                          <div className="relative aspect-video w-full bg-[#0B161A] overflow-hidden">
                            <video
                              src={`${videoPreset.videoUrl}#t=0.8`}
                              loop
                              muted
                              playsInline
                              preload="metadata"
                              onMouseEnter={(e) => {
                                e.currentTarget.play().catch(() => {});
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.pause();
                              }}
                              className="w-full h-full object-cover"
                            />
                            <div
                              className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent pointer-events-none"
                              aria-hidden="true"
                            />
                            <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-medium text-white/95">
                              <span>{videoPreset.shortLabel}</span>
                              <span className="font-mono tabular-nums">
                                {subj.chapter_count ?? 0}{' '}
                                {(subj.chapter_count ?? 0) === 1 ? 'chapter' : 'chapters'}
                              </span>
                            </div>
                          </div>

                          <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                            <div className="space-y-2">
                              <h3 className="font-display text-lg font-bold text-[#171C1E]">
                                {subj.title}
                              </h3>
                              <p className="text-xs text-[#3D494B] leading-relaxed line-clamp-2">
                                {subj.description}
                              </p>
                              {subj.teaching_days && subj.teaching_days.length > 0 && (
                                <p className="text-[11px] font-medium text-[#006673] flex items-center gap-1.5 pt-0.5">
                                  <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">
                                    {formatTeachingDaysList(subj.teaching_days)}
                                    {subj.teaching_time ? ` · ${subj.teaching_time}` : ''}
                                  </span>
                                </p>
                              )}
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-[#3D494B] font-medium">
                                  {mastery && mastery.exams_completed > 0
                                    ? `${mastery.avg_score_pct}% mastery`
                                    : 'Ready to start'}
                                </span>
                                <span className="text-[#006673] font-semibold flex items-center gap-1">
                                  <span>Enter</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </span>
                              </div>
                              <div className="w-full h-2 rounded-full bg-[#EAEFF0] overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${Math.max(8, mastery?.avg_score_pct ?? 8)}%`,
                                    backgroundColor: subj.color_accent || '#006673',
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        </button>
                      </TiltCard>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Student Progress Analytics Charts */}
            {progress && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 bento-surface rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#171C1E]">
                      Exam Score Trend
                    </h2>
                    <p className="text-xs text-[#3D494B] mt-0.5">
                      Your recent chapter exam scores &amp; auto-synced interactive quizzes
                    </p>
                  </div>
                  {progress.exam_trend.length === 0 ? (
                    <p className="py-12 text-center text-xs text-[#6D797C]">
                      Complete your first chapter exam or interactive HTML quiz to chart your progress here.
                    </p>
                  ) : (
                    <div className="w-full h-[220px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={progress.exam_trend}
                          margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                        >
                          <defs>
                            <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#006673" stopOpacity={0.28} />
                              <stop offset="95%" stopColor="#006673" stopOpacity={0.0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2EAEC" />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: '#3D494B', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            domain={[0, 100]}
                            unit="%"
                            tick={{ fill: '#3D494B', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderColor: '#BDC9CB',
                              borderRadius: '12px',
                              fontSize: '12px',
                              color: '#171C1E',
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="score_pct"
                            stroke="#006673"
                            strokeWidth={2.5}
                            fill="url(#scoreGrad)"
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </section>

                <section className="lg:col-span-5 bento-surface rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#171C1E]">
                      Subject Mastery Breakdown
                    </h2>
                    <p className="text-xs text-[#3D494B] mt-0.5">
                      Study time and average exam accuracy per subject
                    </p>
                  </div>
                  <div className="space-y-4">
                    {progress.subject_mastery.map((m) => (
                      <div key={m.subject_id} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#171C1E]">{m.subject_title}</span>
                          <span className="font-mono text-[#3D494B] tabular-nums">
                            {m.avg_score_pct}% · {m.study_minutes}m
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-[#EAEFF0] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(5, m.avg_score_pct)}%`,
                              backgroundColor: m.color_accent || '#006673',
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </motion.div>
        )}
      </main>
    </div>
  );
}
