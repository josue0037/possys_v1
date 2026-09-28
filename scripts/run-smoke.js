'use strict';
// Crea fixtures nuevas en una BD aislada; nunca altera cuentas reales.
const crypto=require('node:crypto');const path=require('node:path');const fs=require('node:fs');const {client,psql,root}=require('./db-tools');const bcrypt=require(path.join(root,'backend/node_modules/bcrypt'));
const {smoke}=require('./smoke');
const {spawn}=require('node:child_process');
async function run(){
 const name='possys_smoke_'+Date.now();const admin=client();await admin.connect();await admin.query('CREATE DATABASE '+name);await admin.end();psql(name,path.join(root,'database/schema.sql'));
 const db=client(name);await db.connect();const gym=(await db.query("INSERT INTO gyms(name) VALUES('Smoke gym A'),('Smoke gym B') RETURNING id")).rows;
 const accounts={},ids={};for(const [key,role,gymIndex]of [['superadmin','superadmin',null],['admin','admin',0],['trainer','trainer',0],['otherTrainer','trainer',1],['user','user',0]]){
 const username='smoke_'+key.toLowerCase(),password=crypto.randomUUID();accounts[key]={username,password};const hash=await bcrypt.hash(password,10);const u=(await db.query('INSERT INTO users(username,email,password_hash,full_name,role,gym_id,avatar_initials) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[username,username+'@example.invalid',hash,'Smoke '+key,role,gymIndex===null?null:gym[gymIndex].id,'SM'])).rows[0];ids[key]=u.id;
 }await db.query('INSERT INTO trainer_assignments(trainer_id,user_id,gym_id) VALUES($1,$2,$3)',[ids.trainer,ids.user,gym[0].id]);await db.query('SELECT recompute_trainer_rating($1)',[ids.trainer]);
 // Dato legado sin consentimiento: el entrenador no debe recibirlo.
 await db.query('UPDATE users SET medical_conditions=$2 WHERE id=$1',[ids.user,'Condición legada sin consentimiento']);
 await db.end();
 let clockOffset=0;
 const advanceClock=value=>{clockOffset=value;};
 let passed=false;const {createBackend}=require('../backend/server');const backend=createBackend({database:name,datasetPath:path.join(root,'_backup',name+'.csv'),pairingClock:()=>Date.now()+clockOffset});
 try{await new Promise(resolve=>backend.server.listen(0,'127.0.0.1',resolve));console.log('Prueba aislada: '+name);const count=await smoke({baseUrl:'http://127.0.0.1:'+backend.server.address().port,accounts,advanceClock});if(process.argv.includes('--station')){await backend.close();const stationBackend=createBackend({database:name,datasetPath:path.join(root,'_backup',name+'.csv')});await stationBackend.pool.query('UPDATE users SET is_available=false');await new Promise(resolve=>stationBackend.server.listen(0,'127.0.0.1',resolve));try{await new Promise((resolve,reject)=>{const executable=process.env.STATION_PYTHON||path.join(root,'Estacion/.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');const child=spawn(executable,[path.join(root,'Estacion/tests/integration_station.py')],{env:{...process.env,STATION_TEST_URL:'http://127.0.0.1:'+stationBackend.server.address().port,STATION_TEST_ACCOUNTS:JSON.stringify(accounts)},stdio:['ignore','pipe','pipe']});child.stdout.on('data',data=>process.stdout.write(data));child.stderr.on('data',data=>process.stderr.write(data));child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error('Cliente Python falló: '+code)));});}finally{await stationBackend.close();}}passed=true;return{count,database:name};}finally{if(backend.server.listening)await backend.close();if(passed){if(!/^possys_smoke_\d+$/.test(name))throw new Error('Nombre temporal inesperado');const cleanup=client();await cleanup.connect();try{await cleanup.query('DROP DATABASE '+name);}finally{await cleanup.end();}}}
}
module.exports={run};if(require.main===module)run().catch(e=>{console.error(e.stack);process.exitCode=1;});
