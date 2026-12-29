const express = require('express');
const crypto = require('node:crypto');
const { requireAuth, requireRoles } = require('../auth');
const {
  HttpError,
  asyncHandler,
  requiredString,
  optionalString,
  pagination,
  listData,
  scopeCondition,
  assertVillageAccess,
  externalRole,
  publicUser,
  audit,
} = require('../helpers');
const { id, now } = require('../db');

const router = express.Router();
router.use(requireAuth);

const boothFrom = `
  FROM polling_areas pa
  JOIN villages v ON v.id = pa.village_id
  JOIN panchayats p ON p.id = v.panchayat_id
  JOIN blocks b ON b.id = p.block_id
  JOIN districts d ON d.id = b.district_id
  JOIN states s ON s.id = d.state_id
  JOIN users u ON u.id = pa.leader_id
`;
const boothSelect = `
  pa.*, v.name AS village_name, v.code AS village_code,
  p.id AS panchayat_id, p.name AS panchayat_name,
  b.id AS block_id, b.name AS block_name,
  d.id AS district_id, d.name AS district_name,
  s.id AS state_id, s.name AS state_name,
  u.name AS leader_name, u.email AS leader_email, u.role AS leader_role
`;

function serializeBooth(row) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    active: Boolean(row.active),
    villageId: row.village_id,
    villageName: row.village_name,
    villageCode: row.village_code,
    panchayatId: row.panchayat_id,
    panchayatName: row.panchayat_name,
    blockId: row.block_id,
    blockName: row.block_name,
    districtId: row.district_id,
    districtName: row.district_name,
    stateId: row.state_id,
    stateName: row.state_name,
    leader: {
      id: row.leader_id,
      name: row.leader_name,
      email: row.leader_email,
      role: externalRole(row.leader_role),
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function findBooth(db, user, boothId) {
  const row = await db.get(`SELECT ${boothSelect} ${boothFrom} WHERE pa.id = ?`, [boothId]);
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Voting booth not found');
  const scope = scopeCondition(user);
  const allowed = await db.get(`SELECT pa.id ${boothFrom} WHERE pa.id = ? AND ${scope.sql}`, [boothId, ...scope.params]);
  if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this voting booth');
  return row;
}

async function validateLeader(db, leaderId) {
  const leader = await db.get("SELECT * FROM users WHERE id = ? AND status = 'ACTIVE' AND role IN ('reporting_user', 'leader')", [leaderId]);
  if (!leader) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'leaderId', message: 'Select an active Leader' }]);
  }
  return leader;
}

function generatedCode() {
  return `VB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

const listBooths = asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const scope = scopeCondition(req.user);
  const conditions = [scope.sql];
  const params = [...scope.params];
  if (req.query.search) {
    conditions.push('(LOWER(pa.name) LIKE ? OR LOWER(pa.code) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(u.name) LIKE ?)');
    const search = `%${String(req.query.search).trim().toLowerCase()}%`;
    params.push(search, search, search, search);
  }
  const filters = { villageId: 'v.id', panchayatId: 'p.id', blockId: 'b.id', districtId: 'd.id', leaderId: 'u.id' };
  for (const [key, column] of Object.entries(filters)) {
    if (req.query[key]) {
      conditions.push(`${column} = ?`);
      params.push(String(req.query[key]));
    }
  }
  if (req.query.active !== undefined && req.query.active !== '') {
    conditions.push('pa.active = ?');
    params.push(req.query.active === 'true' || req.query.active === '1' ? 1 : 0);
  }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const total = (await req.db.get(`SELECT COUNT(*) AS count ${boothFrom} ${where}`, params)).count;
  const rows = await req.db.all(`SELECT ${boothSelect} ${boothFrom} ${where} ORDER BY pa.created_at DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ success: true, data: listData(rows.map(serializeBooth), total, page, limit) });
});

