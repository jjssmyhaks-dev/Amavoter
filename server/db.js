const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const puriPanchayats = require('./data/puri-panchayats.json');
const puriVillages = require('./data/puri-villages.json');
const indiaGeography = require('./data/india-geography.json');
const brahmagiriElectoralRoll = require('./data/brahmagiri-electoral-roll-2027.json');
const brahmagiriElectoralRollPart173 = require('./data/brahmagiri-electoral-roll-2027-part-173.json');
const sanabandhakeraElectoralRollPart175 = require('./data/sanabandhakera-electoral-roll-2027-part-175.json');
const badabandhakeraElectoralRollPart177 = require('./data/badabandhakera-electoral-roll-2027-part-177.json');

const DEFAULT_DATABASE_PATH = path.join(__dirname, '..', 'data', 'ama-voter.db');

function now() {
  return new Date().toISOString();
}

function id(prefix = 'id') {
  return `${prefix}-${crypto.randomUUID()}`;
}

function migrateVillagesTable(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'villages'").get();
  // Older MVP databases prevented two distinct LGD village codes from having
  // the same name within one GP. Rebuild only that legacy table; child foreign
  // keys and all existing rows are preserved.
  if (!table?.sql || !/UNIQUE\s*\(\s*panchayat_id\s*,\s*name\s*\)/i.test(table.sql)) return;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE villages_migration (
        id TEXT PRIMARY KEY,
        panchayat_id TEXT NOT NULL REFERENCES panchayats(id) ON DELETE RESTRICT,
        name TEXT NOT NULL COLLATE NOCASE,
        code TEXT NOT NULL COLLATE NOCASE UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO villages_migration (id, panchayat_id, name, code, active, created_at, updated_at)
        SELECT id, panchayat_id, name, code, active, created_at, updated_at FROM villages;
      DROP TABLE villages;
      ALTER TABLE villages_migration RENAME TO villages;
      CREATE INDEX IF NOT EXISTS idx_villages_panchayat ON villages(panchayat_id);
      COMMIT;
    `);
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length) throw new Error('Village table migration left foreign-key violations');
}

function migrate(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      mobile TEXT COLLATE NOCASE UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator', 'data_operator', 'reporting_user')),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
      scope TEXT NOT NULL DEFAULT '{}',
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS states (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(name)
    );

    CREATE TABLE IF NOT EXISTS districts (
      id TEXT PRIMARY KEY,
      state_id TEXT NOT NULL REFERENCES states(id) ON DELETE RESTRICT,
      name TEXT NOT NULL COLLATE NOCASE,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(state_id, name)
    );

    CREATE TABLE IF NOT EXISTS blocks (
      id TEXT PRIMARY KEY,
      district_id TEXT NOT NULL REFERENCES districts(id) ON DELETE RESTRICT,
      name TEXT NOT NULL COLLATE NOCASE,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(district_id, name)
    );

    CREATE TABLE IF NOT EXISTS panchayats (
      id TEXT PRIMARY KEY,
      block_id TEXT NOT NULL REFERENCES blocks(id) ON DELETE RESTRICT,
      name TEXT NOT NULL COLLATE NOCASE,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(block_id, name)
    );

    CREATE TABLE IF NOT EXISTS villages (
      id TEXT PRIMARY KEY,
      panchayat_id TEXT NOT NULL REFERENCES panchayats(id) ON DELETE RESTRICT,
      name TEXT NOT NULL COLLATE NOCASE,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS polling_areas (
      id TEXT PRIMARY KEY,
      village_id TEXT NOT NULL REFERENCES villages(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      leader_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(village_id, name)
    );

    CREATE TABLE IF NOT EXISTS administrative_records (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
      name TEXT NOT NULL,
      village_id TEXT NOT NULL REFERENCES villages(id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVIEW', 'DEACTIVATED')),
      source TEXT NOT NULL DEFAULT 'Manual entry',
      duplicate_flag INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contact_details (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL UNIQUE REFERENCES administrative_records(id) ON DELETE CASCADE,
      mobile TEXT,
      email TEXT,
      preferred_channel TEXT NOT NULL DEFAULT 'none',
      consent_status TEXT NOT NULL DEFAULT 'NOT_GIVEN' CHECK (consent_status IN ('NOT_GIVEN', 'GIVEN', 'WITHDRAWN')),
      consent_date TEXT,
      purpose TEXT,
      opted_out INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS electoral_roll_details (
      record_id TEXT PRIMARY KEY REFERENCES administrative_records(id) ON DELETE CASCADE,
      epic_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
      serial_number INTEGER NOT NULL,
      relation_label TEXT NOT NULL,
      relation_name TEXT NOT NULL,
      house_number TEXT NOT NULL,
      age INTEGER NOT NULL CHECK (age >= 0),
      gender TEXT NOT NULL,
      roll_year INTEGER NOT NULL,
      assembly_constituency TEXT NOT NULL,
      part_number INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consent_records (
      id TEXT PRIMARY KEY,
      contact_id TEXT NOT NULL REFERENCES contact_details(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('GIVEN', 'WITHDRAWN')),
      purpose TEXT NOT NULL,
      evidence TEXT,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS correction_requests (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL REFERENCES administrative_records(id) ON DELETE CASCADE,
      details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deletion_requests (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL REFERENCES administrative_records(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS civic_issues (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
      village_id TEXT NOT NULL REFERENCES villages(id) ON DELETE RESTRICT,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS issue_status_history (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL REFERENCES civic_issues(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      comment TEXT,
      changed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_districts_state ON districts(state_id);
    CREATE INDEX IF NOT EXISTS idx_blocks_district ON blocks(district_id);
    CREATE INDEX IF NOT EXISTS idx_panchayats_block ON panchayats(block_id);
    CREATE INDEX IF NOT EXISTS idx_villages_panchayat ON villages(panchayat_id);
    CREATE INDEX IF NOT EXISTS idx_polling_areas_village ON polling_areas(village_id);
    CREATE INDEX IF NOT EXISTS idx_polling_areas_leader ON polling_areas(leader_id);
    CREATE INDEX IF NOT EXISTS idx_records_village ON administrative_records(village_id);
    CREATE INDEX IF NOT EXISTS idx_records_status ON administrative_records(status);
    CREATE INDEX IF NOT EXISTS idx_records_created ON administrative_records(created_at);
    CREATE INDEX IF NOT EXISTS idx_electoral_roll_part ON electoral_roll_details(roll_year, part_number, serial_number);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  `);
  migrateVillagesTable(db);
}

