const express = require('express');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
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
  audit,
  notify,
} = require('../helpers');
const { id, now } = require('../db');
const { BRAHMAGIRI_VILLAGE_ID, extractElectoralRoll } = require('../electoral-roll-import');

const router = express.Router();
router.use(requireAuth);

const recordWriters = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator', 'data_operator'];
const recordEditors = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator'];
const statuses = ['ACTIVE', 'REVIEW', 'DEACTIVATED'];

const recordFrom = `
  FROM administrative_records r
  JOIN villages v ON v.id = r.village_id
  JOIN panchayats p ON p.id = v.panchayat_id
  JOIN blocks b ON b.id = p.block_id
  JOIN districts d ON d.id = b.district_id
  JOIN states s ON s.id = d.state_id
  LEFT JOIN electoral_roll_details er ON er.record_id = r.id
`;
const recordSelect = `
  r.*, v.name AS village_name, v.code AS village_code,
  p.id AS panchayat_id, p.name AS panchayat_name,
  b.id AS block_id, b.name AS block_name,
  d.id AS district_id, d.name AS district_name,
  s.id AS state_id, s.name AS state_name,
  er.epic_number, er.serial_number, er.relation_label, er.relation_name,
  er.house_number, er.age AS electoral_age, er.gender AS electoral_gender,
  er.roll_year, er.assembly_constituency, er.part_number
`;

function serializeRecord(row) {
  return {
    id: row.id,
    reference: row.reference,
    name: row.name,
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
    status: row.status,
    source: row.source,
    duplicateFlag: Boolean(row.duplicate_flag),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    electoralRoll: row.epic_number ? {
      epicNumber: row.epic_number,
      serialNumber: row.serial_number,
      relationLabel: row.relation_label,
      relationName: row.relation_name,
      houseNumber: row.house_number,
      age: row.electoral_age,
      gender: row.electoral_gender,
      rollYear: row.roll_year,
      assemblyConstituency: row.assembly_constituency,
      partNumber: row.part_number,
    } : null,
  };
}

async function findRecord(db, user, recordId) {
  const row = await db.get(`SELECT ${recordSelect} ${recordFrom} WHERE r.id = ?`, [recordId]);
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Administrative record not found');
  const scope = scopeCondition(user);
  const allowed = await db.get(`SELECT r.id ${recordFrom} WHERE r.id = ? AND ${scope.sql}`, [recordId, ...scope.params]);
  if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this record');
  return row;
}

async function generateReference(db) {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const reference = `AR-${year}-${crypto.randomInt(1000, 10000)}`;
    if (!(await db.get('SELECT id FROM administrative_records WHERE reference = ?', [reference]))) return reference;
  }
  return `AR-${year}-${Date.now()}`;
}

function validateStatus(value, fallback = 'ACTIVE') {
  const status = value || fallback;
  if (!statuses.includes(status)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'status', message: `Status must be ${statuses.join(', ')}` }]);
  }
  return status;
}

function buildRecordFilter(req) {
  const scope = scopeCondition(req.user);
  const conditions = [scope.sql];
  const params = [...scope.params];
  if (req.query.search) {
    conditions.push('(LOWER(r.reference) LIKE ? OR LOWER(r.name) LIKE ?)');
    const search = `%${String(req.query.search).trim().toLowerCase()}%`;
    params.push(search, search);
  }
  const filters = {
    stateId: 's.id',
    districtId: 'd.id',
    blockId: 'b.id',
    panchayatId: 'p.id',
    villageId: 'v.id',
    status: 'r.status',
  };
  for (const [key, column] of Object.entries(filters)) {
    if (req.query[key]) {
      conditions.push(`${column} = ?`);
      params.push(key === 'status' ? String(req.query[key]).toUpperCase() : String(req.query[key]));
    }
  }
  if (req.query.dateFrom) {
    conditions.push('r.created_at >= ?');
    params.push(String(req.query.dateFrom).length === 10 ? `${req.query.dateFrom}T00:00:00.000Z` : String(req.query.dateFrom));
  }
  if (req.query.dateTo) {
    conditions.push('r.created_at <= ?');
    params.push(String(req.query.dateTo).length === 10 ? `${req.query.dateTo}T23:59:59.999Z` : String(req.query.dateTo));
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, params };
}

