'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const backend = path.resolve(__dirname, '..');
for (const secret of ['', '   ']) {
  test('El arranque rechaza JWT_SECRET vacío: ' + JSON.stringify(secret), () => {
    const result = spawnSync(process.execPath, ['server.js'], {
      cwd: backend, env: { ...process.env, JWT_SECRET: secret, PORT: '0' },
      encoding: 'utf8', timeout: 1500,
    });
    assert.equal(result.status, 1, 'Debe fallar inmediatamente, sin escuchar conexiones');
    assert.match(result.stderr, /JWT_SECRET/);
  });
}
test('HTTP y WS comparten el secreto configurado', () => {
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('./config');
    const { authenticate } = require('./middleware/auth');
    const token = jwt.sign({ id: 'fixture' }, JWT_SECRET);
    let nextCalled = false;
    (async()=>{ await authenticate({headers:{authorization:'Bearer ' + token},
      app:{locals:{pool:{query:async()=>({rows:[{id:'fixture',role:'user'}]})}}}}, {
      status(){throw new Error('Token rechazado');}
    }, () => { nextCalled = true; });
    assert.ok(nextCalled); })().catch(e=>{ console.error(e.message); process.exitCode=1; });
  `], { cwd: backend, env: { ...process.env, JWT_SECRET: 'test-only-ephemeral-key' }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
