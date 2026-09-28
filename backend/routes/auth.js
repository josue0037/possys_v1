const router=require('express').Router();
const bcrypt=require('bcrypt');const jwt=require('jsonwebtoken');const {JWT_SECRET}=require('../config');
const {authenticate}=require('../middleware/auth');const {wrap,fail,text,email,date,code,transaction,profile,fields,updateFields}=require('../lib');
const tokenFor=u=>jwt.sign({id:u.id,username:u.username},JWT_SECRET,{expiresIn:'7d'});
router.post('/login',wrap(async(req,res)=>{
 const username=text(req.body.username,'username',60,true),password=text(req.body.password,'password',200,true);
 const u=(await req.app.locals.pool.query('SELECT id,username,password_hash FROM users WHERE username=$1',[username])).rows[0];
 if(!u||!await bcrypt.compare(password,u.password_hash))fail(401,'Credenciales incorrectas');
 res.json({token:tokenFor(u),user:await profile(req.app.locals.pool,u.id)});
}));
router.post('/register',wrap(async(req,res)=>{
 const b=req.body;const f=fields(b,true);const username=text(b.username,'username',60,true),mail=email(b.email),password=text(b.password,'password',200,true);if(password.length<8)fail(400,'Contraseña mínimo 8 caracteres');
 const full=text(b.full_name,'full_name',120,true),phone=text(b.phone,'phone',30,true),birth=date(b.birth_date),value=code(b.code);const hash=await bcrypt.hash(password,10);
 const result=await transaction(req.app.locals.pool,async db=>{
 const trainerLock=(await db.query('SELECT trainer_id FROM access_codes WHERE code=$1',[value])).rows[0];
 if(trainerLock?.trainer_id)await db.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE',[trainerLock.trainer_id]);
 const c=(await db.query('SELECT a.*,t.gym_id AS trainer_gym FROM access_codes a LEFT JOIN users t ON t.id=a.trainer_id WHERE a.code=$1 FOR UPDATE OF a',[value])).rows[0];
 if(!c||!c.active||(c.expires_at&&new Date(c.expires_at)<=new Date())||(c.max_uses!==null&&c.uses>=c.max_uses))fail(403,'Código inválido, expirado o revocado');
 const gym=c.gym_id||c.trainer_gym||null;
 const u=(await db.query(`INSERT INTO users(username,email,password_hash,full_name,phone,birth_date,gym_id,registered_with_code,avatar_initials,role) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'user') RETURNING id,username`,[username,mail,hash,full,phone,birth,gym,c.id,full.split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase()])).rows[0];
 await updateFields(db,u.id,f,b.medico?.consent===true,req.ip);
 if(c.trainer_id&&gym){await db.query("INSERT INTO trainer_assignments(trainer_id,user_id,gym_id) SELECT id,$2,$3 FROM users WHERE id=$1 AND role='trainer'",[c.trainer_id,u.id,gym]);await db.query('SELECT recompute_trainer_rating($1)',[c.trainer_id]);}
 await db.query('UPDATE access_codes SET uses=uses+1,used_at=now() WHERE id=$1',[c.id]);return{token:tokenFor(u),user:await profile(db,u.id)};
 });res.status(201).json(result);
}));
router.get('/me',authenticate,wrap(async(req,res)=>res.json(await profile(req.app.locals.pool,req.user.id))));
router.put('/me',authenticate,wrap(async(req,res)=>{
 const b=req.body,f=fields(b);for(const[k,max]of[['full_name',120],['phone',30]])if(b[k]!==undefined)f[k]=text(b[k],k,max,true);if(b.birth_date!==undefined)f.birth_date=date(b.birth_date);
 const user=await transaction(req.app.locals.pool,async db=>{await updateFields(db,req.user.id,f,b.medico?.consent===true,req.ip);return profile(db,req.user.id);});res.json(user);
}));
module.exports=router;