function slugifyFilename(value) {
  return String(value || 'records')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'records';
}

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const { where, params } = buildRecordFilter(req);
  const total = (await req.db.get(`SELECT COUNT(*) AS count ${recordFrom} ${where}`, params)).count;
  const rows = await req.db.all(`SELECT ${recordSelect} ${recordFrom} ${where} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ success: true, data: listData(rows.map(serializeRecord), total, page, limit) });
}));

router.get('/export', asyncHandler(async (req, res) => {
  const { where, params } = buildRecordFilter(req);
  const rows = await req.db.all(`
    SELECT ${recordSelect} ${recordFrom} ${where}
    ORDER BY v.name, COALESCE(er.part_number, 0), COALESCE(er.serial_number, 0), r.reference
  `, params);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'AMA Voter';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Records', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'Serial No.', key: 'serialNumber', width: 11 },
    { header: 'Reference / EPIC', key: 'reference', width: 18 },
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Relation', key: 'relationLabel', width: 18 },
    { header: 'Relation Name', key: 'relationName', width: 28 },
    { header: 'House No.', key: 'houseNumber', width: 14 },
    { header: 'Age', key: 'age', width: 8 },
    { header: 'Gender', key: 'gender', width: 10 },
    { header: 'Village', key: 'villageName', width: 20 },
    { header: 'Village Code', key: 'villageCode', width: 16 },
    { header: 'Gram Panchayat', key: 'panchayatName', width: 22 },
    { header: 'Block', key: 'blockName', width: 18 },
    { header: 'District', key: 'districtName', width: 16 },
    { header: 'State', key: 'stateName', width: 16 },
    { header: 'Booth', key: 'booth', width: 18 },
    { header: 'Status', key: 'status', width: 13 },
    { header: 'Roll Year', key: 'rollYear', width: 11 },
    { header: 'Assembly Constituency', key: 'assemblyConstituency', width: 24 },
    { header: 'Part No.', key: 'partNumber', width: 10 },
    { header: 'Source', key: 'source', width: 42 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF176B5B' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 22;

  rows.forEach((row, index) => {
    sheet.addRow({
      serialNumber: row.serial_number ?? index + 1,
      reference: row.reference,
      name: row.name,
      relationLabel: row.relation_label || '',
      relationName: row.relation_name || '',
      houseNumber: row.house_number || '',
      age: row.electoral_age ?? '',
      gender: row.electoral_gender || '',
      villageName: row.village_name,
      villageCode: row.village_code,
      panchayatName: row.panchayat_name,
      blockName: row.block_name,
      districtName: row.district_name,
      stateName: row.state_name,
      booth: '',
      status: row.status,
      rollYear: row.roll_year ?? '',
      assemblyConstituency: row.assembly_constituency || '',
      partNumber: row.part_number ?? '',
      source: row.source || '',
    });
  });

  if (rows.length) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: rows.length + 1, column: sheet.columns.length },
    };
  }

  let baseName = 'records-export';
  if (req.query.villageId && rows.length) {
    baseName = `${slugifyFilename(rows[0].village_name)}-records`;
  } else if (req.query.panchayatId && rows.length) {
    baseName = `${slugifyFilename(rows[0].panchayat_name)}-gp-records`;
  } else if (req.query.blockId && rows.length) {
    baseName = `${slugifyFilename(rows[0].block_name)}-block-records`;
  }

  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
  res.send(Buffer.from(buffer));
}));

router.post('/', requireRoles(...recordWriters), asyncHandler(async (req, res) => {
  const body = req.body || {};
  const name = requiredString(body.name, 'name', 200);
  const villageId = requiredString(body.villageId, 'villageId');
  await assertVillageAccess(req.db, req.user, villageId);
  const reference = body.reference ? requiredString(body.reference, 'reference', 50).toUpperCase() : await generateReference(req.db);
  if (!/^[A-Z0-9-]{3,50}$/.test(reference)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request information', [{ field: 'reference', message: 'Use 3–50 letters, numbers or hyphens' }]);
  }
  if (await req.db.get('SELECT id FROM administrative_records WHERE LOWER(reference) = LOWER(?)', [reference])) {
    throw new HttpError(409, 'DUPLICATE_REFERENCE', 'A record with this reference already exists');
  }
  const status = validateStatus(body.status);
  const source = optionalString(body.source, 'source', 200) || 'Manual entry';
  const duplicate = await req.db.get('SELECT id, reference FROM administrative_records WHERE LOWER(name) = LOWER(?) AND village_id = ?', [name, villageId]);
  const timestamp = now();
  const recordId = id('record');
  await req.db.run(
    `INSERT INTO administrative_records
      (id, reference, name, village_id, status, source, duplicate_flag, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [recordId, reference, name, villageId, duplicate ? 'REVIEW' : status, source, duplicate ? 1 : 0, req.user.id, timestamp, timestamp],
  );
  if (duplicate) {
    await req.db.run('UPDATE administrative_records SET duplicate_flag = 1, updated_at = ? WHERE id = ?', [timestamp, duplicate.id]);
  }
  await audit(req.db, { user: req.user, action: 'record.created', entityType: 'administrative_record', entityId: recordId, details: { reference, villageId, duplicateFlag: Boolean(duplicate) }, req });
  if (duplicate) {
    const admins = await req.db.all("SELECT id FROM users WHERE role = 'super_admin' AND status = 'ACTIVE'");
    for (const admin of admins) {
      await notify(req.db, { userId: admin.id, title: 'Possible duplicate record', message: `${reference} was flagged for administrative review.` });
    }
  }
  const created = await findRecord(req.db, req.user, recordId);
  res.status(201).json({ success: true, data: serializeRecord(created), warning: duplicate ? `Possible duplicate of ${duplicate.reference}; marked for review.` : undefined });
}));

