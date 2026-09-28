'use strict';
const assert = require('node:assert/strict');
const { client, snapshot } = require('./db-tools');
async function verify(database) {
  if (!database) throw new Error('Indica explícitamente la BD de prueba');
  const c = client(database);
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT trainer_mode, trainer_id, source FROM sessions LIMIT 0');
    await c.query("SELECT recompute_trainer_rating(id) FROM users WHERE role='trainer'");
    const before = await snapshot(c);
    await c.query('SELECT recompute_trainer_rating(trainer_id) FROM trainer_ratings');
    assert.deepEqual((await snapshot(c)).ratings, before.ratings, 'Se preservan los ratings históricos');
    const trainers = (await c.query("SELECT id FROM users WHERE role='trainer' ORDER BY id")).rows;
    assert.ok(trainers.length >= 2);
    const user = (await c.query('SELECT user_id FROM trainer_assignments GROUP BY user_id HAVING count(*)>1 LIMIT 1')).rows[0];
    assert.ok(user, 'Fixture histórica de dos entrenadores');
    const legacy = await c.query('SELECT count(*) FROM session_trainer_history');
    assert.equal(Number(legacy.rows[0].count), 126, '65 + 61 atribuciones históricas');
    const insert = async(mode, trainer) => (await c.query(`INSERT INTO sessions
      (user_id,exercise,score,knee_alerts,back_alerts,trainer_id,trainer_mode,source)
      VALUES ($1,'sentadilla',60,4,0,$2,$3,'station') RETURNING id`,[user.user_id,trainer,mode])).rows[0].id;
    await insert('on_duty', trainers[0].id);
    await insert('unsupervised', null);
    assert.deepEqual((await snapshot(c)).ratings, before.ratings, 'on_duty y unsupervised no afectan ratings');
    const id = await insert('assigned', trainers[0].id);
    const changed = (await snapshot(c)).ratings;
    for(const rating of changed) {
      const previous=before.ratings.find(r=>r.trainer_id===rating.trainer_id);
      if(rating.trainer_id===trainers[0].id) assert.equal(rating.total_sessions,previous.total_sessions+1);
      else assert.deepEqual(rating,previous, 'Solo cuenta el entrenador de la sesión nueva');
    }
    await c.query('UPDATE sessions SET trainer_mode=$1 WHERE id=$2',['on_duty',id]);
    assert.deepEqual((await snapshot(c)).ratings,before.ratings,'Cambiar de modo recalcula');
    await c.query('UPDATE sessions SET trainer_mode=$1 WHERE id=$2',['assigned',id]);
    await c.query('DELETE FROM sessions WHERE id=$1',[id]);
    assert.deepEqual((await snapshot(c)).ratings,before.ratings,'Borrar sesión recalcula');
    const roles = (await c.query('SELECT role,count(*)::int AS n FROM users GROUP BY role ORDER BY role')).rows;
    assert.deepEqual(roles,[{role:'superadmin',n:1},{role:'admin',n:1},{role:'trainer',n:2},{role:'user',n:3}]);
    assert.equal(Number((await c.query('SELECT count(*) FROM _migrations')).rows[0].count),8);
    console.log('PASS: histórico, ratings, modos, entrenador único, cambios, borrado, roles e historial de migraciones.');
  } finally { await c.query('ROLLBACK'); await c.end(); }
}
verify(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
