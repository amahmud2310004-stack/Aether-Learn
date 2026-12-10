import React, { useEffect, useState } from 'react';
import { Award, Check, Download, FileCheck2, Plus } from 'lucide-react';
import { apiFetch, fetchAuthenticatedBlobUrl } from '../../lib/api';
import type { Chapter, ExamAttempt, Homework, Subject, Submission } from '../../types/domain';

interface HomeworkGradebookPanelProps {
  subjects: Subject[];
  submissions: Submission[];
  examAttempts: ExamAttempt[];
  onRefresh: () => Promise<void>;
}

export function HomeworkGradebookPanel({
  subjects,
  submissions,
  examAttempts,
  onRefresh,
}: HomeworkGradebookPanelProps) {
  const [chapters, setChapters] = useState<Array<Chapter & { subjectTitle: string }>>([]);
  const [homeworkList, setHomeworkList] = useState<
    Array<Homework & { chapter_title?: string; subject_title?: string }>
  >([]);

  // Create Homework form
  const [chapterId, setChapterId] = useState<number>(1);
  const [hwTitle, setHwTitle] = useState('');
  const [hwInstructions, setHwInstructions] = useState('');
  const [hwDueDate, setHwDueDate] = useState(
    new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
  );
  const [hwMaxMarks, setHwMaxMarks] = useState(20);
  const [creatingHw, setCreatingHw] = useState(false);

  // Grading drawer state
  const [gradingSubId, setGradingSubId] = useState<number | null>(null);
  const [marksDraft, setMarksDraft] = useState<string>('');
  const [feedbackDraft, setFeedbackDraft] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const loadAll = async () => {
      try {
        const chapterSets = await Promise.all(
          subjects.map(async (s) => {
            const res = await apiFetch<{ chapters: Chapter[] }>(`/api/subjects/${s.id}/chapters`);
            return res.chapters.map((c) => ({ ...c, subjectTitle: s.title }));
          }),
        );
        const flat = chapterSets.flat();
        setChapters(flat);
        if (flat[0]) setChapterId(flat[0].id);

        const hwRes = await apiFetch<{
          homework: Array<Homework & { chapter_title?: string; subject_title?: string }>;
        }>('/api/homework');
        setHomeworkList(hwRes.homework);
      } catch {
        // handled quietly
      }
    };
    void loadAll();
  }, [subjects]);

  const handleCreateHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hwTitle.trim() || !hwInstructions.trim()) return;
    setCreatingHw(true);
    setNotice(null);
    try {
      await apiFetch('/api/tutor/homework', {
        method: 'POST',
        body: JSON.stringify({
          chapter_id: chapterId,
          title: hwTitle.trim(),
          instructions: hwInstructions.trim(),
          due_date: hwDueDate,
          max_marks: Number(hwMaxMarks) || 20,
        }),
      });
      setHwTitle('');
      setHwInstructions('');
      const hwRes = await apiFetch<{
        homework: Array<Homework & { chapter_title?: string; subject_title?: string }>;
      }>('/api/homework');
      setHomeworkList(hwRes.homework);
      setNotice('Homework task published to enrolled students.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to create homework.');
    } finally {
      setCreatingHw(false);
    }
  };

  const openGradeForm = (sub: Submission) => {
    setGradingSubId(sub.id);
    setMarksDraft(sub.marks_awarded !== null ? String(sub.marks_awarded) : '');
    setFeedbackDraft(sub.tutor_feedback || '');
  };

  const handleSaveGrade = async (e: React.FormEvent, sub: Submission) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiFetch(`/api/tutor/submissions/${sub.id}/grade`, {
        method: 'PATCH',
        body: JSON.stringify({
          marks_awarded: Number(marksDraft),
          tutor_feedback: feedbackDraft.trim(),
        }),
      });
      setGradingSubId(null);
      setNotice(`Saved grade for ${sub.student_name}.`);
      await onRefresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save grade.');
    }
  };

  const handleDownloadSubmission = async (fileId: string, fileName: string) => {
    try {
      const { url } = await fetchAuthenticatedBlobUrl(fileId, true);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not download file.');
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <p role="status" className="text-xs rounded-xl px-4 py-3 bg-[#00F5D4]/10 border border-[#00F5D4]/30 text-[#00F5D4]">
          {notice}
        </p>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Create Homework Task */}
        <section className="xl:col-span-4 bento-surface rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Assign Homework</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Attach assignments to any chapter; student uploads stream straight to your Drive folder.
            </p>
          </div>

          <form onSubmit={handleCreateHomework} className="space-y-3.5">
            <div>
              <label htmlFor="hw-chapter" className="block text-xs text-slate-300 mb-1">
                Chapter
              </label>
              <select
                id="hw-chapter"
                value={chapterId}
                onChange={(e) => setChapterId(Number(e.target.value))}
                className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00F5D4]"
              >
                {chapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.subjectTitle} — Ch. {ch.chapter_number}: {ch.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hw-title" className="block text-xs text-slate-300 mb-1">
                Task Title
              </label>
              <input
                id="hw-title"
                type="text"
                required
                value={hwTitle}
                onChange={(e) => setHwTitle(e.target.value)}
                placeholder="e.g. Free-Body Diagram Problem Set"
                className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
              />
            </div>

            <div>
              <label htmlFor="hw-inst" className="block text-xs text-slate-300 mb-1">
                Instructions
              </label>
              <textarea
                id="hw-inst"
                rows={3}
                required
                value={hwInstructions}
                onChange={(e) => setHwInstructions(e.target.value)}
                placeholder="Explain what students should solve and upload..."
                className="w-full rounded-xl bg-[#090D16] border border-slate-800 p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="hw-due" className="block text-xs text-slate-300 mb-1">
                  Due Date
                </label>
                <input
                  id="hw-due"
                  type="date"
                  required
                  value={hwDueDate}
                  onChange={(e) => setHwDueDate(e.target.value)}
                  className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00F5D4]"
                />
              </div>
              <div>
                <label htmlFor="hw-marks" className="block text-xs text-slate-300 mb-1">
                  Max Marks
                </label>
                <input
                  id="hw-marks"
                  type="number"
                  min={5}
                  max={200}
                  value={hwMaxMarks}
                  onChange={(e) => setHwMaxMarks(Number(e.target.value))}
                  className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00F5D4]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingHw || chapters.length === 0}
              className="w-full py-2.5 px-4 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-xs hover:bg-[#22ffe0] transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>
                {chapters.length === 0
                  ? 'Create a Chapter First'
                  : creatingHw
                    ? 'Publishing...'
                    : 'Publish Homework Task'}
              </span>
            </button>
          </form>

          <div className="pt-4 border-t border-slate-800/80 space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Active Assignments ({homeworkList.length})</h3>
            <ul className="space-y-2 max-h-48 overflow-y-auto">
              {homeworkList.map((hw) => (
                <li key={hw.id} className="text-xs text-slate-300 flex items-center justify-between gap-2">
                  <span className="truncate">{hw.title}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    Due {hw.due_date}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Right: Student Submissions & Unified Gradebook */}
        <div className="xl:col-span-8 space-y-6">
          {/* Homework Submissions */}
          <section className="bento-surface rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Homework Submissions
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Download uploaded work and award marks with personalized feedback.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {submissions.filter((s) => s.marks_awarded === null).length} pending review
              </span>
            </div>

            {submissions.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No homework submissions yet.</p>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {submissions.map((sub) => (
                  <div key={sub.id} className="py-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <FileCheck2 className="w-4 h-4 text-[#00F5D4] shrink-0" />
                          <span className="text-sm font-semibold text-white">
                            {sub.student_name}
                          </span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="text-xs text-slate-300">{sub.homework_title}</span>
                        </div>
                        <p className="text-xs text-slate-400">
                          {sub.subject_title} · {sub.file_name} · Submitted{' '}
                          {new Date(sub.submitted_at).toLocaleDateString()}
                        </p>
                        {sub.tutor_feedback && (
                          <p className="text-xs text-slate-300 italic">
                            “{sub.tutor_feedback}”
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs tabular-nums text-[#FFBE0B] mr-1">
                          {sub.marks_awarded !== null
                            ? `${sub.marks_awarded} / ${sub.max_marks}`
                            : 'Ungraded'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDownloadSubmission(sub.drive_file_id, sub.file_name)}
                          className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-200 hover:border-[#00F5D4] hover:text-[#00F5D4] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Inspect File</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openGradeForm(sub)}
                          className="px-3 py-1.5 rounded-lg bg-[#00F5D4]/15 border border-[#00F5D4]/40 text-xs font-medium text-[#00F5D4] hover:bg-[#00F5D4]/25 cursor-pointer whitespace-nowrap"
                        >
                          {sub.marks_awarded !== null ? 'Edit Grade' : 'Grade'}
                        </button>
                      </div>
                    </div>

                    {gradingSubId === sub.id && (
                      <form
                        onSubmit={(e) => handleSaveGrade(e, sub)}
                        className="p-4 rounded-xl bg-[#090D16] border border-slate-700/80 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                      >
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Marks (max {sub.max_marks})
                          </label>
                          <input
                            type="number"
                            required
                            min={0}
                            max={sub.max_marks}
                            value={marksDraft}
                            onChange={(e) => setMarksDraft(e.target.value)}
                            className="w-full rounded-lg bg-[#101726] border border-slate-700 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00F5D4]"
                          />
                        </div>
                        <div className="sm:col-span-6">
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Tutor Feedback
                          </label>
                          <input
                            type="text"
                            value={feedbackDraft}
                            onChange={(e) => setFeedbackDraft(e.target.value)}
                            placeholder="Write encouraging, actionable feedback..."
                            className="w-full rounded-lg bg-[#101726] border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00F5D4]"
                          />
                        </div>
                        <div className="sm:col-span-3 flex gap-2">
                          <button
                            type="submit"
                            className="flex-1 py-2 px-3 rounded-lg bg-[#00F5D4] text-[#090D16] font-semibold text-xs flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Save</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setGradingSubId(null)}
                            className="py-2 px-2.5 rounded-lg border border-slate-700 text-xs text-slate-400 hover:text-white cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Unified Exam Scores Gradebook (HTML Auto-Synced + AI Exams) */}
          <section className="bento-surface rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Interactive Exam Gradebook
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Marks synced automatically from uploaded HTML exams and AI practice assessments.
                </p>
              </div>
              <Award className="w-5 h-5 text-[#FFBE0B]" />
            </div>

            {examAttempts.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No exam attempts recorded yet. Student marks from uploaded HTML exams and AI exams appear here automatically.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                      <th className="py-2.5 pr-4 font-medium">Student</th>
                      <th className="py-2.5 px-3 font-medium">Subject & Exam</th>
                      <th className="py-2.5 px-3 font-medium">Mode</th>
                      <th className="py-2.5 px-3 font-medium text-right">Score</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {examAttempts.map((att) => {
                      const pct =
                        typeof att.accuracy_pct === 'number'
                          ? att.accuracy_pct
                          : Math.round((att.score / Math.max(1, att.total_marks)) * 100);
                      return (
                        <tr key={att.id} className="hover:bg-slate-800/25">
                          <td className="py-3 pr-4 font-medium text-white whitespace-nowrap">
                            {att.student_name}
                          </td>
                          <td className="py-3 px-3 text-slate-300">
                            {att.subject_title} · {att.exam_title || att.chapter_title}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-medium ${
                                att.source === 'html_exam' ? 'text-[#00F5D4]' : 'text-[#d8b4fe]'
                              }`}
                            >
                              {att.source === 'html_exam' ? 'HTML Auto-Sync' : att.difficulty}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className={pct >= 80 ? 'text-[#00F5D4]' : 'text-[#FFBE0B]'}>
                              {att.score}/{att.total_marks} ({pct}%)
                            </span>
                          </td>
                          <td className="py-3 pl-3 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                            {new Date(att.completed_at).toLocaleDateString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
