const express = require('express');
const { requireAuth } = require('../auth');
const {
  asyncHandler,
  scopeCondition,
  geographyJoins,
  sendCsv,
} = require('../helpers');
const { now } = require('../db');

const router = express.Router();
router.use(requireAuth);

function inCondition(column, ids) {
  return ids.length ? `${column} IN (${ids.map(() => '?').join(',')})` : '0=1';
}

async function reportVillages(db, user, query) {
  const scope = scopeCondition(user);
  const conditions = [scope.sql, 'v.active = 1'];
  const params = [...scope.params];
  const filters = { stateId: 's.id', districtId: 'd.id', blockId: 'b.id', panchayatId: 'p.id', villageId: 'v.id' };
  for (const [key, column] of Object.entries(filters)) {
    if (query[key]) {
      conditions.push(`${column} = ?`);
      params.push(String(query[key]));
    }
  }
  return db.all(`
    SELECT v.id AS village_id, v.name AS village_name, v.code AS village_code,
      p.id AS panchayat_id, p.name AS panchayat_name,
      b.id AS block_id, b.name AS block_name,
      d.id AS district_id, d.name AS district_name,
      s.id AS state_id, s.name AS state_name
    ${geographyJoins}
    WHERE ${conditions.join(' AND ')}
    ORDER BY s.name, d.name, b.name, p.name, v.name
  `, params);
}

function unique(rows, key) {
  const seen = new Set();
  return rows.filter((row) => {
    if (seen.has(row[key])) return false;
    seen.add(row[key]);
    return true;
  });
}

async function countQuery(db, sql, params) {
  return Number((await db.get(sql, params))?.count || 0);
}

async function recordStats(db, villageIds) {
  if (!villageIds.length) return { total: 0, active: 0, review: 0 };
  const row = await db.get(`
    SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active,
      COALESCE(SUM(CASE WHEN status = 'REVIEW' OR duplicate_flag = 1 THEN 1 ELSE 0 END), 0) AS review
    FROM administrative_records WHERE ${inCondition('village_id', villageIds)}
  `, villageIds);
  return { total: Number(row.total), active: Number(row.active), review: Number(row.review) };
}

async function groupRecordStats(db, villageIds, groupColumn) {
  if (!villageIds.length) return new Map();
  const groupExpressions = {
    panchayat_id: 'p.id',
    block_id: 'b.id',
    district_id: 'd.id',
  };
  const groupExpression = groupExpressions[groupColumn];
  if (!groupExpression) throw new Error(`Unsupported report grouping: ${groupColumn}`);
  const rows = await db.all(`
    SELECT ${groupExpression} AS group_id, COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN r.status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active,
      COALESCE(SUM(CASE WHEN r.status = 'REVIEW' OR r.duplicate_flag = 1 THEN 1 ELSE 0 END), 0) AS review
    FROM administrative_records r
    JOIN villages v ON v.id = r.village_id
    JOIN panchayats p ON p.id = v.panchayat_id
    JOIN blocks b ON b.id = p.block_id
    JOIN districts d ON d.id = b.district_id
    WHERE ${inCondition('r.village_id', villageIds)}
    GROUP BY ${groupExpression}
  `, villageIds);
  return new Map(rows.map((row) => [row.group_id, { total: Number(row.total), active: Number(row.active), review: Number(row.review) }]));
}

async function groupRecordStatsByVillage(db, villageIds, groupColumn) {
  if (!villageIds.length) return new Map();
  const rows = await db.all(`
    SELECT v.${groupColumn} AS group_id, COUNT(r.id) AS total,
      COALESCE(SUM(CASE WHEN r.status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active,
      COALESCE(SUM(CASE WHEN r.status = 'REVIEW' OR r.duplicate_flag = 1 THEN 1 ELSE 0 END), 0) AS review
    FROM villages v
    LEFT JOIN administrative_records r ON r.village_id = v.id
    WHERE ${inCondition('v.id', villageIds)}
    GROUP BY v.${groupColumn}
  `, villageIds);
  return new Map(rows.map((row) => [row.group_id, { total: Number(row.total), active: Number(row.active), review: Number(row.review) }]));
}

