import React, { useEffect, useRef, useState } from 'react';
import { Check, Film, Play } from 'lucide-react';
import type { SubjectVideoKey, WeekdayKey } from '../../types/domain';
import { SUBJECT_VIDEOS, WEEKDAYS, type SubjectVideoPreset } from '../../utils/subjectVideos';

interface VideoOptionCardProps {
  preset: SubjectVideoPreset;
  selected: boolean;
  id: string;
  onSelect: () => void;
}

function VideoOptionCard({ preset, selected, id, onSelect }: VideoOptionCardProps) {
  const [hovered, setHovered] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shouldPlay = selected || hovered;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (shouldPlay) {
      el.play().catch(() => {
        // Ignore autoplay promise rejections
      });
    } else {
      el.pause();
    }
  }, [shouldPlay]);

  return (
    <button
      id={id}
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`group text-left rounded-xl overflow-hidden border-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] ${
        selected
          ? 'border-[#006673] bg-white shadow-[0_8px_20px_-10px_rgba(0,102,115,0.45)]'
          : 'border-[#BDC9CB] bg-white hover:border-[#006673]/60'
      }`}
    >
      <div className="relative aspect-video bg-[#0B161A] overflow-hidden">
        <video
          ref={videoRef}
          src={`${preset.videoUrl}#t=0.8`}
          loop
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
        />
        {selected ? (
          <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[#006673] text-white flex items-center justify-center shadow-sm">
            <Check className="w-3.5 h-3.5" />
          </span>
        ) : (
          <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/55 text-white/90 flex items-center justify-center">
            <Play className="w-3 h-3 ml-0.5" />
          </span>
        )}
      </div>
      <div className="p-2.5 space-y-0.5">
        <p
          className={`text-xs font-bold truncate ${
            selected ? 'text-[#006673]' : 'text-[#171C1E]'
          }`}
        >
          {preset.label}
        </p>
        <p className="text-[11px] text-[#3D494B] line-clamp-1">{preset.subtitle}</p>
      </div>
    </button>
  );
}

interface SubjectVideoPickerProps {
  value: SubjectVideoKey;
  onChange: (next: SubjectVideoKey) => void;
  idPrefix?: string;
}

export function SubjectVideoPicker({
  value,
  onChange,
  idPrefix = 'subject-video',
}: SubjectVideoPickerProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#171C1E] flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-[#006673]" />
          <span>Subject Intro Video (Tutor-only)</span>
        </span>
        <span className="text-[11px] text-[#3D494B]">
          Students see this video first when opening the subject
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Choose subject intro video"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {SUBJECT_VIDEOS.map((preset) => (
          <VideoOptionCard
            key={preset.key}
            id={`${idPrefix}-${preset.key}`}
            preset={preset}
            selected={value === preset.key}
            onSelect={() => onChange(preset.key)}
          />
        ))}
      </div>
    </div>
  );
}

interface TeachingDaysPickerProps {
  selectedDays: WeekdayKey[];
  onChange: (nextDays: WeekdayKey[]) => void;
}

export function TeachingDaysPicker({
  selectedDays,
  onChange,
}: TeachingDaysPickerProps) {
  const toggleDay = (dayKey: WeekdayKey) => {
    const exists = selectedDays.includes(dayKey);
    const updated = exists
      ? selectedDays.filter((d) => d !== dayKey)
      : [...selectedDays, dayKey];
    const order = WEEKDAYS.map((w) => w.key);
    onChange(order.filter((k) => updated.includes(k)));
  };

  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Select tutor teaching days">
      {WEEKDAYS.map((day) => {
        const active = selectedDays.includes(day.key);
        return (
          <button
            key={day.key}
            type="button"
            aria-pressed={active}
            onClick={() => toggleDay(day.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-[#006673] border-[#006673] text-white shadow-xs'
                : 'bg-white border-[#BDC9CB] text-[#3D494B] hover:border-[#006673] hover:text-[#171C1E]'
            }`}
          >
            {day.key}
          </button>
        );
      })}
    </div>
  );
}
