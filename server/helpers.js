const { id, now } = require('./db');

class HttpError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function requiredString(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field, message: `${field} is required` }]);
  }
  const cleaned = value.trim();
  if (cleaned.length > maxLength) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field, message: `${field} must be ${maxLength} characters or fewer` }]);
  }
  return cleaned;
}

function optionalString(value, field, maxLength = 500) {
  if (value === undefined || value === null || value === '') return null;
  return requiredString(value, field, maxLength);
}

function pagination(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

function listData(items, total, page, limit) {
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

function externalRole(role) {
  return role === 'reporting_user' ? 'leader' : role;
}

function storageRole(role) {
  return role === 'leader' ? 'reporting_user' : role;
}

function publicUser(user) {
  if (!user) return null;
  let scope = {};
  try {
    scope = user.scope && typeof user.scope === 'object' && !Array.isArray(user.scope)
      ? user.scope
      : JSON.parse(user.scope || '{}');
  } catch {
    scope = {};
  }
  return {
    id: user.id,
    email: user.email,
    mobile: user.mobile,
    name: user.name,
    role: externalRole(user.role),
    status: user.status,
    scope,
    createdAt: user.created_at,
  };
}

function parseScope(user) {
  if (user.scope && typeof user.scope === 'object' && !Array.isArray(user.scope)) return user.scope;
  try {
    return JSON.parse(user.scope || '{}');
  } catch {
    return {};
  }
}

function scopeCondition(user, aliases = {}) {
  if (user.role === 'super_admin') return { sql: '1=1', params: [] };
  const a = { v: 'v', p: 'p', b: 'b', d: 'd', s: 's', ...aliases };
  const scope = parseScope(user);
  const conditions = [];
  const params = [];
  const add = (key, column) => {
    if (scope[key]) {
      conditions.push(`${column} = ?`);
      params.push(scope[key]);
    }
  };
  add('villageId', `${a.v}.id`);
  add('panchayatId', `${a.p}.id`);
  add('blockId', `${a.b}.id`);
  add('districtId', `${a.d}.id`);
  add('stateId', `${a.s}.id`);
  return { sql: conditions.length ? conditions.join(' AND ') : '1=0', params };
}

const geographyJoins = `
  FROM villages v
  JOIN panchayats p ON p.id = v.panchayat_id
  JOIN blocks b ON b.id = p.block_id
  JOIN districts d ON d.id = b.district_id
  JOIN states s ON s.id = d.state_id
`;

async function accessibleVillageIds(db, user) {
  const scope = scopeCondition(user);
  const rows = await db.all(`SELECT v.id ${geographyJoins} WHERE ${scope.sql} AND v.active = 1`, scope.params);
  return rows.map((row) => row.id);
}

async function assertVillageAccess(db, user, villageId) {
  const village = await db.get(`SELECT v.* ${geographyJoins} WHERE v.id = ?`, [villageId]);
  if (!village) throw new HttpError(404, 'NOT_FOUND', 'Village not found');
  const scope = scopeCondition(user);
  const allowed = await db.get(`SELECT v.id ${geographyJoins} WHERE v.id = ? AND ${scope.sql}`, [villageId, ...scope.params]);
  if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this geographical area');
  return village;
}

async function audit(db, { user, action, entityType, entityId = null, details = {}, req = null }) {
  await db.run(
    `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id('audit'),
      user?.id || null,
      action,
      entityType,
      entityId,
      JSON.stringify(details),
      req?.ip || null,
      now(),
    ],
  );
}

async function notify(db, { userId, title, message }) {
  await db.run(
    'INSERT INTO notifications (id, user_id, title, message, created_at) VALUES (?, ?, ?, ?, ?)',
    [id('notification'), userId, title, message, now()],
  );
}

function validEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validMobile(value) {
  return typeof value === 'string' && /^\+?[0-9]{10,15}$/.test(value.replace(/[\s-]/g, ''));
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sendCsv(res, filename, rows) {
  if (!rows.length) {
    res.type('text/csv').send('No records found\n');
    return;
  }
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(','), ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(','))];
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.type('text/csv').send(`\uFEFF${lines.join('\n')}\n`);
}

function roleLabel(role) {
  return ({
    super_admin: 'Super Administrator',
    block_admin: 'Block Administrator',
    panchayat_admin: 'Panchayat Administrator',
    village_coordinator: 'Village Coordinator',
    data_operator: 'Data Entry Operator',
    leader: 'Leader',
    reporting_user: 'Leader',
  })[role] || role;
}

module.exports = {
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
  scopeCondition,
  geographyJoins,
  accessibleVillageIds,
  assertVillageAccess,
  audit,
  notify,
  validEmail,
  validMobile,
  validPassword,
  sendCsv,
  roleLabel,
};
