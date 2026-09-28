'use strict';
// Smoke HTTP/WS con fetch y WebSocket nativos (Node 22+ para WS).
const assert = require('node:assert/strict');
async function smoke({ baseUrl, accounts, advanceClock }) {
  const WebSocket=globalThis.WebSocket||require('./websocket');
  let checks=0;
  const sockets=[];
  async function request(method,path,body,token,expected=200,headers={}) {
    const r=await fetch(baseUrl+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await r.json();assert.equal(r.status,expected,method+' '+path+': '+JSON.stringify(data));checks++;return data;
  }
  const login=async(name)=>request('POST','/api/auth/login',accounts[name]);
  const sa=await login('superadmin'),admin=await login('admin'),trainer=await login('trainer'),other=await login('otherTrainer'),user=await login('user');
  const token=sa.token;
  assert.equal('role' in JSON.parse(Buffer.from(token.split('.')[1],'base64url')),false);checks++;
  try {
    const trainerProfilePath='/api/trainer/user/'+user.user.id+'/profile';
    await request('GET',trainerProfilePath,undefined,undefined,401);
    for(const account of [user,admin,sa])await request('GET',trainerProfilePath,undefined,account.token,403);
    await request('GET',trainerProfilePath,undefined,other.token,403);
    await request('GET','/api/trainer/user/no-es-uuid/profile',undefined,trainer.token,400);
    const emptyHealth=await request('GET',trainerProfilePath,undefined,trainer.token);
    assert.equal(emptyHealth.medico.consent,false);
    assert.equal(emptyHealth.medico.medical_conditions,null);
    assert.ok(Object.values(emptyHealth.biometrico).every(v=>v===null));checks+=3;
    await request('PUT','/api/auth/me',{
      medico:{consent:true,medical_conditions:'Condición de prueba',doctor_name:'Médico de prueba',doctor_phone:'5550000011'},
      biometrico:{injuries:'Lesión de prueba',chronic_conditions:'Condición crónica de prueba',resting_hr:60,blood_pressure:'120/80'},
      perfil:{weight_kg:70,height_cm:170,sex:'X',goal:'Técnica'},experiencia:{training_years:0,experience_level:'principiante'}
    },user.token);
    const health=await request('GET',trainerProfilePath,undefined,trainer.token);
    assert.equal(health.medico.medical_conditions,'Condición de prueba');
    assert.equal(health.medico.doctor_phone,'5550000011');
    assert.equal(health.biometrico.injuries,'Lesión de prueba');
    assert.equal(health.biometrico.resting_hr,60);
    assert.equal(health.perfil.weight_kg,70);
    assert.equal(health.experiencia.training_years,0);checks+=6;
    for(const key of ['password_hash','medical_consent_ip','medical_consent_at','registered_with_code','certificate','email']){
      assert.equal(JSON.stringify(health).includes('"'+key+'"'),false);checks++;
    }
    assert.equal((await fetch(baseUrl+trainerProfilePath,{headers:{Authorization:'Bearer '+trainer.token}})).headers.get('cache-control'),'no-store');checks++;
    await request('GET','/api/admin-gym/users',undefined,token,403);
    await request('POST','/api/admin/trainers',{},admin.token,403);
    await request('PUT','/api/admin-gym/assign-trainer',{user_id:other.user.id},admin.token,403);
    await request('PUT','/api/admin-gym/assign-user-to-trainer',{user_id:user.user.id,trainer_id:other.user.id},admin.token,403);
    await request('GET','/api/admin-gym/users?gym_id='+other.user.gym_id,undefined,admin.token,403);
    await request('POST','/api/patrones',{csv:''},undefined,401);
    await request('GET','/api/traner/x',undefined,user.token,404);
    await request('POST','/api/auth/register',{username:'bad'},undefined,400);
    const made=await request('POST','/api/admin/trainers',{full_name:'Smoke entrenador',phone:'5550000000',email:'smoke-'+crypto.randomUUID()+'@example.invalid',password:crypto.randomUUID(),birth_date:'2000-01-01',gym_id:admin.user.gym_id},token,201);
    assert.ok(made.access_code.code);checks++;
    const c=await request('POST','/api/codes',{},admin.token,201);
    assert.equal((await request('POST','/api/codes/validate',{code:c.code})).valid,true);checks++;
    const reg={code:c.code,username:"smoke-' OR 1=1 --"+crypto.randomUUID(),email:crypto.randomUUID()+'@example.invalid',phone:'5550000000',password:crypto.randomUUID(),full_name:'Smoke usuario',birth_date:'2000-01-01',perfil:{sex:'X',weight_kg:70,height_cm:170,goal:'Técnica'},role:'superadmin',gym_id:other.user.gym_id};
    const registered=await request('POST','/api/auth/register',{...reg,biometrico:{resting_hr:null},experiencia:{training_years:null,experience_level:null}},undefined,201);
    await request('GET','/api/trainer/user/'+registered.user.id+'/profile',undefined,trainer.token,403);
    assert.equal(registered.user.username,reg.username);checks++;
    assert.equal(registered.user.role,'user');assert.equal(registered.user.gym_id,admin.user.gym_id);checks+=2;
    await request('POST','/api/auth/register',{...reg,username:crypto.randomUUID(),email:crypto.randomUUID()+'@example.invalid',medico:{medical_conditions:'prueba',consent:false}},undefined,400);
    const exp=await request('POST','/api/codes',{gym_id:admin.user.gym_id,expires_at:'2000-01-01T00:00:00Z'},token,201);
    await request('POST','/api/auth/register',{...reg,code:exp.code},undefined,403);
    await request('PATCH','/api/codes/'+c.id+'/revoke',{},admin.token);
    await request('POST','/api/auth/register',{...reg,code:c.code},undefined,403);
    await request('PUT','/api/trainer/availability',{is_available:true},trainer.token,409);
    assert.equal((await request('GET','/api/trainer/active',undefined,user.token)).length,0);checks++;
    const station=await request('POST','/api/station/register',{name:'Smoke estación'},admin.token,201);
    const sh={'X-Station-Id':station.station_id};
    const stationCode=async()=> (await request('GET','/api/station/pairing',undefined,admin.token,200,sh)).pair_code;
    async function socket(auth) {
      const ws=new WebSocket(baseUrl.replace(/^http/,'ws')+'/?token='+encodeURIComponent(auth.token));sockets.push(ws);
      await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('WS timeout')),5000);ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='connected'){clearTimeout(timer);resolve();}},{once:true});ws.addEventListener('error',reject,{once:true});});return ws;
    }
    const tws=await socket(trainer),uws=await socket(user);
    await request('PUT','/api/trainer/availability',{is_available:true},trainer.token);
    assert.equal((await request('GET','/api/trainer/active',undefined,user.token))[0].id,trainer.user.id);checks++;
    const waitMessage=(ws,type)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{ws.removeEventListener('message',handler);reject(new Error('No llegó WS '+type));},5000);function handler(e){const m=JSON.parse(e.data);if(m.type===type){clearTimeout(timer);ws.removeEventListener('message',handler);resolve(m);}}ws.addEventListener('message',handler);});
    const incoming=waitMessage(tws,'new_request');
    const initialCode=await stationCode();
    const req=await request('POST','/api/trainer-requests',{trainer_id:trainer.user.id,exercise:'squat',station_code:initialCode},user.token,201);
    const received=(await incoming).request;
    assert.equal(received.id,req.id);checks++;
    assert.equal(received.user_name,user.user.full_name);assert.equal(received.user_avatar,user.user.avatar_initials);checks+=2;
    const pending=(await request('GET','/api/trainer/requests',undefined,trainer.token)).pending.find(r=>r.id===req.id);
    assert.equal(pending.user_name,user.user.full_name);assert.equal(pending.user_avatar,user.user.avatar_initials);checks+=2;
    await request('POST','/api/trainer-requests',{trainer_id:trainer.user.id,exercise:'squat',station_code:initialCode},user.token,409);
    const accepted=waitMessage(uws,'request_accepted');
    const duty=await request('PUT','/api/trainer/requests/'+req.id+'/accept',{},trainer.token);
    assert.equal((await request('GET','/api/trainer/requests',undefined,trainer.token)).history.find(r=>r.id===req.id).user_name,user.user.full_name);checks++;
    assert.equal((await accepted).ticket_code,duty.ticket_code);assert.equal(duty.mode,'on_duty');checks+=2;
    const before=await request('GET','/api/trainer/stats',undefined,trainer.token);
    await request('POST','/api/station/tickets/'+duty.ticket_code+'/claim',{},admin.token,200,sh);
    assert.equal((await request('GET','/api/station/pairing',undefined,admin.token,200,sh)).state,'busy');checks++;
    assert.equal((await request('GET','/api/station/tickets/'+duty.ticket_code,undefined,user.token)).station_id,station.station_id);checks++;
    await request('POST','/api/station/tickets/'+duty.ticket_code+'/claim',{},other.token,403,{'X-Station-Id':station.station_id});
    const incomingAlert=waitMessage(tws,'new_alert');
    const alert={ticket_code:duty.ticket_code,alert_type:'knee_valgus',detail:'Smoke técnica',exercise:'squat'};
    await request('POST','/api/alerts/realtime',alert,admin.token,200,sh);
    assert.equal((await incomingAlert).alert.trainer_mode,'on_duty');checks++;
    assert.equal((await request('POST','/api/alerts/realtime',alert,admin.token,200,sh)).deduplicated,true);checks++;
    for(let i=0;i<58;i++)await request('POST','/api/alerts/realtime',alert,admin.token,200,sh);
    await request('POST','/api/alerts/realtime',alert,admin.token,429,sh);
    const result={ticket_code:duty.ticket_code,exercise:'squat',duration:10,score:70,knee_alerts:4,back_alerts:0,frames_analyzed:100,alert_details:[]};
    const saved=await request('POST','/api/station/sessions',result,admin.token,201,sh);
    assert.equal((await request('POST','/api/station/sessions',result,admin.token,200,sh)).id,saved.id);checks++;
    const afterDuty=await request('GET','/api/trainer/stats',undefined,trainer.token);
    assert.equal(afterDuty.rating,before.rating);assert.equal(afterDuty.total_sessions,before.total_sessions);checks+=2;
    const assigned=await request('POST','/api/station/tickets',{exercise:'squat',trainer_id:trainer.user.id,station_code:await stationCode()},user.token,201);
    await request('GET','/api/station/tickets/'+assigned.ticket_code,undefined,user.token);
    await request('GET','/api/station/tickets/'+assigned.ticket_code,undefined,registered.token,403);
    await request('POST','/api/station/tickets/'+assigned.ticket_code+'/claim',{},admin.token,200,sh);
    await request('POST','/api/station/sessions',{...result,ticket_code:assigned.ticket_code},admin.token,201,sh);
    const afterAssigned=await request('GET','/api/trainer/stats',undefined,trainer.token);
    assert.equal(afterAssigned.total_sessions,before.total_sessions+1);assert.notEqual(afterAssigned.rating,before.rating);checks+=2;
    const un=await request('POST','/api/sessions',{exercise:'squat',score:80,trainer_mode:'unsupervised',trainer_id:trainer.user.id},user.token,201);
    const history=await request('GET','/api/sessions',undefined,user.token);
    assert.equal(history.find(s=>s.id===un.id).trainer_id,null);checks++;
    await request('PUT','/api/auth/me',{biometrico:{injuries:'prueba'}},registered.token,400);
    const profile=await request('PUT','/api/auth/me',{perfil:{goal:'Nuevo objetivo'},medico:{consent:true},biometrico:{injuries:'prueba'}},registered.token);
    assert.equal(profile.perfil.goal,'Nuevo objetivo');assert.equal(profile.medico.consent,true);checks+=2;
    await request('PUT','/api/auth/me',{medico:{consent:true},biometrico:{resting_hr:60},experiencia:{training_years:2,experience_level:'intermedio'}},registered.token);
    for(const [block,key]of [['biometrico','resting_hr'],['experiencia','training_years'],['experiencia','experience_level']]){
      await request('PUT','/api/auth/me',{[block]:{[key]:null}},registered.token);
      assert.equal((await request('GET','/api/auth/me',undefined,registered.token))[block][key],null);checks++;
    }
    for(const body of [{phone:null},{birth_date:null},...['sex','weight_kg','height_cm','goal'].map(key=>({perfil:{[key]:null}}))])await request('PUT','/api/auth/me',body,registered.token,400);
    // CRUD y permisos de los paneles también se ejercitan contra la BD real de prueba.
    await request('GET','/api/admin/users',undefined,token);
    await request('GET','/api/admin/users?role=trainer&gym_id='+admin.user.gym_id,undefined,token);
    await request('GET','/api/admin/users?role=invalid',undefined,token,400);
    await request('GET','/api/admin/trainers',undefined,token);
    await request('GET','/api/admin/trainers/'+made.user.id,undefined,token);
    await request('PUT','/api/admin/trainers/'+made.user.id,{certificate:'Certificación de prueba',phone:'5550000001'},token);
    await request('GET','/api/admin/trainers/'+registered.user.id,undefined,token,404);
    await request('GET','/api/admin/stats',undefined,token);
    const gym=await request('POST','/api/admin/gyms',{name:'Smoke gym C'},token,201);
    await request('GET','/api/admin/gyms',undefined,token);
    await request('PUT','/api/admin/gyms/'+gym.id,{name:'Smoke gym C editado',address:'Dirección de prueba'},token);
    await request('DELETE','/api/admin/gyms/'+gym.id,undefined,token);
    await request('GET','/api/admin-gym/trainers',undefined,admin.token);
    await request('PUT','/api/admin-gym/assign-trainer',{user_id:made.user.id},admin.token);
    await request('PUT','/api/admin-gym/assign-trainer',{user_id:registered.user.id},admin.token,400);
    await request('GET','/api/admin-gym/trainer/'+trainer.user.id+'/assignments',undefined,admin.token);
    await request('GET','/api/trainer/my-users',undefined,trainer.token);
    await request('GET','/api/trainer/user/'+user.user.id+'/progress',undefined,trainer.token);
    await request('GET','/api/trainer/user/'+registered.user.id+'/progress',undefined,trainer.token,403);
    const alerts=await request('GET','/api/trainer/alerts',undefined,trainer.token);
    await request('PUT','/api/trainer/alerts/'+alerts[0].id+'/read',{},trainer.token);
    await request('PUT','/api/trainer/alerts/'+alerts[0].id+'/read',{},other.token,404);
    await request('PUT','/api/trainer/alerts/read-all',{},trainer.token);
    await request('DELETE','/api/admin-gym/remove-user-from-trainer',{trainer_id:trainer.user.id,user_id:user.user.id},admin.token);
    await request('GET',trainerProfilePath,undefined,trainer.token,403);
    assert.equal((await request('GET','/api/trainer/stats',undefined,trainer.token)).total_sessions,afterAssigned.total_sessions);checks++;
    await request('PUT','/api/admin-gym/assign-user-to-trainer',{trainer_id:trainer.user.id,user_id:user.user.id},admin.token);
    const rotated=await request('POST','/api/codes/mine/rotate',{},trainer.token,201);
    await request('GET','/api/codes/mine',undefined,trainer.token);
    await request('GET','/api/codes/mine',undefined,admin.token);
    await request('PATCH','/api/codes/'+rotated.id+'/revoke',{},user.token,403);
    await request('PATCH','/api/codes/'+rotated.id+'/revoke',{},trainer.token);
    await request('POST','/api/codes',{max_uses:1,gym_id:admin.user.gym_id},token,201);
    await request('GET','/api/trainer/requests',undefined,trainer.token);
    const rejected=await request('POST','/api/trainer-requests',{trainer_id:trainer.user.id,exercise:'lunge',station_code:await stationCode()},user.token,201);
    await request('PUT','/api/trainer/requests/'+rejected.id+'/reject',{},trainer.token);
    const cancelled=await request('POST','/api/trainer-requests',{trainer_id:trainer.user.id,exercise:'deadlift',station_code:await stationCode()},user.token,201);
    await request('DELETE','/api/trainer-requests/'+cancelled.id,undefined,user.token);
    const released=await request('POST','/api/station/tickets',{exercise:'squat',accept_unsupervised:true,station_code:await stationCode()},user.token,201);
    await request('GET','/api/station/tickets/next',undefined,admin.token,200,sh);
    await request('POST','/api/station/tickets/'+released.ticket_code+'/claim',{},admin.token,200,sh);
    await request('POST','/api/station/tickets/'+released.ticket_code+'/release',{},admin.token,200,sh);
    assert.equal((await request('GET','/api/station/tickets/'+released.ticket_code,undefined,user.token)).status,'waiting');checks++;
    await request('POST','/api/station/tickets/'+released.ticket_code+'/claim',{},admin.token,200,sh);
    await request('POST','/api/station/sessions',{...result,ticket_code:released.ticket_code},admin.token,201,sh);
    // R2: QR de estación, aislamiento, reservas exclusivas y rotación persistente.
    const pairing=async()=>request('GET','/api/station/pairing',undefined,admin.token,200,sh);
    const free=await pairing();
    assert.equal((await pairing()).pair_code,free.pair_code);checks++;
    assert.equal((await request('GET','/api/station/pairing/invalid',undefined,user.token)).valid,false);checks++;
    assert.equal(free.state,'idle');assert.match(free.pair_code,/^\d{6}$/);assert.ok(free.url.endsWith('/index.html?station='+free.pair_code));assert.match(free.qr_png,/^data:image\/png;base64,/);checks+=4;
    assert.equal((await request('GET','/api/station/pairing/'+free.pair_code,undefined,other.token,403)).error,'No tienes permiso para esta acción');
    await request('PUT','/api/admin/set-role',{user_id:other.user.id,role:'user'},token);
    assert.equal((await request('GET','/api/station/pairing/'+free.pair_code,undefined,other.token)).valid,false);checks++;
    await request('PUT','/api/admin/set-role',{user_id:other.user.id,role:'trainer'},token);
    await request('POST','/api/station/tickets',{exercise:'squat',accept_unsupervised:true},user.token,400);
    await request('POST','/api/trainer-requests',{exercise:'squat',trainer_id:trainer.user.id},user.token,400);
    const operatorWS=await socket(admin);
    const updated=waitMessage(operatorWS,'station_updated');
    const paired=await request('POST','/api/station/tickets',{exercise:'squat',accept_unsupervised:true,station_code:free.pair_code},user.token,201);
    assert.equal((await updated).state,'ticket');assert.equal(paired.station_name,free.station_name);assert.equal((await pairing()).state,'ticket');checks+=3;
    assert.equal((await request('GET','/api/station/pairing/'+free.pair_code,undefined,user.token)).reserved_by_me,true);checks++;
    await request('GET','/api/station/pairing/'+free.pair_code,undefined,registered.token,409);
    assert.equal((await request('POST','/api/station/tickets',{exercise:'squat',accept_unsupervised:true,station_code:free.pair_code},registered.token,409)).mode,'station_busy');checks++;
    const second=await request('POST','/api/station/register',{name:'Smoke estación B'},admin.token,201);
    const secondHeaders={'X-Station-Id':second.station_id};
    assert.equal(await request('GET','/api/station/tickets/next',undefined,admin.token,200,secondHeaders),null);checks++;
    await request('POST','/api/station/tickets/'+paired.ticket_code+'/claim',{},admin.token,403,secondHeaders);
    await request('POST','/api/station/tickets/'+paired.ticket_code+'/cancel',{},admin.token,403,secondHeaders);
    await request('POST','/api/station/tickets/'+paired.ticket_code+'/cancel',{},admin.token,200,sh);
    const fresh=await pairing();assert.equal(fresh.state,'idle');assert.notEqual(fresh.pair_code,free.pair_code);checks+=2;
    const cancelledByUser=await request('POST','/api/station/tickets',{exercise:'squat',accept_unsupervised:true,station_code:fresh.pair_code},user.token,201);
    await request('DELETE','/api/station/tickets/'+cancelledByUser.ticket_code,undefined,registered.token,403);
    await request('DELETE','/api/station/tickets/'+cancelledByUser.ticket_code,undefined,user.token);
    assert.equal((await pairing()).state,'idle');checks++;
    const unavailable=await request('POST','/api/station/tickets',{exercise:'squat',trainer_id:other.user.id,station_code:await stationCode()},user.token,403);
    assert.ok(unavailable.error);checks++;
    const reservationCode=await stationCode();
    const reserved=await request('POST','/api/trainer-requests',{exercise:'squat',trainer_id:trainer.user.id,station_code:reservationCode},user.token,201);
    assert.equal((await pairing()).state,'reserved_request');checks++;
    await request('PUT','/api/trainer/requests/'+reserved.id+'/reject',{},trainer.token);
    assert.notEqual((await pairing()).pair_code,reservationCode);checks++;
    if(advanceClock){
      const expiring=await request('POST','/api/trainer-requests',{exercise:'squat',trainer_id:trainer.user.id,station_code:await stationCode()},user.token,201);
      const expiredMessage=waitMessage(uws,'request_updated');
      advanceClock(300001);
      assert.equal((await pairing()).state,'idle');assert.equal((await expiredMessage).status,'expired');checks+=2;
      await request('PUT','/api/trainer/requests/'+expiring.id+'/accept',{},trainer.token,409);
      const beforeExpiration=await pairing();advanceClock(900002);
      assert.notEqual((await pairing()).pair_code,beforeExpiration.pair_code);checks++;advanceClock(0);
    }
    const offlineCode=await stationCode();
    await request('PUT','/api/trainer/availability',{is_available:false},trainer.token);
    const offline=await request('POST','/api/station/tickets',{exercise:'squat',trainer_id:trainer.user.id,station_code:offlineCode},user.token,409);
    assert.equal(offline.mode,'trainer_unavailable');assert.equal(offline.station_code,offlineCode);assert.equal((await pairing()).state,'idle');checks+=3;
    await request('PUT','/api/trainer/availability',{is_available:true},trainer.token);
    const raceCode=await stationCode();
    const racing=await Promise.all([user,registered].map(async auth=>{
      const r=await fetch(baseUrl+'/api/station/tickets',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.token},body:JSON.stringify({exercise:'squat',accept_unsupervised:true,station_code:raceCode})});
      return{status:r.status,body:await r.json(),token:auth.token};
    }));
    assert.deepEqual(racing.map(r=>r.status).sort(),[201,409]);assert.equal(racing.find(r=>r.status===409).body.mode,'station_busy');checks+=2;
    const winner=racing.find(r=>r.status===201);
    await request('DELETE','/api/station/tickets/'+winner.body.ticket_code,undefined,winner.token);
    await request('GET','/api/sessions',undefined,undefined,401);
    await request('GET','/api/sessions',undefined,'invalid',401);
    await request('POST','/api/sessions',{exercise:'squat',score:-1},user.token,400);
    await request('POST','/api/sessions',{exercise:'squat',trainer_mode:'on_duty'},user.token,403);
    await request('POST','/api/sessions',{exercise:'squat',source:'station'},user.token,403);
    await request('PUT','/api/admin-gym/unassign-trainer',{user_id:made.user.id},admin.token);
    await request('PUT','/api/admin/trainers/'+made.user.id,{gym_id:admin.user.gym_id},token);
    await request('DELETE','/api/admin/trainers/'+made.user.id,undefined,token);
    await request('PUT','/api/admin/assign-gym-admin',{user_id:made.user.id,gym_id:admin.user.gym_id},token);
    await request('DELETE','/api/admin/users/'+made.user.id,undefined,token);
    const forgery=await request('POST','/api/alerts/realtime',{alert_type:'back',trainer_id:other.user.id},user.token,403);
    assert.ok(forgery.error);checks++;
    const changed=await login('otherTrainer');
    await request('PUT','/api/admin/set-role',{user_id:other.user.id,role:'user'},token);
    await request('GET','/api/trainer/stats',undefined,changed.token,403);
    // Ya hubo cinco logins de fixture; completar hasta diez para verificar el undécimo.
    for(let i=0;i<4;i++) await request('POST','/api/auth/login',{username:'no-existe',password:'irrelevante'},undefined,401);
    await request('POST','/api/auth/login',{username:'no-existe',password:'irrelevante'},undefined,429);
    console.log('PASS smoke HTTP/WS: '+checks+' comprobaciones.');
    return checks;
  } finally { for(const ws of sockets) ws.close(); }
}
module.exports={smoke};
if(require.main===module) {
  if(!process.env.SMOKE_ACCOUNTS) throw new Error('Ejecuta scripts/run-smoke.js para fixtures aisladas o suministra SMOKE_ACCOUNTS por entorno.');
  smoke({baseUrl:process.env.SMOKE_URL||'http://localhost:3000',accounts:JSON.parse(process.env.SMOKE_ACCOUNTS)}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
