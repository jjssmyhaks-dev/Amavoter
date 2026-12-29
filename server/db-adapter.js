const { Pool } = require('pg');

function toPostgresSql(sql) {
  let out = '';
  let paramIndex = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" && !inDoubleQuote) {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      i += 1;
      continue;
    }
    if (ch === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '?' && !inSingleQuote && !inDoubleQuote) {
      paramIndex += 1;
      out += `$${paramIndex}`;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  const hasOrIgnore = /\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out);
  if (hasOrIgnore) {
    out = out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(out)) {
      out = out.replace(/;\s*$/, '');
      out += ' ON CONFLICT DO NOTHING';
    }
  }
  return out;
}

function normalizePgRow(row) {
  if (!row) return row;
  if ('count' in row && typeof row.count === 'string' && /^\d+$/.test(row.count)) {
    return { ...row, count: Number(row.count) };
  }
  return row;
}

function wrapSqlite(sqliteDb) {
  const stmtCache = new Map();
  function prepare(sql) {
    let stmt = stmtCache.get(sql);
    if (!stmt) {
      stmt = sqliteDb.prepare(sql);
      if (stmtCache.size > 200) stmtCache.clear();
      stmtCache.set(sql, stmt);
    }
    return stmt;
  }
  return {
    isPostgres: false,
    dialect: 'sqlite',
    raw: sqliteDb,
    prepare: (sql) => sqliteDb.prepare(sql),
    async get(sql, params = []) {
      return prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      return prepare(sql).run(...params);
    },
    async exec(sql) {
      return sqliteDb.exec(sql);
    },
    async transaction(fn) {
      sqliteDb.exec('BEGIN');
      try {
        const result = await fn(this);
        sqliteDb.exec('COMMIT');
        return result;
      } catch (error) {
        sqliteDb.exec('ROLLBACK');
        throw error;
      }
    },
    async close() {
      sqliteDb.close();
    },
  };
}

function wrapPostgres(pool) {
  function makeExecutor(client) {
    return {
      isPostgres: true,
      dialect: 'postgres',
      raw: pool,
      async get(sql, params = []) {
        const result = await client.query(toPostgresSql(sql), params);
        return normalizePgRow(result.rows[0]);
      },
      async all(sql, params = []) {
        const result = await client.query(toPostgresSql(sql), params);
        return result.rows.map(normalizePgRow);
      },
      async run(sql, params = []) {
        const result = await client.query(toPostgresSql(sql), params);
        return { changes: result.rowCount || 0 };
      },
      async exec(sql) {
        return client.query(sql);
      },
    };
  }
  const base = makeExecutor(pool);
  return {
    ...base,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(makeExecutor(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

function isPostgresUrl(url) {
  return typeof url === 'string' && /^postgres(ql)?:\/\//i.test(url.trim());
}

function createPostgresPool(connectionString = process.env.DATABASE_URL) {
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString || '');
  return new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: Number.parseInt(process.env.PG_POOL_MAX, 10) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
}

function mapDbError(error) {
  if (!error) return null;
  if (typeof error.code === 'string' && error.code.startsWith('SQLITE_CONSTRAINT')) {
    const isFk = error.code.includes('FOREIGNKEY');
    return {
      status: isFk ? 400 : 409,
      code: isFk ? 'VALIDATION_ERROR' : 'DUPLICATE_ENTRY',
      message: isFk ? 'A related record is missing or invalid' : 'A record with these details already exists',
    };
  }
  // PostgreSQL error codes: 23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation
  if (error.code === '23505') {
    return { status: 409, code: 'DUPLICATE_ENTRY', message: 'A record with these details already exists' };
  }
  if (error.code === '23503' || error.code === '23514') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'A related record is missing or invalid' };
  }
  return null;
}

module.exports = {
  toPostgresSql,
  wrapSqlite,
  wrapPostgres,
  isPostgresUrl,
  createPostgresPool,
  mapDbError,
};
