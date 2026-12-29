const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { createPostgresPool } = require('./db-adapter');
const indiaGeography = require('./data/india-geography.json');
const puriPanchayats = require('./data/puri-panchayats.json');
const puriVillages = require('./data/puri-villages.json');
const brahmagiriPart174 = require('./data/brahmagiri-electoral-roll-2027.json');
const brahmagiriPart173 = require('./data/brahmagiri-electoral-roll-2027-part-173.json');
const sanabandhakeraPart175 = require('./data/sanabandhakera-electoral-roll-2027-part-175.json');
const badabandhakeraPart177 = require('./data/badabandhakera-electoral-roll-2027-part-177.json');

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL || !/^postgres(ql)?:\/\//i.test(DATABASE_URL)) {
  console.error('Set DATABASE_URL to your Supabase PostgreSQL connection string (prefer the IPv4 Session Pooler URL).');
  process.exit(1);
}

function now() {
  return new Date().toISOString();
}

async function batchInsert(client, table, columns, rows, conflictClause = 'ON CONFLICT DO NOTHING', batchSize = 200) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const params = [];
    const valueTuples = chunk.map((row) => {
      const placeholders = row.map((val) => {
        params.push(val);
        return `$${params.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${valueTuples.join(', ')} ${conflictClause}`,
      params,
    );
  }
}

async function seed() {
  const pool = createPostgresPool(DATABASE_URL);
  const client = await pool.connect();
  try {
    const schemaSql = fs.readFileSync(path.join(__dirname, 'supabase', 'schema.sql'), 'utf8');
    console.log('Applying PostgreSQL schema…');
    await client.query(schemaSql);

    const timestamp = now();

    console.log('Seeding demo users…');
    const users = [
      ['user-admin', 'admin@amavoter.local', '9000000001', 'Asha Mohanty', bcrypt.hashSync('Admin@123', 10), 'super_admin', 'ACTIVE', '{}', timestamp, timestamp],
      ['user-block', 'block@amavoter.local', '9000000002', 'Ravi Kumar', bcrypt.hashSync('Block@123', 10), 'block_admin', 'ACTIVE', JSON.stringify({ blockId: 'block-khordha' }), timestamp, timestamp],
      ['user-reports', 'reports@amavoter.local', '9000000003', 'Meera Das', bcrypt.hashSync('Reports@123', 10), 'reporting_user', 'ACTIVE', JSON.stringify({ districtId: 'district-khordha' }), timestamp, timestamp],
      ['user-leader', 'leader@amavoter.local', '9000000004', 'Meera Das', bcrypt.hashSync('Leader@123', 10), 'reporting_user', 'ACTIVE', JSON.stringify({ districtId: 'district-khordha' }), timestamp, timestamp],
    ];
    await batchInsert(client, 'users', ['id', 'email', 'mobile', 'name', 'password_hash', 'role', 'status', 'scope', 'created_at', 'updated_at'], users);

    const adminRow = (await client.query("SELECT id FROM users WHERE email = 'admin@amavoter.local'")).rows[0];
    const leaderRow = (await client.query("SELECT id FROM users WHERE email = 'leader@amavoter.local' OR role = 'reporting_user' ORDER BY created_at LIMIT 1")).rows[0];

    console.log('Seeding 36 Indian states & union territories…');
    const stateRows = indiaGeography.states.map((s) => [s.id, s.name, s.code, 1, timestamp, timestamp]);
    await batchInsert(client, 'states', ['id', 'name', 'code', 'active', 'created_at', 'updated_at'], stateRows);

    console.log('Seeding 30 Odisha districts…');
    const districtRows = indiaGeography.odishaDistricts.map((d) => [d.id, 'state-odisha', d.name, d.code, 1, timestamp, timestamp]);
    await batchInsert(client, 'districts', ['id', 'state_id', 'name', 'code', 'active', 'created_at', 'updated_at'], districtRows);

    console.log('Seeding synthetic Khordha/Cuttack demo hierarchy…');
    await batchInsert(client, 'blocks', ['id', 'district_id', 'name', 'code', 'active', 'created_at', 'updated_at'], [
      ['block-khordha', 'district-khordha', 'Khordha Block', 'KHB', 1, timestamp, timestamp],
      ['block-cuttack', 'district-cuttack', 'Cuttack Block', 'CTB', 1, timestamp, timestamp],
    ]);
    await batchInsert(client, 'panchayats', ['id', 'block_id', 'name', 'code', 'active', 'created_at', 'updated_at'], [
      ['panchayat-a', 'block-khordha', 'Panchayat A', 'GPA', 1, timestamp, timestamp],
      ['panchayat-b', 'block-khordha', 'Panchayat B', 'GPB', 1, timestamp, timestamp],
      ['panchayat-c', 'block-cuttack', 'Panchayat C', 'GPC', 1, timestamp, timestamp],
    ]);
    await batchInsert(client, 'villages', ['id', 'panchayat_id', 'name', 'code', 'active', 'created_at', 'updated_at'], [
      ['village-a', 'panchayat-a', 'Village A', 'VIL-A', 1, timestamp, timestamp],
      ['village-b', 'panchayat-a', 'Village B', 'VIL-B', 1, timestamp, timestamp],
      ['village-c', 'panchayat-b', 'Village C', 'VIL-C', 1, timestamp, timestamp],
      ['village-d', 'panchayat-c', 'Village D', 'VIL-D', 1, timestamp, timestamp],
    ]);

    console.log('Seeding 11 Puri blocks & 268 Gram Panchayats…');
    const puriBlockRows = [];
    const puriGpRows = [];
    puriPanchayats.blocks.forEach((block, blockIndex) => {
      const blockId = `block-puri-${String(blockIndex + 1).padStart(2, '0')}`;
      const blockCode = `PURI-B${String(blockIndex + 1).padStart(2, '0')}`;
      puriBlockRows.push([blockId, 'district-puri', block.name, blockCode, 1, timestamp, timestamp]);
      block.panchayats.forEach((gp) => {
        const suffix = String(gp.code).padStart(3, '0');
        puriGpRows.push([`puri-gp-${suffix}`, blockId, gp.name, `PURI-GP-${suffix}`, 1, timestamp, timestamp]);
      });
    });
    await batchInsert(client, 'blocks', ['id', 'district_id', 'name', 'code', 'active', 'created_at', 'updated_at'], puriBlockRows);
    await batchInsert(client, 'panchayats', ['id', 'block_id', 'name', 'code', 'active', 'created_at', 'updated_at'], puriGpRows);

    console.log('Seeding 1,717 Puri villages…');
    const villageRows = puriVillages.villages.map((v) => [v.id, v.panchayatId, v.name, v.code, 1, timestamp, timestamp]);
    await batchInsert(client, 'villages', ['id', 'panchayat_id', 'name', 'code', 'active', 'created_at', 'updated_at'], villageRows);

    console.log('Seeding 4 synthetic voting booths…');
    const booths = [
      ['booth-village-a', 'village-a', 'Village A Voting Booth', 'VB-VIL-A', leaderRow.id, 1, timestamp, timestamp],
      ['booth-village-b', 'village-b', 'Village B Voting Booth', 'VB-VIL-B', leaderRow.id, 1, timestamp, timestamp],
      ['booth-village-c', 'village-c', 'Village C Voting Booth', 'VB-VIL-C', leaderRow.id, 1, timestamp, timestamp],
      ['booth-village-d', 'village-d', 'Village D Voting Booth', 'VB-VIL-D', leaderRow.id, 1, timestamp, timestamp],
    ];
    await batchInsert(client, 'polling_areas', ['id', 'village_id', 'name', 'code', 'leader_id', 'active', 'created_at', 'updated_at'], booths);

    console.log('Seeding 4 demo administrative records…');
    const demoRecords = [
      ['record-001', 'AR-2026-0001', 'Demo Record 001', 'village-a', 'ACTIVE', 'Village survey', 0, adminRow.id, timestamp, timestamp],
      ['record-002', 'AR-2026-0002', 'Demo Record 002', 'village-b', 'ACTIVE', 'Panchayat register', 0, adminRow.id, timestamp, timestamp],
      ['record-003', 'AR-2026-0003', 'Demo Record 003', 'village-c', 'REVIEW', 'Village survey', 0, adminRow.id, timestamp, timestamp],
      ['record-004', 'AR-2026-0004', 'Demo Record 004', 'village-d', 'ACTIVE', 'Manual entry', 0, adminRow.id, timestamp, timestamp],
    ];
    await batchInsert(
      client,
      'administrative_records',
      ['id', 'reference', 'name', 'village_id', 'status', 'source', 'duplicate_flag', 'created_by', 'created_at', 'updated_at'],
      demoRecords,
    );

    const rollSets = [
      { dataset: brahmagiriPart174, prefix: `brahmagiri-roll-${brahmagiriPart174.rollYear}` },
      { dataset: brahmagiriPart173, prefix: `brahmagiri-roll-${brahmagiriPart173.rollYear}-p${brahmagiriPart173.partNumber}` },
      { dataset: sanabandhakeraPart175, prefix: `sanabandhakera-roll-${sanabandhakeraPart175.rollYear}-p${sanabandhakeraPart175.partNumber}` },
      { dataset: badabandhakeraPart177, prefix: `badabandhakera-roll-${badabandhakeraPart177.rollYear}-p${badabandhakeraPart177.partNumber}` },
    ];
    for (const { dataset, prefix } of rollSets) {
      console.log(`Seeding Part ${dataset.partNumber} (${dataset.entries.length} entries) -> ${dataset.villageId}…`);
      const recRows = dataset.entries.map((entry) => [
        `${prefix}-${String(entry.serialNumber).padStart(3, '0')}`,
        entry.epicNumber,
        entry.name,
        dataset.villageId,
        'ACTIVE',
        dataset.source,
        0,
        adminRow.id,
        timestamp,
        timestamp,
      ]);
      await batchInsert(
        client,
        'administrative_records',
        ['id', 'reference', 'name', 'village_id', 'status', 'source', 'duplicate_flag', 'created_by', 'created_at', 'updated_at'],
        recRows,
      );
      const detailRows = dataset.entries.map((entry) => [
        `${prefix}-${String(entry.serialNumber).padStart(3, '0')}`,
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
      ]);
      await batchInsert(
        client,
        'electoral_roll_details',
        ['record_id', 'epic_number', 'serial_number', 'relation_label', 'relation_name', 'house_number', 'age', 'gender', 'roll_year', 'assembly_constituency', 'part_number'],
        detailRows,
      );
    }

    console.log('Supabase PostgreSQL seed complete!');
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((error) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
