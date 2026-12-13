import React, { useState } from 'react';
import { KeyRound, Plus, Search, UserMinus, UserCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Subject, UserPublic } from '../../types/domain';
import { formatHoursMinutes } from '../../utils/analytics';

export interface RosterStudent extends UserPublic {
  avg_exam_pct: number | null;
  submission_count: number;
}

interface RosterPanelProps {
  students: RosterStudent[];
  subjects: Subject[];
  onRefresh: () => Promise<void>;
}

export function RosterPanel({ students, subjects, onRefresh }: RosterPanelProps) {
  const [search, setSearch] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [gradeLevel, setGradeLevel] = useState('Grade 10');
  const [password, setPassword] = useState('');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<number[]>(
    subjects.slice(0, 2).map((s) => s.id),
  );
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [resetTarget, setResetTarget] = useState<RosterStudent | null>(null);
  const [resetPin, setResetPin] = useState('');

  const toggleSubjectSelection = (id: number) => {
    setSelectedSubjectIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!fullName.trim() || !username.trim() || password.length < 4) {
      setFeedback({ type: 'err', text: 'Enter name, username, and a 4+ character password/PIN.' });
      return;
    }
    setCreating(true);
    try {
      await apiFetch('/api/tutor/students', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim(),
          username: username.trim().toLowerCase(),
          grade_level: gradeLevel,
          password,
          subject_ids: selectedSubjectIds,
        }),
      });
      setFullName('');
      setUsername('');
      setPassword('');
      setFeedback({ type: 'ok', text: `Created student account for ${fullName.trim()}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not create student.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (student: RosterStudent) => {
    setFeedback(null);
    try {
      await apiFetch(`/api/tutor/students/${student.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !student.is_active }),
      });
      setFeedback({
        type: 'ok',
        text: `${student.full_name} is now ${!student.is_active ? 'active' : 'deactivated'}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handleToggleStudentSubject = async (student: RosterStudent, subjectId: number) => {
    const nextIds = student.enrolled_subject_ids.includes(subjectId)
      ? student.enrolled_subject_ids.filter((id) => id !== subjectId)
      : [...student.enrolled_subject_ids, subjectId];
    try {
      await apiFetch(`/api/tutor/students/${student.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ subject_ids: nextIds }),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Enrollment update failed.' });
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || resetPin.length < 4) return;
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/tutor/students/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({ new_password: resetPin }),
        },
      );
      setFeedback({ type: 'ok', text: res.message });
      setResetTarget(null);
      setResetPin('');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Reset failed.' });
    }
  };

  const filtered = students.filter(
    (s) =>
      s.full_name.toLowerCase().includes(search.toLowerCase()) ||
      s.username.toLowerCase().includes(search.toLowerCase()) ||
      s.grade_level.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Create Student Form */}
      <section className="xl:col-span-4 bento-surface rounded-2xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#171C1E]">Create Student Account</h2>
          <p className="text-xs text-[#3D494B] mt-1">
            Issue private credentials and assign subjects. Public sign-ups remain disabled.
          </p>
        </div>

        <form onSubmit={handleCreateStudent} className="space-y-3.5">
          <div>
            <label htmlFor="stu-name" className="block text-xs font-semibold text-[#171C1E] mb-1">
              Full Name
            </label>
            <input
              id="stu-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Noah Alvarez"
              className="w-full rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] px-3 py-2 text-sm text-[#171C1E] placeholder:text-[#6D797C] focus:bg-white focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="stu-username" className="block text-xs font-semibold text-[#171C1E] mb-1">
                Username / ID
              </label>
              <input
                id="stu-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="noah_a"
                className="w-full rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] px-3 py-2 text-sm font-mono text-[#171C1E] placeholder:text-[#6D797C] focus:bg-white focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
              />
            </div>

            <div>
              <label htmlFor="stu-grade" className="block text-xs font-semibold text-[#171C1E] mb-1">
                Grade Level
              </label>
              <select
                id="stu-grade"
                value={gradeLevel}
                onChange={(e) => setGradeLevel(e.target.value)}
                className="w-full rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] px-3 py-2 text-sm text-[#171C1E] focus:bg-white focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
              >
                {['Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].map(
                  (g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="stu-pass" className="block text-xs font-semibold text-[#171C1E] mb-1">
              Initial Password / PIN
            </label>
            <input
              id="stu-pass"
              type="text"
              required
              minLength={4}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="e.g. physics42"
              className="w-full rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] px-3 py-2 text-sm font-mono text-[#171C1E] placeholder:text-[#6D797C] focus:bg-white focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
            />
          </div>

          <div>
            <span className="block text-xs font-semibold text-[#171C1E] mb-1.5">
              Enrolled Subjects
            </span>
            <div className="grid grid-cols-1 gap-1.5">
              {subjects.length === 0 ? (
                <p className="text-xs text-[#6D797C] p-3 rounded-xl bg-[#F0F4F5] border border-dashed border-[#BDC9CB]">
                  No subjects created yet — you can enroll students after creating subjects in Chapter Lab.
                </p>
              ) : (
                subjects.map((subj) => {
                  const checked = selectedSubjectIds.includes(subj.id);
                  return (
                    <label
                      key={subj.id}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#D2F7FF]/65 border-[#006673] text-[#001F24] font-semibold'
                          : 'bg-[#F0F4F5] border-[#BDC9CB] text-[#3D494B] hover:border-[#006673]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSubjectSelection(subj.id)}
                          className="accent-[#006673]"
                        />
                        <span>{subj.title}</span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 px-4 rounded-[14px] bg-[#006673] text-white font-semibold text-sm hover:bg-[#005762] transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{creating ? 'Creating Account...' : 'Create Student Account'}</span>
          </button>
        </form>

        {feedback && (
          <p
            role="status"
            className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
              feedback.type === 'ok'
                ? 'bg-[#D2F7FF] border-[#006673]/30 text-[#001F24]'
                : 'bg-[#FFDAD3] border-[#D5563E]/30 text-[#5B190E]'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </section>

      {/* Right: Student Roster Table */}
      <section className="xl:col-span-8 bento-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#171C1E]">
              Student Roster ({students.length})
            </h2>
            <p className="text-xs text-[#3D494B] mt-0.5">
              Toggle subject enrollments, reset passwords, or pause access in one click.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#6D797C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search students"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by name or ID..."
              className="w-full rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] pl-9 pr-3 py-2 text-xs text-[#171C1E] placeholder:text-[#6D797C] focus:bg-white focus:outline-none focus:border-[#006673]"
            />
          </div>
        </div>

        {resetTarget && (
          <form
            onSubmit={handleResetPassword}
            className="p-4 rounded-xl bg-[#FFF56C]/55 border border-[#BDC9CB] flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex-1">
              <p className="text-xs font-semibold text-[#353200]">
                Reset Password for {resetTarget.full_name} ({resetTarget.username})
              </p>
              <input
                type="text"
                required
                minLength={4}
                aria-label="New password or PIN"
                value={resetPin}
                onChange={(e) => setResetPin(e.target.value)}
                placeholder="Enter new 4+ char password or PIN"
                className="mt-1.5 w-full rounded-lg bg-white border border-[#BDC9CB] px-3 py-1.5 text-xs font-mono text-[#171C1E] focus:outline-none focus:border-[#006673]"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-[#006673] text-white font-semibold text-xs hover:bg-[#005762] cursor-pointer whitespace-nowrap"
              >
                Save New PIN
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetPin('');
                }}
                className="px-3 py-2 rounded-lg bg-white border border-[#BDC9CB] text-xs font-medium text-[#3D494B] hover:text-[#171C1E] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#EAEFF0]">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#6D797C]">
              No students match your filter.
            </p>
          ) : (
            filtered.map((student) => (
              <div
                key={student.id}
                className="py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="font-display text-sm font-bold text-[#171C1E]">
                      {student.full_name}
                    </h3>
                    <span className="text-xs text-[#3D494B] font-mono">@{student.username}</span>
                    <span aria-hidden="true" className="text-[#BDC9CB]">·</span>
                    <span className="text-xs text-[#3D494B]">{student.grade_level}</span>
                    <span aria-hidden="true" className="text-[#BDC9CB]">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        student.is_active ? 'text-[#006673]' : 'text-[#D5563E]'
                      }`}
                    >
                      {student.is_active ? 'Active' : 'Deactivated'}
                    </span>
                  </div>

                  <p className="text-xs text-[#3D494B] font-mono tabular-nums">
                    {student.xp_points} XP · {formatHoursMinutes(student.total_study_seconds)} studied ·{' '}
                    {student.avg_exam_pct !== null ? `${student.avg_exam_pct}% avg exam` : 'No exams yet'}
                  </p>

                  {/* Interactive Enrollment Toggles */}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {subjects.map((subj) => {
                      const enrolled = student.enrolled_subject_ids.includes(subj.id);
                      return (
                        <button
                          key={subj.id}
                          type="button"
                          onClick={() => handleToggleStudentSubject(student, subj.id)}
                          aria-pressed={enrolled}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            enrolled
                              ? 'bg-[#D2F7FF] border-[#006673]/40 text-[#001F24]'
                              : 'bg-[#F0F4F5] border-[#BDC9CB] text-[#3D494B] hover:border-[#006673]'
                          }`}
                        >
                          {enrolled ? '✓ ' : '+ '}
                          {subj.title}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(student);
                      setResetPin('');
                    }}
                    className="px-3 py-2 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Reset PIN</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(student)}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      student.is_active
                        ? 'bg-[#FFDAD3]/65 border-[#D5563E]/35 text-[#5B190E] hover:bg-[#FFDAD3]'
                        : 'bg-[#D2F7FF]/65 border-[#006673]/35 text-[#001F24] hover:bg-[#D2F7FF]'
                    }`}
                  >
                    {student.is_active ? (
                      <>
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Deactivate</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Reactivate</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
