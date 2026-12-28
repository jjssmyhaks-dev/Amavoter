const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const { requireAuth, createSession, setSessionCookie, clearSessionCookie, sessionUser, hashToken, SESSION_COOKIE } = require('../auth');
const { HttpError, asyncHandler, requiredString, validPassword, publicUser, audit, validEmail, validMobile } = require('../helpers');
const { now, id } = require('../db');

const router = express.Router();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function identifierFrom(body) {
  return body.identifier || body.email || body.username || body.mobile;
}

router.post('/login', asyncHandler(async (req, res) => {
  const identifier = requiredString(identifierFrom(req.body) || '', 'identifier');
  const password = req.body.password;
  if (typeof password !== 'string' || !password) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'password', message: 'Password is required' }]);
  }

  const user = req.db.prepare('SELECT * FROM users WHERE email = ? OR mobile = ?').get(identifier, identifier);
  const timestamp = now();
  if (user && user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    audit(req.db, { user, action: 'auth.login_locked', entityType: 'user', entityId: user.id, req });
    throw new HttpError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Please try again later.');
  }
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    if (user) {
      const failedAttempts = user.failed_attempts + 1;
      const lockedUntil = failedAttempts >= MAX_FAILED_ATTEMPTS
        ? new Date(Date.now() + LOCKOUT_MS).toISOString()
        : null;
      req.db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?')
        .run(failedAttempts, lockedUntil, timestamp, user.id);
      audit(req.db, { user, action: 'auth.login_failed', entityType: 'user', entityId: user.id, details: { failedAttempts }, req });
    }
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid username, email, mobile number or password');
  }
  if (user.status !== 'ACTIVE') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is suspended. Contact an administrator.');
  }

  req.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(timestamp, user.id);
  const session = createSession(req.db, user.id);
  setSessionCookie(res, session.token, session.expiresAt);
  audit(req.db, { user, action: 'auth.login', entityType: 'user', entityId: user.id, req });
  res.json({ success: true, data: { user: publicUser(user), expiresAt: session.expiresAt } });
}));

router.post('/logout', asyncHandler(async (req, res) => {
  const session = sessionUser(req.db, req.cookies[SESSION_COOKIE]);
  if (session) {
    req.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.tokenHash);
    audit(req.db, { user: session.user, action: 'auth.logout', entityType: 'user', entityId: session.user.id, req });
  }
  clearSessionCookie(res);
  res.json({ success: true, data: { message: 'Logged out successfully' } });
}));

router.post('/refresh', requireAuth, asyncHandler(async (req, res) => {
  req.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  const session = createSession(req.db, req.user.id);
  setSessionCookie(res, session.token, session.expiresAt);
  res.json({ success: true, data: { user: publicUser(req.user), expiresAt: session.expiresAt } });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  res.json({ success: true, data: { user: publicUser(req.user) } });
}));

router.post('/forgot-password', asyncHandler(async (req, res) => {
  const identifier = requiredString(identifierFrom(req.body) || '', 'identifier');
  const user = req.db.prepare('SELECT * FROM users WHERE email = ? OR mobile = ?').get(identifier, identifier);
  const response = { message: 'If an active account matches that identifier, a password reset link has been generated.' };
  if (user && user.status === 'ACTIVE') {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    req.db.prepare('INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id('reset'), user.id, hashToken(token), expiresAt, now());
    audit(req.db, { user, action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id, req });
    // There is no email provider in the MVP. Expose the link only in local development.
    if (process.env.NODE_ENV !== 'production') {
      response.devResetToken = token;
      response.devResetUrl = `/reset-password?token=${encodeURIComponent(token)}`;
    }
  }
  res.json({ success: true, data: response });
}));

router.post('/reset-password', asyncHandler(async (req, res) => {
  const token = requiredString(req.body.token || '', 'token');
  const password = req.body.password;
  if (!validPassword(password)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'password', message: 'Use at least 8 characters with a letter and a number' }]);
  }
  const reset = req.db.prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .get(hashToken(token), now());
  if (!reset) throw new HttpError(400, 'INVALID_RESET_TOKEN', 'This password reset link is invalid or has expired');
  const user = req.db.prepare('SELECT * FROM users WHERE id = ?').get(reset.user_id);
  req.db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
    .run(bcrypt.hashSync(password, 10), now(), user.id);
  req.db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now(), reset.id);
  req.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  audit(req.db, { user, action: 'auth.password_reset', entityType: 'user', entityId: user.id, req });
  res.json({ success: true, data: { message: 'Password updated. You can now log in.' } });
}));

module.exports = router;
