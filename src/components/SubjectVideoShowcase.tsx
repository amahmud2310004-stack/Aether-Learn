import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, Volume2, VolumeX } from 'lucide-react';
import type { Subject } from '../types/domain';
import {
  SUBJECT_VIDEOS,
  formatTeachingDaysList,
  resolveSubjectVideo,
} from '../utils/subjectVideos';

interface SubjectVideoShowcaseProps {
  subjects: Subject[];
  onSelectSubject?: (subject: Subject) => void;
  actionLabel?: string;
  emptyMessage?: string;
  className?: string;
}

export function SubjectVideoShowcase({
  subjects,
  onSelectSubject,
  actionLabel = 'Open Subject',
  emptyMessage,
  className = 'w-full h-[320px] lg:h-full min-h-[340px]',
}: SubjectVideoShowcaseProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (activeIndex >= subjects.length) {
      setActiveIndex(0);
    }
  }, [subjects.length, activeIndex]);

  const activeSubject = subjects[activeIndex] ?? null;
  const activeVideo = activeSubject
    ? resolveSubjectVideo(activeSubject.video_theme, activeSubject.icon_theme)
    : SUBJECT_VIDEOS[previewIdx % SUBJECT_VIDEOS.length];

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = muted;
    el.play().catch(() => {
      // Autoplay fallback handled by muted attribute
    });
  }, [activeVideo.videoUrl, muted]);

  return (
    <div
      data-testid="subject-video-showcase"
      className={`relative rounded-2xl overflow-hidden border border-[#BDC9CB] bg-[#0B161A] shadow-[0_12px_30px_-14px_rgba(0,31,36,0.28)] ${className}`}
    >
      <video
        ref={videoRef}
        key={activeVideo.videoUrl}
        src={activeVideo.videoUrl}
        autoPlay
        loop
        muted={muted}
        playsInline
        preload="metadata"
        className="absolute inset-0 w-full h-full object-cover"
      />

      {/* Measured contrast scrim so white typography stays legible across every frame */}
      <div
        className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/35 pointer-events-none"
        aria-hidden="true"
      />

      {/* Top Controls: Subject Switcher & Audio Toggle */}
      <div className="relative z-10 flex items-center justify-between gap-3 p-4">
        {subjects.length > 0 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-[82%] pb-0.5">
            {subjects.map((subj, idx) => {
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isCurrent
                      ? 'bg-white text-[#001F24] shadow-sm'
                      : 'bg-black/45 text-white/90 hover:bg-black/65 backdrop-blur-xs'
                  }`}
                >
                  {subj.title}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-[82%]">
            {SUBJECT_VIDEOS.map((preset, idx) => (
              <button
                key={preset.key}
                type="button"
                onClick={() => setPreviewIdx(idx)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  idx === previewIdx
                    ? 'bg-white text-[#001F24] shadow-sm'
                    : 'bg-black/45 text-white/90 hover:bg-black/65 backdrop-blur-xs'
                }`}
              >
                {preset.shortLabel}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? 'Unmute subject video' : 'Mute subject video'}
          className="p-2 rounded-xl bg-black/50 text-white hover:bg-black/75 backdrop-blur-xs transition-colors shrink-0 cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Bottom Subject Info & Action */}
      <div className="absolute inset-x-0 bottom-0 z-10 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        {activeSubject ? (
          <>
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-medium text-[#D2F7FF]">
                {activeVideo.label} · {activeSubject.chapter_count ?? 0}{' '}
                {(activeSubject.chapter_count ?? 0) === 1 ? 'chapter' : 'chapters'}
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                {activeSubject.title}
              </h2>
              <p className="text-xs text-white/85 flex items-center gap-1.5 flex-wrap">
                <CalendarDays className="w-3.5 h-3.5 text-[#FFF56C] shrink-0" />
                <span>
                  {activeSubject.teaching_days && activeSubject.teaching_days.length > 0
                    ? `${formatTeachingDaysList(activeSubject.teaching_days)}${
                        activeSubject.teaching_time ? ` · ${activeSubject.teaching_time}` : ''
                      }`
                    : activeSubject.description || 'Open to view syllabus, schedule, and chapters'}
                </span>
              </p>
            </div>

            {onSelectSubject && (
              <button
                type="button"
                onClick={() => onSelectSubject(activeSubject)}
                className="px-4 py-2.5 rounded-xl bg-[#006673] hover:bg-[#007c8c] text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{actionLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        ) : (
          <div className="space-y-1 max-w-lg">
            <p className="text-xs font-semibold text-[#FFF56C]">
              Subject Video Preview · {activeVideo.label}
            </p>
            <p className="text-sm font-medium text-white leading-snug">
              {emptyMessage ||
                'Subjects assigned by your tutor will appear here with their intro video, syllabus, and class days.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
