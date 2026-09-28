const router=require('express').Router();const QRCode=require('qrcode');const {authenticate,authorize}=require('../middleware/auth');const {wrap,fail,uuid,text,exercise,transaction,sessionValues,scopedTrainer}=require('../lib');const {activeTrainers,ticketResult,newTicket,station,getTicket,resolved,ticketAccess,notifyTicket}=require('../tickets');
router.use(authenticate);
const pairing=require('../pairing');
router.get('/pairing',authorize('trainer','admin','superadmin'),wrap(async(req,res)=>{
 const out=await transaction(req.app.locals.pool,async db=>{const operator=await station(req,db);const s=await pairing.lockStation(req.app,db,operator.id);return pairing.stateResult(req.app,db,s);});res.json(out);
}));
router.get('/pairing/:pair_code',authorize('user'),wrap(async(req,res)=>{
 if(!/^\d{6}$/.test(req.params.pair_code))return res.json({valid:false});
 const out=await transaction(req.app.locals.pool,async db=>{const s=await pairing.byCode(req.app,db,req.params.pair_code,req.user);if(!s)return{valid:false};if(s.reserved_user_id&&s.reserved_user_id!==req.user.id)return{busy:true};const gym=(await db.query('SELECT name FROM gyms WHERE id=$1',[s.gym_id])).rows[0];return{valid:true,station_name:s.name,gym_name:gym?.name??null,...(s.reserved_user_id?{reserved_by_me:true}:{})};});
 if(out.busy)return res.status(409).json({error:'La estación está ocupada',reason:'station_busy'});res.json(out);
}));
router.post('/register',authorize('trainer','admin','superadmin'),wrap(async(req,res)=>{const gym=req.user.role==='superadmin'?uuid(req.body.gym_id,'gym_id'):req.user.gym_id;if(!gym)fail(403,'Operador sin gimnasio');if(req.body.gym_id&&req.body.gym_id!==gym)fail(403,'Otro gimnasio');const name=text(req.body.name||'Estación POSSYS','name',120,true);const s=await transaction(req.app.locals.pool,async db=>{await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[req.user.id]);const existing=(await db.query('SELECT id,gym_id FROM stations WHERE registered_by=$1 AND gym_id=$2 AND name=$3 ORDER BY created_at LIMIT 1',[req.user.id,gym,name])).rows[0];return existing||(await db.query('INSERT INTO stations(registered_by,gym_id,name) VALUES($1,$2,$3) RETURNING id,gym_id',[req.user.id,gym,name])).rows[0];});res.status(201).json({station_id:s.id,gym_id:s.gym_id});}));
router.post('/tickets',authorize('user'),wrap(async(req,res)=>{
 const e=exercise(req.body.exercise);pairing.pairCode(req.body.station_code);
 const result=await transaction(req.app.locals.pool,async db=>{
  const s=await pairing.byCode(req.app,db,req.body.station_code,req.user);if(!s)fail(400,'Código de estación inválido o expirado');
  if(s.reserved_user_id&&s.reserved_user_id!==req.user.id)return{status:409,body:{mode:'station_busy',ticket_code:null,qr_png:null,expires_at:null,reason:'station_busy',active_trainers:[]}};
  if(s.reserved_user_id)fail(409,'Ya tienes una reserva en esta estación');
  let trainer=null,mode='unsupervised';
  if(req.body.accept_unsupervised!==true){trainer=await scopedTrainer(db,req.body.trainer_id,req.user);const current=(await db.query('SELECT is_available FROM users WHERE id=$1',[trainer.id])).rows[0];const assigned=(await db.query('SELECT 1 FROM trainer_assignments WHERE user_id=$1 AND trainer_id=$2',[req.user.id,trainer.id])).rowCount>0;
   if(!current.is_available||!req.app.locals.isConnected(trainer.id)||!assigned)return{status:409,body:{mode:'trainer_unavailable',ticket_code:null,qr_png:null,expires_at:null,reason:assigned?'offline':'request_required',active_trainers:await activeTrainers(req.app,req.user,db),station_code:req.body.station_code}};mode='assigned';}
  const t=await newTicket(db,req.user.id,e,trainer?.id||null,mode,null,s.id);await pairing.reserve(req.app,db,s,req.user.id,{ticket:t});return{status:201,body:{...await ticketResult(t),qr_png:null,station_name:s.name}};
 });res.status(result.status).json(result.body);
}));
router.get('/qr',wrap(async(req,res)=>{const t=await getTicket(req.app.locals.pool,req.query.ticket);await ticketAccess(req,req.app.locals.pool,t);res.type('png').send(await QRCode.toBuffer(t.code,{width:256}));}));
router.get('/tickets/next',wrap(async(req,res)=>{const out=await transaction(req.app.locals.pool,async db=>{const operator=await station(req,db);const s=await pairing.lockStation(req.app,db,operator.id);const rows=(await db.query("SELECT code FROM station_tickets WHERE station_id=$1 AND status='waiting' ORDER BY created_at LIMIT 1",[s.id])).rows;return rows.length?resolved(await getTicket(db,rows[0].code)):null;});res.json(out);}));
router.get('/tickets/:code',wrap(async(req,res)=>{const t=await getTicket(req.app.locals.pool,req.params.code);await ticketAccess(req,req.app.locals.pool,t);res.json(resolved(t));}));
router.post('/tickets/:code/claim',wrap(async(req,res)=>{
 const t=await transaction(req.app.locals.pool,async db=>{const s=await station(req,db);await pairing.lockStation(req.app,db,s.id);const t=await getTicket(db,req.params.code,true);if(t.gym_id!==s.gym_id||t.station_id!==s.id)fail(403,'Ticket de otra estación');if(t.status==='claimed')return t;if(t.status!=='waiting')fail(409,'Ticket no disponible');
 const session=(await db.query("INSERT INTO sessions(user_id,exercise,trainer_id,trainer_mode,source) VALUES($1,$2,$3,$4,'station') RETURNING id",[t.user_id,t.exercise,t.trainer_id,t.trainer_mode])).rows[0];await db.query("UPDATE station_tickets SET status='claimed',session_id=$2,claimed_at=now() WHERE id=$1",[t.id,session.id]);return {...t,status:'claimed',session_id:session.id};});notifyTicket(req,t);pairing.notify(req.app,t.station_id,'busy');res.json(resolved(t));
}));
router.post('/tickets/:code/release',wrap(async(req,res)=>{
 const t=await transaction(req.app.locals.pool,async db=>{const s=await station(req,db);await pairing.lockStation(req.app,db,s.id);const t=await getTicket(db,req.params.code,true);if(t.station_id!==s.id||t.status!=='claimed')fail(403,'Ticket no reclamado por esta estación');const session=(await db.query('SELECT frames_analyzed FROM sessions WHERE id=$1',[t.session_id])).rows[0];if(session?.frames_analyzed>0||(await db.query('SELECT 1 FROM realtime_alerts WHERE session_id=$1 LIMIT 1',[t.session_id])).rowCount)fail(409,'Sesión ya iniciada');await db.query("UPDATE station_tickets SET status='waiting',session_id=null,claimed_at=null WHERE id=$1",[t.id]);await db.query('DELETE FROM sessions WHERE id=$1',[t.session_id]);return{...t,status:'waiting',session_id:null};});notifyTicket(req,t);pairing.notify(req.app,t.station_id,'ticket');res.json({ok:true});
}));
router.post('/sessions',wrap(async(req,res)=>{
 const values=sessionValues(req.body);const result=await transaction(req.app.locals.pool,async db=>{
 const operator=await station(req,db),s=await pairing.lockStation(req.app,db,operator.id),t=await getTicket(db,req.body.ticket_code,true);if(t.station_id!==s.id)fail(403,'Ticket de otra estación');if(t.status==='done'){const row=(await db.query('SELECT id,created_at,score FROM sessions WHERE id=$1',[t.session_id])).rows[0];return{row,t,status:200};}if(t.status!=='claimed')fail(409,'Ticket no reclamado');if(values.exercise!==t.exercise)fail(400,'Ejercicio distinto del ticket');
 const entries=Object.entries(values),params=entries.map(e=>e[1]);params.push(t.session_id);const row=(await db.query('UPDATE sessions SET '+entries.map(([k],i)=>k+'=$'+(i+1)).join(',')+' WHERE id=$'+params.length+' RETURNING id,created_at,score',params)).rows[0];await db.query("UPDATE station_tickets SET status='done' WHERE id=$1",[t.id]);await db.query('UPDATE trainer_requests SET session_id=$2 WHERE id=$1',[t.request_id,row.id]);await pairing.idle(req.app,db,s);return{row,t,status:201};
 });if(result.status===201){const msg={type:'session_saved',ticket_code:result.t.code,session_id:result.row.id,score:result.row.score};req.app.locals.wsSend(result.t.user_id,msg);req.app.locals.wsStation(result.t.station_id,msg);}res.status(result.status).json(result.row);
}));
async function cancelTicket(req,res,operator){const t=await transaction(req.app.locals.pool,async db=>{
 const initial=await getTicket(db,req.params.code);if(!initial.station_id)fail(409,'Ticket sin estación');
 const s=await pairing.lockStation(req.app,db,initial.station_id);const t=await getTicket(db,req.params.code,true);
 if(operator){const own=await station(req,db);if(own.id!==s.id)fail(403,'Ticket de otra estación');}else if(t.user_id!==req.user.id)fail(403,'Ticket de otro usuario');
 if(t.status!=='waiting')fail(409,'Ticket no disponible');await db.query("UPDATE station_tickets SET status='cancelled' WHERE id=$1",[t.id]);await pairing.idle(req.app,db,s);return{...t,status:'cancelled'};
 });notifyTicket(req,t);res.json(operator?{ok:true}:{ok:true,status:'cancelled'});}
router.post('/tickets/:code/cancel',authorize('trainer','admin','superadmin'),wrap((req,res)=>cancelTicket(req,res,true)));
router.delete('/tickets/:code',authorize('user'),wrap((req,res)=>cancelTicket(req,res,false)));
module.exports=router;