function activityMap(row) {
  let details = {};
  try {
    details = JSON.parse(row.details || '{}');
  } catch {
    details = {};
  }
  return {
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    userName: row.user_name || 'System',
    details,
    createdAt: row.created_at,
  };
}

router.get('/dashboard/summary', asyncHandler(async (req, res) => {
  const villages = await reportVillages(req.db, req.user, req.query);
  const villageIds = villages.map((row) => row.village_id);
  const stats = await recordStats(req.db, villageIds);
  const distributionStats = await groupRecordStatsByVillage(req.db, villageIds, 'id');
  const placeholders = villageIds.length ? villageIds.map(() => '?').join(',') : '';
  const recordIdCondition = villageIds.length
    ? `record_id IN (SELECT id FROM administrative_records WHERE village_id IN (${placeholders}))`
    : '0=1';
  const pendingCorrections = await countQuery(req.db, `SELECT COUNT(*) AS count FROM correction_requests WHERE status = 'PENDING' AND ${recordIdCondition}`, villageIds);
  const pendingDeletions = await countQuery(req.db, `SELECT COUNT(*) AS count FROM deletion_requests WHERE status = 'PENDING' AND ${recordIdCondition}`, villageIds);
  const districtIds = unique(villages, 'district_id').map((row) => row.district_id);
  const blockIds = unique(villages, 'block_id').map((row) => row.block_id);
  const panchayatIds = unique(villages, 'panchayat_id').map((row) => row.panchayat_id);
  const logs = await req.db.all(`
    SELECT a.*, u.name AS user_name FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    ORDER BY a.created_at DESC LIMIT 100
  `);
  const accessibleRecords = villageIds.length
    ? new Set((await req.db.all(`SELECT id FROM administrative_records WHERE ${inCondition('village_id', villageIds)}`, villageIds)).map((row) => row.id))
    : new Set();
  const recentActivities = logs.filter((log) => {
    if (req.user.role === 'super_admin') return true;
    if (log.entity_type === 'administrative_record') return accessibleRecords.has(log.entity_id);
    return log.user_id === req.user.id;
  }).slice(0, 8).map(activityMap);

  res.json({
    success: true,
    data: {
      counts: {
        districts: districtIds.length,
        blocks: blockIds.length,
        panchayats: panchayatIds.length,
        villages: villageIds.length,
        records: stats.total,
        reviewRecords: stats.review,
        pendingCorrections,
        pendingDeletions,
      },
      villageDistribution: villages.map((village) => ({
        id: village.village_id,
        name: village.village_name,
        panchayatName: village.panchayat_name,
        count: distributionStats.get(village.village_id)?.total || 0,
      })),
      recentActivities,
      generatedAt: now(),
    },
  });
}));

