import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  FileText,
  FlaskConical,
  Lock,
  Maximize2,
  Minimize2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Chapter, Homework, Subject, Submission } from '../../types/domain';
import { injectHtmlBridge } from '../../utils/htmlBridge';
import { NoteBlogArticle } from '../../utils/markdown';
import { isPdfDocument } from '../../utils/pdfHelpers';
import { ProtectedPdfReader } from '../ProtectedPdfReader';
import { ExamArena } from './ExamArena';
import { HtmlExamRunner } from './HtmlExamRunner';

interface StudentHomeworkItem extends Homework {
  my_submission: Submission | null;
}

interface ChapterWorkspaceProps {
  subject: Subject;
  studentUsername?: string;
  onBack: () => void;
  onXpUpdated: (newXp: number) => void;
}

export function ChapterWorkspace({
  subject,
  studentUsername,
  onBack,
  onXpUpdated,
}: ChapterWorkspaceProps) {
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<'learn' | 'exam' | 'homework'>('learn');
  const [examMode, setExamMode] = useState<'html' | 'ai'>('html');
  const [labExpanded, setLabExpanded] = useState(false);
  const [previewPdfModal, setPreviewPdfModal] = useState<{
    fileId: string;
    fileName: string;
  } | null>(null);
  const [homeworkList, setHomeworkList] = useState<StudentHomeworkItem[]>([]);
  const [uploadingHwId, setUploadingHwId] = useState<number | null>(null);
  const [dragActiveId, setDragActiveId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const loadChapters = async () => {
      try {
        const res = await apiFetch<{ chapters: Chapter[] }>(
          `/api/subjects/${subject.id}/chapters`,
        );
        setChapters(res.chapters);
        if (res.chapters[0]) {
          setSelectedChapterId(res.chapters[0].id);
          setExamMode(res.chapters[0].exam_html ? 'html' : 'ai');
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'Unable to load chapters.');
      }
    };
    void loadChapters();
  }, [subject.id]);

  useEffect(() => {
    if (!selectedChapterId) return;
    const ch = chapters.find((c) => c.id === selectedChapterId);
    if (ch) {
      setExamMode(ch.exam_html ? 'html' : 'ai');
    }
    const loadHomework = async () => {
      try {
        const res = await apiFetch<{ homework: StudentHomeworkItem[] }>(
          `/api/homework?chapter_id=${selectedChapterId}`,
        );
        setHomeworkList(res.homework);
      } catch {
        // silent
      }
    };
    void loadHomework();
  }, [selectedChapterId, chapters]);

  const activeChapter = chapters.find((c) => c.id === selectedChapterId) ?? null;

  const bridgedLabSrcDoc = useMemo(
    () =>
      activeChapter?.gemini_interactive_html
        ? injectHtmlBridge(activeChapter.gemini_interactive_html, { mode: 'lab' })
        : '',
    [activeChapter?.gemini_interactive_html],
  );

  const uploadHomeworkFile = async (homeworkId: number, file: File) => {
    setUploadingHwId(homeworkId);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ submission: Submission; xp_awarded?: number }>(
        `/api/student/homework/${homeworkId}/submit`,
        {
          method: 'POST',
          body: formData,
        },
      );
      setHomeworkList((prev) =>
        prev.map((hw) =>
          hw.id === homeworkId ? { ...hw, my_submission: res.submission } : hw,
        ),
      );
      setNotice(
        res.xp_awarded
          ? `Homework submitted! You earned +${res.xp_awarded} XP.`
          : 'Homework submission updated.',
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Homework upload failed.');
    } finally {
      setUploadingHwId(null);
    }
  };

  const hasLab = Boolean(activeChapter?.gemini_interactive_html?.trim());
  const hasHtmlExam = Boolean(activeChapter?.exam_html?.trim());
  const hasPrimaryPdf = isPdfDocument(activeChapter?.notes_source_file);
  const viewerWatermark = studentUsername ? `@${studentUsername}` : undefined;

  // Extra reference PDFs/files excluding the primary PDF already rendered inline
  const extraReferenceFiles = (activeChapter?.drive_files_json ?? []).filter(
    (f) => f.file_id !== activeChapter?.notes_source_file?.file_id,
  );

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Workspace Mode Bar */}
      <div className="bento-surface rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-xl border border-slate-700/80 text-xs text-slate-200 hover:border-[#00F5D4] hover:text-[#00F5D4] flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Subjects</span>
          </button>
          <div>
            <h1 className="font-display text-xl font-bold text-white">{subject.title}</h1>
            <p className="text-xs text-slate-400">{subject.description}</p>
          </div>
        </div>

        {/* Workspace Mode Segmented Control */}
        <div className="grid grid-cols-3 lg:flex items-center gap-1 p-1 rounded-xl bg-[#090D16] border border-slate-800 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => setWorkspaceTab('learn')}
            className={`px-2 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'learn'
                ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>{hasLab ? (hasPrimaryPdf ? 'PDF & Lab' : 'Notes & Lab') : hasPrimaryPdf ? 'Study PDF' : 'Study Blog'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('exam')}
            className={`px-2 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'exam'
                ? 'bg-[#7B2CBF] text-white font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{hasHtmlExam ? 'Interactive Exam' : 'AI Exam'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('homework')}
            className={`px-2 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'homework'
                ? 'bg-[#FFBE0B] text-[#090D16] font-semibold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>Homework ({homeworkList.length})</span>
          </button>
        </div>
      </div>

      {/* Chapter selector row */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {chapters.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => setSelectedChapterId(ch.id)}
            className={`px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors shrink-0 cursor-pointer ${
              ch.id === selectedChapterId
                ? 'bg-[#151E32] border-[#00F5D4]/55 text-white'
                : 'bg-[#0D1322] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Chapter {ch.chapter_number}: {ch.title}
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className="text-xs rounded-xl px-4 py-3 bg-[#00F5D4]/10 border border-[#00F5D4]/30 text-[#00F5D4]">
          {notice}
        </p>
      )}

      {!activeChapter ? (
        <div className="bento-surface rounded-2xl p-10 text-center text-sm text-slate-400">
          No chapters published for this subject yet.
        </div>
      ) : workspaceTab === 'learn' ? (
        <div className={hasLab ? 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-start' : 'max-w-5xl mx-auto space-y-6'}>
          {/* Exact View-Only PDF Document (or Blog Notes if non-PDF) */}
          <div className={hasLab ? 'xl:col-span-6 space-y-6' : 'space-y-6'}>
            {hasPrimaryPdf && activeChapter.notes_source_file?.file_id ? (
              <ProtectedPdfReader
                key={activeChapter.notes_source_file.file_id}
                fileId={activeChapter.notes_source_file.file_id}
                fileName={activeChapter.notes_source_file.file_name}
                viewerLabel={viewerWatermark}
                maxHeightClass="max-h-[760px]"
              />
            ) : (
              <section className="bento-surface rounded-2xl p-6 sm:p-7">
                <NoteBlogArticle
                  title={activeChapter.title}
                  chapterNumber={activeChapter.chapter_number}
                  content={activeChapter.study_notes_markdown}
                  sourceFile={activeChapter.notes_source_file}
                />
              </section>
            )}

            {extraReferenceFiles.length > 0 && (
              <section className="bento-surface rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    Reference Documents
                  </h3>
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Lock className="w-3 h-3 text-emerald-400" />
                    <span>View-only</span>
                  </span>
                </div>
                <ul className="divide-y divide-slate-800/80">
                  {extraReferenceFiles.map((f) => {
                    const pdfAttachment = isPdfDocument(f);
                    return (
                      <li key={f.file_id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[#00F5D4] shrink-0" />
                          <span className="text-xs text-slate-200 truncate">{f.file_name}</span>
                        </div>
                        {pdfAttachment ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPdfModal({ fileId: f.file_id, fileName: f.file_name })
                            }
                            className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-200 hover:border-[#00F5D4] hover:text-[#00F5D4] flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View PDF</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-500 shrink-0">View-only</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>

          {/* Interactive HTML5 Lab Sandbox (Uploaded HTML or AI-Generated) */}
          {hasLab && (
            <section
              className={
                labExpanded
                  ? 'fixed inset-0 z-50 bg-[#090D16] flex flex-col p-4 gap-3'
                  : 'xl:col-span-6 bento-surface rounded-2xl overflow-hidden'
              }
            >
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FlaskConical className="w-4 h-4 text-[#00F5D4] shrink-0" />
                  <h2 className="font-display text-sm font-semibold text-white truncate">
                    Interactive Lab Sandbox
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setLabExpanded((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-700/80 text-xs text-slate-200 hover:border-[#00F5D4] hover:text-[#00F5D4] flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {labExpanded ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Exit Fullscreen</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Expand</span>
                    </>
                  )}
                </button>
              </div>
              <iframe
                title={`Interactive lab for ${activeChapter.title}`}
                sandbox="allow-scripts"
                srcDoc={bridgedLabSrcDoc}
                className={`w-full border-0 bg-[#090D16] ${
                  labExpanded ? 'flex-1 rounded-xl' : 'h-[620px]'
                }`}
              />
            </section>
          )}
        </div>
      ) : workspaceTab === 'exam' ? (
        <div className="space-y-4">
          {hasHtmlExam && (
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0D1424] border border-slate-800">
                <button
                  type="button"
                  onClick={() => setExamMode('html')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    examMode === 'html'
                      ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {activeChapter.exam_html_title || 'Chapter HTML Exam'}
                </button>
                <button
                  type="button"
                  onClick={() => setExamMode('ai')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    examMode === 'ai'
                      ? 'bg-[#7B2CBF] text-white font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  AI Practice Exam
                </button>
              </div>
              <span className="text-xs text-slate-400">
                Marks automatically sync to your dashboard and tutor gradebook
              </span>
            </div>
          )}

          {hasHtmlExam && examMode === 'html' ? (
            <HtmlExamRunner
              key={`html-exam-${activeChapter.id}`}
              chapter={activeChapter}
              onScoreSynced={(newTotal) => onXpUpdated(newTotal)}
            />
          ) : (
            <ExamArena
              key={`ai-exam-${activeChapter.id}`}
              chapter={activeChapter}
              onExamCompleted={(_xp, newTotal) => onXpUpdated(newTotal)}
            />
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {homeworkList.length === 0 ? (
            <div className="bento-surface rounded-2xl p-10 text-center text-sm text-slate-400">
              No homework assigned for this chapter yet.
            </div>
          ) : (
            homeworkList.map((hw) => {
              const sub = hw.my_submission;
              return (
                <section key={hw.id} className="bento-surface rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-semibold text-white">
                        {hw.title}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Due {hw.due_date} · Max {hw.max_marks} marks
                      </p>
                    </div>
                    {sub && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {sub.marks_awarded !== null
                            ? `Graded: ${sub.marks_awarded}/${hw.max_marks}`
                            : 'Submitted'}
                        </span>
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-slate-300 leading-relaxed">{hw.instructions}</p>

                  {sub && (
                    <div className="p-4 rounded-xl bg-[#090D16] border border-slate-800 space-y-1.5">
                      <p className="text-xs text-slate-300">
                        Uploaded file: <span className="font-mono text-[#00F5D4]">{sub.file_name}</span>
                      </p>
                      {sub.tutor_feedback && (
                        <p className="text-xs text-slate-300">
                          Tutor feedback: <span className="text-white">{sub.tutor_feedback}</span>
                        </p>
                      )}
                    </div>
                  )}

                  {/* Drag-and-Drop Homework Dropzone */}
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActiveId(hw.id);
                    }}
                    onDragLeave={() => setDragActiveId(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActiveId(null);
                      const dropped = e.dataTransfer.files?.[0];
                      if (dropped) void uploadHomeworkFile(hw.id, dropped);
                    }}
                    className={`block rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
                      dragActiveId === hw.id
                        ? 'border-[#00F5D4] bg-[#00F5D4]/10'
                        : 'border-slate-700/80 bg-[#090D16] hover:border-[#00F5D4]/50'
                    }`}
                  >
                    <Upload className="w-5 h-5 text-[#00F5D4] mx-auto mb-2" />
                    <p className="text-xs font-medium text-white">
                      {uploadingHwId === hw.id
                        ? 'Uploading to studio folder...'
                        : sub
                          ? 'Drop a new file or click to replace submission'
                          : 'Drag & drop your homework PDF, photo, or doc here'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      PDF, TXT, PNG, JPG, DOCX up to 25 MB
                    </p>
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.doc,.docx"
                      disabled={uploadingHwId === hw.id}
                      onChange={(e) => {
                        const chosen = e.target.files?.[0];
                        if (chosen) void uploadHomeworkFile(hw.id, chosen);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* View-Only Modal for Additional Reference PDFs */}
      {previewPdfModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Viewing ${previewPdfModal.fileName}`}
          className="fixed inset-0 z-50 bg-black/80 p-3 sm:p-6 flex flex-col"
        >
          <div className="max-w-5xl w-full mx-auto flex-1 flex flex-col gap-3 min-h-0">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setPreviewPdfModal(null)}
                className="px-3.5 py-2 rounded-xl bg-[#151E32] border border-slate-700 text-xs font-medium text-white hover:border-[#00F5D4] hover:text-[#00F5D4] flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Close Reader</span>
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <ProtectedPdfReader
                fileId={previewPdfModal.fileId}
                fileName={previewPdfModal.fileName}
                viewerLabel={viewerWatermark}
                maxHeightClass="max-h-[calc(100vh-140px)]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
