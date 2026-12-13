import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Pause,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthSessionResponse } from '../types/domain';
import { AetherEmblem, AetherFullLogo } from './AetherEmblem';

interface LoginViewProps {
  needsAdminSetup: boolean;
  onAuthenticated: (session: AuthSessionResponse) => void;
}

const FRONT_PAGE_DIORAMA_VIDEO = '/assets/aistudio/aetherlearn_hero_4k.mp4';
const FRONT_PAGE_DIORAMA_POSTER = '/assets/aistudio/aetherlearn_hero_4k_poster.jpg';

const SWIPE_THRESHOLD_PX = 55;

export function LoginView({ needsAdminSetup, onAuthenticated }: LoginViewProps) {
  const [roleTab, setRoleTab] = useState<'student' | 'tutor'>('student');
  const [setupMode, setSetupMode] = useState<'setup' | 'login'>(
    needsAdminSetup ? 'setup' : 'login',
  );
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [motionPaused, setMotionPaused] = useState(false);

  // Swipe-up login drawer state: starts closed so the 3D diorama is 100% clear
  const [loginOpen, setLoginOpen] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const wheelLockRef = useRef<number>(0);

  const openLogin = useCallback(() => {
    setLoginOpen(true);
    setDragOffset(0);
    setIsDragging(false);
  }, []);

  const closeLogin = useCallback(() => {
    setLoginOpen(false);
    setDragOffset(0);
    setIsDragging(false);
  }, []);

  // Keyboard shortcuts: ArrowUp opens login when viewing the 3D scene; Escape returns to 3D scene
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.key === 'Escape' && loginOpen) {
        e.preventDefault();
        closeLogin();
      } else if (e.key === 'ArrowUp' && !loginOpen && !inInput) {
        e.preventDefault();
        openLogin();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loginOpen, openLogin, closeLogin]);

  // Wheel / Trackpad gesture: scroll down reveals login; scroll up dismisses back to 3D scene
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now - wheelLockRef.current < 420) return;

    if (!loginOpen && e.deltaY > 24) {
      wheelLockRef.current = now;
      openLogin();
    } else if (loginOpen && e.deltaY < -36) {
      const sheet = document.getElementById('login-sheet-scroll');
      if (!sheet || sheet.scrollTop <= 0) {
        wheelLockRef.current = now;
        closeLogin();
      }
    }
  };

  // Touch swipe gestures anywhere on the clear 3D hero (swipe up to open)
  const handleHeroTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (loginOpen) return;
    dragStartYRef.current = e.touches[0].clientY;
    setIsDragging(true);
    setDragOffset(0);
  };

  const handleHeroTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (loginOpen || dragStartYRef.current === null) return;
    const dy = dragStartYRef.current - e.touches[0].clientY; // positive when swiping up
    if (dy > 0) {
      setDragOffset(Math.min(dy, 260));
    }
  };

  const handleHeroTouchEnd = () => {
    if (loginOpen || dragStartYRef.current === null) return;
    if (dragOffset >= SWIPE_THRESHOLD_PX) {
      openLogin();
    } else {
      setDragOffset(0);
      setIsDragging(false);
    }
    dragStartYRef.current = null;
  };

  // Pointer drag on the bottom Swipe-Up handle (works with mouse drag + touch)
  const handlePromptPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (loginOpen) return;
    dragStartYRef.current = e.clientY;
    setIsDragging(true);
    setDragOffset(0);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePromptPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (loginOpen || dragStartYRef.current === null) return;
    const dy = dragStartYRef.current - e.clientY;
    if (dy > 0) {
      setDragOffset(Math.min(dy, 260));
    }
  };

  const handlePromptPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) return;
    const moved = dragStartYRef.current - e.clientY;
    dragStartYRef.current = null;
    if (moved >= SWIPE_THRESHOLD_PX || Math.abs(moved) < 10) {
      // Open on either a swipe up OR a clean tap/click
      openLogin();
    } else {
      setDragOffset(0);
      setIsDragging(false);
    }
  };

  // Touch swipe down on the top handle of the open login card to dismiss back to 3D view
  const handleSheetTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!loginOpen) return;
    dragStartYRef.current = e.touches[0].clientY;
    setIsDragging(true);
    setDragOffset(0);
  };

  const handleSheetTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!loginOpen || dragStartYRef.current === null) return;
    const dy = e.touches[0].clientY - dragStartYRef.current; // positive when swiping down
    if (dy > 0) {
      setDragOffset(Math.min(dy, 260));
    }
  };

  const handleSheetTouchEnd = () => {
    if (!loginOpen || dragStartYRef.current === null) return;
    if (dragOffset >= SWIPE_THRESHOLD_PX) {
      closeLogin();
    } else {
      setDragOffset(0);
      setIsDragging(false);
    }
    dragStartYRef.current = null;
  };

  const handleToggleMotion = () => {
    const nextPaused = !motionPaused;
    setMotionPaused(nextPaused);
    const video = videoRef.current;
    if (video) {
      if (nextPaused) {
        video.pause();
      } else {
        void video.play().catch(() => {
          // ignore autoplay promise rejection
        });
      }
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (!username.trim() || !password) {
      setError('Please enter both your classroom ID and password or PIN.');
      return;
    }
    setSubmitting(true);
    setStatusMessage(
      roleTab === 'student'
        ? 'Verifying classroom credentials...'
        : 'Verifying Lead Tutor credentials...',
    );
    try {
      const data = await apiFetch<AuthSessionResponse>('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAuthToken(data.token);
      onAuthenticated(data);
    } catch (err) {
      setStatusMessage(null);
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (!username.trim() || password.length < 6) {
      setError('Choose a tutor username and a password of at least 6 characters.');
      return;
    }
    setSubmitting(true);
    setStatusMessage('Initializing your private Tutor Studio...');
    try {
      const data = await apiFetch<AuthSessionResponse>('/api/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim() || 'Lead Tutor',
          username: username.trim(),
          password,
        }),
      });
      setAuthToken(data.token);
      onAuthenticated(data);
    } catch (err) {
      setStatusMessage(null);
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSetupForm = needsAdminSetup && setupMode === 'setup';

  // Compute live drag transform for tactile swipe physics
  const closedDragLift = !loginOpen && isDragging ? dragOffset : 0;
  const openDragDrop = loginOpen && isDragging ? dragOffset : 0;

  return (
    <div
      id="landing-top"
      onWheel={handleWheel}
      onTouchStart={handleHeroTouchStart}
      onTouchMove={handleHeroTouchMove}
      onTouchEnd={handleHeroTouchEnd}
      className={`relative h-screen w-screen overflow-hidden bg-[#182428] text-[#171C1E] antialiased select-none selection:bg-[#FFF56C] selection:text-[#353200] ${
        motionPaused ? 'diorama-paused' : ''
      }`}
    >
      {/* 1. Unobstructed Full-Viewport 3D Diorama Video Layer */}
      <div className="absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
        <video
          ref={videoRef}
          src={FRONT_PAGE_DIORAMA_VIDEO}
          poster={FRONT_PAGE_DIORAMA_POSTER}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className={`w-full h-full object-cover object-center transition-transform duration-700 ease-out ${
            loginOpen ? 'scale-[1.04]' : 'scale-100'
          }`}
        />
        {/* Only a whisper-soft vignette at the very bottom edge so the 3D scene stays 100% vivid */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#001F24]/50 via-[#001F24]/12 to-transparent"
        />
      </div>

      {/* 2. Ultra-Minimal Floating Corner Header (keeps 95% of 3D visual completely clear) */}
      <header className="relative z-20 w-full pt-4 sm:pt-5 px-4 sm:px-7 pointer-events-none">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          {/* Top-Left: Official Logo Badge + Wordmark */}
          <div className="pointer-events-auto inline-flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full bg-white/88 backdrop-blur-md border border-white/80 shadow-[0_10px_28px_-8px_rgba(0,31,36,0.22)]">
            <AetherEmblem size={34} />
            <span className="font-display text-[17px] font-bold leading-none tracking-tight text-[#1E1B4B]">
              Aether<span className="text-[#008C85]">Learn</span>
            </span>
          </div>

          {/* Top-Right: Compact Play/Pause Toggle + Quiet Sign In / 3D View Toggle */}
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleMotion}
              aria-pressed={motionPaused}
              aria-label={motionPaused ? 'Play 3D diorama video' : 'Pause 3D diorama video'}
              title={motionPaused ? 'Play 3D diorama' : 'Pause 3D diorama'}
              className="w-10 h-10 rounded-full bg-white/86 backdrop-blur-md border border-white/80 text-[#006673] shadow-[0_8px_22px_-6px_rgba(0,31,36,0.22)] hover:bg-white inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673]"
            >
              {motionPaused ? (
                <Play className="w-4 h-4 fill-current translate-x-[1px]" aria-hidden="true" />
              ) : (
                <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={loginOpen ? closeLogin : openLogin}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/88 backdrop-blur-md border border-white/80 text-[#001F24] text-[13px] font-semibold shadow-[0_8px_22px_-6px_rgba(0,31,36,0.22)] hover:bg-white transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673]"
            >
              {loginOpen ? (
                <>
                  <ChevronDown className="w-4 h-4 text-[#006673]" aria-hidden="true" />
                  <span>3D View</span>
                </>
              ) : (
                <span>Sign In</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* 3. Bottom-Center Animated "Swipe Up" Prompt (visible when viewing the clear 3D visual) */}
      <div
        className={`absolute inset-x-0 bottom-6 sm:bottom-8 z-20 flex flex-col items-center justify-end px-4 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          loginOpen
            ? 'opacity-0 translate-y-8 pointer-events-none'
            : 'opacity-100 translate-y-0 pointer-events-auto'
        }`}
        style={
          !loginOpen && closedDragLift > 0
            ? {
                transform: `translateY(-${closedDragLift * 0.45}px)`,
                opacity: Math.max(0.15, 1 - closedDragLift / 160),
                transition: 'none',
              }
            : undefined
        }
      >
        <button
          type="button"
          onPointerDown={handlePromptPointerDown}
          onPointerMove={handlePromptPointerMove}
          onPointerUp={handlePromptPointerUp}
          onClick={openLogin}
          aria-label="Swipe up to open classroom sign in"
          className="group flex flex-col items-center gap-2 focus-visible:outline-none cursor-grab active:cursor-grabbing touch-none"
        >
          {/* Three staggered rising chevrons */}
          <span
            className="flex flex-col items-center -space-y-2.5 text-white drop-shadow-[0_2px_6px_rgba(0,20,26,0.55)]"
            aria-hidden="true"
          >
            <ChevronUp className="w-5 h-5 stroke-[2.5] swipe-chevron-1" />
            <ChevronUp className="w-5 h-5 stroke-[2.5] swipe-chevron-2" />
            <ChevronUp className="w-5 h-5 stroke-[2.5] swipe-chevron-3" />
          </span>

          {/* Tactile Frosted Swipe-Up Capsule */}
          <span className="swipe-capsule-float inline-flex flex-col items-center gap-1.5 px-6 py-2.5 rounded-full bg-white/92 backdrop-blur-md border border-white/85 shadow-[0_14px_36px_-8px_rgba(0,31,36,0.42)] group-hover:bg-white group-hover:scale-[1.03] group-focus-visible:ring-2 group-focus-visible:ring-[#006673] transition-all">
            <span className="w-9 h-1 rounded-full bg-[#BDC9CB]" aria-hidden="true" />
            <span className="font-display text-[14px] font-bold tracking-tight text-[#001F24] flex items-center gap-2">
              <span>Swipe Up to Sign In</span>
            </span>
          </span>

          <span className="text-[11px] font-medium tracking-wide text-white/90 drop-shadow-[0_1px_4px_rgba(0,20,26,0.7)]">
            Swipe up, scroll, or tap
          </span>
        </button>
      </div>

      {/* 4. Swiped-Up Login Overlay Backdrop (softly blurs 3D scene while keeping it alive) */}
      <div
        onClick={closeLogin}
        aria-hidden={!loginOpen}
        className={`fixed inset-0 z-30 bg-[#001F24]/28 backdrop-blur-md transition-opacity duration-500 ${
          loginOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* 5. Swiped-Up Classroom Login Sheet */}
      <main
        id="login-sheet-scroll"
        aria-label="Classroom sign in"
        aria-hidden={!loginOpen}
        className={`fixed inset-0 z-40 overflow-y-auto flex items-end sm:items-center justify-center p-3 sm:p-6 pointer-events-none transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          loginOpen
            ? 'opacity-100 translate-y-0 scale-100'
            : 'opacity-0 translate-y-[88vh] scale-[0.97]'
        }`}
        style={
          isDragging
            ? {
                transition: 'none',
                ...(loginOpen
                  ? {
                      transform: `translateY(${openDragDrop}px)`,
                      opacity: Math.max(0.35, 1 - openDragDrop / 320),
                    }
                  : closedDragLift > 0
                    ? {
                        transform: `translateY(calc(88vh - ${closedDragLift * 1.4}px))`,
                        opacity: Math.min(0.85, closedDragLift / 160),
                      }
                    : {}),
              }
            : undefined
        }
      >
        <section
          className={`w-full max-w-[440px] select-text ${
            loginOpen ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {/* Swipe-Down Handle & Return Pill */}
          <div
            onTouchStart={handleSheetTouchStart}
            onTouchMove={handleSheetTouchMove}
            onTouchEnd={handleSheetTouchEnd}
            className="flex justify-center mb-2.5"
          >
            <button
              type="button"
              onClick={closeLogin}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/88 backdrop-blur-md border border-white/80 text-[12px] font-semibold text-[#171C1E] shadow-sm hover:bg-white transition-colors cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5 text-[#006673]" aria-hidden="true" />
              <span>Swipe down to view 3D scene</span>
            </button>
          </div>

          <article className="w-full bg-white border border-[#BDC9CB] rounded-3xl overflow-hidden shadow-[0_28px_70px_-14px_rgba(0,31,36,0.38)]">
            {/* Colorful Educentric Top Accent Bar */}
            <div
              className="h-2 w-full bg-gradient-to-r from-[#006673] via-[#D5563E] to-[#FFF56C]"
              aria-hidden="true"
            />

            <div className="px-6 pt-5 pb-6 sm:px-8 sm:pt-6 sm:pb-7 flex flex-col gap-5">
              {/* Official Full AetherLearn Logo */}
              <div className="flex flex-col items-center">
                <AetherFullLogo className="w-56 h-28 sm:w-60 sm:h-30" />
              </div>

              {/* Segmented Role / Setup Toggle Tab */}
              {needsAdminSetup ? (
                <div
                  role="tablist"
                  aria-label="Studio initialization mode"
                  className="grid grid-cols-2 p-1 rounded-[14px] bg-[#EAEFF0] border border-[#BDC9CB]"
                >
                  <button
                    role="tab"
                    type="button"
                    aria-selected={setupMode === 'setup'}
                    onClick={() => {
                      setSetupMode('setup');
                      setError(null);
                      setStatusMessage(null);
                    }}
                    className={`py-2 px-3 rounded-[10px] text-[13px] font-semibold transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] ${
                      setupMode === 'setup'
                        ? 'bg-[#006673] text-white shadow-sm'
                        : 'text-[#3D494B] hover:text-[#171C1E]'
                    }`}
                  >
                    First-Run Setup
                  </button>
                  <button
                    role="tab"
                    type="button"
                    aria-selected={setupMode === 'login'}
                    onClick={() => {
                      setSetupMode('login');
                      setError(null);
                      setStatusMessage(null);
                    }}
                    className={`py-2 px-3 rounded-[10px] text-[13px] font-semibold transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] ${
                      setupMode === 'login'
                        ? 'bg-[#006673] text-white shadow-sm'
                        : 'text-[#3D494B] hover:text-[#171C1E]'
                    }`}
                  >
                    Sign In
                  </button>
                </div>
              ) : (
                <div
                  role="tablist"
                  aria-label="Classroom role"
                  className="grid grid-cols-2 p-1 rounded-[14px] bg-[#EAEFF0] border border-[#BDC9CB]"
                >
                  <button
                    role="tab"
                    type="button"
                    aria-selected={roleTab === 'student'}
                    onClick={() => {
                      setRoleTab('student');
                      setError(null);
                      setStatusMessage(null);
                    }}
                    className={`py-2 px-3 rounded-[10px] text-[14px] font-semibold transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] ${
                      roleTab === 'student'
                        ? 'bg-[#006673] text-white shadow-sm'
                        : 'text-[#3D494B] hover:text-[#171C1E]'
                    }`}
                  >
                    Student Login
                  </button>
                  <button
                    role="tab"
                    type="button"
                    aria-selected={roleTab === 'tutor'}
                    onClick={() => {
                      setRoleTab('tutor');
                      setError(null);
                      setStatusMessage(null);
                    }}
                    className={`py-2 px-3 rounded-[10px] text-[14px] font-semibold transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] ${
                      roleTab === 'tutor'
                        ? 'bg-[#006673] text-white shadow-sm'
                        : 'text-[#3D494B] hover:text-[#171C1E]'
                    }`}
                  >
                    Lead Tutor
                  </button>
                </div>
              )}

              {isSetupForm ? (
                <>
                  <header className="flex flex-col gap-1 text-center">
                    <div className="inline-flex items-center justify-center gap-1.5 text-[#006673] text-[12px] font-semibold">
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>One-Time Studio Initialization</span>
                    </div>
                    <h1 className="font-display text-[24px] leading-[30px] font-bold tracking-[-0.25px] text-[#171C1E] text-balance">
                      Claim Lead Tutor account
                    </h1>
                  </header>

                  <form onSubmit={handleAdminSetup} className="flex flex-col gap-3.5" noValidate>
                    <label className="flex flex-col gap-1.5 w-full">
                      <span className="text-[13px] font-medium text-[#171C1E]">
                        Tutor Display Name
                      </span>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Dr. Vance"
                        className="w-full px-3.5 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] placeholder:text-[#3D494B]/60 text-[14px] focus:bg-white focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20 focus:outline-none transition-colors duration-150"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 w-full">
                      <span className="text-[13px] font-medium text-[#171C1E]">
                        Tutor Username
                      </span>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Choose admin username"
                        className="w-full px-3.5 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] placeholder:text-[#3D494B]/60 text-[14px] focus:bg-white focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20 focus:outline-none transition-colors duration-150"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 w-full">
                      <span className="text-[13px] font-medium text-[#171C1E]">
                        Tutor Password
                      </span>
                      <div className="relative flex items-center">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full pl-3.5 pr-11 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] placeholder:text-[#3D494B]/60 text-[14px] focus:bg-white focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20 focus:outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                          className="absolute right-1.5 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-[#3D494B] hover:text-[#171C1E] hover:bg-[#EAEFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] transition-colors cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </label>

                    {error && (
                      <div
                        role="alert"
                        className="px-3.5 py-2.5 rounded-[14px] bg-[#FFDAD3] text-[#5B190E] text-[13px] leading-[18px] font-medium"
                      >
                        {error}
                      </div>
                    )}

                    {statusMessage && !error && (
                      <div
                        role="status"
                        className="px-3.5 py-2.5 rounded-[14px] bg-[#D2F7FF] text-[#001F24] flex items-center gap-2 text-[13px] leading-[18px]"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#006673] shrink-0" aria-hidden="true" />
                        <span>{statusMessage}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-[14px] bg-[#006673] text-white font-semibold text-[14px] hover:bg-[#005762] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] focus-visible:ring-offset-2 transition-all duration-150 disabled:opacity-60 cursor-pointer"
                    >
                      <span>{submitting ? 'Initializing Studio...' : 'Create Tutor Account'}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <header className="flex flex-col gap-1 text-center">
                    <h1 className="font-display text-[24px] leading-[30px] font-bold tracking-[-0.25px] text-[#171C1E] text-balance">
                      Sign in to your classroom
                    </h1>
                    <p className="text-[13px] leading-[18px] text-[#3D494B] text-pretty">
                      {roleTab === 'student'
                        ? 'Enter your tutor-assigned ID or username to access notes and exams'
                        : 'Sign in to manage study readers, exams, and student attendance'}
                    </p>
                  </header>

                  <form onSubmit={handleLogin} className="flex flex-col gap-4" noValidate>
                    <label className="flex flex-col gap-1.5 w-full">
                      <span className="text-[13px] font-medium text-[#171C1E]">
                        {roleTab === 'student'
                          ? 'Student ID / Username'
                          : 'Tutor ID / Username'}
                      </span>
                      <input
                        id="classroom-id-input"
                        type="text"
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={
                          roleTab === 'student'
                            ? 'e.g. aether-204 or m.chen'
                            : 'e.g. tutor or dr.vance'
                        }
                        className="w-full px-3.5 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] placeholder:text-[#3D494B]/60 text-[14px] focus:bg-white focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20 focus:outline-none transition-colors duration-150"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5 w-full">
                      <span className="text-[13px] font-medium text-[#171C1E]">
                        Password or PIN
                      </span>
                      <div className="relative flex items-center">
                        <input
                          id="classroom-password-input"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password or 6-digit PIN"
                          className="w-full pl-3.5 pr-11 py-2.5 rounded-[14px] bg-[#F0F4F5] border border-[#BDC9CB] text-[#171C1E] placeholder:text-[#3D494B]/60 text-[14px] focus:bg-white focus:border-[#006673] focus:ring-2 focus:ring-[#006673]/20 focus:outline-none transition-colors duration-150"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                          className="absolute right-1.5 inline-flex items-center justify-center w-8 h-8 rounded-[8px] text-[#3D494B] hover:text-[#171C1E] hover:bg-[#EAEFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] transition-colors cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </label>

                    {error && (
                      <div
                        role="alert"
                        className="px-3.5 py-2.5 rounded-[14px] bg-[#FFDAD3] text-[#5B190E] text-[13px] leading-[18px] font-medium"
                      >
                        {error}
                      </div>
                    )}

                    {statusMessage && !error && (
                      <div
                        role="status"
                        className="px-3.5 py-2.5 rounded-[14px] bg-[#D2F7FF] text-[#001F24] flex items-center gap-2 text-[13px] leading-[18px]"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#006673] shrink-0" aria-hidden="true" />
                        <span>{statusMessage}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-[14px] bg-[#006673] text-white font-semibold text-[14px] hover:bg-[#005762] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006673] focus-visible:ring-offset-2 transition-all duration-150 disabled:opacity-60 cursor-pointer"
                    >
                      <span>
                        {submitting
                          ? 'Signing In...'
                          : roleTab === 'student'
                            ? 'Enter Classroom →'
                            : 'Open Tutor Studio →'}
                      </span>
                    </button>
                  </form>
                </>
              )}

              {/* Subtle Footer Note */}
              <footer className="pt-3 border-t border-[#EAEFF0] text-center">
                <p className="text-[12px] leading-[18px] text-[#3D494B]">
                  Invite-only private classroom · Contact your tutor for credentials.
                </p>
              </footer>
            </div>
          </article>
        </section>
      </main>
    </div>
  );
}