async function villageSummary(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const stats = await groupRecordStatsByVillage(req.db, ids, 'id');
  const rows = villages.map((village) => ({
    village: village.village_name,
    panchayat: village.panchayat_name,
    block: village.block_name,
    district: village.district_name,
    records: stats.get(village.village_id)?.total || 0,
    activeRecords: stats.get(village.village_id)?.active || 0,
    reviewRecords: stats.get(village.village_id)?.review || 0,
  }));
  if (req.query.format === 'csv') return sendCsv(res, 'village-summary.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.length } });
}

async function panchayatSummary(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const panchayats = unique(villages, 'panchayat_id');
  const stats = await groupRecordStats(req.db, ids, 'panchayat_id');
  const villageCounts = new Map();
  villages.forEach((village) => villageCounts.set(village.panchayat_id, (villageCounts.get(village.panchayat_id) || 0) + 1));
  const rows = panchayats.map((panchayat) => ({
    panchayat: panchayat.panchayat_name,
    block: panchayat.block_name,
    district: panchayat.district_name,
    villages: villageCounts.get(panchayat.panchayat_id) || 0,
    records: stats.get(panchayat.panchayat_id)?.total || 0,
    activeRecords: stats.get(panchayat.panchayat_id)?.active || 0,
    reviewRecords: stats.get(panchayat.panchayat_id)?.review || 0,
  }));
  if (req.query.format === 'csv') return sendCsv(res, 'panchayat-summary.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.length } });
}

async function blockSummary(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const blocks = unique(villages, 'block_id');
  const stats = await groupRecordStats(req.db, ids, 'block_id');
  const rows = blocks.map((block) => ({
    block: block.block_name,
    district: block.district_name,
    panchayats: unique(villages.filter((village) => village.block_id === block.block_id), 'panchayat_id').length,
    villages: villages.filter((village) => village.block_id === block.block_id).length,
    records: stats.get(block.block_id)?.total || 0,
    activeRecords: stats.get(block.block_id)?.active || 0,
    reviewRecords: stats.get(block.block_id)?.review || 0,
  }));
  if (req.query.format === 'csv') return sendCsv(res, 'block-summary.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.length } });
}

async function districtSummary(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const districts = unique(villages, 'district_id');
  const stats = await groupRecordStats(req.db, ids, 'district_id');
  const rows = districts.map((district) => ({
    district: district.district_name,
    state: district.state_name,
    blocks: unique(villages.filter((village) => village.district_id === district.district_id), 'block_id').length,
    villages: villages.filter((village) => village.district_id === district.district_id).length,
    records: stats.get(district.district_id)?.total || 0,
    activeRecords: stats.get(district.district_id)?.active || 0,
    reviewRecords: stats.get(district.district_id)?.review || 0,
  }));
  if (req.query.format === 'csv') return sendCsv(res, 'district-summary.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.length } });
}

async function dataQuality(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const rows = ids.length ? (await req.db.all(`
    SELECT r.reference, r.name, r.status, r.duplicate_flag, v.name AS village,
      p.name AS panchayat, b.name AS block
    FROM administrative_records r
    JOIN villages v ON v.id = r.village_id
    JOIN panchayats p ON p.id = v.panchayat_id
    JOIN blocks b ON b.id = p.block_id
    WHERE ${inCondition('r.village_id', ids)} AND (r.duplicate_flag = 1 OR r.status = 'REVIEW')
    ORDER BY r.updated_at DESC
  `, ids)).map((row) => ({
    reference: row.reference,
    name: row.name,
    village: row.village,
    panchayat: row.panchayat,
    block: row.block,
    issue: row.duplicate_flag ? 'Possible duplicate' : 'Administrative review',
    status: row.status,
  })) : [];
  const stats = await recordStats(req.db, ids);
  if (req.query.format === 'csv') return sendCsv(res, 'data-quality.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.length, summary: { reviewRecords: stats.review, duplicateOrReviewRecords: rows.length } } });
}

async function civicIssueReport(req, res) {
  const villages = await reportVillages(req.db, req.user, req.query);
  const ids = villages.map((row) => row.village_id);
  const rows = ids.length ? await req.db.all(`
    SELECT v.name AS village, i.category, i.status, COUNT(*) AS issues
    FROM civic_issues i JOIN villages v ON v.id = i.village_id
    WHERE ${inCondition('i.village_id', ids)}
    GROUP BY v.name, i.category, i.status ORDER BY v.name, i.category
  `, ids) : [];
  if (req.query.format === 'csv') return sendCsv(res, 'civic-issues.csv', rows);
  res.json({ success: true, data: { items: rows, total: rows.reduce((sum, row) => sum + Number(row.issues), 0) } });
}

router.get('/reports/village-summary', asyncHandler(villageSummary));
router.get('/reports/panchayat-summary', asyncHandler(panchayatSummary));
router.get('/reports/block-summary', asyncHandler(blockSummary));
router.get('/reports/district-summary', asyncHandler(districtSummary));
router.get('/reports/data-quality', asyncHandler(dataQuality));
router.get('/reports/civic-issues', asyncHandler(civicIssueReport));

module.exports = router;
