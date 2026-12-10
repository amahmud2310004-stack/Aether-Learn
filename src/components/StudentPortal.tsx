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
import { ArrowRight, Clock, Flame, LogOut, Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useStudyTracker } from '../hooks/useStudyTracker';
import type { StudentProgressStats, Subject, UserPublic } from '../types/domain';
import { formatHoursMinutes } from '../utils/analytics';
import { AnimatedCounter } from './AnimatedCounter';
import { TiltCard } from './TiltCard';
import { TotemScene3D } from './TotemScene3D';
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
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#090D16]/95 border-b border-slate-800/80">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setSelectedSubject(null)}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            AetherLearn
          </button>

          <nav aria-label="Student subjects" className="hidden md:flex items-center gap-6 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSelectedSubject(null)}
              className={`text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedSubject === null
                  ? 'border-[#00F5D4] text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Subject Hub
            </button>
            {subjects.map((subj) => (
              <button
                key={subj.id}
                type="button"
                onClick={() => setSelectedSubject(subj)}
                className={`text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedSubject?.id === subj.id
                    ? 'border-[#00F5D4] text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {subj.title}
              </button>
            ))}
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

      <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-7">
        {loading ? (
          <div className="bento-surface rounded-2xl p-12 text-center text-sm text-slate-400">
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
            {/* Hero Bento Split: Welcome + Student Study-Time Profile Widgets + 3D Subject Hub */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-5 bento-surface rounded-2xl p-6 flex flex-col justify-between gap-6">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#00F5D4]">
                    {user.grade_level} · {isPausedIdle ? 'Study timer paused (idle)' : 'Active study session'}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight">
                    Welcome back, {user.full_name.split(' ')[0]}.
                  </h1>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Click any floating 3D totem or subject card below to dive into study notes, interactive Gemini simulations, and chapter exams.
                  </p>
                </div>

                {/* Student Profile Study-Time & XP Stat Cards */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Study Time This Week</span>
                      <Clock className="w-3.5 h-3.5 text-[#00F5D4]" />
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-bold text-[#00F5D4] tabular-nums">
                      {formatHoursMinutes(displayWeeklySeconds)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Total Hours</span>
                      <Clock className="w-3.5 h-3.5 text-[#9D4EDD]" />
                    </div>
                    <p className="mt-1.5 font-mono text-xl font-bold text-white tabular-nums">
                      {formatHoursMinutes(displayTotalSeconds)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Total XP</span>
                      <Trophy className="w-3.5 h-3.5 text-[#FFBE0B]" />
                    </div>
                    <p className="mt-1.5 text-xl font-bold text-[#FFBE0B]">
                      <AnimatedCounter value={xpPoints} />
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#090D16] border border-slate-800/90 p-4">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Active Streak</span>
                      <Flame className="w-3.5 h-3.5 text-emerald-400" />
                    </div>
                    <p className="mt-1.5 text-xl font-bold text-white">
                      <AnimatedCounter value={progress?.streak_days ?? 1} suffix="d" />
                    </p>
                  </div>
                </div>
              </div>

              {/* 3D Interactive Subject Constellation */}
              <div className="lg:col-span-7">
                <TotemScene3D
                  subjects={subjects}
                  onSelectSubject={(subj) => setSelectedSubject(subj)}
                  className="w-full h-[300px] lg:h-full min-h-[320px]"
                />
              </div>
            </div>

            {/* Enrolled Subjects 3D Tilt-Hover Bento Grid */}
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-white">
                  Your Enrolled Subjects ({subjects.length})
                </h2>
                <span className="text-xs text-slate-400">Select a subject to open chapters</span>
              </div>

              {subjects.length === 0 ? (
                <div className="bento-surface rounded-2xl p-8 text-center text-sm text-slate-400">
                  Your tutor has not enrolled you in any subjects yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {subjects.map((subj) => {
                    const mastery = progress?.subject_mastery.find(
                      (m) => m.subject_id === subj.id,
                    );
                    return (
                      <TiltCard key={subj.id} accentColor={subj.color_accent}>
                        <button
                          type="button"
                          onClick={() => setSelectedSubject(subj)}
                          className="w-full h-full text-left p-6 flex flex-col justify-between gap-5 cursor-pointer"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span
                                className="w-8 h-1 rounded-full"
                                style={{ backgroundColor: subj.color_accent }}
                              />
                              <span className="font-mono text-xs text-slate-400 tabular-nums">
                                {subj.chapter_count ?? 0}{' '}
                                {(subj.chapter_count ?? 0) === 1 ? 'chapter' : 'chapters'}
                              </span>
                            </div>
                            <h3 className="font-display text-lg font-semibold text-white">
                              {subj.title}
                            </h3>
                            <p className="text-xs text-slate-400 leading-relaxed">
                              {subj.description}
                            </p>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-400">
                                {mastery && mastery.exams_completed > 0
                                  ? `${mastery.avg_score_pct}% mastery`
                                  : 'Ready to start'}
                              </span>
                              <span className="text-[#00F5D4] font-medium flex items-center gap-1">
                                <span>Enter</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[#090D16] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(8, mastery?.avg_score_pct ?? 8)}%`,
                                  backgroundColor: subj.color_accent,
                                }}
                              />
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
                    <h2 className="font-display text-base font-semibold text-white">
                      Exam Score Trend
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Your recent chapter exam scores &amp; auto-synced interactive quizzes
                    </p>
                  </div>
                  {progress.exam_trend.length === 0 ? (
                    <p className="py-12 text-center text-xs text-slate-500">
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
                              <stop offset="5%" stopColor="#00F5D4" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#00F5D4" stopOpacity={0.0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: '#94A3B8', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            domain={[0, 100]}
                            unit="%"
                            tick={{ fill: '#94A3B8', fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#0F172A',
                              borderColor: 'rgba(148,163,184,0.25)',
                              borderRadius: '12px',
                              fontSize: '12px',
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="score_pct"
                            stroke="#00F5D4"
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
                    <h2 className="font-display text-base font-semibold text-white">
                      Subject Mastery Breakdown
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Study time and average exam accuracy per subject
                    </p>
                  </div>
                  <div className="space-y-4">
                    {progress.subject_mastery.map((m) => (
                      <div key={m.subject_id} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-white">{m.subject_title}</span>
                          <span className="font-mono text-slate-400 tabular-nums">
                            {m.avg_score_pct}% · {m.study_minutes}m
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#090D16] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(5, m.avg_score_pct)}%`,
                              backgroundColor: m.color_accent,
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
