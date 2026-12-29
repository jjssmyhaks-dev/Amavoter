const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase, seedDatabase } = require('../db');
const { createApp } = require('../app');

async function startTestServer() {
  const db = createDatabase(':memory:');
  seedDatabase(db);
  const app = createApp({ db });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return { db, server, base };
}

async function request(base, path, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get('set-cookie');
  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); } catch { payload = text; }
  return { status: response.status, body: payload, cookie: setCookie ? setCookie.split(';')[0] : cookie, headers: response.headers };
}

async function login(base, identifier, password) {
  const response = await request(base, '/auth/login', { method: 'POST', body: { identifier, password } });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.cookie;
}

test('Release 1 MVP API workflow', async (t) => {
  const { db, server, base } = await startTestServer();
  t.after(() => { server.close(); db.close(); });

  await t.test('health and authentication enforce access', async () => {
    const actualHealth = await fetch(`${base.replace('/api/v1', '')}/api/health`);
    assert.equal(actualHealth.status, 200);
    const unauthorized = await request(base, '/records');
    assert.equal(unauthorized.status, 401);
    const invalid = await request(base, '/auth/login', { method: 'POST', body: { identifier: 'admin@amavoter.local', password: 'wrong' } });
    assert.equal(invalid.status, 401);
  });

  let adminCookie;
  let villageId;
  let recordId;
  let duplicateRecordId;
  await t.test('administrator can manage geography and reject duplicates', async () => {
    adminCookie = await login(base, 'admin@amavoter.local', 'Admin@123');
    const me = await request(base, '/auth/me', { cookie: adminCookie });
    assert.equal(me.body.data.user.role, 'super_admin');
    const created = await request(base, '/villages', { method: 'POST', cookie: adminCookie, body: { name: 'Village E', panchayatId: 'panchayat-a', code: 'VIL-E' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    villageId = created.body.data.id;
    const duplicate = await request(base, '/villages', { method: 'POST', cookie: adminCookie, body: { name: 'Village E', panchayatId: 'panchayat-a', code: 'VIL-E2' } });
    assert.equal(duplicate.status, 409);
    const forbidden = await request(base, '/villages', { method: 'POST', cookie: adminCookie, body: { name: 'Missing parent', panchayatId: 'not-real' } });
    assert.equal(forbidden.status, 400);
  });

  await t.test('records support creation, duplicate flagging, search and requests', async () => {
    const created = await request(base, '/records', { method: 'POST', cookie: adminCookie, body: { name: 'Integration Record', villageId, source: 'Test' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    recordId = created.body.data.id;
    const duplicate = await request(base, '/records', { method: 'POST', cookie: adminCookie, body: { name: 'Integration Record', villageId } });
    assert.equal(duplicate.status, 201, JSON.stringify(duplicate.body));
    assert.equal(duplicate.body.data.duplicateFlag, true);
    assert.equal(duplicate.body.data.status, 'REVIEW');
    duplicateRecordId = duplicate.body.data.id;
    const search = await request(base, `/records?search=${encodeURIComponent('Integration Record')}&villageId=${villageId}`, { cookie: adminCookie });
    assert.equal(search.status, 200);
    assert.equal(search.body.data.pagination.total, 2);
    const updated = await request(base, `/records/${recordId}`, { method: 'PATCH', cookie: adminCookie, body: { source: 'Updated source' } });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.source, 'Updated source');
    const correction = await request(base, `/records/${recordId}/corrections`, { method: 'POST', cookie: adminCookie, body: { details: 'Correct the source after review' } });
    assert.equal(correction.status, 201);
    const deletion = await request(base, `/records/${duplicateRecordId}/deletion-requests`, { method: 'POST', cookie: adminCookie, body: { reason: 'Review duplicate entry' } });
    assert.equal(deletion.status, 201);
    const history = await request(base, `/records/${recordId}/history`, { cookie: adminCookie });
    assert.equal(history.status, 200);
    assert.ok(history.body.data.items.some((item) => item.action === 'record.updated'));
  });

  await t.test('dashboard, reports, audit and CSV reflect saved data', async () => {
    const dashboard = await request(base, '/dashboard/summary', { cookie: adminCookie });
    assert.equal(dashboard.status, 200);
    assert.ok(dashboard.body.data.counts.records >= 6);
    assert.ok(dashboard.body.data.counts.pendingCorrections >= 1);
    assert.ok(dashboard.body.data.counts.pendingDeletions >= 1);
    const villageReport = await request(base, '/reports/village-summary', { cookie: adminCookie });
    assert.equal(villageReport.status, 200);
    assert.ok(villageReport.body.data.items.some((row) => row.village === 'Village E' && row.records === 2));
    const quality = await request(base, '/reports/data-quality', { cookie: adminCookie });
    assert.equal(quality.status, 200);
    assert.ok(quality.body.data.items.length >= 1);
    const audit = await request(base, '/audit-logs?search=record.created', { cookie: adminCookie });
    assert.equal(audit.status, 200);
    assert.ok(audit.body.data.items.length >= 1);
    const csv = await request(base, '/reports/village-summary?format=csv', { cookie: adminCookie });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.body, /Village E/);
  });

  await t.test('geographical RBAC prevents cross-block record access', async () => {
    const blockCookie = await login(base, 'block@amavoter.local', 'Block@123');
    const records = await request(base, '/records?limit=100', { cookie: blockCookie });
    assert.equal(records.status, 200);
    assert.ok(records.body.data.items.length > 0);
    assert.ok(records.body.data.items.every((record) => record.blockId === 'block-khordha'));
    const outside = await request(base, '/records/record-004', { cookie: blockCookie });
    assert.equal(outside.status, 403);
    const create = await request(base, '/villages', { method: 'POST', cookie: blockCookie, body: { name: 'Not allowed', panchayatId: 'panchayat-a' } });
    assert.equal(create.status, 403);
    const users = await request(base, '/users', { cookie: blockCookie });
    assert.equal(users.status, 200);
    assert.ok(users.body.data.items.every((user) => user.role !== 'super_admin'));
  });

  await t.test('Leader naming, Puri directory and voting-booth assignments', async () => {
    const leaderCookie = await login(base, 'leader@amavoter.local', 'Leader@123');
    const me = await request(base, '/auth/me', { cookie: leaderCookie });
    assert.equal(me.body.data.user.role, 'leader');
    const puri = await request(base, '/puri-panchayats', { cookie: adminCookie });
    assert.equal(puri.status, 200);
    assert.equal(puri.body.data.total, 268);
    assert.equal(puri.body.data.blocks.length, 11);
    assert.ok(puri.body.data.items.some((item) => item.name === 'Astaranga'));
    assert.ok(puri.body.data.items.some((item) => item.name === 'Bidyadharpur'));
    assert.equal(puri.body.data.villageTotal, 1717);
    assert.equal(puri.body.data.items.reduce((sum, item) => sum + item.villageCount, 0), 1717);
    assert.ok(puri.body.data.items.every((item) => item.villages.length === item.villageCount));
    assert.equal(puri.body.data.unresolved.length, 4);
    assert.deepEqual(puri.body.data.unresolved.map((item) => item.name).sort(), ['Dohitakhand', 'Kothabada-8', 'Panchamuhan', 'Siripur Naujodi']);
    assert.equal(puri.body.data.dataQuality.multiGpConflicts.length, 0);
    assert.equal(puri.body.data.dataQuality.duplicateVillageNames[0].villageCodes.length, 2);
    const puriVillages = await request(base, '/villages?panchayatId=puri-gp-001&limit=100', { cookie: adminCookie });
    assert.equal(puriVillages.status, 200);
    assert.ok(puriVillages.body.data.pagination.total > 0);
    assert.ok(puriVillages.body.data.items.every((item) => item.panchayatId === 'puri-gp-001'));
    const leaders = await request(base, '/leaders', { cookie: adminCookie });
    assert.equal(leaders.status, 200);
    const leader = leaders.body.data.items.find((item) => item.email === 'leader@amavoter.local');
    assert.equal(leader.role, 'leader');
    const createdLeader = await request(base, '/users', { method: 'POST', cookie: adminCookie, body: { name: 'Integration Leader', email: 'integration-leader@amavoter.local', password: 'Leader@123', role: 'leader', scope: { districtId: 'district-khordha' } } });
    assert.equal(createdLeader.status, 201, JSON.stringify(createdLeader.body));
    assert.equal(createdLeader.body.data.role, 'leader');
    const booths = await request(base, '/voting-booths?limit=100', { cookie: adminCookie });
    assert.equal(booths.status, 200);
    assert.ok(booths.body.data.items.length >= 4);
    assert.ok(booths.body.data.items.every((booth) => booth.leader.role === 'leader'));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM polling_areas WHERE leader_id IS NULL').get().count, 0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM polling_areas b JOIN villages v ON v.id = b.village_id WHERE v.id LIKE 'puri-village-%'`).get().count, 0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM villages v LEFT JOIN panchayats p ON p.id = v.panchayat_id WHERE v.id LIKE 'puri-village-%' AND p.id IS NULL`).get().count, 0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM (SELECT code FROM villages GROUP BY code HAVING COUNT(*) > 1)`).get().count, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM villages WHERE name = 'Kalyanapur'").get().count, 2);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM polling_areas b JOIN users u ON u.id = b.leader_id WHERE u.status <> 'ACTIVE'`).get().count, 0);
    const missingLeader = await request(base, '/voting-booths', { method: 'POST', cookie: adminCookie, body: { name: 'Missing Leader', villageId, leaderId: '' } });
    assert.equal(missingLeader.status, 400);
    const invalidLeader = await request(base, '/voting-booths', { method: 'POST', cookie: adminCookie, body: { name: 'Invalid Leader', villageId, leaderId: 'not-a-user' } });
    assert.equal(invalidLeader.status, 400);
    const created = await request(base, '/voting-booths', { method: 'POST', cookie: adminCookie, body: { name: 'Integration Booth', code: 'VB-INTEGRATION', villageId, leaderId: leader.id } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.leader.role, 'leader');
    const assigned = await request(base, `/voting-booths/${created.body.data.id}/leader`, { method: 'PATCH', cookie: adminCookie, body: { leaderId: leader.id } });
    assert.equal(assigned.status, 200);
    const reassigned = await request(base, `/voting-booths/${created.body.data.id}/leader`, { method: 'PATCH', cookie: adminCookie, body: { leaderId: createdLeader.body.data.id } });
    assert.equal(reassigned.status, 200);
    const suspendAssignedLeader = await request(base, `/users/${createdLeader.body.data.id}/status`, { method: 'PATCH', cookie: adminCookie, body: { status: 'SUSPENDED' } });
    assert.equal(suspendAssignedLeader.status, 409);
    const changeAssignedLeaderRole = await request(base, `/users/${createdLeader.body.data.id}`, { method: 'PUT', cookie: adminCookie, body: { role: 'block_admin' } });
    assert.equal(changeAssignedLeaderRole.status, 409);
    const scoped = await request(base, '/voting-booths?limit=100', { cookie: leaderCookie });
    assert.equal(scoped.status, 200);
    assert.ok(scoped.body.data.items.every((booth) => booth.districtId === 'district-khordha'));
    const forbiddenLeaders = await request(base, '/leaders', { cookie: leaderCookie });
    assert.equal(forbiddenLeaders.status, 403);
  });

  await t.test('Brahmagiri electoral roll parts 173 and 174 are seeded in Odia with source details', async () => {
    const imported = db.prepare(`
      SELECT r.name, r.reference, r.village_id, er.serial_number, er.relation_label,
        er.relation_name, er.house_number, er.age, er.gender, er.roll_year, er.part_number
      FROM administrative_records r
      JOIN electoral_roll_details er ON er.record_id = r.id
      WHERE r.village_id = 'puri-village-409994'
      ORDER BY er.part_number, er.serial_number
    `).all();
    const part173 = imported.filter((row) => row.part_number === 173);
    const part174 = imported.filter((row) => row.part_number === 174);
    assert.equal(imported.length, 1740);
    assert.equal(part173.length, 919);
    assert.equal(part174.length, 821);
    assert.equal(part173[0].reference, 'XOL0597542');
    assert.equal(part173[0].serial_number, 1);
    assert.match(part173[0].name, /[\u0B00-\u0B7F]/);
    assert.equal(part174[0].reference, 'XOL0740191');
    assert.equal(part174[0].serial_number, 1);
    assert.match(part174[0].name, /[\u0B00-\u0B7F]/);
    assert.equal(part174[0].roll_year, 2027);
    assert.equal(part174.at(-1).serial_number, 821);
    assert.equal(part174.at(-1).part_number, 174);

    const record = await request(base, '/records?search=XOL0740191&villageId=puri-village-409994', { cookie: adminCookie });
    assert.equal(record.status, 200);
    assert.equal(record.body.data.pagination.total, 1);
    assert.equal(record.body.data.items[0].electoralRoll.epicNumber, 'XOL0740191');
    assert.equal(record.body.data.items[0].electoralRoll.serialNumber, 1);

    const record173 = await request(base, '/records?search=XOL0597542&villageId=puri-village-409994', { cookie: adminCookie });
    assert.equal(record173.status, 200);
    assert.equal(record173.body.data.pagination.total, 1);
    assert.equal(record173.body.data.items[0].electoralRoll.partNumber, 173);

    const sanabandhakera = await request(base, '/records?villageId=puri-village-409965&limit=5', { cookie: adminCookie });
    assert.equal(sanabandhakera.status, 200);
    assert.equal(sanabandhakera.body.data.pagination.total, 813);
    assert.equal(sanabandhakera.body.data.items[0].electoralRoll.partNumber, 175);

    const badabandhakera = await request(base, '/records?villageId=puri-village-409964&limit=5', { cookie: adminCookie });
    assert.equal(badabandhakera.status, 200);
    assert.equal(badabandhakera.body.data.pagination.total, 467);
    assert.equal(badabandhakera.body.data.items[0].electoralRoll.partNumber, 177);
  });

  await t.test('Indian states, Odisha districts, and village Excel export with empty Booth column', async () => {
    const statesRes = await request(base, '/states?limit=100', { cookie: adminCookie });
    assert.equal(statesRes.status, 200);
    assert.equal(statesRes.body.data.pagination.total, 36);
    assert.ok(statesRes.body.data.items.some((s) => s.name === 'Odisha'));
    assert.ok(statesRes.body.data.items.some((s) => s.name === 'Maharashtra'));

    const odishaDistrictsRes = await request(base, '/districts?stateId=state-odisha&limit=100', { cookie: adminCookie });
    assert.equal(odishaDistrictsRes.status, 200);
    assert.equal(odishaDistrictsRes.body.data.pagination.total, 30);
    assert.ok(odishaDistrictsRes.body.data.items.some((d) => d.name === 'Puri'));

    const otherStateDistrictsRes = await request(base, '/districts?stateId=state-maharashtra&limit=100', { cookie: adminCookie });
    assert.equal(otherStateDistrictsRes.status, 200);
    assert.equal(otherStateDistrictsRes.body.data.pagination.total, 0);

    const exportRes = await fetch(`${base}/records/export?villageId=puri-village-409994`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-type'), /spreadsheetml\.sheet/);
    assert.match(exportRes.headers.get('content-disposition'), /brahmagiri-records\.xlsx/);

    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await exportRes.arrayBuffer()));
    const sheet = wb.getWorksheet('Records');
    assert.ok(sheet);
    const headers = sheet.getRow(1).values.slice(1);
    const boothColIndex = headers.indexOf('Booth') + 1;
    assert.ok(boothColIndex > 0, 'Expected Booth column in Excel export');
    assert.equal(sheet.rowCount, 1741); // 1 header + 1740 Brahmagiri rows
    assert.equal(sheet.getRow(2).getCell(boothColIndex).value || '', '');
    assert.equal(sheet.getRow(1741).getCell(boothColIndex).value || '', '');
  });

  await t.test('password reset invalidates old credentials', async () => {
    const forgot = await request(base, '/auth/forgot-password', { method: 'POST', body: { identifier: 'reports@amavoter.local' } });
    assert.equal(forgot.status, 200);
    assert.ok(forgot.body.data.devResetToken);
    const reset = await request(base, '/auth/reset-password', { method: 'POST', body: { token: forgot.body.data.devResetToken, password: 'NewReports@123' } });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    const oldLogin = await request(base, '/auth/login', { method: 'POST', body: { identifier: 'reports@amavoter.local', password: 'Reports@123' } });
    assert.equal(oldLogin.status, 401);
    const newCookie = await login(base, 'reports@amavoter.local', 'NewReports@123');
    const dashboard = await request(base, '/dashboard/summary', { cookie: newCookie });
    assert.equal(dashboard.status, 200);
    assert.ok(dashboard.body.data.villageDistribution.every((village) => village.id !== 'village-d'));
    const forbiddenUsers = await request(base, '/users', { cookie: newCookie });
    assert.equal(forbiddenUsers.status, 403);
  });
});
