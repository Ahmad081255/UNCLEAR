import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppDatabase, AppQueryExecutor } from './db.ts';

export interface AuthenticatedUser {
  user_id: number;
  role_id: number;
  role_name: string;
  role_display_name: string;
  department_id: number | null;
  department_name: string | null;
  department_code: string | null;
  unit_type: string | null;
  full_name: string;
  email: string;
  account_status: string;
}

export interface AuthedRequest extends Request {
  authUser?: AuthenticatedUser;
  authTokenHash?: string;
}

export function hashPassword(plainText: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainText, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(plainText: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(plainText, salt, 64);
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function toUtcDatetime(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export async function issueAccessToken(db: AppQueryExecutor, userId: number): Promise<string> {
  const rawToken = crypto.randomBytes(36).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = toUtcDatetime(new Date(Date.now() + 1000 * 60 * 60 * 24 * 7)); // 7 days

  await db.run(
    `INSERT INTO personal_access_tokens (user_id, token_hash, expires_at)
     VALUES (?, ?, ?)`,
    [userId, tokenHash, expiresAt]
  );

  return rawToken;
}

export async function revokeAccessToken(
  db: AppQueryExecutor,
  tokenHash: string
): Promise<void> {
  await db.run('DELETE FROM personal_access_tokens WHERE token_hash = ?', [tokenHash]);
}

export async function revokeAllUserTokens(
  db: AppQueryExecutor,
  userId: number
): Promise<void> {
  await db.run('DELETE FROM personal_access_tokens WHERE user_id = ?', [userId]);
}

export async function loadUserByToken(
  db: AppQueryExecutor,
  rawToken: string
): Promise<{ user: AuthenticatedUser; tokenHash: string } | null> {
  const tokenHash = hashToken(rawToken);
  const row = await db.get<AuthenticatedUser & { expires_at: string }>(
    `SELECT
       u.user_id, u.role_id, u.department_id, u.full_name, u.email, u.account_status,
       r.role_name, r.display_name AS role_display_name,
       d.department_name, d.department_code, d.unit_type,
       t.expires_at
     FROM personal_access_tokens t
     JOIN users u ON u.user_id = t.user_id
     JOIN roles r ON r.role_id = u.role_id
     LEFT JOIN departments d ON d.department_id = u.department_id
     WHERE t.token_hash = ?`,
    [tokenHash]
  );

  if (!row) {
    return null;
  }

  const normalizedExpires = String(row.expires_at).includes('T')
    ? String(row.expires_at)
    : `${String(row.expires_at).replace(' ', 'T')}Z`;
  if (new Date(normalizedExpires).getTime() <= Date.now()) {
    await db.run('DELETE FROM personal_access_tokens WHERE token_hash = ?', [tokenHash]);
    return null;
  }

  if (row.account_status !== 'active') {
    return null;
  }

  return {
    tokenHash,
    user: {
      user_id: Number(row.user_id),
      role_id: Number(row.role_id),
      role_name: row.role_name,
      role_display_name: row.role_display_name,
      department_id: row.department_id !== null ? Number(row.department_id) : null,
      department_name: row.department_name,
      department_code: row.department_code,
      unit_type: row.unit_type,
      full_name: row.full_name,
      email: row.email,
      account_status: row.account_status,
    },
  };
}

export function createAuthMiddleware(db: AppDatabase) {
  return function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ message: 'Authentication required. Please sign in.' });
      return;
    }

    const rawToken = header.slice('Bearer '.length).trim();
    if (!rawToken) {
      res.status(401).json({ message: 'Invalid authentication token.' });
      return;
    }

    loadUserByToken(db, rawToken)
      .then((loaded) => {
        if (!loaded) {
          res.status(401).json({ message: 'Session expired, revoked, or account deactivated.' });
          return;
        }
        req.authUser = loaded.user;
        req.authTokenHash = loaded.tokenHash;
        next();
      })
      .catch(next);
  };
}

export function requireRole(...allowedRoles: string[]) {
  return function roleGuard(req: AuthedRequest, res: Response, next: NextFunction): void {
    if (!req.authUser) {
      res.status(401).json({ message: 'Unauthenticated.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role_name)) {
      res.status(403).json({
        message: 'Forbidden: Your role does not have permission to perform this action.',
      });
      return;
    }
    next();
  };
}
