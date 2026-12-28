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
  audit,
} = require('../helpers');
const { id, now } = require('../db');
const puriPanchayats = require('../data/puri-panchayats.json');
const puriVillages = require('../data/puri-villages.json');

const router = express.Router();
router.use(requireAuth);

const definitions = {
  states: { table: 'states', alias: 's', label: 'State', parent: null },
  districts: { table: 'districts', alias: 'd', label: 'District', parent: 'stateId', parentTable: 'states', parentColumn: 'state_id' },
  blocks: { table: 'blocks', alias: 'b', label: 'Block', parent: 'districtId', parentTable: 'districts', parentColumn: 'district_id' },
  panchayats: { table: 'panchayats', alias: 'p', label: 'Panchayat', parent: 'blockId', parentTable: 'blocks', parentColumn: 'block_id' },
  villages: { table: 'villages', alias: 'v', label: 'Village', parent: 'panchayatId', parentTable: 'panchayats', parentColumn: 'panchayat_id' },
};

function scopedFrom(user, table) {
  const alias = definitions[table].alias;
  const scope = scopeCondition(user);
  const joins = {
    states: `FROM states s
      LEFT JOIN districts d ON d.state_id = s.id
      LEFT JOIN blocks b ON b.district_id = d.id
      LEFT JOIN panchayats p ON p.block_id = b.id
      LEFT JOIN villages v ON v.panchayat_id = p.id`,
    districts: `FROM districts d
      JOIN states s ON s.id = d.state_id
      LEFT JOIN blocks b ON b.district_id = d.id
      LEFT JOIN panchayats p ON p.block_id = b.id
      LEFT JOIN villages v ON v.panchayat_id = p.id`,
    blocks: `FROM blocks b
      JOIN districts d ON d.id = b.district_id
      JOIN states s ON s.id = d.state_id
      LEFT JOIN panchayats p ON p.block_id = b.id
      LEFT JOIN villages v ON v.panchayat_id = p.id`,
    panchayats: `FROM panchayats p
      JOIN blocks b ON b.id = p.block_id
      JOIN districts d ON d.id = b.district_id
      JOIN states s ON s.id = d.state_id
      LEFT JOIN villages v ON v.panchayat_id = p.id`,
    villages: `FROM villages v
      JOIN panchayats p ON p.id = v.panchayat_id
      JOIN blocks b ON b.id = p.block_id
      JOIN districts d ON d.id = b.district_id
      JOIN states s ON s.id = d.state_id`,
  };
  return { from: joins[table], scope };
}

