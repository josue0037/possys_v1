const router=require('express').Router();const {authenticate,authorize}=require('../middleware/auth');const {wrap,fail,uuid}=require('../lib');const {activeTrainers}=require('../tickets');
router.get('/active',authenticate,wrap(async(req,res)=>res.json(await activeTrainers(req.app,req.user))));
router.use(authenticate,authorize('trainer'));
router.put('/availability',wrap(async(req,res)=>{if(typeof req.body.is_available!=='boolean')fail(400,'is_available debe ser boolean');if(req.body.is_available&&!req.app.locals.isConnected(req.user.id))fail(409,'WebSocket no conectado');await req.app.locals.pool.query('UPDATE users SET is_available=$2 WHERE id=$1',[req.user.id,req.body.is_available]);res.json({is_available:req.body.is_available});}));
router.get('/my-users',wrap(async(req,res)=>res.json((await req.app.locals.pool.query(`SELECT u.id,u.username,u.full_name,u.email,u.avatar_initials,u.created_at,ta.assigned_at,(SELECT count(*) FROM sessions WHERE user_id=u.id) AS total_sessions,(SELECT coalesce(avg(score),0)::int FROM sessions WHERE user_id=u.id) AS avg_score FROM trainer_assignments ta JOIN users u ON u.id=ta.user_id WHERE ta.trainer_id=$1 AND u.gym_id IS NOT DISTINCT FROM $2 ORDER BY ta.assigned_at DESC`,[req.user.id,req.user.gym_id])).rows)));
// Perfil mínimo para preparar el entrenamiento: la asignación se verifica en la misma consulta.
router.get('/user/:userId/profile',wrap(async(req,res)=>{
 const id=uuid(req.params.userId,'userId');
 res.set('Cache-Control','no-store');
 const u=(await req.app.locals.pool.query(`
  SELECT u.id,u.username,u.full_name,u.phone,u.birth_date::text,
   u.sex,u.weight_kg,u.height_cm,u.goal,u.experience_level,u.training_years,u.previous_sports,
   (u.medical_consent_at IS NOT NULL) AS health_consent,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.medical_conditions END AS medical_conditions,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.doctor_name END AS doctor_name,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.doctor_phone END AS doctor_phone,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.resting_hr END AS resting_hr,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.blood_pressure END AS blood_pressure,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.chronic_conditions END AS chronic_conditions,
   CASE WHEN u.medical_consent_at IS NOT NULL THEN u.injuries END AS injuries
  FROM trainer_assignments ta JOIN users u ON u.id=ta.user_id
  WHERE ta.trainer_id=$1 AND u.id=$2 AND u.role='user'
   AND u.gym_id=$3 AND ta.gym_id=u.gym_id
 `,[req.user.id,id,req.user.gym_id])).rows[0];
 if(!u)fail(403,'Usuario no asignado o fuera de tu gimnasio');
 const num=v=>v==null?null:Number(v);
 res.json({
  id:u.id,username:u.username,full_name:u.full_name,phone:u.phone,birth_date:u.birth_date,
  perfil:{sex:u.sex,weight_kg:num(u.weight_kg),height_cm:num(u.height_cm),goal:u.goal},
  medico:{consent:u.health_consent,medical_conditions:u.medical_conditions,doctor_name:u.doctor_name,doctor_phone:u.doctor_phone},
  biometrico:{resting_hr:u.resting_hr,blood_pressure:u.blood_pressure,chronic_conditions:u.chronic_conditions,injuries:u.injuries},
  experiencia:{experience_level:u.experience_level,training_years:num(u.training_years),previous_sports:u.previous_sports}
 });
}));
router.get('/user/:userId/progress',wrap(async(req,res)=>{const id=uuid(req.params.userId);if(!(await req.app.locals.pool.query('SELECT 1 FROM trainer_assignments ta JOIN users u ON u.id=ta.user_id WHERE ta.trainer_id=$1 AND ta.user_id=$2 AND u.gym_id IS NOT DISTINCT FROM $3',[req.user.id,id,req.user.gym_id])).rowCount)fail(403,'Usuario no asignado');res.json((await req.app.locals.pool.query('SELECT id,exercise,session_type,duration,score,knee_alerts,back_alerts,frames_analyzed,resumen,patrones,filename,created_at FROM sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30',[id])).rows);}));
router.get('/alerts',wrap(async(req,res)=>res.json((await req.app.locals.pool.query('SELECT ra.*,u.full_name AS user_name,u.username AS user_username FROM realtime_alerts ra JOIN users u ON u.id=ra.user_id WHERE trainer_id=$1 ORDER BY ra.created_at DESC LIMIT 50',[req.user.id])).rows)));
router.put('/alerts/read-all',wrap(async(req,res)=>{await req.app.locals.pool.query('UPDATE realtime_alerts SET read=true WHERE trainer_id=$1',[req.user.id]);res.json({ok:true});}));
router.put('/alerts/:id/read',wrap(async(req,res)=>{if(!(await req.app.locals.pool.query('UPDATE realtime_alerts SET read=true WHERE id=$1 AND trainer_id=$2 RETURNING id',[uuid(req.params.id),req.user.id])).rowCount)fail(404,'Alerta no encontrada');res.json({ok:true});}));
router.get('/stats',wrap(async(req,res)=>res.json((await req.app.locals.pool.query('SELECT total_users,total_sessions,total_alerts,avg_score,rating,computed_at FROM trainer_ratings WHERE trainer_id=$1',[req.user.id])).rows[0]||{total_users:0,total_sessions:0,total_alerts:0,avg_score:0,rating:100})));
module.exports=router;
