const express = require('express');
const bcrypt = require('bcryptjs');
const { requireAuth, requireRoles } = require('../auth');
const {
  HttpError,
  asyncHandler,
  requiredString,
  optionalString,
  pagination,
  listData,
  publicUser,
  externalRole,
  storageRole,
  parseScope,
  validEmail,
  validMobile,
  validPassword,
  audit,
} = require('../helpers');
const { id, now } = require('../db');

const router = express.Router();
router.use(requireAuth);

const roles = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator', 'data_operator', 'leader', 'reporting_user'];
const scopeKeys = ['stateId', 'districtId', 'blockId', 'panchayatId', 'villageId'];

function cleanScope(value) {
  let scope = value;
  if (typeof value === 'string') {
    try {
      scope = JSON.parse(value);
    } catch {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'scope', message: 'Scope must be a valid JSON object' }]);
    }
  }
  scope = scope || {};
  if (typeof scope !== 'object' || Array.isArray(scope)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'scope', message: 'Scope must be an object' }]);
  }
  const cleaned = {};
  for (const key of scopeKeys) {
    if (scope[key] !== undefined && scope[key] !== null && scope[key] !== '') cleaned[key] = requiredString(scope[key], `scope.${key}`);
  }
  return cleaned;
}

async function hasAssignedBooths(db, userId) {
  return Boolean(await db.get('SELECT id FROM polling_areas WHERE leader_id = ? LIMIT 1', [userId]));
}

function canBlockAdminView(req, target) {
  if (req.user.role === 'super_admin') return true;
  if (req.user.role !== 'block_admin' || target.role === 'super_admin') return false;
  const currentScope = parseScope(req.user);
  const targetScope = parseScope(target);
  return Boolean(currentScope.blockId && targetScope.blockId === currentScope.blockId);
}

router.get('/', requireRoles('super_admin', 'block_admin'), asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const conditions = [];
  const params = [];
  if (req.user.role === 'block_admin') {
    conditions.push("role <> 'super_admin'");
  }
  if (req.query.search) {
    conditions.push('(LOWER(name) LIKE ? OR LOWER(email) LIKE ?)');
    const search = `%${String(req.query.search).toLowerCase()}%`;
    params.push(search, search);
  }
  if (req.query.role) {
    conditions.push('role = ?');
    params.push(storageRole(String(req.query.role)));
  }
  if (req.query.status) {
    conditions.push('status = ?');
    params.push(String(req.query.status).toUpperCase());
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  let users = (await req.db.all(`SELECT * FROM users ${where} ORDER BY created_at DESC`, params)).map(publicUser);
  if (req.user.role === 'block_admin') users = users.filter((user) => canBlockAdminView(req, user));
  const total = users.length;
  users = users.slice(offset, offset + limit);
  res.json({ success: true, data: listData(users, total, page, limit) });
}));

router.post('/', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const name = requiredString(body.name, 'name', 120);
  const email = requiredString(body.email, 'email', 200).toLowerCase();
  const mobile = optionalString(body.mobile, 'mobile', 20);
  const password = body.password;
  const role = requiredString(body.role, 'role', 40);
  if (!validEmail(email)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'email', message: 'Enter a valid email address' }]);
  if (mobile && !validMobile(mobile)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'mobile', message: 'Enter a valid mobile number' }]);
  if (!validPassword(password)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'password', message: 'Use at least 8 characters with a letter and a number' }]);
  if (!roles.includes(role)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'role', message: 'Select a valid role' }]);
  if (await req.db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR (mobile IS NOT NULL AND mobile = ?)', [email, mobile])) {
    throw new HttpError(409, 'DUPLICATE_USER', 'A user with this email or mobile number already exists');
  }
  const scope = role === 'super_admin' ? {} : cleanScope(body.scope);
  const timestamp = now();
  const userId = id('user');
  await req.db.run(
    `INSERT INTO users (id, email, mobile, name, password_hash, role, status, scope, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`,
    [userId, email, mobile, name, bcrypt.hashSync(password, 10), storageRole(role), JSON.stringify(scope), timestamp, timestamp],
  );
  await audit(req.db, { user: req.user, action: 'user.created', entityType: 'user', entityId: userId, details: { email, role }, req });
  res.status(201).json({ success: true, data: publicUser(await req.db.get('SELECT * FROM users WHERE id = ?', [userId])) });
}));

