const router=require('express').Router();const {authenticate,authorize}=require('../middleware/auth');const {wrap,fail,uuid,exercise,transaction,scopedTrainer}=require('../lib');const {newTicket,ticketResult,expireRequests}=require('../tickets');
const requestShape=r=>({id:r.id,user_id:r.user_id,trainer_id:r.trainer_id,exercise:r.exercise,status:r.status,created_at:r.created_at,responded_at:r.responded_at,user_name:r.user_name,user_avatar:r.user_avatar});
const pairing=require('../pairing');
router.use(authenticate);
router.post('/',authorize('user'),wrap(async(req,res)=>{
 pairing.pairCode(req.body.station_code);await expireRequests(req.app);const e=exercise(req.body.exercise);
 const result=await transaction(req.app.locals.pool,async db=>{
  const s=await pairing.byCode(req.app,db,req.body.station_code,req.user);if(!s)fail(400,'Código de estación inválido o expirado');
  if(s.reserved_user_id)return{busy:true};
  const t=await scopedTrainer(db,req.body.trainer_id,req.user);if(!req.app.locals.isConnected(t.id)||(await db.query('SELECT is_available FROM users WHERE id=$1',[t.id])).rows[0].is_available!==true)fail(409,'Entrenador no activo');
  const r=(await db.query("WITH inserted AS (INSERT INTO trainer_requests(user_id,trainer_id,exercise,station_id) VALUES($1,$2,$3,$4) RETURNING *) SELECT r.*,COALESCE(NULLIF(u.full_name,''),u.username) AS user_name,u.avatar_initials AS user_avatar FROM inserted r JOIN users u ON u.id=r.user_id",[req.user.id,t.id,e,s.id])).rows[0];
  await pairing.reserve(req.app,db,s,req.user.id,{request:r});return{request:requestShape(r)};
 });if(result.busy)return res.status(409).json({error:'La estación está ocupada',reason:'station_busy'});req.app.locals.wsSend(result.request.trainer_id,{type:'new_request',request:result.request});res.status(201).json(result.request);
}));
async function endRequest(req,status){await expireRequests(req.app);return transaction(req.app.locals.pool,async db=>{
 const r=(await db.query('SELECT * FROM trainer_requests WHERE id=$1',[uuid(req.params.id)])).rows[0];if(!r||(status==='cancelled'?r.user_id!==req.user.id:r.trainer_id!==req.user.id))fail(409,'Solicitud ajena o no pendiente');
 const s=r.station_id?await pairing.lockStation(req.app,db,r.station_id):null;
 const updated=(await db.query("UPDATE trainer_requests SET status=$2,responded_at=now() WHERE id=$1 AND status='pending' RETURNING *",[r.id,status])).rows[0];if(!updated)fail(409,'Solicitud no pendiente');if(s&&s.request_id===r.id)await pairing.idle(req.app,db,s);return updated;
 });}
router.delete('/:id',authorize('user'),wrap(async(req,res)=>{const r=await endRequest(req,'cancelled');req.app.locals.wsSend(r.trainer_id,{type:'request_updated',request_id:r.id,status:r.status});res.json({ok:true,status:r.status});}));
const trainerRouter=require('express').Router();trainerRouter.use('/requests',authenticate,authorize('trainer'));
trainerRouter.get('/requests',wrap(async(req,res)=>{
 await expireRequests(req.app);
 const rows=(await req.app.locals.pool.query("SELECT r.*,COALESCE(NULLIF(u.full_name,''),u.username) AS user_name,u.avatar_initials AS user_avatar FROM trainer_requests r JOIN users u ON u.id=r.user_id WHERE r.trainer_id=$1 ORDER BY r.created_at DESC LIMIT 100",[req.user.id])).rows;res.json({pending:rows.filter(r=>r.status==='pending').map(requestShape),history:rows.filter(r=>r.status!=='pending').map(requestShape)});
}));
trainerRouter.put('/requests/:id/accept',wrap(async(req,res)=>{
 await expireRequests(req.app);
 const {r,t}=await transaction(req.app.locals.pool,async db=>{
 const initial=(await db.query('SELECT station_id,trainer_id FROM trainer_requests WHERE id=$1',[uuid(req.params.id)])).rows[0];if(!initial||initial.trainer_id!==req.user.id)fail(403,'Solicitud ajena');if(!initial.station_id)fail(409,'Reserva expirada o sin estación');const s=await pairing.lockStation(req.app,db,initial.station_id);
 const r=(await db.query('SELECT r.*,u.gym_id FROM trainer_requests r JOIN users u ON u.id=r.user_id WHERE r.id=$1 FOR UPDATE OF r',[req.params.id])).rows[0];if(r.status!=='pending'||s.request_id!==r.id||new Date(s.reservation_expires_at).getTime()<=pairing.now(req.app))fail(409,'Solicitud no pendiente o reserva expirada');if(r.gym_id!==req.user.gym_id)fail(403,'Otro gimnasio');
 const current=(await db.query('SELECT is_available FROM users WHERE id=$1',[req.user.id])).rows[0];if(!current.is_available||!req.app.locals.isConnected(req.user.id))fail(409,'Entrenador no activo');
 const t=await newTicket(db,r.user_id,r.exercise,req.user.id,'on_duty',r.id,s.id);await db.query("UPDATE trainer_requests SET status='accepted',responded_at=now(),station_code=$2 WHERE id=$1",[r.id,t.code]);await pairing.reserve(req.app,db,s,r.user_id,{ticket:t});return{r,t:{...t,station_name:s.name}};
 });const out={...await ticketResult(t),qr_png:null,station_name:t.station_name};req.app.locals.wsSend(r.user_id,{type:'request_accepted',request_id:r.id,...out});res.json(out);
}));
trainerRouter.put('/requests/:id/reject',wrap(async(req,res)=>{const r=await endRequest(req,'rejected');req.app.locals.wsSend(r.user_id,{type:'request_updated',request_id:r.id,status:r.status});res.json({ok:true,status:r.status});}));
module.exports={router,trainerRouter};
