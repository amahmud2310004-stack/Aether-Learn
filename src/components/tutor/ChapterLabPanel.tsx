import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Code2,
  Download,
  FileText,
  FileUp,
  FlaskConical,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  apiFetch,
  fetchAuthenticatedBlobUrl,
  uploadChapterFileChunked,
  type UploadProgressInfo,
} from '../../lib/api';
import type { Chapter, Subject } from '../../types/domain';
import { injectHtmlBridge } from '../../utils/htmlBridge';
import { NoteBlogArticle } from '../../utils/markdown';
import { formatFileSize, isPdfDocument } from '../../utils/pdfHelpers';
import { ProtectedPdfReader } from '../ProtectedPdfReader';

interface ChapterLabPanelProps {
  subjects: Subject[];
  driveConfigured: boolean;
  onSubjectsChanged: () => Promise<void>;
}

const ACCENT_PRESETS = [
  { label: 'Cyan', hex: '#00F5D4' },
  { label: 'Violet', hex: '#9D4EDD' },
  { label: 'Emerald', hex: '#10B981' },
  { label: 'Amber', hex: '#FFBE0B' },
  { label: 'Sky', hex: '#38BDF8' },
  { label: 'Rose', hex: '#F43F5E' },
];

const THEME_OPTIONS: Array<{ value: Subject['icon_theme']; label: string }> = [
  { value: 'physics', label: 'Orbital Rings (Science / Physics)' },
  { value: 'math', label: 'Polyhedron Prism (Math / Logic)' },
  { value: 'biology', label: 'Helix Lattice (Biology / Life)' },
  { value: 'cs', label: 'Wireframe Cube (CS / Systems)' },
  { value: 'chemistry', label: 'Crystal Core (Chemistry)' },
  { value: 'literature', label: 'Sphere Beacon (English / Humanities)' },
];

