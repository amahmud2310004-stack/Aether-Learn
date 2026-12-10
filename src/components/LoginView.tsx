import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthSessionResponse, Subject } from '../types/domain';
import { TotemScene3D } from './TotemScene3D';

interface LoginViewProps {
  needsAdminSetup: boolean;
  onAuthenticated: (session: AuthSessionResponse) => void;
}

const AMBIENT_TOTEMS: Subject[] = [
  {
    id: 1,
    title: 'Interactive Labs',
    icon_theme: 'physics',
    color_accent: '#00F5D4',
    description: 'HTML5 simulations',
  },
  {
    id: 2,
    title: 'Blog Study Notes',
    icon_theme: 'math',
    color_accent: '#9D4EDD',
    description: 'PDF & DOCX reader',
  },
  {
    id: 3,
    title: 'Auto-Graded Exams',
    icon_theme: 'biology',
    color_accent: '#10B981',
    description: 'Live mark sync',
  },
  {
    id: 4,
    title: 'Study Analytics',
    icon_theme: 'cs',
    color_accent: '#FFBE0B',
    description: 'Focus & progress',
  },
];

export function LoginView({ needsAdminSetup, onAuthenticated }: LoginViewProps) {
  const [mode, setMode] = useState<'login' | 'setup'>(needsAdminSetup ? 'setup' : 'login');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Enter both your username and password.');
      return;
    }
    setSubmitting(true);
    try {
      const data = await apiFetch<AuthSessionResponse>('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAuthToken(data.token);
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || password.length < 6) {
      setError('Choose a tutor username and a password of at least 6 characters.');
      return;
    }
    setSubmitting(true);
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
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="w-full max-w-[1360px] mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-slate-800/70">
        <span className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0">
          AetherLearn
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-400">
          <span className="whitespace-nowrap shrink-0">Private Tutoring Studio</span>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <span className="whitespace-nowrap shrink-0">Interactive Labs & Exams</span>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <span className="whitespace-nowrap shrink-0">Blog Study Reader</span>
        </nav>
        <div className="flex items-center gap-2 shrink-0 text-xs text-slate-400">
          <Lock className="w-3.5 h-3.5 text-[#00F5D4]" />
          <span className="whitespace-nowrap">Invite-Only Access</span>
        </div>
      </header>

      {/* Main 2-column balanced spatial grid */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Hero copy + 3D Interactive Totem Showcase */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="lg:col-span-7 flex flex-col justify-between gap-6"
        >
          <div className="space-y-3">
            <p className="text-xs font-medium text-[#00F5D4] tracking-wide">
              Private Learning Portal · Grades 5–12
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-white leading-[1.12] max-w-2xl">
              Master every chapter with live simulations and real-time coaching.
            </h1>
            <p className="text-sm sm:text-base text-slate-400 max-w-xl leading-relaxed">
              Sign in with the student ID or tutor account issued for your class. Public registration is disabled to keep your studio completely private.
            </p>
          </div>

          <TotemScene3D
            subjects={AMBIENT_TOTEMS}
            className="w-full h-[290px] sm:h-[340px] lg:flex-1 lg:min-h-[340px]"
          />

          <div className="grid grid-cols-3 gap-4 pt-1">
            <div className="bento-surface rounded-xl p-4">
              <p className="font-mono text-lg font-semibold text-[#00F5D4] tabular-nums">Blog Notes</p>
              <p className="text-xs text-slate-400 mt-1">PDF & DOCX rendered cleanly</p>
            </div>
            <div className="bento-surface rounded-xl p-4">
              <p className="font-mono text-lg font-semibold text-[#9D4EDD] tabular-nums">HTML Labs</p>
              <p className="text-xs text-slate-400 mt-1">Upload or AI-generate labs</p>
            </div>
            <div className="bento-surface rounded-xl p-4">
              <p className="font-mono text-lg font-semibold text-[#FFBE0B] tabular-nums">Auto Marks</p>
              <p className="text-xs text-slate-400 mt-1">Instant dashboard sync</p>
            </div>
          </div>
        </motion.section>

        {/* Right: Clean Auth Card (Tutor First-Run Claim OR Standard Sign In) */}
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.05 }}
          className="lg:col-span-5 flex flex-col justify-center"
        >
          <div className="bento-surface rounded-2xl p-6 sm:p-8 flex flex-col gap-6">
            {needsAdminSetup && (
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#090D16] border border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setMode('setup');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'setup'
                      ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  First-Run Tutor Setup
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#00F5D4] text-[#090D16] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
              </div>
            )}

            {mode === 'setup' && needsAdminSetup ? (
              <form onSubmit={handleAdminSetup} className="space-y-4">
                <div>
                  <div className="flex items-center gap-2 text-[#00F5D4] text-xs font-medium mb-1">
                    <ShieldCheck className="w-4 h-4" />
                    <span>One-Time Studio Initialization</span>
                  </div>
                  <h2 className="font-display text-2xl font-bold text-white">
                    Claim Tutor Account
                  </h2>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Start with a completely clean workspace. Set your private tutor credentials once (or configure <code className="font-mono text-slate-300">ADMIN_USERNAME</code> and <code className="font-mono text-slate-300">ADMIN_PASSWORD</code> in Secrets).
                  </p>
                </div>

                <div>
                  <label htmlFor="setup-fullname" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Tutor Display Name
                  </label>
                  <input
                    id="setup-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your name"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                  />
                </div>

                <div>
                  <label htmlFor="setup-username" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Tutor Username
                  </label>
                  <input
                    id="setup-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Choose admin username"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                  />
                </div>

                <div>
                  <label htmlFor="setup-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Tutor Password
                  </label>
                  <input
                    id="setup-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                  />
                </div>

                {error && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/30 rounded-xl px-3.5 py-2.5">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-sm hover:bg-[#19ffdf] transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <span>{submitting ? 'Initializing Studio...' : 'Create Tutor Account'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <div className="flex items-center gap-2 text-[#00F5D4] text-xs font-medium mb-1">
                    <KeyRound className="w-4 h-4" />
                    <span>Tutor & Student Portal</span>
                  </div>
                  <h2 className="font-display text-2xl font-bold text-white">
                    Sign In to Studio
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Use your assigned Student ID or Tutor username to continue.
                  </p>
                </div>

                <div>
                  <label htmlFor="login-username" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Username or Student ID
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Password / PIN
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00F5D4]"
                  />
                </div>

                {error && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/30 rounded-xl px-3.5 py-2.5">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#00F5D4] text-[#090D16] font-semibold text-sm hover:bg-[#19ffdf] transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>
        </motion.section>
      </main>
    </div>
  );
}