const createBooth = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const villageId = requiredString(body.villageId, 'villageId');
  await assertVillageAccess(req.db, req.user, villageId);
  const name = requiredString(body.name, 'name', 150);
  const code = optionalString(body.code, 'code', 50) || generatedCode();
  const leaderId = requiredString(body.leaderId, 'leaderId');
  await validateLeader(req.db, leaderId);
  const duplicate = await req.db.get('SELECT id FROM polling_areas WHERE LOWER(code) = LOWER(?) OR (village_id = ? AND LOWER(name) = LOWER(?))', [code, villageId, name]);
  if (duplicate) throw new HttpError(409, 'DUPLICATE_BOOTH', 'A voting booth with this code or village/name combination already exists');
  const timestamp = now();
  const boothId = id('booth');
  await req.db.run(
    `INSERT INTO polling_areas (id, village_id, name, code, leader_id, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    [boothId, villageId, name, code, leaderId, timestamp, timestamp],
  );
  await audit(req.db, { user: req.user, action: 'booth.created', entityType: 'voting_booth', entityId: boothId, details: { code, villageId, leaderId }, req });
  res.status(201).json({ success: true, data: serializeBooth(await findBooth(req.db, req.user, boothId)) });
});

const updateBooth = asyncHandler(async (req, res) => {
  const existing = await findBooth(req.db, req.user, req.params.id);
  const body = req.body || {};
  const name = body.name === undefined ? existing.name : requiredString(body.name, 'name', 150);
  const code = body.code === undefined ? existing.code : requiredString(body.code, 'code', 50);
  const villageId = body.villageId === undefined ? existing.village_id : requiredString(body.villageId, 'villageId');
  const leaderId = body.leaderId === undefined ? existing.leader_id : requiredString(body.leaderId, 'leaderId');
  const active = body.active === undefined ? existing.active : (body.active === true || body.active === 1 ? 1 : 0);
  if (villageId !== existing.village_id) await assertVillageAccess(req.db, req.user, villageId);
  await validateLeader(req.db, leaderId);
  const duplicate = await req.db.get(
    'SELECT id FROM polling_areas WHERE (LOWER(code) = LOWER(?) OR (village_id = ? AND LOWER(name) = LOWER(?))) AND id <> ?',
    [code, villageId, name, existing.id],
  );
  if (duplicate) throw new HttpError(409, 'DUPLICATE_BOOTH', 'A voting booth with this code or village/name combination already exists');
  await req.db.run(
    'UPDATE polling_areas SET name = ?, code = ?, village_id = ?, leader_id = ?, active = ?, updated_at = ? WHERE id = ?',
    [name, code, villageId, leaderId, active, now(), existing.id],
  );
  await audit(req.db, { user: req.user, action: leaderId !== existing.leader_id ? 'booth.leader_assigned' : 'booth.updated', entityType: 'voting_booth', entityId: existing.id, details: { previousLeaderId: existing.leader_id, leaderId, villageId }, req });
  res.json({ success: true, data: serializeBooth(await findBooth(req.db, req.user, existing.id)) });
});

const assignLeader = asyncHandler(async (req, res) => {
  const existing = await findBooth(req.db, req.user, req.params.id);
  const leaderId = requiredString(req.body?.leaderId, 'leaderId');
  await validateLeader(req.db, leaderId);
  await req.db.run('UPDATE polling_areas SET leader_id = ?, updated_at = ? WHERE id = ?', [leaderId, now(), existing.id]);
  await audit(req.db, { user: req.user, action: 'booth.leader_assigned', entityType: 'voting_booth', entityId: existing.id, details: { previousLeaderId: existing.leader_id, leaderId }, req });
  res.json({ success: true, data: serializeBooth(await findBooth(req.db, req.user, existing.id)) });
});

router.get('/leaders', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const leaders = (await req.db.all("SELECT * FROM users WHERE status = 'ACTIVE' AND role IN ('reporting_user', 'leader') ORDER BY name")).map(publicUser);
  res.json({ success: true, data: { items: leaders, total: leaders.length } });
}));
router.get(['/voting-booths', '/polling-areas'], listBooths);
router.post(['/voting-booths', '/polling-areas'], requireRoles('super_admin'), createBooth);
router.get(['/voting-booths/:id', '/polling-areas/:id'], asyncHandler(async (req, res) => {
  res.json({ success: true, data: serializeBooth(await findBooth(req.db, req.user, req.params.id)) });
}));
router.put(['/voting-booths/:id', '/polling-areas/:id'], requireRoles('super_admin'), updateBooth);
router.patch(['/voting-booths/:id/leader', '/polling-areas/:id/leader'], requireRoles('super_admin'), assignLeader);

module.exports = router;
