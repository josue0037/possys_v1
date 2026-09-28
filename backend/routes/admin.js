const router=require('express').Router();const {authenticate,authorize}=require('../middleware/auth');const {wrap,fail,uuid,transaction,issueCode}=require('../lib');
router.use(authenticate,authorize('admin'));
router.use((req,res,next)=>{if(!req.user.gym_id)return res.status(403).json({error:'Admin sin gimnasio'});const gym=req.query.gym_id||req.body?.gym_id;if(gym&&gym!==req.user.gym_id)return res.status(403).json({error:'Otro gimnasio'});next();});
async function target(db,id,gym,role){const u=(await db.query('SELECT id,role,gym_id FROM users WHERE id=$1',[uuid(id)])).rows[0];if(!u||u.gym_id!==gym)fail(403,'Objetivo de otro gimnasio');if(role&&u.role!==role)fail(400,'Rol del objetivo inválido');return u;}
router.get('/trainers',wrap(async(req,res)=>res.json((await req.app.locals.pool.query("SELECT u.id,u.username,u.full_name,u.email,u.avatar_initials,u.gym_id,coalesce(r.rating,100) AS rating,coalesce(r.total_users,0) AS total_users,coalesce(r.total_sessions,0) AS total_sessions,coalesce(r.total_alerts,0) AS total_alerts,coalesce(r.avg_score,0) AS avg_score FROM users u LEFT JOIN trainer_ratings r ON r.trainer_id=u.id WHERE u.gym_id=$1 AND u.role='trainer' ORDER BY u.full_name",[req.user.gym_id])).rows)));
router.get('/users',wrap(async(req,res)=>res.json((await req.app.locals.pool.query('SELECT id,username,full_name,email,role,avatar_initials,gym_id FROM users WHERE gym_id=$1 ORDER BY full_name',[req.user.gym_id])).rows)));
router.put('/assign-trainer',wrap(async(req,res)=>{await target(req.app.locals.pool,req.body.user_id,req.user.gym_id,'trainer');res.json({ok:true});}));
router.put('/unassign-trainer',wrap(async(req,res)=>{await transaction(req.app.locals.pool,async db=>{await target(db,req.body.user_id,req.user.gym_id,'trainer');await db.query('UPDATE users SET gym_id=null,is_available=false WHERE id=$1',[req.body.user_id]);await db.query('UPDATE access_codes SET active=false WHERE trainer_id=$1',[req.body.user_id]);});req.app.locals.closeUser(req.body.user_id);res.json({ok:true});}));
router.put('/assign-user-to-trainer',wrap(async(req,res)=>{await transaction(req.app.locals.pool,async db=>{await target(db,req.body.trainer_id,req.user.gym_id,'trainer');await target(db,req.body.user_id,req.user.gym_id,'user');await db.query('INSERT INTO trainer_assignments(trainer_id,user_id,gym_id) VALUES($1,$2,$3) ON CONFLICT(trainer_id,user_id) DO NOTHING',[req.body.trainer_id,req.body.user_id,req.user.gym_id]);await db.query('SELECT recompute_trainer_rating($1)',[req.body.trainer_id]);});res.json({ok:true});}));
router.delete('/remove-user-from-trainer',wrap(async(req,res)=>{await transaction(req.app.locals.pool,async db=>{await target(db,req.body.trainer_id,req.user.gym_id,'trainer');await target(db,req.body.user_id,req.user.gym_id,'user');await db.query('DELETE FROM trainer_assignments WHERE trainer_id=$1 AND user_id=$2',[req.body.trainer_id,req.body.user_id]);await db.query('SELECT recompute_trainer_rating($1)',[req.body.trainer_id]);});res.json({ok:true});}));
router.get('/trainer/:id/assignments',wrap(async(req,res)=>{await target(req.app.locals.pool,req.params.id,req.user.gym_id,'trainer');res.json((await req.app.locals.pool.query(`SELECT ta.id,ta.user_id,ta.assigned_at,u.username,u.full_name,u.avatar_initials,(SELECT count(*) FROM sessions WHERE user_id=u.id) AS total_sessions FROM trainer_assignments ta JOIN users u ON u.id=ta.user_id WHERE ta.trainer_id=$1 AND ta.gym_id=$2 ORDER BY ta.assigned_at DESC`,[req.params.id,req.user.gym_id])).rows);}));
// El admin del gimnasio puede dar o retirar el rol de entrenador a miembros de su gimnasio.
// Solo cambia entre user y trainer; los roles admin/superadmin los gestiona el superadmin.
router.put('/set-trainer-role',wrap(async(req,res)=>{
 const make=req.body.trainer===true;if(typeof req.body.trainer!=='boolean')fail(400,'trainer debe ser true o false');
 const result=await transaction(req.app.locals.pool,async db=>{
  const u=await target(db,req.body.user_id,req.user.gym_id);
  if(!['user','trainer'].includes(u.role))fail(400,'Solo se puede cambiar entre usuario y entrenador');
  if(u.id===req.user.id)fail(400,'No puedes cambiar tu propio rol');
  if(make){
   if(u.role==='trainer')return{role:'trainer',access_code:null};
   await db.query("UPDATE users SET role='trainer',is_available=false WHERE id=$1",[u.id]);
   await db.query('DELETE FROM trainer_assignments WHERE user_id=$1',[u.id]);
   const access_code=await issueCode(db,req.user.id,{trainer_id:u.id,gym_id:req.user.gym_id});
   return{role:'trainer',access_code};
  }
  if(u.role==='user')return{role:'user'};
  await db.query("UPDATE users SET role='user',is_available=false WHERE id=$1",[u.id]);
  await db.query('UPDATE access_codes SET active=false WHERE trainer_id=$1',[u.id]);
  await db.query('DELETE FROM trainer_assignments WHERE trainer_id=$1',[u.id]);
  await db.query("UPDATE trainer_requests SET status='cancelled',responded_at=now() WHERE trainer_id=$1 AND status='pending'",[u.id]);
  return{role:'user'};
 });
 req.app.locals.closeUser(req.body.user_id);res.json({ok:true,...result});
}));
module.exports=router;
