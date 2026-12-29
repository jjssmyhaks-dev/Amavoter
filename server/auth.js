const crypto = require('node:crypto');
const { HttpError, publicUser, externalRole } = require('./helpers');
const { now, id } = require('./db');

const SESSION_COOKIE = 'ama_session';
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
  await db.run('DELETE FROM sessions WHERE expires_at <= ?', [now()]);
  await db.run(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    [hashToken(token), userId, expiresAt, now()],
  );
  return { token, expiresAt };
}

function setSessionCookie(res, token, expiresAt) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires: new Date(expiresAt),
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/' });
}

async function sessionUser(db, token) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = await db.get(`
    SELECT u.*, s.token_hash AS session_token_hash
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'ACTIVE'
  `, [tokenHash, now()]);
  return row ? { user: row, tokenHash } : null;
}

async function requireAuth(req, res, next) {
  try {
    const session = await sessionUser(req.db, req.cookies[SESSION_COOKIE]);
    if (!session) throw new HttpError(401, 'UNAUTHORIZED', 'Please log in to continue');
    req.user = { ...session.user, role: externalRole(session.user.role) };
    req.sessionTokenHash = session.tokenHash;
    next();
  } catch (error) {
    next(error);
  }
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'UNAUTHORIZED', 'Please log in to continue'));
    if (!roles.map(externalRole).includes(externalRole(req.user.role))) {
      return next(new HttpError(403, 'FORBIDDEN', 'Your role does not allow this action'));
    }
    next();
  };
}

function newRequestId() {
  return id('req');
}

module.exports = {
  SESSION_COOKIE,
  SESSION_DURATION_MS,
  hashToken,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  sessionUser,
  requireAuth,
  requireRoles,
  publicUser,
  newRequestId,
};
