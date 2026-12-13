import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  FlaskConical,
  ListChecks,
  Lock,
  Maximize2,
  Minimize2,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Chapter, Homework, Subject, Submission } from '../../types/domain';
import { injectHtmlBridge } from '../../utils/htmlBridge';
import { NoteBlogArticle } from '../../utils/markdown';
import { isPdfDocument } from '../../utils/pdfHelpers';
import {
  WEEKDAYS,
  formatTeachingDaysList,
  getNextClassLabel,
  normalizeTeachingDays,
  parseSyllabusItems,
  resolveSubjectVideo,
} from '../../utils/subjectVideos';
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
  const [videoMuted, setVideoMuted] = useState(true);
  const heroVideoRef = useRef<HTMLVideoElement | null>(null);

  const subjectVideo = useMemo(
    () => resolveSubjectVideo(subject.video_theme, subject.icon_theme),
    [subject.video_theme, subject.icon_theme],
  );
  const teachingDays = useMemo(
    () => normalizeTeachingDays(subject.teaching_days ?? []),
    [subject.teaching_days],
  );
  const syllabusTopics = useMemo(
    () => parseSyllabusItems(subject.syllabus_text),
    [subject.syllabus_text],
  );
  const nextClassLabel = useMemo(
    () => getNextClassLabel(teachingDays),
    [teachingDays],
  );

  useEffect(() => {
    const el = heroVideoRef.current;
    if (!el) return;
    el.muted = videoMuted;
    el.play().catch(() => {
      // Autoplay fallback handled by muted attribute
    });
  }, [subjectVideo.videoUrl, videoMuted]);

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

  const extraReferenceFiles = (activeChapter?.drive_files_json ?? []).filter(
    (f) => f.file_id !== activeChapter?.notes_source_file?.file_id,
  );

  return (
    <div className="space-y-6">
      {/* 1. Full-Width Subject Intro Video Hero (First thing student sees when opening a subject) */}
      <section
        data-testid="student-subject-video-hero"
        className="relative rounded-2xl overflow-hidden border border-[#BDC9CB] bg-[#0B161A] shadow-[0_14px_34px_-16px_rgba(0,31,36,0.32)] h-[240px] sm:h-[340px] lg:h-[400px]"
      >
        <video
          ref={heroVideoRef}
          key={subjectVideo.videoUrl}
          src={subjectVideo.videoUrl}
          autoPlay
          loop
          muted={videoMuted}
          playsInline
          preload="auto"
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Measured contrast scrim so controls and title remain clear across every frame */}
        <div
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/40 pointer-events-none"
          aria-hidden="true"
        />

        {/* Top Bar Inside Video Hero */}
        <div className="relative z-10 flex items-center justify-between gap-3 p-4 sm:p-5">
          <button
            type="button"
            onClick={onBack}
            className="px-3.5 py-2 rounded-xl bg-white/92 hover:bg-white text-xs font-semibold text-[#171C1E] shadow-sm flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Subjects</span>
          </button>

          <button
            type="button"
            onClick={() => setVideoMuted((m) => !m)}
            aria-label={videoMuted ? 'Unmute subject video' : 'Mute subject video'}
            className="px-3 py-2 rounded-xl bg-black/55 hover:bg-black/75 text-white text-xs font-semibold backdrop-blur-xs flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            {videoMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{videoMuted ? 'Sound Off' : 'Sound On'}</span>
          </button>
        </div>

        {/* Bottom Title Overlay Inside Video Hero */}
        <div className="absolute inset-x-0 bottom-0 z-10 p-5 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-medium text-[#D2F7FF]">
              {subjectVideo.label} · {chapters.length}{' '}
              {chapters.length === 1 ? 'chapter' : 'chapters'}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight">
              {subject.title}
            </h1>
            {subject.description && (
              <p className="text-xs sm:text-sm text-white/85 leading-relaxed">
                {subject.description}
              </p>
            )}
          </div>

          {nextClassLabel && (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#FFF56C] text-[#353200] text-xs font-bold shadow-sm shrink-0 self-start sm:self-end">
              <CalendarDays className="w-3.5 h-3.5 shrink-0" />
              <span>{nextClassLabel}</span>
            </div>
          )}
        </div>
      </section>

      {/* 2. Directly Below Video: Student Syllabus & Tutor Teaching Days Schedule */}
      <section
        data-testid="student-syllabus-and-schedule"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch"
      >
        {/* Subject Syllabus Card */}
        <div className="lg:col-span-7 bento-surface rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-[#D2F7FF] text-[#006673] flex items-center justify-center shrink-0">
                  <ListChecks className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[#171C1E]">
                    Your Subject Syllabus
                  </h2>
                  <p className="text-xs text-[#3D494B]">
                    Curriculum topics &amp; chapters assigned by your tutor
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono font-semibold text-[#006673] tabular-nums shrink-0">
                {syllabusTopics.length > 0
                  ? `${syllabusTopics.length} ${syllabusTopics.length === 1 ? 'topic' : 'topics'}`
                  : `${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'}`}
              </span>
            </div>

            {syllabusTopics.length > 0 ? (
              <ol className="divide-y divide-[#EAEFF0]">
                {syllabusTopics.map((topic, index) => (
                  <li
                    key={`${index}-${topic}`}
                    className="py-2.5 flex items-baseline gap-3 text-sm text-[#171C1E]"
                  >
                    <span className="font-mono text-xs font-bold text-[#006673] tabular-nums shrink-0">
                      {String(index + 1).padStart(2, '0')}.
                    </span>
                    <span className="leading-snug">{topic}</span>
                  </li>
                ))}
              </ol>
            ) : chapters.length > 0 ? (
              <ol className="divide-y divide-[#EAEFF0]">
                {chapters.map((ch) => (
                  <li key={ch.id} className="py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChapterId(ch.id);
                        setWorkspaceTab('learn');
                      }}
                      className="text-left flex items-baseline gap-3 text-sm text-[#171C1E] hover:text-[#006673] transition-colors cursor-pointer"
                    >
                      <span className="font-mono text-xs font-bold text-[#006673] tabular-nums shrink-0">
                        {String(ch.chapter_number).padStart(2, '0')}.
                      </span>
                      <span className="font-medium leading-snug">{ch.title}</span>
                    </button>
                    {ch.id === selectedChapterId && (
                      <span className="text-[11px] font-semibold text-[#006673] shrink-0">
                        Viewing
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="py-4 text-xs text-[#6D797C] leading-relaxed">
                Your tutor has not added syllabus topics for this subject yet.
              </p>
            )}
          </div>

          {syllabusTopics.length > 0 && chapters.length > 0 && (
            <div className="pt-3 border-t border-[#EAEFF0] flex flex-wrap items-center gap-2 text-xs text-[#3D494B]">
              <span className="font-semibold text-[#171C1E]">Published chapters:</span>
              <span>{chapters.map((c) => `Ch. ${c.chapter_number}: ${c.title}`).join(' · ')}</span>
            </div>
          )}
        </div>

        {/* Tutor Teaching Days / Class Schedule Card */}
        <div className="lg:col-span-5 bento-surface rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-[#FFF56C] text-[#353200] flex items-center justify-center shrink-0">
                <CalendarDays className="w-4 h-4" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-[#171C1E]">
                  Tutor Teaching Days
                </h2>
                <p className="text-xs text-[#3D494B]">
                  Weekly class days for {subject.title}
                </p>
              </div>
            </div>

            {/* 7-Day Visual Schedule Grid (Sat – Fri) */}
            <div className="grid grid-cols-7 gap-1.5" aria-label="Weekly teaching schedule">
              {WEEKDAYS.map((day) => {
                const isClassDay = teachingDays.includes(day.key);
                return (
                  <div
                    key={day.key}
                    className={`rounded-xl py-2.5 px-1 text-center border transition-colors ${
                      isClassDay
                        ? 'bg-[#006673] border-[#006673] text-white shadow-xs'
                        : 'bg-[#F0F4F5] border-[#EAEFF0] text-[#6D797C]'
                    }`}
                  >
                    <p className="text-[11px] font-bold leading-none">{day.key}</p>
                    <p
                      className={`mt-1.5 text-[10px] font-medium ${
                        isClassDay ? 'text-[#D2F7FF]' : 'text-[#8C989B]'
                      }`}
                    >
                      {isClassDay ? 'Class' : '—'}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Explicit Readable Summary (No hue-only signaling) */}
            <div className="rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] p-4 space-y-2">
              <p className="text-xs text-[#3D494B] leading-relaxed">
                {teachingDays.length > 0 ? (
                  <>
                    Your tutor teaches <span className="font-semibold text-[#171C1E]">{subject.title}</span> on{' '}
                    <span className="font-bold text-[#006673]">
                      {formatTeachingDaysList(teachingDays)}
                    </span>
                    .
                  </>
                ) : (
                  'Your tutor has not assigned weekly class days for this subject yet.'
                )}
              </p>

              {subject.teaching_time && (
                <p className="text-xs font-semibold text-[#171C1E] flex items-center gap-1.5 pt-0.5">
                  <Clock className="w-3.5 h-3.5 text-[#006673] shrink-0" />
                  <span>Class Time: {subject.teaching_time}</span>
                </p>
              )}
            </div>
          </div>

          <p className="text-[11px] text-[#6D797C]">
            Schedule and intro video are managed by your tutor.
          </p>
        </div>
      </section>

      {/* 3. Workspace Mode Bar & Chapter Navigation */}
      <div className="bento-surface rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-bold text-[#171C1E]">
            Chapter Study Workspace
          </h2>
          <p className="text-xs text-[#3D494B]">
            Switch between protected study PDFs, interactive labs, exams, and homework
          </p>
        </div>

        {/* Workspace Mode Segmented Control */}
        <div className="grid grid-cols-3 lg:flex items-center gap-1 p-1 rounded-[14px] bg-[#EAEFF0] border border-[#BDC9CB] w-full lg:w-auto">
          <button
            type="button"
            onClick={() => setWorkspaceTab('learn')}
            className={`px-2.5 sm:px-3.5 py-2 rounded-[10px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'learn'
                ? 'bg-[#006673] text-white shadow-sm'
                : 'text-[#3D494B] hover:text-[#171C1E]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>{hasLab ? (hasPrimaryPdf ? 'PDF & Lab' : 'Notes & Lab') : hasPrimaryPdf ? 'Study PDF' : 'Study Reader'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('exam')}
            className={`px-2.5 sm:px-3.5 py-2 rounded-[10px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'exam'
                ? 'bg-[#D5563E] text-white shadow-sm'
                : 'text-[#3D494B] hover:text-[#171C1E]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{hasHtmlExam ? 'Interactive Exam' : 'AI Exam'}</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('homework')}
            className={`px-2.5 sm:px-3.5 py-2 rounded-[10px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              workspaceTab === 'homework'
                ? 'bg-[#FFF56C] text-[#353200] shadow-sm'
                : 'text-[#3D494B] hover:text-[#171C1E]'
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
            className={`px-4 py-2.5 rounded-xl text-xs font-semibold border transition-colors shrink-0 cursor-pointer ${
              ch.id === selectedChapterId
                ? 'bg-[#D2F7FF] border-[#006673] text-[#001F24] shadow-sm'
                : 'bg-white border-[#BDC9CB] text-[#3D494B] hover:border-[#006673] hover:text-[#171C1E]'
            }`}
          >
            Chapter {ch.chapter_number}: {ch.title}
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className="text-xs font-medium rounded-xl px-4 py-3 bg-[#D2F7FF] border border-[#006673]/30 text-[#001F24]">
          {notice}
        </p>
      )}

      {!activeChapter ? (
        <div className="bento-surface rounded-2xl p-10 text-center text-sm text-[#3D494B]">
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
              <section className="bento-surface rounded-2xl p-6 sm:p-8">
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
                  <h3 className="font-display text-sm font-bold text-[#171C1E]">
                    Reference Documents
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#D2F7FF] text-[11px] font-medium text-[#001F24]">
                    <Lock className="w-3 h-3 text-[#006673]" />
                    <span>View-only</span>
                  </span>
                </div>
                <ul className="divide-y divide-[#EAEFF0]">
                  {extraReferenceFiles.map((f) => {
                    const pdfAttachment = isPdfDocument(f);
                    return (
                      <li key={f.file_id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[#D5563E] shrink-0" />
                          <span className="text-xs font-medium text-[#171C1E] truncate">{f.file_name}</span>
                        </div>
                        {pdfAttachment ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPdfModal({ fileId: f.file_id, fileName: f.file_name })
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#D2F7FF] border border-[#BDC9CB] text-xs font-semibold text-[#001F24] hover:border-[#006673] flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#006673]" />
                            <span>View PDF</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#6D797C] shrink-0">View-only</span>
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
                  ? 'fixed inset-0 z-50 bg-[#F6FAFB] flex flex-col p-4 gap-3'
                  : 'xl:col-span-6 bento-surface rounded-2xl overflow-hidden'
              }
            >
              <div className="px-5 py-3.5 border-b border-[#BDC9CB] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] bg-[#D2F7FF] text-[#006673] shrink-0">
                    <FlaskConical className="w-4 h-4" />
                  </span>
                  <h2 className="font-display text-sm font-bold text-[#171C1E] truncate">
                    Interactive Lab Sandbox
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setLabExpanded((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#BDC9CB] bg-[#F0F4F5] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] flex items-center gap-1.5 cursor-pointer shrink-0"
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
                className={`w-full border-0 bg-white ${
                  labExpanded ? 'flex-1 rounded-xl border border-[#BDC9CB]' : 'h-[620px]'
                }`}
              />
            </section>
          )}
        </div>
      ) : workspaceTab === 'exam' ? (
        <div className="space-y-4">
          {hasHtmlExam && (
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-[14px] bg-[#EAEFF0] border border-[#BDC9CB]">
                <button
                  type="button"
                  onClick={() => setExamMode('html')}
                  className={`px-3.5 py-1.5 rounded-[10px] text-xs font-semibold cursor-pointer ${
                    examMode === 'html'
                      ? 'bg-[#006673] text-white shadow-sm'
                      : 'text-[#3D494B] hover:text-[#171C1E]'
                  }`}
                >
                  {activeChapter.exam_html_title || 'Chapter HTML Exam'}
                </button>
                <button
                  type="button"
                  onClick={() => setExamMode('ai')}
                  className={`px-3.5 py-1.5 rounded-[10px] text-xs font-semibold cursor-pointer ${
                    examMode === 'ai'
                      ? 'bg-[#D5563E] text-white shadow-sm'
                      : 'text-[#3D494B] hover:text-[#171C1E]'
                  }`}
                >
                  AI Practice Exam
                </button>
              </div>
              <span className="text-xs font-medium text-[#3D494B]">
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
            <div className="bento-surface rounded-2xl p-10 text-center text-sm text-[#3D494B]">
              No homework assigned for this chapter yet.
            </div>
          ) : (
            homeworkList.map((hw) => {
              const sub = hw.my_submission;
              return (
                <section key={hw.id} className="bento-surface rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#171C1E]">
                        {hw.title}
                      </h3>
                      <p className="text-xs text-[#3D494B] mt-0.5">
                        Due {hw.due_date} · Max {hw.max_marks} marks
                      </p>
                    </div>
                    {sub && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D2F7FF] text-xs font-semibold text-[#001F24]">
                        <CheckCircle2 className="w-4 h-4 text-[#006673]" />
                        <span>
                          {sub.marks_awarded !== null
                            ? `Graded: ${sub.marks_awarded}/${hw.max_marks}`
                            : 'Submitted'}
                        </span>
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-[#3D494B] leading-relaxed">{hw.instructions}</p>

                  {sub && (
                    <div className="p-4 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] space-y-1.5">
                      <p className="text-xs text-[#3D494B]">
                        Uploaded file: <span className="font-mono font-semibold text-[#006673]">{sub.file_name}</span>
                      </p>
                      {sub.tutor_feedback && (
                        <p className="text-xs text-[#3D494B]">
                          Tutor feedback: <span className="font-medium text-[#171C1E]">{sub.tutor_feedback}</span>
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
                        ? 'border-[#006673] bg-[#D2F7FF]/45'
                        : 'border-[#BDC9CB] bg-[#F0F4F5] hover:border-[#006673]'
                    }`}
                  >
                    <Upload className="w-5 h-5 text-[#006673] mx-auto mb-2" />
                    <p className="text-xs font-semibold text-[#171C1E]">
                      {uploadingHwId === hw.id
                        ? 'Uploading to studio folder...'
                        : sub
                          ? 'Drop a new file or click to replace submission'
                          : 'Drag & drop your homework PDF, photo, or doc here'}
                    </p>
                    <p className="text-[11px] text-[#3D494B] mt-1">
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
          className="fixed inset-0 z-50 bg-[#001F24]/60 backdrop-blur-xs p-3 sm:p-6 flex flex-col"
        >
          <div className="max-w-5xl w-full mx-auto flex-1 flex flex-col gap-3 min-h-0">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setPreviewPdfModal(null)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] flex items-center gap-1.5 cursor-pointer shadow-sm"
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
