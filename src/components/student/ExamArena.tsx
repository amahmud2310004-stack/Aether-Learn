import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Award,
  CheckCircle2,
  CloudCheck,
  HelpCircle,
  Send,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type {
  Chapter,
  ExamDifficulty,
  ExamQuestion,
  ExamTranscriptEntry,
} from '../../types/domain';
import { AnimatedCounter } from '../AnimatedCounter';

interface ExamArenaProps {
  chapter: Chapter;
  onExamCompleted: (xpEarned: number, newXpTotal: number) => void;
}

const DIFFICULTIES: Array<{ level: ExamDifficulty; subtitle: string; badgeBg: string; badgeText: string }> = [
  { level: 'Starter', subtitle: 'Core concepts & warm-up recall', badgeBg: 'bg-[#D2F7FF]', badgeText: 'text-[#001F24]' },
  { level: 'Standard', subtitle: 'Applied problem-solving & formulas', badgeBg: 'bg-[#FFDAD3]', badgeText: 'text-[#5B190E]' },
  { level: 'Boss Level', subtitle: 'Multi-step synthesis & edge cases', badgeBg: 'bg-[#FFF56C]', badgeText: 'text-[#353200]' },
];

export function ExamArena({ chapter, onExamCompleted }: ExamArenaProps) {
  const [difficulty, setDifficulty] = useState<ExamDifficulty>('Standard');
  const [phase, setPhase] = useState<'lobby' | 'active' | 'summary'>('lobby');
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answerDraft, setAnswerDraft] = useState('');
  const [pendingHint, setPendingHint] = useState<string | null>(null);
  const [firstAttemptCache, setFirstAttemptCache] = useState<string>('');
  const [lastGraded, setLastGraded] = useState<ExamTranscriptEntry | null>(null);
  const [transcript, setTranscript] = useState<ExamTranscriptEntry[]>([]);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentQuestion = questions[currentIdx] ?? null;

  const startExam = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ questions: ExamQuestion[] }>('/api/student/exams/start', {
        method: 'POST',
        body: JSON.stringify({ chapter_id: chapter.id, difficulty }),
      });
      setQuestions(res.questions);
      setCurrentIdx(0);
      setTranscript([]);
      setAnswerDraft('');
      setPendingHint(null);
      setFirstAttemptCache('');
      setLastGraded(null);
      setPhase('active');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to launch Gemini exam.');
    } finally {
      setLoading(false);
    }
  };

  const submitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentQuestion || !answerDraft.trim()) return;
    setLoading(true);
    setError(null);

    const isRetry = Boolean(pendingHint);
    try {
      const graded = await apiFetch<{
        is_correct: boolean;
        marks_awarded: number;
        feedback: string;
        needs_hint_followup: boolean;
        hint?: string;
      }>('/api/student/exams/grade-answer', {
        method: 'POST',
        body: JSON.stringify({
          chapter_id: chapter.id,
          question: currentQuestion,
          student_answer: answerDraft.trim(),
          difficulty,
          is_retry_after_hint: isRetry,
        }),
      });

      if (graded.needs_hint_followup && graded.hint && !isRetry) {
        setFirstAttemptCache(answerDraft.trim());
        setPendingHint(graded.hint);
        setAnswerDraft('');
        return;
      }

      const entry: ExamTranscriptEntry = {
        question_id: currentQuestion.id,
        question_type: currentQuestion.type,
        prompt: currentQuestion.prompt,
        student_answer: isRetry ? firstAttemptCache : answerDraft.trim(),
        hint_given: isRetry ? pendingHint || undefined : undefined,
        second_attempt: isRetry ? answerDraft.trim() : undefined,
        marks_awarded: graded.marks_awarded,
        max_marks: currentQuestion.max_marks,
        is_correct: graded.is_correct,
        feedback: graded.feedback,
      };
      setLastGraded(entry);
      setTranscript((prev) => [...prev, entry]);
      setPendingHint(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to grade your answer.');
    } finally {
      setLoading(false);
    }
  };

  const handleNextOrFinish = async () => {
    if (currentIdx + 1 < questions.length) {
      setCurrentIdx((prev) => prev + 1);
      setAnswerDraft('');
      setPendingHint(null);
      setFirstAttemptCache('');
      setLastGraded(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const saved = await apiFetch<{ xp_earned: number; new_xp_total: number }>(
        '/api/student/exams/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            chapter_id: chapter.id,
            difficulty,
            transcript,
          }),
        },
      );
      setXpAwarded(saved.xp_earned);
      setPhase('summary');
      onExamCompleted(saved.xp_earned, saved.new_xp_total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save exam results.');
    } finally {
      setLoading(false);
    }
  };

  const totalScore = transcript.reduce((s, item) => s + item.marks_awarded, 0);
  const totalMax = Math.max(
    1,
    transcript.reduce((s, item) => s + item.max_marks, 0),
  );

  if (phase === 'lobby') {
    return (
      <div className="bento-surface rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-2.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D2F7FF] text-[#001F24] text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#006673]" />
            <span>Auto-Synced AI Chapter Exam</span>
          </div>
          <h3 className="font-display text-2xl font-bold text-[#171C1E]">
            Gemini Interactive Exam: {chapter.title}
          </h3>
          <p className="text-sm text-[#3D494B] max-w-2xl leading-relaxed">
            Mixes multiple-choice cards, fill-in-the-blank challenges, and open-ended explanations graded in real time—with smart follow-up hints if you get stuck.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {DIFFICULTIES.map((d) => {
            const active = difficulty === d.level;
            return (
              <button
                key={d.level}
                type="button"
                onClick={() => setDifficulty(d.level)}
                className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                  active
                    ? 'bg-[#D2F7FF]/55 border-[#006673] shadow-sm'
                    : 'bg-[#F0F4F5] border-[#BDC9CB] hover:border-[#006673]'
                }`}
              >
                <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold mb-2 ${d.badgeBg} ${d.badgeText}`}>
                  {d.level}
                </span>
                <p className="text-xs text-[#3D494B]">{d.subtitle}</p>
              </button>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-[#5B190E] bg-[#FFDAD3] border border-[#D5563E]/30 rounded-xl px-4 py-3">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={startExam}
          disabled={loading}
          className="px-6 py-3 rounded-[14px] bg-[#006673] text-white font-semibold text-sm hover:bg-[#005762] transition-colors flex items-center gap-2 disabled:opacity-60 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>{loading ? 'Generating Exam Questions...' : `Launch ${difficulty} Exam`}</span>
        </button>
      </div>
    );
  }

  if (phase === 'summary') {
    const pct = Math.round((totalScore / totalMax) * 100);
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="bento-surface rounded-2xl p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#BDC9CB]">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D2F7FF] text-[#001F24] text-xs font-semibold">
              <Trophy className="w-3.5 h-3.5 text-[#006673]" />
              <span>Exam Saved to Gradebook · {difficulty}</span>
            </div>
            <h3 className="font-display text-2xl font-bold text-[#171C1E]">
              Final Score: <AnimatedCounter value={totalScore} /> / {totalMax} ({pct}%)
            </h3>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-4 py-2 rounded-full bg-[#FFF56C] border border-[#BDC9CB] text-[#353200] font-mono text-sm font-semibold tabular-nums">
              +<AnimatedCounter value={xpAwarded} suffix=" XP" />
            </div>
            <button
              type="button"
              onClick={() => setPhase('lobby')}
              className="px-4 py-2.5 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] cursor-pointer"
            >
              Take Another Exam
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <h4 className="font-display text-sm font-bold text-[#171C1E]">
            Question-by-Question Breakdown
          </h4>
          {transcript.map((item, idx) => (
            <div
              key={item.question_id}
              className="p-4 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] space-y-1.5"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs font-semibold text-[#171C1E]">
                  {idx + 1}. {item.prompt}
                </p>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums shrink-0 px-2 py-0.5 rounded-full ${
                    item.is_correct
                      ? 'bg-[#D2F7FF] text-[#006673]'
                      : 'bg-[#FFDAD3] text-[#5B190E]'
                  }`}
                >
                  {item.marks_awarded}/{item.max_marks}
                </span>
              </div>
              <p className="text-xs text-[#3D494B]">
                Your answer: <span className="font-medium text-[#171C1E]">{item.second_attempt || item.student_answer}</span>
              </p>
              <p className="text-xs text-[#3D494B]">{item.feedback}</p>
            </div>
          ))}
        </div>
      </motion.div>
    );
  }

  return (
    <div className="bento-surface rounded-2xl p-6 sm:p-8 space-y-5">
      {/* Auto-Synced Exam Header Pills (matches Teen Edition reference) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D2F7FF] text-[#001F24] text-xs font-medium">
            <CloudCheck className="w-3.5 h-3.5 text-[#006673]" />
            <span>Auto-Synced · {difficulty}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF56C] text-[#353200] font-mono text-xs font-semibold tabular-nums">
            {totalScore} pts
          </span>
        </div>
        <span className="text-xs font-semibold text-[#3D494B] tabular-nums">
          {currentIdx + 1} / {questions.length} Question
        </span>
      </div>

      <div className="w-full h-2 rounded-full bg-[#EAEFF0] overflow-hidden">
        <div
          className="h-full bg-[#006673] transition-all duration-300"
          style={{ width: `${((currentIdx + (lastGraded ? 1 : 0)) / Math.max(1, questions.length)) * 100}%` }}
        />
      </div>

      {currentQuestion && (
        <div className="p-5 rounded-[20px] bg-[#F6FAFB] border border-[#BDC9CB] space-y-4">
          <div className="space-y-1">
            <p className="text-xs text-[#5B190E] font-semibold">
              {currentQuestion.type === 'mcq'
                ? 'Multiple Choice'
                : currentQuestion.type === 'fill_blank'
                  ? 'Fill in the Blank'
                  : 'Short Written Explanation'}{' '}
              · {currentQuestion.max_marks} marks
            </p>
            <h3 className="font-display text-lg font-bold text-[#171C1E] leading-snug">
              {currentQuestion.prompt}
            </h3>
          </div>

          {pendingHint && !lastGraded && (
            <div className="p-4 rounded-xl bg-[#FFF56C]/80 border border-[#BDC9CB] space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#353200]">
                <HelpCircle className="w-4 h-4" />
                <span>Coach Hint — Give it one more shot!</span>
              </div>
              <p className="text-xs text-[#353200] leading-relaxed">{pendingHint}</p>
            </div>
          )}

          {!lastGraded ? (
            <form onSubmit={submitAnswer} className="space-y-4">
              {currentQuestion.type === 'mcq' && currentQuestion.options ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {currentQuestion.options.map((opt) => {
                    const selected = answerDraft === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswerDraft(opt)}
                        className={`text-left p-3.5 rounded-xl border text-sm transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#D2F7FF] border-[#006673] text-[#001F24] font-semibold'
                            : 'bg-white border-[#BDC9CB] text-[#171C1E] hover:border-[#006673]'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              ) : currentQuestion.type === 'fill_blank' ? (
                <input
                  type="text"
                  required
                  aria-label="Fill in the blank answer"
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  placeholder="Type your concise answer..."
                  className="w-full rounded-[14px] bg-white border border-[#BDC9CB] px-4 py-3 text-sm text-[#171C1E] placeholder:text-[#6D797C] focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
                />
              ) : (
                <textarea
                  rows={4}
                  required
                  aria-label="Short written explanation"
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  placeholder="Explain your reasoning in 1–3 clear sentences..."
                  className="w-full rounded-[14px] bg-white border border-[#BDC9CB] p-4 text-sm text-[#171C1E] placeholder:text-[#6D797C] focus:outline-none focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20"
                />
              )}

              {error && (
                <p role="alert" className="text-xs font-medium text-[#5B190E]">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || !answerDraft.trim()}
                className="px-5 py-2.5 rounded-[14px] bg-[#006673] text-white font-semibold text-xs hover:bg-[#005762] transition-colors flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{loading ? 'Gemini is Grading...' : 'Submit Answer'}</span>
              </button>
            </form>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-4"
            >
              <div
                className={`p-4 rounded-xl border space-y-1.5 ${
                  lastGraded.is_correct
                    ? 'bg-[#D2F7FF]/65 border-[#006673]/40'
                    : 'bg-[#FFDAD3]/75 border-[#D5563E]/40'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span
                    className={`flex items-center gap-1.5 ${
                      lastGraded.is_correct ? 'text-[#006673]' : 'text-[#5B190E]'
                    }`}
                  >
                    {lastGraded.is_correct ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <XCircle className="w-4 h-4" />
                    )}
                    <span>{lastGraded.is_correct ? 'Nice work!' : 'Good effort!'}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[#171C1E]">
                    +{lastGraded.marks_awarded} / {lastGraded.max_marks} marks
                  </span>
                </div>
                <p className="text-xs text-[#171C1E] leading-relaxed">{lastGraded.feedback}</p>
              </div>

              <button
                type="button"
                onClick={handleNextOrFinish}
                disabled={loading}
                className="px-5 py-2.5 rounded-[14px] bg-[#006673] text-white font-semibold text-xs hover:bg-[#005762] transition-colors flex items-center gap-2 cursor-pointer"
              >
                <Award className="w-4 h-4" />
                <span>
                  {currentIdx + 1 < questions.length
                    ? 'Next Question'
                    : loading
                      ? 'Saving Results...'
                      : 'Finish & Claim XP'}
                </span>
              </button>
            </motion.div>
          )}
        </div>
      )}
    </div>
  );
}
