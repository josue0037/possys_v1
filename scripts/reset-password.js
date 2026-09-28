'use strict';
// Restablece la contraseña de una cuenta existente de possys_db.
// Uso: node scripts\reset-password.js   (pide usuario y contraseña; la contraseña no se muestra)
const path = require('node:path');
const readline = require('node:readline');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'backend/node_modules/dotenv')).config({ path: path.join(root, 'backend/.env') });
const bcrypt = require(path.join(root, 'backend/node_modules/bcrypt'));
const { Client } = require(path.join(root, 'backend/node_modules/pg'));

function ask(question, hidden = false) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(question, answer => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const db = new Client({ host: process.env.DB_HOST, port: process.env.DB_PORT || 5432,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  await db.connect();
  try {
    const users = (await db.query('SELECT username, role FROM users ORDER BY role, username')).rows;
    console.log('\nCuentas existentes:');
    users.forEach(u => console.log(`  - "${u.username}"  (${u.role})`));
    const username = await ask('\nUsuario a restablecer (exacto): ');
    const found = users.find(u => u.username === username);
    if (!found) { console.log('No existe ese usuario. No se cambió nada.'); return; }
    const p1 = await ask('Nueva contraseña (mín. 8): ', true);
    if (p1.length < 8) { console.log('Muy corta. No se cambió nada.'); return; }
    const p2 = await ask('Repite la contraseña: ', true);
    if (p1 !== p2) { console.log('No coinciden. No se cambió nada.'); return; }
    const hash = await bcrypt.hash(p1, 10);
    const r = await db.query('UPDATE users SET password_hash = $1 WHERE username = $2', [hash, username]);
    console.log(r.rowCount === 1 ? `Listo: contraseña de "${username}" (${found.role}) actualizada.` : 'No se actualizó ninguna fila.');
  } finally { await db.end(); }
})().catch(e => { console.error('Error:', e.message); process.exitCode = 1; });