router.post('/import-electoral-roll', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const encodedPdf = requiredString(req.body?.pdfBase64, 'pdfBase64', 14_000_000);
  const filename = optionalString(req.body?.filename, 'filename', 200) || 'electoral-roll.pdf';
  if (!filename.toLowerCase().endsWith('.pdf')) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Upload a PDF electoral roll.');
  }
  const pdf = Buffer.from(encodedPdf.replace(/^data:application\/pdf;base64,/, ''), 'base64');
  if (!pdf.subarray(0, 4).equals(Buffer.from('%PDF'))) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The uploaded file is not a valid PDF.');
  }
  const { entries, partNumber } = await extractElectoralRoll(pdf);
  const village = await req.db.get('SELECT id FROM villages WHERE id = ?', [BRAHMAGIRI_VILLAGE_ID]);
  if (!village) throw new HttpError(400, 'VALIDATION_ERROR', 'Brahmagiri village is not available.');
  const timestamp = now();
  const source = `Imported from ${filename} · 2027 Draft Electoral Roll, AC 108, Part ${partNumber}`;
  let created = 0;
  let updated = 0;
  await req.db.transaction(async (tx) => {
    for (const entry of entries) {
      let record = await tx.get('SELECT id FROM administrative_records WHERE reference = ? AND village_id = ?', [entry.epicNumber, village.id]);
      if (record) {
        await tx.run('UPDATE administrative_records SET name = ?, source = ?, updated_at = ? WHERE id = ?', [entry.name, source, timestamp, record.id]);
        updated += 1;
      } else {
        const recordId = id('record');
        await tx.run(
          "INSERT INTO administrative_records (id, reference, name, village_id, status, source, duplicate_flag, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?)",
          [recordId, entry.epicNumber, entry.name, village.id, source, req.user.id, timestamp, timestamp],
        );
        record = { id: recordId };
        created += 1;
      }
      await tx.run(
        `INSERT INTO electoral_roll_details (record_id, epic_number, serial_number, relation_label, relation_name, house_number, age, gender, roll_year, assembly_constituency, part_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2027, ?, ?)
         ON CONFLICT(record_id) DO UPDATE SET epic_number = excluded.epic_number, serial_number = excluded.serial_number, relation_label = excluded.relation_label, relation_name = excluded.relation_name, house_number = excluded.house_number, age = excluded.age, gender = excluded.gender, roll_year = excluded.roll_year, assembly_constituency = excluded.assembly_constituency, part_number = excluded.part_number`,
        [record.id, entry.epicNumber, entry.serialNumber, entry.relationLabel, entry.relationName, entry.houseNumber, entry.age, entry.gender, '108 - ବ୍ରହ୍ମଗିରି', partNumber],
      );
    }
  });
  await audit(req.db, { user: req.user, action: 'electoral_roll.imported', entityType: 'village', entityId: village.id, details: { filename, entries: entries.length, created, updated, partNumber }, req });
  res.status(201).json({ success: true, data: { villageId: village.id, entries: entries.length, created, updated, partNumber, source } });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, data: serializeRecord(await findRecord(req.db, req.user, req.params.id)) });
}));

