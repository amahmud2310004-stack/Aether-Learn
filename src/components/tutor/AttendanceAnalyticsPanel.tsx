import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Clock, LogIn, Radio, Users } from 'lucide-react';
import type { TutorAnalyticsPayload } from '../../types/domain';
import { formatDurationShort, formatHoursMinutes } from '../../utils/analytics';
import { AnimatedCounter } from '../AnimatedCounter';

interface AttendanceAnalyticsPanelProps {
  analytics: TutorAnalyticsPayload | null;
  onRefresh: () => Promise<void>;
}

const STUDENT_BAR_COLORS = ['#00F5D4', '#9D4EDD', '#FFBE0B', '#10B981', '#38BDF8'];

export function AttendanceAnalyticsPanel({
  analytics,
  onRefresh,
}: AttendanceAnalyticsPanelProps) {
  if (!analytics) {
    return (
      <div className="bento-surface rounded-2xl p-10 text-center text-sm text-slate-400">
        Loading attendance and study-time telemetry...
      </div>
    );
  }

  const studentNames = analytics.students.map((s) => s.full_name);

  const chartData = analytics.daily_activity.map((day) => {
    const row: Record<string, string | number> = {
      label: day.label,
      total_minutes: day.total_minutes,
      login_events: day.login_events,
    };
    for (const name of studentNames) {
      row[name] = day.by_student[name] ?? 0;
    }
    return row;
  });

  const formatLastActive = (iso: string | null) => {
    if (!iso) return 'Never';
    const dt = new Date(iso);
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-6">
      {/* Top 4 KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Online Now</span>
            <Radio className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-400">
            <AnimatedCounter value={analytics.summary.online_count} />
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Active within 2 minutes</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Study Time</span>
            <Clock className="w-4 h-4 text-[#00F5D4]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white">
            <AnimatedCounter
              value={analytics.summary.total_study_hours_all}
              decimals={1}
              suffix="h"
            />
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Verified idle-safe focus hours</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Student Logins</span>
            <LogIn className="w-4 h-4 text-[#9D4EDD]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white">
            <AnimatedCounter value={analytics.summary.total_logins_all} />
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Recorded login sessions</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Roster</span>
            <Users className="w-4 h-4 text-[#FFBE0B]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white">
            <AnimatedCounter value={analytics.summary.total_students} />
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Enrolled private students</p>
        </div>
      </div>

      {/* Student Attendance & Study Time Summary Table */}
      <section className="bento-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              Attendance & Study Time
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Tracks active study sessions automatically, pausing when a student goes idle or hides the tab.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-3.5 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 hover:border-[#00F5D4] hover:text-[#00F5D4] transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            Refresh Live Data
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-3 pr-4 font-medium">Student Name</th>
                <th className="py-3 px-3 font-medium text-right">Total Logins</th>
                <th className="py-3 px-3 font-medium text-right">Total Hours Studied</th>
                <th className="py-3 px-3 font-medium text-right">Avg Session Length</th>
                <th className="py-3 px-3 font-medium">Last Active</th>
                <th className="py-3 pl-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/75 text-xs">
              {analytics.students.map((stu) => (
                <tr key={stu.student_id} className="hover:bg-slate-800/20">
                  <td className="py-3.5 pr-4">
                    <p className="font-medium text-white">{stu.full_name}</p>
                    <p className="text-[11px] text-slate-500">
                      @{stu.username} · {stu.grade_level}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-200">
                    {stu.login_count}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-[#00F5D4]">
                    {formatHoursMinutes(stu.total_study_seconds)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-300">
                    {formatDurationShort(stu.avg_session_seconds)}
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {formatLastActive(stu.last_active_at)}
                  </td>
                  <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                    {stu.is_online_now ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Online Now</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 text-[11px]">Offline</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Grid: 7-Day Activity Chart + Subject-by-Subject Time Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* 7-Day Daily Activity Comparison Chart */}
        <section className="xl:col-span-7 bento-surface rounded-2xl p-6 flex flex-col gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              7-Day Study Minutes by Student
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Daily stacked study duration (minutes) and session frequency across the past week.
            </p>
          </div>
          <div className="w-full h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  unit="m"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: 'rgba(148,163,184,0.25)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                />
                {studentNames.map((name, idx) => (
                  <Bar
                    key={name}
                    dataKey={name}
                    stackId="study"
                    fill={STUDENT_BAR_COLORS[idx % STUDENT_BAR_COLORS.length]}
                    radius={idx === studentNames.length - 1 ? [5, 5, 0, 0] : [0, 0, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Subject-by-Subject Time Breakdown Bars */}
        <section className="xl:col-span-5 bento-surface rounded-2xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Subject Time Breakdown
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Where each student spends their active study hours.
            </p>
          </div>

          <div className="space-y-5">
            {analytics.students.map((stu) => (
              <div key={stu.student_id} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white">{stu.full_name}</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {formatHoursMinutes(stu.total_study_seconds)}
                  </span>
                </div>
                {stu.subject_breakdown.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No subject sessions logged yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {stu.subject_breakdown.map((item) => (
                      <div key={item.subject_id} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-300">{item.subject_title}</span>
                          <span className="font-mono text-slate-400 tabular-nums">
                            {formatDurationShort(item.seconds)} · {item.percentage}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#090D16] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(4, item.percentage)}%`,
                              backgroundColor: item.color_accent,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
