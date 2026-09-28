'use strict';
const os=require('node:os');const crypto=require('node:crypto');const QRCode=require('qrcode');
const {fail,transaction}=require('./lib');
// ── URL pública que abre el teléfono ────────────────────────────────────────
// Un PC suele tener varios adaptadores (Wi-Fi, Ethernet, VirtualBox 192.168.56.x,
// Hyper-V/WSL, Docker, VPN). Tomar "la primera IPv4 privada" elegía a menudo un
// adaptador virtual que el teléfono no puede alcanzar. Se ordenan por probabilidad
// de ser la red real y se ignora un PUBLIC_URL con una IP que ya no es de este PC.
const PRIVATE_V4=/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const VIRTUAL_NAME=/virtual|vbox|vmware|vmnet|vethernet|hyper-v|wsl|docker|br-|veth|loopback|bluetooth|tailscale|zerotier|hamachi|vpn|tap|tun|npcap|radmin/i;
function lanAddresses(interfaces=os.networkInterfaces()){
 const out=[];
 for(const [name,list] of Object.entries(interfaces||{}))for(const n of list||[]){
  if(!n||n.internal||!(n.family==='IPv4'||n.family===4)||!PRIVATE_V4.test(n.address))continue;
  const virtual=VIRTUAL_NAME.test(name)||/^192\.168\.56\./.test(n.address);
  let score=virtual?-10:0;
  if(/wi-?fi|wlan|wireless|inal[aá]mbrica|ethernet|^eth|^en\d|^wl/i.test(name))score+=2;
  if(n.address.startsWith('192.168.'))score+=1;
  out.push({name,address:n.address,virtual,score});
 }
 return out.sort((a,b)=>b.score-a.score);
}
const warned=new Set();
function warnOnce(msg){if(!warned.has(msg)){warned.add(msg);console.warn('[POSSYS] '+msg);}}
function publicUrl(env=process.env,interfaces=os.networkInterfaces(),{httpsPort}={}){
 const lan=lanAddresses(interfaces);
 if(env.PUBLIC_URL){
  const u=new URL(env.PUBLIC_URL);
  if(!['http:','https:'].includes(u.protocol)||u.search||u.hash||u.username||u.password)throw new Error('PUBLIC_URL inválida');
  const stale=PRIVATE_V4.test(u.hostname)&&lan.length&&!lan.some(a=>a.address===u.hostname);
  if(!stale)return u.href.replace(/\/$/,'');
  warnOnce(`PUBLIC_URL=${env.PUBLIC_URL} apunta a una IP que ya no tiene este equipo; se usa la IP detectada. Deja PUBLIC_URL vacío en backend/.env para detectarla siempre.`);
 }
 const best=lan.find(a=>!a.virtual)||lan[0];
 if(!best)throw new Error('Configura PUBLIC_URL: no hay IPv4 privada disponible');
 return httpsPort?`https://${best.address}:${httpsPort}`:`http://${best.address}:${env.PORT||3000}`;
}
function pairCode(value){if(typeof value!=='string'||!/^\d{6}$/.test(value))fail(400,'station_code obligatorio: seis dígitos');return value;}
const now=app=>app.locals.pairingClock?.()??Date.now();
function notify(app,id,state){app.locals.wsStation(id,{type:'station_updated',station_id:id,state});}
async function rotate(app,db,s){
 await db.query('SELECT pg_advisory_xact_lock(20260927)');
 for(let i=0;i<30;i++){
  const code=String(crypto.randomInt(1000000)).padStart(6,'0');
  if(code===s.pair_code||(await db.query('SELECT 1 FROM stations WHERE pair_code=$1',[code])).rowCount)continue;
  return(await db.query('UPDATE stations SET pair_code=$2,pair_expires_at=$3,pair_consumed=false WHERE id=$1 RETURNING *',[s.id,code,new Date(now(app)+600000)])).rows[0];
 }fail(503,'No se pudo generar código de estación');
}
async function idle(app,db,s){await db.query('UPDATE stations SET reserved_user_id=null,request_id=null,ticket_id=null,reservation_expires_at=null WHERE id=$1',[s.id]);s={...s,reserved_user_id:null,request_id:null,ticket_id:null,reservation_expires_at:null};s=await rotate(app,db,s);notify(app,s.id,'idle');return s;}
async function refresh(app,db,s){
 // Recuperar un ticket ligado anterior a R2; una sesión claimed nunca se presenta libre.
 if(!s.ticket_id&&!s.request_id){const t=(await db.query("SELECT id,user_id FROM station_tickets WHERE station_id=$1 AND status IN ('waiting','claimed') ORDER BY created_at LIMIT 1",[s.id])).rows[0];
  if(t){s=(await db.query('UPDATE stations SET ticket_id=$2,reserved_user_id=$3,pair_consumed=true WHERE id=$1 RETURNING *',[s.id,t.id,t.user_id])).rows[0];}
 }
 if(s.request_id){const r=(await db.query('SELECT * FROM trainer_requests WHERE id=$1',[s.request_id])).rows[0];
  if(r?.status==='pending'&&new Date(s.reservation_expires_at).getTime()<=now(app)){
   await db.query("UPDATE trainer_requests SET status='expired',responded_at=now() WHERE id=$1 AND status='pending'",[r.id]);
   const msg={type:'request_updated',request_id:r.id,status:'expired'};app.locals.wsSend(r.user_id,msg);app.locals.wsSend(r.trainer_id,msg);return idle(app,db,s);
  }if(!r||r.status!=='pending')return idle(app,db,s);
 }
 if(s.ticket_id){const t=(await db.query('SELECT * FROM station_tickets WHERE id=$1',[s.ticket_id])).rows[0];
  if(t?.status==='waiting'&&new Date(t.expires_at).getTime()<=now(app)){await db.query("UPDATE station_tickets SET status='expired' WHERE id=$1",[t.id]);app.locals.wsSend(t.user_id,{type:'ticket_updated',ticket_code:t.code,status:'expired',station_id:s.id,session_id:t.session_id});return idle(app,db,s);}
  if(!t||!['waiting','claimed'].includes(t.status))return idle(app,db,s);
 }
 if(!s.reserved_user_id&&(!s.pair_code||new Date(s.pair_expires_at).getTime()<=now(app)||s.pair_consumed))return rotate(app,db,s);
 return s;
}
async function lockStation(app,db,id){const s=(await db.query('SELECT * FROM stations WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!s)fail(404,'Estación no encontrada');return refresh(app,db,s);}
async function byCode(app,db,value,user){const code=pairCode(value);let s=(await db.query('SELECT * FROM stations WHERE pair_code=$1 FOR UPDATE',[code])).rows[0];if(!s||s.gym_id!==user.gym_id)return null;s=await refresh(app,db,s);if(s.pair_code!==code||new Date(s.pair_expires_at).getTime()<=now(app))return null;return s;}
async function reserve(app,db,s,userId,{ticket=null,request=null}={}){
 await db.query('UPDATE stations SET reserved_user_id=$2,ticket_id=$3,request_id=$4,pair_consumed=true,reservation_expires_at=$5 WHERE id=$1',[s.id,userId,ticket?.id||null,request?.id||null,request?new Date(now(app)+(app.locals.reservationTTL??300000)):null]);notify(app,s.id,request?'reserved_request':'ticket');
}
async function stateResult(app,db,s){
 const out={state:'idle',pair_code:null,qr_png:null,url:null,expires_at:null,station_name:s.name,user:null,request:null,ticket:null};
 if(s.reserved_user_id)out.user=(await db.query('SELECT id,username,full_name FROM users WHERE id=$1',[s.reserved_user_id])).rows[0];
 if(s.request_id){const r=(await db.query('SELECT r.*,u.full_name FROM trainer_requests r JOIN users u ON u.id=r.trainer_id WHERE r.id=$1',[s.request_id])).rows[0];out.state='reserved_request';out.request={id:r.id,trainer:{id:r.trainer_id,full_name:r.full_name},exercise:r.exercise,status:r.status,created_at:r.created_at};}
 else if(s.ticket_id){const {getTicket,resolved}=require('./tickets');const row=(await db.query('SELECT code FROM station_tickets WHERE id=$1',[s.ticket_id])).rows[0];out.ticket=resolved(await getTicket(db,row.code));out.state=out.ticket.status==='claimed'?'busy':'ticket';}
 else{out.pair_code=s.pair_code;out.expires_at=s.pair_expires_at;out.url=(app.locals.publicUrl||publicUrl(process.env,undefined,{httpsPort:app.locals.httpsPort}))+'/index.html?station='+s.pair_code;out.qr_png=await QRCode.toDataURL(out.url,{width:360,errorCorrectionLevel:'M'});}
 return out;
}
async function expireReservations(app){const rows=(await app.locals.pool.query('SELECT id FROM stations WHERE request_id IS NOT NULL OR ticket_id IS NOT NULL')).rows;for(const s of rows)await transaction(app.locals.pool,db=>lockStation(app,db,s.id));}
module.exports={publicUrl,lanAddresses,pairCode,now,notify,rotate,idle,refresh,lockStation,byCode,reserve,stateResult,expireReservations};
