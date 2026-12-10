import { useEffect, useRef, useState } from 'react';
import { apiFetch, getAuthToken } from '../lib/api';
import { IDLE_TIMEOUT_MS, shouldCountActiveSecond } from '../utils/analytics';

interface StudyTrackerOptions {
  enabled: boolean;
  sessionId: number | null;
  activeSubjectId: number | null;
  onSynced?: (totalStudySeconds: number) => void;
}

/**
 * Smart Heartbeat & Idle-Safe Study Timer:
 * - Counts active seconds only when tab is visible and user interacted within 3 minutes.
 * - Sends POST /api/track/heartbeat every 60 seconds with { session_id, delta_seconds, subject_id }.
 * - Uses navigator.sendBeacon on visibilitychange (hidden) & pagehide so partial minutes persist.
 */
export function useStudyTracker({
  enabled,
  sessionId,
  activeSubjectId,
  onSynced,
}: StudyTrackerOptions) {
  const [liveSessionSeconds, setLiveSessionSeconds] = useState(0);
  const [isPausedIdle, setIsPausedIdle] = useState(false);

  const pendingDeltaRef = useRef(0);
  const lastInteractionRef = useRef(Date.now());
  const sessionIdRef = useRef(sessionId);
  const subjectIdRef = useRef(activeSubjectId);
  const onSyncedRef = useRef(onSynced);

  sessionIdRef.current = sessionId;
  subjectIdRef.current = activeSubjectId;
  onSyncedRef.current = onSynced;

  useEffect(() => {
    if (!enabled || !sessionId) return;

    lastInteractionRef.current = Date.now();
    pendingDeltaRef.current = 0;

    const markActive = () => {
      lastInteractionRef.current = Date.now();
      setIsPausedIdle(false);
    };

    const flushWithFetch = async () => {
      const delta = pendingDeltaRef.current;
      if (delta <= 0 || !sessionIdRef.current) return;
      pendingDeltaRef.current = 0;
      try {
        const res = await apiFetch<{ total_study_seconds?: number }>('/api/track/heartbeat', {
          method: 'POST',
          body: JSON.stringify({
            session_id: sessionIdRef.current,
            delta_seconds: delta,
            subject_id: subjectIdRef.current,
          }),
        });
        if (typeof res.total_study_seconds === 'number') {
          onSyncedRef.current?.(res.total_study_seconds);
        }
      } catch {
        // Restore unsent delta so next heartbeat captures it
        pendingDeltaRef.current += delta;
      }
    };

    const flushWithBeacon = () => {
      const delta = pendingDeltaRef.current;
      if (delta <= 0 || !sessionIdRef.current) return;
      pendingDeltaRef.current = 0;
      const payload = JSON.stringify({
        session_id: sessionIdRef.current,
        delta_seconds: delta,
        subject_id: subjectIdRef.current,
        token: getAuthToken(),
      });
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
          navigator.sendBeacon('/api/track/heartbeat', blob);
        }
      } catch {
        // fallback ignored during unload
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushWithBeacon();
      } else {
        markActive();
      }
    };

    const interactionEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
    ];
    interactionEvents.forEach((evt) =>
      window.addEventListener(evt, markActive, { passive: true }),
    );
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushWithBeacon);

    // 1-second active tick
    const tickTimer = window.setInterval(() => {
      const vis = document.visibilityState === 'visible' ? 'visible' : 'hidden';
      const active = shouldCountActiveSecond(
        vis,
        lastInteractionRef.current,
        Date.now(),
        IDLE_TIMEOUT_MS,
      );
      setIsPausedIdle(!active && vis === 'visible');
      if (active) {
        pendingDeltaRef.current += 1;
        setLiveSessionSeconds((prev) => prev + 1);
      }
    }, 1000);

    // 60-second heartbeat sync
    const heartbeatTimer = window.setInterval(() => {
      void flushWithFetch();
    }, 60_000);

    return () => {
      flushWithBeacon();
      window.clearInterval(tickTimer);
      window.clearInterval(heartbeatTimer);
      interactionEvents.forEach((evt) => window.removeEventListener(evt, markActive));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushWithBeacon);
    };
  }, [enabled, sessionId]);

  return { liveSessionSeconds, isPausedIdle };
}