function createDatabase(filename = process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH) {
  const resolved = filename === ':memory:' ? filename : path.resolve(filename);
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

function insertUser(db, { email, mobile = null, name, password, role, scope = {} }) {
  const timestamp = now();
  db.prepare(`
    INSERT INTO users (id, email, mobile, name, password_hash, role, status, scope, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
  `).run(id('user'), email, mobile, name, bcrypt.hashSync(password, 10), role, JSON.stringify(scope), timestamp, timestamp);
}

function ensureLeaderAccount(db) {
  const email = 'leader@amavoter.local';
  if (!db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    insertUser(db, {
      email,
      mobile: '9000000004',
      name: 'Meera Das',
      password: 'Leader@123',
      // The storage key remains compatible with existing databases; the API exposes Leader.
      role: 'reporting_user',
      scope: { districtId: 'district-khordha' },
    });
  }
}

function seedPuriGeography(db) {
  const timestamp = now();
  let odisha = db.prepare("SELECT id FROM states WHERE name = 'Odisha'").get();
  if (!odisha) {
    db.prepare('INSERT OR IGNORE INTO states (id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run('state-odisha', 'Odisha', 'OD', timestamp, timestamp);
    odisha = db.prepare("SELECT id FROM states WHERE name = 'Odisha'").get();
  }
  let puri = db.prepare('SELECT id FROM districts WHERE state_id = ? AND name = ?').get(odisha.id, 'Puri');
  if (!puri) {
    db.prepare('INSERT OR IGNORE INTO districts (id, state_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
      .run('district-puri', odisha.id, 'Puri', 'PU', timestamp, timestamp);
    puri = db.prepare('SELECT id FROM districts WHERE state_id = ? AND name = ?').get(odisha.id, 'Puri');
  }
  if (!puri) return;

  puriPanchayats.blocks.forEach((block, blockIndex) => {
    let blockRow = db.prepare('SELECT id FROM blocks WHERE district_id = ? AND name = ?').get(puri.id, block.name);
    if (!blockRow) {
      const blockId = `block-puri-${String(blockIndex + 1).padStart(2, '0')}`;
      const blockCode = `PURI-B${String(blockIndex + 1).padStart(2, '0')}`;
      db.prepare('INSERT OR IGNORE INTO blocks (id, district_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(blockId, puri.id, block.name, blockCode, timestamp, timestamp);
      blockRow = db.prepare('SELECT id FROM blocks WHERE district_id = ? AND name = ?').get(puri.id, block.name);
    }
    if (!blockRow) return;
    block.panchayats.forEach((panchayat) => {
      const existing = db.prepare('SELECT id FROM panchayats WHERE block_id = ? AND name = ?').get(blockRow.id, panchayat.name);
      if (existing) return;
      const suffix = String(panchayat.code).padStart(3, '0');
      db.prepare('INSERT OR IGNORE INTO panchayats (id, block_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(`puri-gp-${suffix}`, blockRow.id, panchayat.name, `PURI-GP-${suffix}`, timestamp, timestamp);
    });
  });
}

function seedPuriVillages(db) {
  const timestamp = now();
  const findParent = db.prepare('SELECT id FROM panchayats WHERE id = ?');
  const findExisting = db.prepare('SELECT id, panchayat_id, name, code FROM villages WHERE id = ? OR code = ?');
  const insert = db.prepare(`
    INSERT INTO villages (id, panchayat_id, name, code, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)
  `);
  puriVillages.villages.forEach((village) => {
    if (!findParent.get(village.panchayatId)) {
      throw new Error(`Puri village ${village.code} has no seeded GP parent ${village.panchayatId}`);
    }
    const existing = findExisting.all(village.id, village.code);
    if (existing.length) {
      const unchanged = existing.length === 1 && existing[0].id === village.id
        && existing[0].panchayat_id === village.panchayatId
        && existing[0].name === village.name && existing[0].code === village.code;
      if (!unchanged) throw new Error(`Puri village seed conflict for ${village.code}`);
      return;
    }
    insert.run(village.id, village.panchayatId, village.name, village.code, timestamp, timestamp);
  });
}

function seedVotingBooths(db) {
  const leader = db.prepare("SELECT id FROM users WHERE email = 'leader@amavoter.local' OR role = 'reporting_user' ORDER BY created_at LIMIT 1").get();
  if (!leader) return;
  const timestamp = now();
  // Importing the Puri reference hierarchy must not create thousands of demo
  // booths. Only the original synthetic villages receive automatic booths.
  const villages = db.prepare("SELECT id, name, code FROM villages WHERE id IN ('village-a', 'village-b', 'village-c', 'village-d') ORDER BY created_at, id").all();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO polling_areas (id, village_id, name, code, leader_id, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `);
  villages.forEach((village) => {
    insert.run(`booth-${village.id}`, village.id, `${village.name} Voting Booth`, `VB-${village.code}`, leader.id, timestamp, timestamp);
  });
}

function seedIndiaAndOdishaGeography(db) {
  const timestamp = now();
  const insertState = db.prepare('INSERT OR IGNORE INTO states (id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)');
  indiaGeography.states.forEach((state) => {
    const existing = db.prepare('SELECT id FROM states WHERE name = ? OR code = ?').get(state.name, state.code);
    if (!existing) insertState.run(state.id, state.name, state.code, timestamp, timestamp);
  });

  const odisha = db.prepare("SELECT id FROM states WHERE name = 'Odisha'").get();
  if (!odisha) return;
  const insertDistrict = db.prepare('INSERT OR IGNORE INTO districts (id, state_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
  indiaGeography.odishaDistricts.forEach((district) => {
    const existing = db.prepare('SELECT id FROM districts WHERE (state_id = ? AND name = ?) OR code = ?').get(odisha.id, district.name, district.code);
    if (!existing) insertDistrict.run(district.id, odisha.id, district.name, district.code, timestamp, timestamp);
  });
}

function seedElectoralRollDataset(db, dataset, idPrefix) {
  const admin = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@amavoter.local');
  const village = db.prepare('SELECT id FROM villages WHERE id = ?').get(dataset.villageId);
  if (!admin || !village) throw new Error(`Electoral-roll seed for Part ${dataset.partNumber} requires the admin user and target village`);

  const timestamp = now();
  const insertRecord = db.prepare(`
    INSERT OR IGNORE INTO administrative_records
      (id, reference, name, village_id, status, source, duplicate_flag, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?)
  `);
  const findRecord = db.prepare('SELECT id FROM administrative_records WHERE reference = ? AND village_id = ?');
  const insertDetails = db.prepare(`
    INSERT OR IGNORE INTO electoral_roll_details
      (record_id, epic_number, serial_number, relation_label, relation_name, house_number, age, gender, roll_year, assembly_constituency, part_number)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  dataset.entries.forEach((entry) => {
    insertRecord.run(
      `${idPrefix}-${String(entry.serialNumber).padStart(3, '0')}`,
      entry.epicNumber,
      entry.name,
      village.id,
      dataset.source,
      admin.id,
      timestamp,
      timestamp,
    );
    const record = findRecord.get(entry.epicNumber, village.id);
    if (!record) throw new Error(`Could not find seeded Brahmagiri record ${entry.epicNumber}`);
    insertDetails.run(
      record.id,
      entry.epicNumber,
      entry.serialNumber,
      entry.relationLabel,
      entry.relationName,
      entry.houseNumber,
      entry.age,
      entry.gender,
      dataset.rollYear,
      dataset.assemblyConstituency,
      dataset.partNumber,
    );
  });
}

function seedBrahmagiriElectoralRoll(db) {
  // Keep Part 174 record IDs backward compatible and add Parts 173, 175 and 177.
  seedElectoralRollDataset(db, brahmagiriElectoralRoll, `brahmagiri-roll-${brahmagiriElectoralRoll.rollYear}`);
  seedElectoralRollDataset(db, brahmagiriElectoralRollPart173, `brahmagiri-roll-${brahmagiriElectoralRollPart173.rollYear}-p${brahmagiriElectoralRollPart173.partNumber}`);
  seedElectoralRollDataset(db, sanabandhakeraElectoralRollPart175, `sanabandhakera-roll-${sanabandhakeraElectoralRollPart175.rollYear}-p${sanabandhakeraElectoralRollPart175.partNumber}`);
  seedElectoralRollDataset(db, badabandhakeraElectoralRollPart177, `badabandhakera-roll-${badabandhakeraElectoralRollPart177.rollYear}-p${badabandhakeraElectoralRollPart177.partNumber}`);
}

function seedDatabase(db) {
  const timestamp = now();
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount === 0) {
    insertUser(db, {
      email: 'admin@amavoter.local',
      mobile: '9000000001',
      name: 'Asha Mohanty',
      password: 'Admin@123',
      role: 'super_admin',
    });
    insertUser(db, {
      email: 'block@amavoter.local',
      mobile: '9000000002',
      name: 'Ravi Kumar',
      password: 'Block@123',
      role: 'block_admin',
      scope: { blockId: 'block-khordha' },
    });
    insertUser(db, {
      email: 'reports@amavoter.local',
      mobile: '9000000003',
      name: 'Meera Das',
      password: 'Reports@123',
      role: 'reporting_user',
      scope: { districtId: 'district-khordha' },
    });
  }

  ensureLeaderAccount(db);

  const geographyCount = db.prepare('SELECT COUNT(*) AS count FROM states').get().count;
  if (geographyCount === 0) {
    const addState = db.prepare('INSERT INTO states (id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)');
    const addDistrict = db.prepare('INSERT INTO districts (id, state_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
    const addBlock = db.prepare('INSERT INTO blocks (id, district_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
    const addPanchayat = db.prepare('INSERT INTO panchayats (id, block_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
    const addVillage = db.prepare('INSERT INTO villages (id, panchayat_id, name, code, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');

    addState.run('state-odisha', 'Odisha', 'OD', timestamp, timestamp);
    addState.run('state-jharkhand', 'Jharkhand', 'JH', timestamp, timestamp);
    addDistrict.run('district-khordha', 'state-odisha', 'Khordha', 'KH', timestamp, timestamp);
    addDistrict.run('district-cuttack', 'state-odisha', 'Cuttack', 'CT', timestamp, timestamp);
    addBlock.run('block-khordha', 'district-khordha', 'Khordha Block', 'KHB', timestamp, timestamp);
    addBlock.run('block-cuttack', 'district-cuttack', 'Cuttack Block', 'CTB', timestamp, timestamp);
    addPanchayat.run('panchayat-a', 'block-khordha', 'Panchayat A', 'GPA', timestamp, timestamp);
    addPanchayat.run('panchayat-b', 'block-khordha', 'Panchayat B', 'GPB', timestamp, timestamp);
    addPanchayat.run('panchayat-c', 'block-cuttack', 'Panchayat C', 'GPC', timestamp, timestamp);
    addVillage.run('village-a', 'panchayat-a', 'Village A', 'VIL-A', timestamp, timestamp);
    addVillage.run('village-b', 'panchayat-a', 'Village B', 'VIL-B', timestamp, timestamp);
    addVillage.run('village-c', 'panchayat-b', 'Village C', 'VIL-C', timestamp, timestamp);
    addVillage.run('village-d', 'panchayat-c', 'Village D', 'VIL-D', timestamp, timestamp);
  }

  seedIndiaAndOdishaGeography(db);
  seedPuriGeography(db);
  seedPuriVillages(db);
  seedVotingBooths(db);

  const recordCount = db.prepare('SELECT COUNT(*) AS count FROM administrative_records').get().count;
  if (recordCount === 0) {
    const admin = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@amavoter.local');
    const addRecord = db.prepare(`
      INSERT INTO administrative_records
        (id, reference, name, village_id, status, source, duplicate_flag, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const records = [
      ['record-001', 'AR-2026-0001', 'Demo Record 001', 'village-a', 'ACTIVE', 'Village survey', 0],
      ['record-002', 'AR-2026-0002', 'Demo Record 002', 'village-b', 'ACTIVE', 'Panchayat register', 0],
      ['record-003', 'AR-2026-0003', 'Demo Record 003', 'village-c', 'REVIEW', 'Village survey', 0],
      ['record-004', 'AR-2026-0004', 'Demo Record 004', 'village-d', 'ACTIVE', 'Manual entry', 0],
    ];
    records.forEach((record, index) => {
      const created = new Date(Date.now() - (records.length - index) * 86400000).toISOString();
      addRecord.run(...record, admin.id, created, created);
    });
  }

  seedBrahmagiriElectoralRoll(db);
}

if (require.main === module) {
  const db = createDatabase();
  seedDatabase(db);
  console.log(`Database ready: ${process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH}`);
  db.close();
}

module.exports = { createDatabase, migrate, seedDatabase, insertUser, now, id };