export function ChapterLabPanel({
  subjects,
  driveConfigured,
  onSubjectsChanged,
}: ChapterLabPanelProps) {
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(
    subjects[0]?.id ?? null,
  );
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);

  // Subject Creator state
  const [showNewSubject, setShowNewSubject] = useState(subjects.length === 0);
  const [newSubjTitle, setNewSubjTitle] = useState('');
  const [newSubjDesc, setNewSubjDesc] = useState('');
  const [newSubjTheme, setNewSubjTheme] = useState<Subject['icon_theme']>('physics');
  const [newSubjColor, setNewSubjColor] = useState('#00F5D4');
  const [creatingSubject, setCreatingSubject] = useState(false);

  // Chapter Notes state
  const [titleDraft, setTitleDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [noteViewMode, setNoteViewMode] = useState<'blog' | 'edit'>('blog');
  const [savingNotes, setSavingNotes] = useState(false);
  const [uploadingNoteDoc, setUploadingNoteDoc] = useState(false);
  const [noteUploadProgress, setNoteUploadProgress] = useState<UploadProgressInfo | null>(null);

  // New Chapter quick-add
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [creatingChapter, setCreatingChapter] = useState(false);

  // Right Studio Tab: Interactive Lab vs HTML Exam
  const [studioTab, setStudioTab] = useState<'lab' | 'exam'>('lab');
  const [showAiGenerator, setShowAiGenerator] = useState(false);
  const [expandedPreview, setExpandedPreview] = useState<'lab' | 'exam' | null>(null);

  // Interactive Lab state (Upload HTML OR Optional Gemini Generator)
  const [conceptPrompt, setConceptPrompt] = useState('');
  const [refinePrompt, setRefinePrompt] = useState('');
  const [labHtmlDraft, setLabHtmlDraft] = useState('');
  const [generatingLab, setGeneratingLab] = useState(false);
  const [publishingLab, setPublishingLab] = useState(false);
  const [uploadingLabHtml, setUploadingLabHtml] = useState(false);

  // Interactive HTML Exam state
  const [examTitleInput, setExamTitleInput] = useState('');
  const [examMaxMarksInput, setExamMaxMarksInput] = useState<string>('0');
  const [uploadingExamHtml, setUploadingExamHtml] = useState(false);

  // Extra attachment upload state
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileUploadProgress, setFileUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Sync selectedSubjectId when subjects list changes
  useEffect(() => {
    if (subjects.length === 0) {
      setSelectedSubjectId(null);
      setChapters([]);
      setSelectedChapterId(null);
      setShowNewSubject(true);
    } else if (!selectedSubjectId || !subjects.some((s) => s.id === selectedSubjectId)) {
      setSelectedSubjectId(subjects[0].id);
    }
  }, [subjects, selectedSubjectId]);

  const loadChapters = async (subjectId: number, keepSelectedId?: number | null) => {
    try {
      const data = await apiFetch<{ chapters: Chapter[] }>(`/api/subjects/${subjectId}/chapters`);
      setChapters(data.chapters);
      const target =
        data.chapters.find((c) => c.id === keepSelectedId) ?? data.chapters[0] ?? null;
      if (target) {
        setSelectedChapterId(target.id);
        setTitleDraft(target.title);
        setNotesDraft(target.study_notes_markdown);
        setLabHtmlDraft(target.gemini_interactive_html || '');
        setExamTitleInput(target.exam_html_title || '');
        setExamMaxMarksInput(String(target.exam_max_marks ?? 0));
      } else {
        setSelectedChapterId(null);
        setTitleDraft('');
        setNotesDraft('');
        setLabHtmlDraft('');
        setExamTitleInput('');
        setExamMaxMarksInput('0');
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load chapters.',
      });
    }
  };

  useEffect(() => {
    if (selectedSubjectId) {
      void loadChapters(selectedSubjectId);
    }
  }, [selectedSubjectId]);

  const activeSubject = subjects.find((s) => s.id === selectedSubjectId) ?? null;
  const activeChapter = chapters.find((c) => c.id === selectedChapterId) ?? null;

  const bridgedLabPreview = useMemo(
    () => (labHtmlDraft ? injectHtmlBridge(labHtmlDraft, { mode: 'lab' }) : ''),
    [labHtmlDraft],
  );

  const bridgedExamPreview = useMemo(
    () =>
      activeChapter?.exam_html
        ? injectHtmlBridge(activeChapter.exam_html, {
            mode: 'exam',
            maxMarks: activeChapter.exam_max_marks || 0,
          })
        : '',
    [activeChapter?.exam_html, activeChapter?.exam_max_marks],
  );

  const selectChapter = (chapter: Chapter) => {
    setSelectedChapterId(chapter.id);
    setTitleDraft(chapter.title);
    setNotesDraft(chapter.study_notes_markdown);
    setLabHtmlDraft(chapter.gemini_interactive_html || '');
    setExamTitleInput(chapter.exam_html_title || '');
    setExamMaxMarksInput(String(chapter.exam_max_marks ?? 0));
    setStatusMsg(null);
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjTitle.trim()) return;
    setCreatingSubject(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ subject: Subject }>('/api/tutor/subjects', {
        method: 'POST',
        body: JSON.stringify({
          title: newSubjTitle.trim(),
          description: newSubjDesc.trim(),
          icon_theme: newSubjTheme,
          color_accent: newSubjColor,
        }),
      });
      setNewSubjTitle('');
      setNewSubjDesc('');
      setShowNewSubject(false);
      await onSubjectsChanged();
      setSelectedSubjectId(res.subject.id);
      setStatusMsg({
        type: 'ok',
        text: `Created subject "${res.subject.title}". Now add your first chapter below.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create subject.',
      });
    } finally {
      setCreatingSubject(false);
    }
  };

  const handleDeleteSubject = async (subject: Subject) => {
    setStatusMsg(null);
    try {
      await apiFetch(`/api/tutor/subjects/${subject.id}`, { method: 'DELETE' });
      await onSubjectsChanged();
      setStatusMsg({ type: 'ok', text: `Deleted subject "${subject.title}".` });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete subject.',
      });
    }
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubjectId || !newChapterTitle.trim()) return;
    setCreatingChapter(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ chapter: Chapter }>('/api/tutor/chapters', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: selectedSubjectId,
          title: newChapterTitle.trim(),
        }),
      });
      setNewChapterTitle('');
      await loadChapters(selectedSubjectId, res.chapter.id);
      await onSubjectsChanged();
      setStatusMsg({ type: 'ok', text: `Created Chapter ${res.chapter.chapter_number}: ${res.chapter.title}.` });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create chapter.',
      });
    } finally {
      setCreatingChapter(false);
    }
  };

  const handleDeleteChapter = async (chapter: Chapter) => {
    if (!selectedSubjectId) return;
    setStatusMsg(null);
    try {
      await apiFetch(`/api/tutor/chapters/${chapter.id}`, { method: 'DELETE' });
      await loadChapters(selectedSubjectId);
      await onSubjectsChanged();
      setStatusMsg({ type: 'ok', text: `Deleted chapter "${chapter.title}".` });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete chapter.',
      });
    }
  };

  const handleUploadNoteDocument = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChapter) return;
    setUploadingNoteDoc(true);
    setNoteUploadProgress({ uploadedBytes: 0, totalBytes: file.size, percent: 0 });
    setStatusMsg(null);
    try {
      const res = await uploadChapterFileChunked({
        chapterId: activeChapter.id,
        purpose: 'note',
        file,
        onProgress: setNoteUploadProgress,
      });
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      setNotesDraft(res.chapter.study_notes_markdown);
      setNoteViewMode('blog');
      const uploadedPdf = isPdfDocument(res.chapter.notes_source_file);
      setStatusMsg({
        type: 'ok',
        text: uploadedPdf
          ? `Uploaded exact PDF "${file.name}" (${formatFileSize(file.size)}). Students will see every page exactly as provided (download disabled).`
          : `Converted "${file.name}" into a formatted blog article for students.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Note upload failed.',
      });
    } finally {
      setUploadingNoteDoc(false);
      setNoteUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleRemoveNoteFile = async () => {
    if (!activeChapter) return;
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ chapter: Chapter }>(
        `/api/tutor/chapters/${activeChapter.id}/note-file`,
        { method: 'DELETE' },
      );
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      setStatusMsg({ type: 'ok', text: 'Removed uploaded PDF from this chapter.' });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not remove PDF.',
      });
    }
  };

  const handleSaveChapterNotes = async () => {
    if (!activeChapter) return;
    setSavingNotes(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ chapter: Chapter }>(`/api/tutor/chapters/${activeChapter.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: titleDraft.trim() || activeChapter.title,
          study_notes_markdown: notesDraft,
        }),
      });
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      setNoteViewMode('blog');
      setStatusMsg({ type: 'ok', text: 'Chapter study blog saved.' });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSavingNotes(false);
    }
  };

  const handleUploadStudyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChapter) return;
    setUploadingFile(true);
    setFileUploadProgress({ uploadedBytes: 0, totalBytes: file.size, percent: 0 });
    setStatusMsg(null);
    try {
      const res = await uploadChapterFileChunked({
        chapterId: activeChapter.id,
        purpose: 'file',
        file,
        onProgress: setFileUploadProgress,
      });
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      setStatusMsg({
        type: 'ok',
        text: `Attached "${file.name}" (${formatFileSize(file.size)}) to ${driveConfigured ? 'Google Drive' : 'studio storage'}.`,
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setUploadingFile(false);
      setFileUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleRemoveFile = async (fileId: string) => {
    if (!activeChapter) return;
    try {
      const res = await apiFetch<{ chapter: Chapter }>(
        `/api/tutor/chapters/${activeChapter.id}/files/${encodeURIComponent(fileId)}`,
        { method: 'DELETE' },
      );
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Remove failed.' });
    }
  };

  const handleOpenFile = async (fileId: string, fileName: string) => {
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
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Download failed.' });
    }
  };

  const handleUploadInteractiveHtml = async (
    kind: 'lab' | 'exam',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file || !activeChapter) return;
    if (kind === 'lab') setUploadingLabHtml(true);
    else setUploadingExamHtml(true);
    setStatusMsg(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('kind', kind);
      if (kind === 'exam') {
        if (examTitleInput.trim()) formData.append('exam_title', examTitleInput.trim());
        formData.append('exam_max_marks', String(Number(examMaxMarksInput) || 0));
      }
      const res = await apiFetch<{ chapter: Chapter }>(
        `/api/tutor/chapters/${activeChapter.id}/upload-html`,
        {
          method: 'POST',
          body: formData,
        },
      );
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      if (kind === 'lab') {
        setLabHtmlDraft(res.chapter.gemini_interactive_html || '');
        setStatusMsg({
          type: 'ok',
          text: `Published interactive HTML lab "${file.name}" to Chapter ${res.chapter.chapter_number}.`,
        });
      } else {
        setExamTitleInput(res.chapter.exam_html_title || '');
        setStatusMsg({
          type: 'ok',
          text: `Published interactive HTML exam "${res.chapter.exam_html_title || file.name}". Student marks will sync automatically.`,
        });
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'HTML upload failed.',
      });
    } finally {
      setUploadingLabHtml(false);
      setUploadingExamHtml(false);
      e.target.value = '';
    }
  };

  const handleClearHtml = async (kind: 'lab' | 'exam') => {
    if (!activeChapter) return;
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ chapter: Chapter }>(
        `/api/tutor/chapters/${activeChapter.id}/html/${kind}`,
        { method: 'DELETE' },
      );
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      if (kind === 'lab') setLabHtmlDraft('');
      else setExamTitleInput('');
      setStatusMsg({
        type: 'ok',
        text: kind === 'lab' ? 'Removed interactive lab from chapter.' : 'Removed HTML exam from chapter.',
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Remove failed.' });
    }
  };

  const handleGenerateLab = async (refine: boolean) => {
    if (!activeChapter) return;
    if (refine && !refinePrompt.trim()) {
      setStatusMsg({ type: 'err', text: 'Enter a refinement instruction first.' });
      return;
    }
    setGeneratingLab(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ html: string }>('/api/tutor/gemini/generate-lab', {
        method: 'POST',
        body: JSON.stringify({
          chapter_id: activeChapter.id,
          concept_prompt: conceptPrompt.trim() || `Interactive visualizer for ${activeChapter.title}`,
          existing_html: refine ? labHtmlDraft : undefined,
          refinement_prompt: refine ? refinePrompt.trim() : undefined,
        }),
      });
      setLabHtmlDraft(res.html);
      if (refine) setRefinePrompt('');
      setStatusMsg({
        type: 'ok',
        text: refine
          ? 'Simulation refined! Review the preview and click Publish to Chapter.'
          : 'Interactive simulation generated! Click Publish to Chapter to make it live for students.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gemini lab generation failed.',
      });
    } finally {
      setGeneratingLab(false);
    }
  };

  const handlePublishLab = async () => {
    if (!activeChapter || !labHtmlDraft.trim()) return;
    setPublishingLab(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ chapter: Chapter }>(`/api/tutor/chapters/${activeChapter.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          gemini_interactive_html: labHtmlDraft,
          lab_source_name: activeChapter.lab_source_name || 'AI Generated Lab',
        }),
      });
      setChapters((prev) => prev.map((c) => (c.id === res.chapter.id ? res.chapter : c)));
      setStatusMsg({ type: 'ok', text: `Published interactive lab to "${res.chapter.title}".` });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Publish failed.' });
    } finally {
      setPublishingLab(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Subject Selector + Create New Subject Bar */}
      <div className="bento-surface rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {subjects.map((subj) => {
              const active = subj.id === selectedSubjectId;
              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => setSelectedSubjectId(subj.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                    active
                      ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                      : 'bg-[#090D16] text-slate-300 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: active ? '#090D16' : subj.color_accent }}
                  />
                  <span>{subj.title}</span>
                </button>
              );
            })}
            {subjects.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNewSubject((v) => !v)}
                className="px-3.5 py-2 rounded-xl border border-dashed border-[#00F5D4]/50 text-[#00F5D4] text-xs font-semibold hover:bg-[#00F5D4]/10 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showNewSubject ? 'Close Form' : 'New Subject'}</span>
              </button>
            )}
          </div>

          {activeSubject && (
            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleAddChapter} className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="New chapter title"
                  value={newChapterTitle}
                  onChange={(e) => setNewChapterTitle(e.target.value)}
                  placeholder="New chapter title..."
                  className="rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4] w-48 sm:w-56"
                />
                <button
                  type="submit"
                  disabled={creatingChapter}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Chapter</span>
                </button>
              </form>
              <button
                type="button"
                onClick={() => handleDeleteSubject(activeSubject)}
                title={`Delete subject ${activeSubject.title}`}
                aria-label={`Delete subject ${activeSubject.title}`}
                className="p-2 rounded-xl border border-slate-800 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Create Subject From Scratch Form */}
        {showNewSubject && (
          <form
            onSubmit={handleCreateSubject}
            className="p-4 sm:p-5 rounded-xl bg-[#090D16] border border-slate-800 space-y-4"
          >
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                {subjects.length === 0 ? 'Create Your First Subject From Scratch' : 'Create New Subject'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Each subject gets its own 3D totem on the student hub and holds chapters, PDF/DOCX blog notes, HTML labs, and auto-graded exams.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
              <div className="md:col-span-4">
                <label htmlFor="subj-title" className="block text-xs text-slate-300 mb-1">
                  Subject Title
                </label>
                <input
                  id="subj-title"
                  type="text"
                  required
                  value={newSubjTitle}
                  onChange={(e) => setNewSubjTitle(e.target.value)}
                  placeholder="e.g. English Grammar, Software Engineering"
                  className="w-full rounded-xl bg-[#101726] border border-slate-700/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                />
              </div>

              <div className="md:col-span-4">
                <label htmlFor="subj-desc" className="block text-xs text-slate-300 mb-1">
                  Short Description
                </label>
                <input
                  id="subj-desc"
                  type="text"
                  value={newSubjDesc}
                  onChange={(e) => setNewSubjDesc(e.target.value)}
                  placeholder="e.g. UML modeling, pronouns, or physics labs"
                  className="w-full rounded-xl bg-[#101726] border border-slate-700/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                />
              </div>

              <div className="md:col-span-4">
                <label htmlFor="subj-theme" className="block text-xs text-slate-300 mb-1">
                  3D Totem Shape
                </label>
                <select
                  id="subj-theme"
                  value={newSubjTheme}
                  onChange={(e) => setNewSubjTheme(e.target.value as Subject['icon_theme'])}
                  className="w-full rounded-xl bg-[#101726] border border-slate-700/80 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00F5D4]"
                >
                  {THEME_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Accent:</span>
                {ACCENT_PRESETS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setNewSubjColor(c.hex)}
                    aria-label={`Select ${c.label} accent`}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      newSubjColor === c.hex ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={creatingSubject}
                className="px-4 py-2 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-xs hover:bg-[#22ffe0] flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{creatingSubject ? 'Creating...' : 'Create Subject'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Chapter Selector Strip */}
      {activeSubject && chapters.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {chapters.map((ch) => (
            <div key={ch.id} className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => selectChapter(ch)}
                className={`px-4 py-2.5 rounded-l-xl text-xs font-medium border transition-colors cursor-pointer ${
                  ch.id === selectedChapterId
                    ? 'bg-[#151E32] border-[#00F5D4]/50 text-white'
                    : 'bg-[#0D1322] border-slate-800/90 text-slate-400 hover:text-slate-200'
                }`}
              >
                Chapter {ch.chapter_number}: {ch.title}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteChapter(ch)}
                aria-label={`Delete chapter ${ch.title}`}
                className="px-2 py-2.5 rounded-r-xl border border-l-0 border-slate-800/90 bg-[#0D1322] text-slate-500 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {statusMsg && (
        <p
          role="status"
          className={`text-xs rounded-xl px-4 py-3 border ${
            statusMsg.type === 'ok'
              ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/30 text-rose-200'
          }`}
        >
          {statusMsg.text}
        </p>
      )}

      {!activeSubject ? (
        <div className="bento-surface rounded-2xl p-10 text-center space-y-2">
          <p className="font-display text-base font-semibold text-white">Clean Slate Ready</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Create your first subject above to start organizing chapters, uploading PDF/Word notes as blog articles, and attaching interactive HTML labs or auto-graded HTML exams.
          </p>
        </div>
      ) : activeChapter ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: PDF/DOCX -> Blog Article Notes + Extra Attachments */}
          <div className="xl:col-span-5 space-y-6">
            <section className="bento-surface rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Chapter PDF &amp; Study Notes
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Upload a full PDF to display it exactly as provided (view-only, no download for students).
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090D16] border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setNoteViewMode('blog')}
                    className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                      noteViewMode === 'blog' ? 'bg-slate-800 text-white font-medium' : 'text-slate-400'
                    }`}
                  >
                    {isPdfDocument(activeChapter.notes_source_file) ? 'PDF View' : 'Blog View'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteViewMode('edit')}
                    className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                      noteViewMode === 'edit' ? 'bg-slate-800 text-white font-medium' : 'text-slate-400'
                    }`}
                  >
                    Edit Text
                  </button>
                </div>
              </div>

              {/* Full PDF / DOCX Upload Dropzone (up to 500 MB chunked) */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <label className="flex-1 min-w-0 flex items-center justify-between gap-3 p-3.5 rounded-xl border border-dashed border-[#00F5D4]/45 bg-[#090D16] hover:bg-[#00F5D4]/5 transition-colors cursor-pointer">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-[#00F5D4]/12 text-[#00F5D4] flex items-center justify-center shrink-0">
                        <FileUp className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white">
                          {uploadingNoteDoc && noteUploadProgress
                            ? `Uploading... ${noteUploadProgress.percent}% (${formatFileSize(noteUploadProgress.uploadedBytes)} / ${formatFileSize(noteUploadProgress.totalBytes)})`
                            : 'Upload Full PDF (or DOCX / MD)'}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {activeChapter.notes_source_file
                            ? `Published: ${activeChapter.notes_source_file.file_name}`
                            : 'PDFs render page-for-page with downloads disabled (up to 500 MB)'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-lg bg-[#00F5D4] text-[#090D16] font-semibold text-[11px] shrink-0">
                      {uploadingNoteDoc ? `${noteUploadProgress?.percent ?? 0}%` : 'Choose File'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.docx,.doc,.txt,.md"
                      disabled={uploadingNoteDoc}
                      onChange={handleUploadNoteDocument}
                      className="sr-only"
                    />
                  </label>

                  {isPdfDocument(activeChapter.notes_source_file) && (
                    <button
                      type="button"
                      onClick={handleRemoveNoteFile}
                      title="Remove uploaded PDF"
                      aria-label="Remove uploaded PDF"
                      className="p-3 rounded-xl border border-slate-800 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {uploadingNoteDoc && noteUploadProgress && (
                  <div
                    role="progressbar"
                    aria-valuenow={noteUploadProgress.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden"
                  >
                    <div
                      className="h-full bg-[#00F5D4] transition-all duration-150"
                      style={{ width: `${Math.max(4, noteUploadProgress.percent)}%` }}
                    />
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="chap-title" className="block text-xs text-slate-400 mb-1">
                  Chapter Title
                </label>
                <input
                  id="chap-title"
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#00F5D4]"
                />
              </div>

              {noteViewMode === 'blog' ? (
                isPdfDocument(activeChapter.notes_source_file) &&
                activeChapter.notes_source_file?.file_id ? (
                  <ProtectedPdfReader
                    key={activeChapter.notes_source_file.file_id}
                    fileId={activeChapter.notes_source_file.file_id}
                    fileName={activeChapter.notes_source_file.file_name}
                    maxHeightClass="max-h-[460px]"
                  />
                ) : (
                  <div className="min-h-[260px] max-h-[420px] overflow-y-auto rounded-xl bg-[#090D16] border border-slate-800 p-5">
                    <NoteBlogArticle
                      title={titleDraft || activeChapter.title}
                      chapterNumber={activeChapter.chapter_number}
                      content={notesDraft}
                      sourceFile={activeChapter.notes_source_file}
                    />
                  </div>
                )
              ) : (
                <textarea
                  aria-label="Chapter study notes markdown"
                  rows={12}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="# Chapter Heading&#10;&#10;Write optional text notes or upload a full PDF above..."
                  className="w-full rounded-xl bg-[#090D16] border border-slate-800 p-3.5 text-xs font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-[#00F5D4]"
                />
              )}

              <button
                type="button"
                onClick={handleSaveChapterNotes}
                disabled={savingNotes}
                className="w-full py-2.5 px-4 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-xs hover:bg-[#22ffe0] transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{savingNotes ? 'Saving...' : 'Save Chapter Settings'}</span>
              </button>
            </section>

            {/* Additional Reference PDFs / Files */}
            <section className="bento-surface rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">
                    Extra Reference Files
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {driveConfigured
                      ? 'Stored in Google Drive · View-only (up to 500 MB)'
                      : 'View-only for students · Downloads disabled (up to 500 MB)'}
                  </p>
                </div>
                <label className="px-3.5 py-2 rounded-xl bg-slate-800 text-xs font-medium text-white hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5 text-[#00F5D4]" />
                  <span>
                    {uploadingFile && fileUploadProgress
                      ? `Uploading ${fileUploadProgress.percent}%`
                      : 'Attach File'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.doc,.docx,.pptx"
                    onChange={handleUploadStudyFile}
                    disabled={uploadingFile}
                    className="sr-only"
                  />
                </label>
              </div>

              {uploadingFile && fileUploadProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono text-slate-400">
                    <span>Uploading reference file...</span>
                    <span>
                      {formatFileSize(fileUploadProgress.uploadedBytes)} /{' '}
                      {formatFileSize(fileUploadProgress.totalBytes)}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#00F5D4] transition-all duration-150"
                      style={{ width: `${Math.max(4, fileUploadProgress.percent)}%` }}
                    />
                  </div>
                </div>
              )}

              {activeChapter.drive_files_json.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-xl">
                  Attach extra reference PDFs or handouts here (students can view without downloading).
                </p>
              ) : (
                <ul className="divide-y divide-slate-800/80">
                  {activeChapter.drive_files_json.map((f) => (
                    <li key={f.file_id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-[#00F5D4] shrink-0" />
                        <span className="text-xs text-slate-200 truncate">{f.file_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenFile(f.file_id, f.file_name)}
                          aria-label={`Download ${f.file_name}`}
                          className="p-1.5 rounded-lg border border-slate-800 text-slate-300 hover:text-[#00F5D4] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(f.file_id)}
                          aria-label={`Remove ${f.file_name}`}
                          className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Right: Interactive HTML Lab & Interactive HTML Exam Studio */}
          <section className="xl:col-span-7 bento-surface rounded-2xl p-6 space-y-5">
            {/* Mode Switcher: Interactive Lab | Auto-Graded HTML Exam */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
              <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 rounded-xl bg-[#090D16] border border-slate-800">
                <button
                  type="button"
                  onClick={() => setStudioTab('lab')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    studioTab === 'lab'
                      ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  <span>Interactive Lab</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('exam')}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    studioTab === 'exam'
                      ? 'bg-[#7B2CBF] text-white font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>HTML Exam (Auto-Sync)</span>
                </button>
              </div>

              {studioTab === 'lab' ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAiGenerator((v) => !v)}
                    className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                      showAiGenerator
                        ? 'border-[#9D4EDD] bg-[#7B2CBF]/25 text-[#e9d5ff]'
                        : 'border-slate-700 text-slate-300 hover:border-[#9D4EDD]/60'
                    }`}
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>{showAiGenerator ? 'Hide AI Generator' : 'AI Lab Generator'}</span>
                  </button>
                  {labHtmlDraft && (
                    <button
                      type="button"
                      onClick={() => handleClearHtml('lab')}
                      className="p-2 rounded-xl border border-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                      aria-label="Remove lab"
                      title="Remove interactive lab"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : (
                activeChapter.exam_html && (
                  <button
                    type="button"
                    onClick={() => handleClearHtml('exam')}
                    className="px-3 py-2 rounded-xl border border-rose-500/30 text-xs text-rose-300 hover:bg-rose-950/40 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove HTML Exam</span>
                  </button>
                )
              )}
            </div>

            {studioTab === 'lab' ? (
              <div className="space-y-4">
                {/* Direct HTML Lab Upload */}
                <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-dashed border-slate-700 bg-[#090D16] hover:border-[#00F5D4]/60 transition-colors cursor-pointer">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-[#00F5D4]/12 text-[#00F5D4] flex items-center justify-center shrink-0">
                      <Upload className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white">
                        {uploadingLabHtml
                          ? 'Uploading HTML lab...'
                          : 'Upload Interactive Lab (.html)'}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {activeChapter.lab_source_name
                          ? `Published: ${activeChapter.lab_source_name}`
                          : 'Upload any interactive HTML visual, diagram, or simulation file'}
                      </p>
                    </div>
                  </div>
                  <span className="px-3.5 py-2 rounded-lg bg-slate-800 text-white text-xs font-medium hover:bg-slate-700 shrink-0 text-center">
                    Upload .html Lab
                  </span>
                  <input
                    type="file"
                    accept=".html,.htm"
                    disabled={uploadingLabHtml}
                    onChange={(e) => void handleUploadInteractiveHtml('lab', e)}
                    className="sr-only"
                  />
                </label>

                {/* Optional AI Interactive Lab Generator */}
                {showAiGenerator && (
                  <div className="p-4 rounded-xl bg-[#090D16] border border-[#9D4EDD]/35 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#e9d5ff] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#9D4EDD]" />
                        <span>Optional Gemini AI Lab Generator</span>
                      </span>
                      <button
                        type="button"
                        onClick={handlePublishLab}
                        disabled={publishingLab || !labHtmlDraft.trim()}
                        className="px-3 py-1.5 rounded-lg bg-[#00F5D4] text-[#090D16] font-semibold text-[11px] hover:bg-[#22ffe0] disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{publishingLab ? 'Publishing...' : 'Publish to Chapter'}</span>
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        aria-label="Simulation concept prompt"
                        value={conceptPrompt}
                        onChange={(e) => setConceptPrompt(e.target.value)}
                        placeholder="Describe a simulation or leave blank to generate from chapter notes..."
                        className="flex-1 rounded-xl bg-[#101726] border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#9D4EDD]"
                      />
                      <button
                        type="button"
                        onClick={() => handleGenerateLab(false)}
                        disabled={generatingLab}
                        className="px-4 py-2 rounded-xl bg-[#7B2CBF] text-white font-semibold text-xs hover:bg-[#9D4EDD] flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{generatingLab ? 'Generating...' : 'Generate Lab'}</span>
                      </button>
                    </div>
                    {labHtmlDraft && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          aria-label="Refine simulation with prompt"
                          value={refinePrompt}
                          onChange={(e) => setRefinePrompt(e.target.value)}
                          placeholder="Refine with prompt (e.g., Add reset button or step controls)..."
                          className="flex-1 rounded-xl bg-[#101726] border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                        />
                        <button
                          type="button"
                          onClick={() => handleGenerateLab(true)}
                          disabled={generatingLab}
                          className="px-3.5 py-2 rounded-xl border border-[#9D4EDD]/60 text-[#d8b4fe] text-xs font-medium hover:bg-[#7B2CBF]/25 flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${generatingLab ? 'animate-spin' : ''}`} />
                          <span>Refine</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Live Sandboxed Lab Preview */}
                <div
                  className={
                    expandedPreview === 'lab'
                      ? 'fixed inset-0 z-50 bg-[#090D16] flex flex-col p-4 gap-3'
                      : 'rounded-xl border border-slate-800 overflow-hidden bg-[#070B13]'
                  }
                >
                  <div className="px-4 py-2.5 border-b border-slate-800/90 flex items-center justify-between text-xs text-slate-400">
                    <span>
                      Live Lab Preview{activeChapter.lab_source_name ? ` · ${activeChapter.lab_source_name}` : ''}
                    </span>
                    {labHtmlDraft && (
                      <button
                        type="button"
                        onClick={() => setExpandedPreview((p) => (p === 'lab' ? null : 'lab'))}
                        className="text-slate-300 hover:text-[#00F5D4] flex items-center gap-1 cursor-pointer"
                      >
                        {expandedPreview === 'lab' ? (
                          <>
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span>Close</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span>Expand</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  {labHtmlDraft ? (
                    <iframe
                      title={`Interactive lab preview for ${activeChapter.title}`}
                      sandbox="allow-scripts"
                      srcDoc={bridgedLabPreview}
                      className={`w-full border-0 bg-[#090D16] ${
                        expandedPreview === 'lab' ? 'flex-1 rounded-xl' : 'h-[480px]'
                      }`}
                    />
                  ) : (
                    <div className="h-[340px] flex flex-col items-center justify-center text-center p-6 gap-2">
                      <BookOpen className="w-6 h-6 text-slate-600" />
                      <p className="text-sm font-medium text-slate-300">No interactive lab attached</p>
                      <p className="text-xs text-slate-500 max-w-sm">
                        Upload an interactive .html file above or toggle the optional AI Lab Generator to create one. Chapters also work cleanly with blog notes alone.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Upload Interactive HTML Exam */}
                <div className="p-4 rounded-xl bg-[#090D16] border border-slate-800 space-y-3.5">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Upload Interactive HTML Exam / Quiz Dashboard
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Upload any standalone HTML quiz or mastery dashboard. Scores, accuracy %, and XP sync automatically to the student’s dashboard and your Gradebook as they answer.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-8">
                      <label htmlFor="exam-title" className="block text-[11px] text-slate-400 mb-1">
                        Exam Title (optional — auto-detected from HTML)
                      </label>
                      <input
                        id="exam-title"
                        type="text"
                        value={examTitleInput}
                        onChange={(e) => setExamTitleInput(e.target.value)}
                        placeholder="e.g. Pronoun Mastery Assessment"
                        className="w-full rounded-xl bg-[#101726] border border-slate-700/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#9D4EDD]"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label htmlFor="exam-max" className="block text-[11px] text-slate-400 mb-1">
                        Scale to Max Marks (0 = auto)
                      </label>
                      <input
                        id="exam-max"
                        type="number"
                        min={0}
                        max={1000}
                        value={examMaxMarksInput}
                        onChange={(e) => setExamMaxMarksInput(e.target.value)}
                        className="w-full rounded-xl bg-[#101726] border border-slate-700/80 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#9D4EDD]"
                      />
                    </div>
                  </div>

                  <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-dashed border-[#9D4EDD]/50 bg-[#101726]/70 hover:bg-[#7B2CBF]/15 transition-colors cursor-pointer">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-[#7B2CBF]/25 text-[#e9d5ff] flex items-center justify-center shrink-0">
                        <Upload className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white">
                          {uploadingExamHtml
                            ? 'Publishing HTML exam...'
                            : 'Choose Interactive Exam File (.html)'}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {activeChapter.exam_source_name
                            ? `Active exam: ${activeChapter.exam_source_name}`
                            : 'Auto-captures score & accuracy from interactive quiz dashboards'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3.5 py-2 rounded-lg bg-[#7B2CBF] text-white text-xs font-semibold shrink-0 text-center">
                      Upload .html Exam
                    </span>
                    <input
                      type="file"
                      accept=".html,.htm"
                      disabled={uploadingExamHtml}
                      onChange={(e) => void handleUploadInteractiveHtml('exam', e)}
                      className="sr-only"
                    />
                  </label>
                </div>

                {/* Live Sandboxed Exam Preview */}
                <div
                  className={
                    expandedPreview === 'exam'
                      ? 'fixed inset-0 z-50 bg-[#090D16] flex flex-col p-4 gap-3'
                      : 'rounded-xl border border-slate-800 overflow-hidden bg-[#070B13]'
                  }
                >
                  <div className="px-4 py-2.5 border-b border-slate-800/90 flex items-center justify-between text-xs text-slate-400">
                    <span>
                      HTML Exam Preview
                      {activeChapter.exam_html_title ? ` · ${activeChapter.exam_html_title}` : ''}
                    </span>
                    {activeChapter.exam_html && (
                      <button
                        type="button"
                        onClick={() => setExpandedPreview((p) => (p === 'exam' ? null : 'exam'))}
                        className="text-slate-300 hover:text-[#00F5D4] flex items-center gap-1 cursor-pointer"
                      >
                        {expandedPreview === 'exam' ? (
                          <>
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span>Close</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span>Expand</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  {activeChapter.exam_html ? (
                    <iframe
                      title={`HTML exam preview for ${activeChapter.title}`}
                      sandbox="allow-scripts"
                      srcDoc={bridgedExamPreview}
                      className={`w-full border-0 bg-white ${
                        expandedPreview === 'exam' ? 'flex-1 rounded-xl' : 'h-[500px]'
                      }`}
                    />
                  ) : (
                    <div className="h-[300px] flex flex-col items-center justify-center text-center p-6 gap-2">
                      <Code2 className="w-6 h-6 text-slate-600" />
                      <p className="text-sm font-medium text-slate-300">No HTML exam uploaded yet</p>
                      <p className="text-xs text-slate-500 max-w-sm">
                        Upload an interactive HTML quiz file above. Until then, students can still use the built-in Gemini AI Practice Exam for this chapter.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="bento-surface rounded-2xl p-10 text-center space-y-2">
          <p className="font-display text-base font-semibold text-white">
            No chapters in {activeSubject.title} yet
          </p>
          <p className="text-xs text-slate-400">
            Enter a chapter title in the bar above and click “Add Chapter” to upload PDF/DOCX blog notes, HTML labs, or auto-graded HTML exams.
          </p>
        </div>
      )}
    </div>
  );
}
