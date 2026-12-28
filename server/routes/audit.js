const express = require('express');
const { requireAuth, requireRoles } = require('../auth');
const { asyncHandler, pagination, listData, sendCsv } = require('../helpers');

const router = express.Router();
router.use(requireAuth);

router.get('/audit-logs', requireRoles('super_admin'), asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const conditions = [];
  const params = [];
  if (req.query.search) {
    conditions.push('(LOWER(a.action) LIKE ? OR LOWER(a.entity_type) LIKE ? OR LOWER(a.entity_id) LIKE ?)');
    const search = `%${String(req.query.search).toLowerCase()}%`;
    params.push(search, search, search);
  }
  if (req.query.action) {
    conditions.push('a.action = ?');
    params.push(String(req.query.action));
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const total = req.db.prepare(`SELECT COUNT(*) AS count FROM audit_logs a ${where}`).get(...params).count;
  const rows = req.db.prepare(`
    SELECT a.*, u.name AS user_name, u.email AS user_email
    FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
    ${where} ORDER BY a.created_at DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const items = rows.map((row) => ({
    id: row.id,
    userName: row.user_name || 'System',
    userEmail: row.user_email || null,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: JSON.parse(row.details || '{}'),
    ipAddress: row.ip_address,
    createdAt: row.created_at,
  }));
  if (req.query.format === 'csv') return sendCsv(res, 'audit-logs.csv', items);
  res.json({ success: true, data: listData(items, total, page, limit) });
}));

module.exports = router;
