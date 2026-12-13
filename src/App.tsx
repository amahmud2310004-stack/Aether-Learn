import React, { useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from './lib/api';
import type { AuthSessionResponse, UserPublic } from './types/domain';
import { LoginView } from './components/LoginView';
import { StudentPortal } from './components/StudentPortal';
import { TutorDashboard } from './components/TutorDashboard';

interface AuthStatusResponse {
  needs_admin_setup: boolean;
  drive_configured: boolean;
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [status, setStatus] = useState<AuthStatusResponse>({
    needs_admin_setup: false,
    drive_configured: false,
  });
  const [user, setUser] = useState<UserPublic | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const [st, sess] = await Promise.all([
          apiFetch<AuthStatusResponse>('/api/auth/status'),
          apiFetch<{
            authenticated: boolean;
            user: UserPublic | null;
            session_id: number | null;
            token?: string | null;
          }>('/api/session'),
        ]);
        setStatus(st);
        if (sess.authenticated && sess.user) {
          if (sess.token) {
            setAuthToken(sess.token);
          }
          setUser(sess.user);
          setSessionId(sess.session_id);
        }
      } catch (err) {
        console.error('Failed to bootstrap auth status:', err);
      } finally {
        setInitializing(false);
      }
    };
    void bootstrap();
  }, []);

  const handleAuthenticated = (session: AuthSessionResponse) => {
    setUser(session.user);
    setSessionId(session.session_id);
    setStatus((prev) => ({ ...prev, needs_admin_setup: false }));
    const targetPath = session.user.role === 'tutor' ? '/tutor' : '/portal';
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setSessionId(null);
    window.history.replaceState(null, '', '/');
    try {
      const st = await apiFetch<AuthStatusResponse>('/api/auth/status');
      setStatus(st);
    } catch {
      // ignore
    }
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#F6FAFB] text-[#171C1E] flex items-center justify-center">
        <p className="font-display text-base font-semibold tracking-tight text-[#006673]">
          Loading AetherLearn...
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        needsAdminSetup={status.needs_admin_setup}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (user.role === 'tutor') {
    return (
      <TutorDashboard
        user={user}
        driveConfigured={status.drive_configured}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <StudentPortal
      user={user}
      sessionId={sessionId}
      onLogout={handleLogout}
    />
  );
}
