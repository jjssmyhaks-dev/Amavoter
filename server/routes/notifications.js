const express = require('express');
const { requireAuth } = require('../auth');
const { HttpError, asyncHandler, pagination, listData } = require('../helpers');
const { now } = require('../db');

const router = express.Router();
router.use(requireAuth);

router.get('/notifications', asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const total = req.db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ?').get(req.user.id).count;
  const unread = req.db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).count;
  const rows = req.db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .all(req.user.id, limit, offset);
  res.json({ success: true, data: {
    items: rows.map((row) => ({ id: row.id, title: row.title, message: row.message, readAt: row.read_at, createdAt: row.created_at })),
    unread,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  } });
}));

router.patch('/notifications/:id/read', asyncHandler(async (req, res) => {
  const notification = req.db.prepare('SELECT * FROM notifications WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!notification) throw new HttpError(404, 'NOT_FOUND', 'Notification not found');
  req.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(now(), notification.id);
  res.json({ success: true, data: { id: notification.id, readAt: now() } });
}));

router.post('/notifications/read-all', asyncHandler(async (req, res) => {
  req.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), req.user.id);
  res.json({ success: true, data: { message: 'All notifications marked as read' } });
}));

module.exports = router;