router.patch('/:id', requireRoles(...recordEditors), asyncHandler(async (req, res) => {
  const existing = await findRecord(req.db, req.user, req.params.id);
  const body = req.body || {};
  const name = body.name === undefined ? existing.name : requiredString(body.name, 'name', 200);
  const villageId = body.villageId === undefined ? existing.village_id : requiredString(body.villageId, 'villageId');
  if (villageId !== existing.village_id) await assertVillageAccess(req.db, req.user, villageId);
  const status = body.status === undefined ? existing.status : validateStatus(body.status);
  const source = body.source === undefined ? existing.source : (optionalString(body.source, 'source', 200) || 'Manual entry');
  const duplicate = await req.db.get('SELECT id, reference FROM administrative_records WHERE LOWER(name) = LOWER(?) AND village_id = ? AND id <> ?', [name, villageId, existing.id]);
  const timestamp = now();
  await req.db.run(
    `UPDATE administrative_records
     SET name = ?, village_id = ?, status = ?, source = ?, duplicate_flag = ?, updated_at = ?
     WHERE id = ?`,
    [name, villageId, duplicate ? 'REVIEW' : status, source, duplicate ? 1 : 0, timestamp, existing.id],
  );
  if (duplicate) await req.db.run('UPDATE administrative_records SET duplicate_flag = 1 WHERE id = ?', [duplicate.id]);
  await audit(req.db, {
    user: req.user,
    action: 'record.updated',
    entityType: 'administrative_record',
    entityId: existing.id,
    details: { previous: { name: existing.name, villageId: existing.village_id, status: existing.status, source: existing.source }, updated: { name, villageId, status, source } },
    req,
  });
  res.json({ success: true, data: serializeRecord(await findRecord(req.db, req.user, existing.id)), warning: duplicate ? `Possible duplicate of ${duplicate.reference}; marked for review.` : undefined });
}));

router.post('/:id/corrections', requireRoles(...recordWriters), asyncHandler(async (req, res) => {
  const record = await findRecord(req.db, req.user, req.params.id);
  const details = requiredString(req.body?.details, 'details', 1000);
  const requestId = id('correction');
  await req.db.run(
    'INSERT INTO correction_requests (id, record_id, details, requested_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [requestId, record.id, details, req.user.id, now()],
  );
  await audit(req.db, { user: req.user, action: 'record.correction_requested', entityType: 'administrative_record', entityId: record.id, details: { requestId }, req });
  const admins = await req.db.all("SELECT id FROM users WHERE role = 'super_admin' AND status = 'ACTIVE'");
  for (const admin of admins) {
    await notify(req.db, { userId: admin.id, title: 'Correction request received', message: `${record.reference} has a pending correction request.` });
  }
  res.status(201).json({ success: true, data: { id: requestId, recordId: record.id, status: 'PENDING', details } });
}));

router.post('/:id/deletion-requests', requireRoles(...recordWriters), asyncHandler(async (req, res) => {
  const record = await findRecord(req.db, req.user, req.params.id);
  const reason = requiredString(req.body?.reason, 'reason', 1000);
  const requestId = id('deletion');
  await req.db.run(
    'INSERT INTO deletion_requests (id, record_id, reason, requested_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [requestId, record.id, reason, req.user.id, now()],
  );
  await audit(req.db, { user: req.user, action: 'record.deletion_requested', entityType: 'administrative_record', entityId: record.id, details: { requestId }, req });
  const admins = await req.db.all("SELECT id FROM users WHERE role = 'super_admin' AND status = 'ACTIVE'");
  for (const admin of admins) {
    await notify(req.db, { userId: admin.id, title: 'Deletion request received', message: `${record.reference} has a pending deletion request.` });
  }
  res.status(201).json({ success: true, data: { id: requestId, recordId: record.id, status: 'PENDING', reason } });
}));

router.get('/:id/history', asyncHandler(async (req, res) => {
  const record = await findRecord(req.db, req.user, req.params.id);
  const { page, limit, offset } = pagination(req.query);
  const total = (await req.db.get("SELECT COUNT(*) AS count FROM audit_logs WHERE entity_type = 'administrative_record' AND entity_id = ?", [record.id])).count;
  const rows = await req.db.all(`
    SELECT a.*, u.name AS user_name FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    WHERE a.entity_type = 'administrative_record' AND a.entity_id = ?
    ORDER BY a.created_at DESC LIMIT ? OFFSET ?
  `, [record.id, limit, offset]);
  res.json({ success: true, data: listData(rows.map((row) => ({
    id: row.id,
    action: row.action,
    userName: row.user_name || 'System',
    details: JSON.parse(row.details || '{}'),
    createdAt: row.created_at,
  })), total, page, limit) });
}));

module.exports = router;
