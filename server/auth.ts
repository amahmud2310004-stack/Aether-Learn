import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { getDb, type DbUser } from './db.ts';

const JWT_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export const AUTH_COOKIE_NAME = 'aetherlearn_session';

export interface AuthTokenPayload {
  sub: number;
  username: string;
  role: 'tutor' | 'student';
  session_id: number | null;
}

export interface AuthedRequest extends Request {
  auth?: AuthTokenPayload;
  currentUser?: DbUser;
}

export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '12h' });
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as unknown as AuthTokenPayload;
    if (!decoded || typeof decoded.sub !== 'number') return null;
    return decoded;
  } catch {
    return null;
  }
}

export function setAuthCookie(res: Response, token: string) {
  // Emit HttpOnly; Secure; SameSite=None; Partitioned for iframe & production compatibility
  const isHttps =
    process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https://'));
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=43200',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearAuthCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax`,
  );
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return { token: cookieToken, viaCookie: true };
  }
  // Allow sendBeacon token fallback for pagehide heartbeat if cookie wasn't sent
  if (
    req.path === '/api/track/heartbeat' &&
    typeof req.body?.token === 'string' &&
    req.body.token.length > 0
  ) {
    return { token: req.body.token, viaCookie: false };
  }
  return { token: null, viaCookie: false };
}

function verifyCsrfForCookieMutation(req: Request): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    return true;
  }
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (viaCookie && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'CSRF validation failed' });
    return;
  }

  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const db = getDb();
  const user = db.users.find((u) => u.id === payload.sub);
  if (!user || !user.is_active) {
    res.status(403).json({ error: 'Account is inactive or unavailable' });
    return;
  }

  req.auth = payload;
  req.currentUser = user;
  next();
}

export function getOptionalAuth(req: Request): {
  user: DbUser;
  auth: AuthTokenPayload;
} | null {
  const { token } = extractToken(req);
  if (!token) return null;
  const payload = verifyAuthToken(token);
  if (!payload) return null;
  const db = getDb();
  const user = db.users.find((u) => u.id === payload.sub);
  if (!user || !user.is_active) return null;
  return { user, auth: payload };
}

export function requireTutor(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser || req.currentUser.role !== 'tutor') {
    res.status(403).json({ error: 'Tutor privileges required' });
    return;
  }
  next();
}
