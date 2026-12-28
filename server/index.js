const { createApp } = require('./app');

const port = Number.parseInt(process.env.PORT, 10) || 3001;
const app = createApp();
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`AMA Voter API listening on http://localhost:${port}/api/v1`);
});

function shutdown() {
  server.close(() => {
    app.locals.db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
