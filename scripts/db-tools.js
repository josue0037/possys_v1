'use strict';
// Herramienta local: nunca imprime credenciales ni datos personales.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'backend/node_modules/dotenv')).config({ path: path.join(root, 'backend/.env') });
const { Client } = require(path.join(root, 'backend/node_modules/pg'));
const config = { host: process.env.DB_HOST, port: process.env.DB_PORT || 5432,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME };
function client(database = config.database) { return new Client({ ...config, database }); }
function psql(database, file) {
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', config.host,
    '-p', String(config.port), '-U', config.user, '-d', database, '-f', file], {
    env: { ...process.env, PGPASSWORD: config.password }, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(result.stderr || 'psql falló');
}
async function snapshot(c) {
  const counts = {};
  for (const table of ['users','gyms','sessions','trainer_assignments','trainer_ratings','realtime_alerts','alerts']) {
    counts[table] = Number((await c.query('SELECT count(*) FROM ' + table)).rows[0].count);
  }
  const ratings = (await c.query('SELECT trainer_id,total_users,total_sessions,total_alerts,avg_score,rating FROM trainer_ratings ORDER BY trainer_id')).rows;
  return { counts, ratings };
}
module.exports = { client, psql, snapshot, root, config };