function serialize(row, table) {
  const result = {
    id: row.id,
    name: row.name,
    code: row.code,
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const parentFields = {
    districts: ['stateId', 'state_id'],
    blocks: ['districtId', 'district_id'],
    panchayats: ['blockId', 'block_id'],
    villages: ['panchayatId', 'panchayat_id', 'blockId', 'block_id', 'districtId', 'district_id', 'stateId', 'state_id'],
  };
  const fields = parentFields[table] || [];
  for (let index = 0; index < fields.length; index += 2) {
    if (row[fields[index + 1]] !== undefined) result[fields[index]] = row[fields[index + 1]];
  }
  for (const key of ['state', 'district', 'block', 'panchayat']) {
    const column = `${key}_name`;
    if (row[column] !== undefined) result[`${key}Name`] = row[column];
  }
  return result;
}

function listHandler(table) {
  return asyncHandler(async (req, res) => {
    const def = definitions[table];
    const { page, limit, offset } = pagination(req.query);
    const { from, scope } = scopedFrom(req.user, table);
    const conditions = [scope.sql];
    const params = [...scope.params];
    const alias = def.alias;

    if (req.query.search) {
      conditions.push(`(LOWER(${alias}.name) LIKE ? OR LOWER(${alias}.code) LIKE ?)`);
      const search = `%${String(req.query.search).trim().toLowerCase()}%`;
      params.push(search, search);
    }
    const parentFilters = {
      districts: { stateId: 'd.state_id' },
      blocks: { districtId: 'b.district_id', stateId: 'd.state_id' },
      panchayats: { blockId: 'p.block_id', districtId: 'b.district_id', stateId: 'd.state_id' },
      villages: { panchayatId: 'p.id', blockId: 'b.id', districtId: 'd.id', stateId: 's.id' },
    };
    for (const [key, column] of Object.entries(parentFilters[table] || {})) {
      if (req.query[key]) {
        conditions.push(`${column} = ?`);
        params.push(String(req.query[key]));
      }
    }
    if (req.query.active !== undefined && req.query.active !== '') {
      conditions.push(`${alias}.active = ?`);
      params.push(req.query.active === 'true' || req.query.active === '1' ? 1 : 0);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const total = req.db.prepare(`SELECT COUNT(DISTINCT ${alias}.id) AS count ${from} ${where}`).get(...params).count;
    let select = `${alias}.*`;
    if (table === 'districts') select += ', s.name AS state_name';
    if (table === 'blocks') select += ', d.name AS district_name, s.name AS state_name';
    if (table === 'panchayats') select += ', b.name AS block_name, d.name AS district_name, s.name AS state_name';
    if (table === 'villages') select += ', p.name AS panchayat_name, b.name AS block_name, d.name AS district_name, s.name AS state_name';
    const rows = req.db.prepare(`SELECT DISTINCT ${select} ${from} ${where} ORDER BY ${alias}.name LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    res.json({ success: true, data: listData(rows.map((row) => serialize(row, table)), total, page, limit) });
  });
}

router.get('/puri-panchayats', asyncHandler(async (req, res) => {
  const scope = scopeCondition(req.user);
  const rows = req.db.prepare(`
    SELECT DISTINCT p.id, p.name, p.code, p.block_id,
      b.name AS block_name, d.id AS district_id, d.name AS district_name, s.name AS state_name
    FROM panchayats p
    JOIN blocks b ON b.id = p.block_id
    JOIN districts d ON d.id = b.district_id
    JOIN states s ON s.id = d.state_id
    LEFT JOIN villages v ON v.panchayat_id = p.id
    WHERE d.name = 'Puri' AND s.name = 'Odisha' AND ${scope.sql}
    ORDER BY b.name, p.code
  `).all(...scope.params);
  const villageRows = req.db.prepare(`
    SELECT v.id, v.name, v.code, v.panchayat_id, b.id AS block_id
    FROM villages v
    JOIN panchayats p ON p.id = v.panchayat_id
    JOIN blocks b ON b.id = p.block_id
    JOIN districts d ON d.id = b.district_id
    JOIN states s ON s.id = d.state_id
    WHERE d.name = 'Puri' AND s.name = 'Odisha' AND ${scope.sql}
    ORDER BY b.name, p.code, v.name, v.code
  `).all(...scope.params);
  const villagesByPanchayat = new Map();
  villageRows.forEach((row) => {
    if (!villagesByPanchayat.has(row.panchayat_id)) villagesByPanchayat.set(row.panchayat_id, []);
    villagesByPanchayat.get(row.panchayat_id).push({ id: row.id, name: row.name, code: row.code });
  });
  const items = rows.map((row) => {
    const villages = villagesByPanchayat.get(row.id) || [];
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      blockId: row.block_id,
      blockName: row.block_name,
      districtId: row.district_id,
      districtName: row.district_name,
      stateName: row.state_name,
      villageCount: villages.length,
      villages,
    };
  });
  const blocks = [...new Map(items.map((item) => [item.blockId, { id: item.blockId, name: item.blockName }])).values()];
  const visibleBlockNames = new Set(items.map((item) => item.blockName));
  const unresolved = puriVillages.unresolved.filter((item) => visibleBlockNames.has(item.block));
  res.json({
    success: true,
    data: {
      items,
      total: items.length,
      blocks,
      source: puriPanchayats.source,
      villageSource: puriVillages.source,
      villageTotal: villageRows.length,
      unresolved,
      dataQuality: {
        unresolvedCount: unresolved.length,
        duplicateSourceRows: puriVillages.duplicateSourceRows,
        duplicateVillageNames: puriVillages.duplicateVillageNames,
        multiGpConflicts: puriVillages.multiGpConflicts,
        ignoredBlankRows: puriVillages.ignoredBlankRows,
      },
    },
  });
}));

for (const table of Object.keys(definitions)) {
  router.get(`/${table}`, listHandler(table));
}

function generatedCode(prefix) {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function createHandler(table) {
  const def = definitions[table];
  return asyncHandler(async (req, res) => {
    const body = req.body || {};
    const name = requiredString(body.name, 'name', 120);
    const code = optionalString(body.code, 'code', 40) || generatedCode(def.label.slice(0, 3).toUpperCase());
    const values = [name, code];
    let parentClause = '';
    let parentParams = [];
    if (def.parent) {
      const parentId = requiredString(body[def.parent], def.parent);
      const parent = req.db.prepare(`SELECT id, active FROM ${def.parentTable} WHERE id = ?`).get(parentId);
      if (!parent || !parent.active) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: def.parent, message: `Please select a valid active ${def.parentTable.slice(0, -1)}` }]);
      }
      parentClause = ` AND ${def.parentColumn} = ?`;
      parentParams = [parentId];
      values.push(parentId);
    }
    const duplicate = req.db.prepare(`SELECT id FROM ${def.table} WHERE LOWER(name) = LOWER(?)${parentClause}`)
      .get(name, ...parentParams);
    if (duplicate) {
      throw new HttpError(409, 'DUPLICATE_GEOGRAPHY', `${def.label} already exists at this level`, [{ field: 'name', message: `A ${def.label.toLowerCase()} with this name already exists` }]);
    }
    const timestamp = now();
    const newId = id(def.label.toLowerCase());
    if (table === 'states') {
      req.db.prepare('INSERT INTO states (id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
        .run(newId, name, code, timestamp, timestamp);
    } else {
      req.db.prepare(`INSERT INTO ${def.table} (id, ${def.parentColumn}, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
        .run(newId, body[def.parent], name, code, timestamp, timestamp);
    }
    audit(req.db, { user: req.user, action: `geography.${table}.created`, entityType: def.label.toLowerCase(), entityId: newId, details: { name, code }, req });
    const created = req.db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(newId);
    res.status(201).json({ success: true, data: serialize(created, table) });
  });
}

function updateHandler(table) {
  const def = definitions[table];
  return asyncHandler(async (req, res) => {
    const existing = req.db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(req.params.id);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', `${def.label} not found`);
    const body = req.body || {};
    const name = body.name === undefined ? existing.name : requiredString(body.name, 'name', 120);
    const code = body.code === undefined ? existing.code : requiredString(body.code, 'code', 40);
    const active = body.active === undefined ? existing.active : (body.active === true || body.active === 1 ? 1 : 0);
    let parentId = existing[def.parentColumn];
    if (def.parent && body[def.parent] !== undefined) {
      parentId = requiredString(body[def.parent], def.parent);
      const parent = req.db.prepare(`SELECT id, active FROM ${def.parentTable} WHERE id = ?`).get(parentId);
      if (!parent || !parent.active) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid parent geography');
    }
    const duplicate = req.db.prepare(`SELECT id FROM ${def.table} WHERE LOWER(name) = LOWER(?) AND id <> ?${def.parent ? ` AND ${def.parentColumn} = ?` : ''}`)
      .get(...(def.parent ? [name, req.params.id, parentId] : [name, req.params.id]));
    if (duplicate) throw new HttpError(409, 'DUPLICATE_GEOGRAPHY', `${def.label} already exists at this level`);
    req.db.prepare(`UPDATE ${def.table} SET name = ?, code = ?, active = ?, ${def.parentColumn ? `${def.parentColumn} = ?, ` : ''}updated_at = ? WHERE id = ?`)
      .run(...(def.parent ? [name, code, active, parentId, now(), req.params.id] : [name, code, active, now(), req.params.id]));
    audit(req.db, { user: req.user, action: `geography.${table}.updated`, entityType: def.label.toLowerCase(), entityId: req.params.id, details: { name, code, active: Boolean(active) }, req });
    const updated = req.db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(req.params.id);
    res.json({ success: true, data: serialize(updated, table) });
  });
}

for (const table of Object.keys(definitions)) {
  router.post(`/${table}`, requireRoles('super_admin'), createHandler(table));
  router.put(`/${table}/:id`, requireRoles('super_admin'), updateHandler(table));
}

module.exports = router;
