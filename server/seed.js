const { createDatabase, seedDatabase } = require('./db');

const db = createDatabase();
seedDatabase(db);
console.log('Demo data is ready.');
db.close();
