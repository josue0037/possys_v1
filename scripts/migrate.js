'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { client, root } = require('./db-tools');
async function migrate(database) {
  if (!database) throw new Error('Indica explícitamente la base de datos destino');
  const c = client(database);
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout='5s'");
    await c.query('SELECT pg_advisory_xact_lock(20260926)');
    const applied = new Map((await c.query('SELECT id,name FROM _migrations')).rows.map(r=>[r.id,r.name]));
    if (applied.get(1) !== '001_baseline') throw new Error('Falta la línea base verificada');
    const files = fs.readdirSync(path.join(root,'database/migrations')).filter(f=>/^\d{3}_.*\.sql$/.test(f)&&Number(f.slice(0,3))>1).sort();
    if(files.length<8) throw new Error('Se requieren las migraciones 002 a 009');
    for(const file of files) {
      const id=Number(file.slice(0,3));
      if(applied.has(id)) {
        if(applied.get(id)!==file.slice(0,-4)) throw new Error('Historial inconsistente: '+file);
        continue;
      }
      await c.query(fs.readFileSync(path.join(root,'database/migrations',file),'utf8'));
      console.log('Validada: '+file);
    }
    await c.query("SELECT setval('_migrations_id_seq',(SELECT max(id) FROM _migrations))");
    await c.query('COMMIT');
    console.log('F1 confirmada de forma atómica en '+database);
  } catch(e) {
    // La transacción completa aborta: no se ejecutan migraciones inversas ni reintentos.
    await c.query('ROLLBACK');
    throw new Error('PARAR Y AVISAR. F1 no confirmada: '+e.message);
  } finally { await c.end(); }
}
migrate(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
