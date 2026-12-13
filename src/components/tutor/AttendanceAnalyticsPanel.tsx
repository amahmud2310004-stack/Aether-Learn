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

const STUDENT_BAR_COLORS = ['#006673', '#D5563E', '#CA8A04', '#0284C7', '#10B981'];

export function AttendanceAnalyticsPanel({
  analytics,
  onRefresh,
}: AttendanceAnalyticsPanelProps) {
  if (!analytics) {
    return (
      <div className="bento-surface rounded-2xl p-10 text-center text-sm text-[#3D494B]">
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
          <div className="flex items-center justify-between text-xs font-medium text-[#3D494B]">
            <span>Online Now</span>
            <span className="w-8 h-8 rounded-lg bg-[#D2F7FF] text-[#006673] inline-flex items-center justify-center">
              <Radio className="w-4 h-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#006673]">
            <AnimatedCounter value={analytics.summary.online_count} />
          </p>
          <p className="text-[11px] text-[#6D797C] mt-1">Active within 2 minutes</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#3D494B]">
            <span>Total Study Time</span>
            <span className="w-8 h-8 rounded-lg bg-[#FFF56C] text-[#353200] inline-flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171C1E]">
            <AnimatedCounter
              value={analytics.summary.total_study_hours_all}
              decimals={1}
              suffix="h"
            />
          </p>
          <p className="text-[11px] text-[#6D797C] mt-1">Verified idle-safe focus hours</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#3D494B]">
            <span>Total Student Logins</span>
            <span className="w-8 h-8 rounded-lg bg-[#FFDAD3] text-[#5B190E] inline-flex items-center justify-center">
              <LogIn className="w-4 h-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171C1E]">
            <AnimatedCounter value={analytics.summary.total_logins_all} />
          </p>
          <p className="text-[11px] text-[#6D797C] mt-1">Recorded login sessions</p>
        </div>

        <div className="bento-surface rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#3D494B]">
            <span>Active Roster</span>
            <span className="w-8 h-8 rounded-lg bg-[#F0F4F5] text-[#006673] inline-flex items-center justify-center">
              <Users className="w-4 h-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171C1E]">
            <AnimatedCounter value={analytics.summary.total_students} />
          </p>
          <p className="text-[11px] text-[#6D797C] mt-1">Enrolled private students</p>
        </div>
      </div>

      {/* Student Attendance & Study Time Summary Table */}
      <section className="bento-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#171C1E]">
              Attendance &amp; Study Time
            </h2>
            <p className="text-xs text-[#3D494B] mt-0.5">
              Tracks active study sessions automatically, pausing when a student goes idle or hides the tab.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-3.5 py-2 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            Refresh Live Data
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#BDC9CB] text-[11px] text-[#3D494B]">
                <th className="py-3 pr-4 font-semibold">Student Name</th>
                <th className="py-3 px-3 font-semibold text-right">Total Logins</th>
                <th className="py-3 px-3 font-semibold text-right">Total Hours Studied</th>
                <th className="py-3 px-3 font-semibold text-right">Avg Session Length</th>
                <th className="py-3 px-3 font-semibold">Last Active</th>
                <th className="py-3 pl-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEFF0] text-xs">
              {analytics.students.map((stu) => (
                <tr key={stu.student_id} className="hover:bg-[#F6FAFB]">
                  <td className="py-3.5 pr-4">
                    <p className="font-semibold text-[#171C1E]">{stu.full_name}</p>
                    <p className="text-[11px] text-[#6D797C]">
                      @{stu.username} · {stu.grade_level}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#171C1E]">
                    {stu.login_count}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-[#006673]">
                    {formatHoursMinutes(stu.total_study_seconds)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#3D494B]">
                    {formatDurationShort(stu.avg_session_seconds)}
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-[#3D494B] whitespace-nowrap">
                    {formatLastActive(stu.last_active_at)}
                  </td>
                  <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                    {stu.is_online_now ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#D2F7FF] border border-[#006673]/30 text-[#001F24] text-[11px] font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#006673]" />
                        <span>Online Now</span>
                      </span>
                    ) : (
                      <span className="text-[#6D797C] text-[11px]">Offline</span>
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
            <h3 className="font-display text-base font-bold text-[#171C1E]">
              7-Day Study Minutes by Student
            </h3>
            <p className="text-xs text-[#3D494B] mt-0.5">
              Daily stacked study duration (minutes) and session frequency across the past week.
            </p>
          </div>
          <div className="w-full h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2EAEC" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#3D494B', fontSize: 11 }}
                  axisLine={{ stroke: '#BDC9CB' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#3D494B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  unit="m"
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
                {studentNames.map((name, idx) => (
                  <Bar
                    key={name}
                    dataKey={name}
                    stackId="study"
                    fill={STUDENT_BAR_COLORS[idx % STUDENT_BAR_COLORS.length]}
                    radius={idx === studentNames.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Subject-by-Subject Time Breakdown Bars */}
        <section className="xl:col-span-5 bento-surface rounded-2xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-[#171C1E]">
              Subject Time Breakdown
            </h3>
            <p className="text-xs text-[#3D494B] mt-0.5">
              Where each student spends their active study hours.
            </p>
          </div>

          <div className="space-y-5">
            {analytics.students.map((stu) => (
              <div key={stu.student_id} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#171C1E]">{stu.full_name}</span>
                  <span className="font-mono text-[#3D494B] tabular-nums">
                    {formatHoursMinutes(stu.total_study_seconds)}
                  </span>
                </div>
                {stu.subject_breakdown.length === 0 ? (
                  <p className="text-[11px] text-[#6D797C]">No subject sessions logged yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {stu.subject_breakdown.map((item) => (
                      <div key={item.subject_id} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#171C1E] font-medium">{item.subject_title}</span>
                          <span className="font-mono text-[#3D494B] tabular-nums">
                            {formatDurationShort(item.seconds)} · {item.percentage}%
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-[#EAEFF0] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(4, item.percentage)}%`,
                              backgroundColor: item.color_accent || '#006673',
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
