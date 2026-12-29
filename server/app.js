const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const rateLimitModule = require('express-rate-limit');
const { createDatabase, seedDatabase } = require('./db');
const { wrapSqlite, wrapPostgres, isPostgresUrl, createPostgresPool, mapDbError } = require('./db-adapter');
const { HttpError } = require('./helpers');
const { newRequestId: makeRequestId } = require('./auth');
const authRoutes = require('./routes/auth');
const geographyRoutes = require('./routes/geography');
const recordRoutes = require('./routes/records');
const userRoutes = require('./routes/users');
const reportRoutes = require('./routes/reports');
const auditRoutes = require('./routes/audit');
const notificationRoutes = require('./routes/notifications');
const boothRoutes = require('./routes/booths');

const rateLimit = rateLimitModule.rateLimit || rateLimitModule;

function createApp({ db = null } = {}) {
  let database;
  if (db) {
    database = typeof db.all === 'function' ? db : wrapSqlite(db);
  } else if (isPostgresUrl(process.env.DATABASE_URL)) {
    database = wrapPostgres(createPostgresPool(process.env.DATABASE_URL));
  } else {
    const sqliteDb = createDatabase();
    seedDatabase(sqliteDb);
    database = wrapSqlite(sqliteDb);
  }

  const app = express();
  app.locals.db = database;
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: process.env.NODE_ENV === 'production' ? {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:'],
        scriptSrc: ["'self'"],
      },
    } : false,
  }));
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    req.db = database;
    req.id = makeRequestId();
    res.setHeader('X-Request-Id', req.id);
    next();
  });

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
  });
  app.use('/api/v1/auth/login', loginLimiter);
  app.use('/api/v1', apiLimiter);

  app.get('/api/health', (req, res) => {
    res.json({ success: true, data: { status: 'ok', database: database.dialect, timestamp: new Date().toISOString() } });
  });
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1', geographyRoutes);
  app.use('/api/v1/records', recordRoutes);
  app.use('/api/v1/users', userRoutes);
  app.use('/api/v1', reportRoutes);
  app.use('/api/v1', auditRoutes);
  app.use('/api/v1', notificationRoutes);
  app.use('/api/v1', boothRoutes);

  app.use('/api', (req, res, next) => next(new HttpError(404, 'NOT_FOUND', 'API endpoint not found')));

  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  if (!process.env.VERCEL && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    let code = error.code || 'INTERNAL_ERROR';
    let message = error.message || 'Something went wrong';
    let details = error.details || [];
    const mapped = mapDbError(error);
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Invalid JSON request body';
    } else if (mapped) {
      status = mapped.status;
      code = mapped.code;
      message = mapped.message;
      details = [];
    } else if (status >= 500) {
      console.error(`[${req.id}]`, error);
      code = 'INTERNAL_ERROR';
      message = 'Something went wrong. Please try again.';
      details = [];
    }
    res.status(status).json({ success: false, error_code: code, message, details });
  });
  return app;
}

module.exports = { createApp };
