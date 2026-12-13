import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Maximize2, Minimize2, Sparkles } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Chapter } from '../../types/domain';
import {
  injectHtmlBridge,
  parseBridgeScoreMessage,
  type NormalizedBridgeScore,
} from '../../utils/htmlBridge';

interface HtmlExamRunnerProps {
  chapter: Chapter;
  onScoreSynced: (newXpTotal: number) => void;
}

export function HtmlExamRunner({ chapter, onScoreSynced }: HtmlExamRunnerProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const attemptKeyRef = useRef<string>(`html-${chapter.id}-${Date.now()}`);
  const lastSyncedSigRef = useRef<string>('');

  const [latestScore, setLatestScore] = useState<NormalizedBridgeScore | null>(null);
  const [syncState, setSyncState] = useState<'listening' | 'syncing' | 'synced' | 'error'>(
    'listening',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    attemptKeyRef.current = `html-${chapter.id}-${Date.now()}`;
    lastSyncedSigRef.current = '';
    setLatestScore(null);
    setSyncState('listening');
    setLastSyncedAt(null);
  }, [chapter.id, chapter.exam_html]);

  const bridgedSrcDoc = useMemo(
    () =>
      injectHtmlBridge(chapter.exam_html || '', {
        mode: 'exam',
        maxMarks: chapter.exam_max_marks || 0,
      }),
    [chapter.exam_html, chapter.exam_max_marks],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Strictly verify the message came from our own sandboxed exam iframe
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const parsed = parseBridgeScoreMessage(event.data);
      if (!parsed) return;

      setLatestScore(parsed);
      const sig = `${parsed.score}:${parsed.total_marks}:${parsed.accuracy_pct}:${parsed.attempted_count}:${parsed.points}`;
      if (sig === lastSyncedSigRef.current) return;
      lastSyncedSigRef.current = sig;

      setSyncState('syncing');
      void apiFetch<{ new_xp_total: number }>(
        `/api/student/chapters/${chapter.id}/html-exam-sync`,
        {
          method: 'POST',
          body: JSON.stringify({
            attempt_key: attemptKeyRef.current,
            score: parsed.score,
            total_marks: parsed.total_marks,
            accuracy_pct: parsed.accuracy_pct,
            attempted_count: parsed.attempted_count,
            exam_title: chapter.exam_html_title || parsed.title || chapter.title,
          }),
        },
      )
        .then((res) => {
          setSyncState('synced');
          setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          onScoreSynced(res.new_xp_total);
        })
        .catch(() => {
          setSyncState('error');
        });
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [chapter.id, chapter.exam_html_title, chapter.title, onScoreSynced]);

  const examTitle = chapter.exam_html_title || `${chapter.title} — Interactive Exam`;

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-50 bg-[#F6FAFB] flex flex-col p-3 sm:p-5 gap-3'
          : 'bento-surface rounded-2xl overflow-hidden flex flex-col'
      }
    >
      {/* Live Auto-Sync Header Bar */}
      <div className="px-4 sm:px-5 py-3 border-b border-[#BDC9CB] bg-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] bg-[#D2F7FF] text-[#006673] shrink-0">
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold text-[#171C1E] truncate">{examTitle}</h2>
            <p className="text-[11px] text-[#3D494B]">
              {syncState === 'synced' && latestScore
                ? `Auto-synced to your dashboard at ${lastSyncedAt}`
                : syncState === 'syncing'
                  ? 'Saving latest marks to your dashboard...'
                  : syncState === 'error'
                    ? 'Could not sync marks right now — keep working and it will retry.'
                    : 'Answer questions below — your marks sync automatically to your dashboard.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {latestScore && (
            <div
              data-testid="html-exam-synced-badge"
              className="px-3 py-1.5 rounded-full bg-[#D2F7FF] border border-[#006673]/30 flex items-center gap-2 text-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-[#006673] shrink-0" />
              <span className="font-mono font-semibold text-[#001F24] tabular-nums">
                {latestScore.score}/{latestScore.total_marks} ({latestScore.accuracy_pct}%)
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-[#F0F4F5] border border-[#BDC9CB] text-xs font-semibold text-[#171C1E] hover:border-[#006673] hover:text-[#006673] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {expanded ? (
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
      </div>

      {/* Sandboxed Interactive HTML Exam Iframe */}
      <iframe
        ref={iframeRef}
        data-testid="html-exam-iframe"
        title={examTitle}
        sandbox="allow-scripts"
        srcDoc={bridgedSrcDoc}
        className={`w-full border-0 bg-white ${expanded ? 'flex-1 rounded-xl border border-[#BDC9CB]' : 'h-[680px]'}`}
      />
    </div>
  );
}