router.get('/:id', requireRoles('super_admin', 'block_admin'), asyncHandler(async (req, res) => {
  const user = await req.db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  if (!canBlockAdminView(req, user)) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this user');
  res.json({ success: true, data: publicUser(user) });
}));

router.put('/:id', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const user = await req.db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  const body = req.body || {};
  const name = body.name === undefined ? user.name : requiredString(body.name, 'name', 120);
  const email = body.email === undefined ? user.email : requiredString(body.email, 'email', 200).toLowerCase();
  const mobile = body.mobile === undefined ? user.mobile : optionalString(body.mobile, 'mobile', 20);
  const role = body.role === undefined ? user.role : requiredString(body.role, 'role', 40);
  if (!validEmail(email) || (mobile && !validMobile(mobile)) || !roles.includes(role)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid user information');
  }
  if (req.params.id === req.user.id && role !== 'super_admin') {
    throw new HttpError(400, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot remove your own administrator role');
  }
  if (storageRole(role) !== 'reporting_user' && await hasAssignedBooths(req.db, user.id)) {
    throw new HttpError(409, 'LEADER_ASSIGNED', 'Reassign this Leader’s voting booths before changing their role');
  }
  const duplicate = await req.db.get('SELECT id FROM users WHERE (LOWER(email) = LOWER(?) OR (mobile IS NOT NULL AND mobile = ?)) AND id <> ?', [email, mobile, user.id]);
  if (duplicate) throw new HttpError(409, 'DUPLICATE_USER', 'A user with this email or mobile number already exists');
  const scope = body.scope === undefined ? JSON.parse(user.scope || '{}') : cleanScope(body.scope);
  await req.db.run(
    'UPDATE users SET name = ?, email = ?, mobile = ?, role = ?, scope = ?, updated_at = ? WHERE id = ?',
    [name, email, mobile, storageRole(role), JSON.stringify(scope), now(), user.id],
  );
  await audit(req.db, { user: req.user, action: 'user.updated', entityType: 'user', entityId: user.id, details: { email, role }, req });
  res.json({ success: true, data: publicUser(await req.db.get('SELECT * FROM users WHERE id = ?', [user.id])) });
}));

router.patch('/:id/status', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const user = await req.db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  const status = requiredString(req.body?.status, 'status', 20).toUpperCase();
  if (!['ACTIVE', 'SUSPENDED'].includes(status)) throw new HttpError(400, 'VALIDATION_ERROR', 'Status must be ACTIVE or SUSPENDED');
  if (req.params.id === req.user.id && status === 'SUSPENDED') throw new HttpError(400, 'CANNOT_SUSPEND_SELF', 'You cannot suspend your own account');
  if (status === 'SUSPENDED' && await hasAssignedBooths(req.db, user.id)) {
    throw new HttpError(409, 'LEADER_ASSIGNED', 'Reassign this Leader’s voting booths before suspending the account');
  }
  await req.db.run('UPDATE users SET status = ?, updated_at = ? WHERE id = ?', [status, now(), user.id]);
  if (status === 'SUSPENDED') await req.db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  await audit(req.db, { user: req.user, action: `user.${status.toLowerCase()}`, entityType: 'user', entityId: user.id, req });
  res.json({ success: true, data: publicUser(await req.db.get('SELECT * FROM users WHERE id = ?', [user.id])) });
}));

router.delete('/:id', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const user = await req.db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  if (req.params.id === req.user.id) throw new HttpError(400, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account');
  if (await hasAssignedBooths(req.db, user.id)) {
    throw new HttpError(409, 'LEADER_ASSIGNED', 'Reassign this Leader’s voting booths before deactivating the account');
  }
  await req.db.run("UPDATE users SET status = 'SUSPENDED', updated_at = ? WHERE id = ?", [now(), user.id]);
  await req.db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  await audit(req.db, { user: req.user, action: 'user.deactivated', entityType: 'user', entityId: user.id, req });
  res.json({ success: true, data: { message: 'User deactivated according to policy' } });
}));

module.exports = router;
