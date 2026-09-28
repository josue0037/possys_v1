'use strict';
const crypto=require('node:crypto');
class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,message)=>{throw new HttpError(status,message);};
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const uuid=(value,name='id')=>{if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))fail(400,name+' inválido');return value;};
const text=(value,name,max=200,required=false)=>{if(value==null&&!required)return null;if(typeof value!=='string'||value.length>max||(required&&!value.trim()))fail(400,name+' inválido');return value.trim();};
const number=(value,name,min,max,integer=false)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))fail(400,name+' inválido');return value;};
const date=value=>{text(value,'birth_date',10,true);const d=new Date(value+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==value||d>new Date())fail(400,'birth_date inválido');return value;};
const email=value=>{const v=text(value,'email',120,true).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))fail(400,'email inválido');return v;};
const EXERCISES=['squat','deadlift','deadlift_rom','lunge','press','front_squat','press_banca'];
const exercise=value=>{const aliases={sentadilla:'squat',peso_muerto:'deadlift',peso_muerto_rumano:'deadlift_rom',zancada:'lunge'};const e=aliases[value]||value;if(!EXERCISES.includes(e))fail(400,'Ejercicio inválido');return e;};
const code=value=>{const v=text(value,'code',16,true).toUpperCase();if(!/^[A-Z0-9-]{6,16}$/.test(v))fail(400,'Código inválido');return v;};
async function transaction(pool,fn){const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
function userShape(u){const num=v=>v==null?null:Number(v);return {
 id:u.id,username:u.username,email:u.email,full_name:u.full_name,role:u.role,gym_id:u.gym_id,gym_name:u.gym_name??null,
 avatar_initials:u.avatar_initials,created_at:u.created_at,phone:u.phone??null,birth_date:u.birth_date?String(u.birth_date).slice(0,10):null,
 is_available:u.is_available,certificate:u.certificate??null,registered_with_code:u.registered_with_code??null,
 perfil:{sex:u.sex??null,weight_kg:num(u.weight_kg),height_cm:num(u.height_cm),goal:u.goal??null},
 medico:{medical_conditions:u.medical_conditions??null,doctor_name:u.doctor_name??null,doctor_phone:u.doctor_phone??null,consent:!!u.medical_consent_at,medical_consent_at:u.medical_consent_at??null},
 biometrico:{resting_hr:u.resting_hr??null,blood_pressure:u.blood_pressure??null,chronic_conditions:u.chronic_conditions??null,injuries:u.injuries??null},
 experiencia:{experience_level:u.experience_level??null,training_years:num(u.training_years),previous_sports:u.previous_sports??null}
};}
const PROFILE_COLUMNS='u.id,u.username,u.email,u.full_name,u.role,u.gym_id,u.avatar_initials,u.created_at,u.phone,u.birth_date::text,u.is_available,u.certificate,u.registered_with_code,u.sex,u.weight_kg,u.height_cm,u.goal,u.medical_conditions,u.doctor_name,u.doctor_phone,u.medical_consent_at,u.resting_hr,u.blood_pressure,u.chronic_conditions,u.injuries,u.experience_level,u.training_years,u.previous_sports,g.name AS gym_name';
async function profile(db,id){const u=(await db.query(`SELECT ${PROFILE_COLUMNS} FROM users u LEFT JOIN gyms g ON g.id=u.gym_id WHERE u.id=$1`,[id])).rows[0];if(!u)fail(404,'Usuario no encontrado');return userShape(u);}
function fields(body,required=false){
 const out={};const p=body.perfil||{},m=body.medico||{},b=body.biometrico||{},e=body.experiencia||{};
 for(const block of [p,m,b,e])if(typeof block!=='object'||Array.isArray(block)||block===null)fail(400,'Bloque de perfil inválido');
 if(required||p.sex!==undefined){if(!['F','M','X','prefiero_no_decir'].includes(p.sex))fail(400,'perfil.sex obligatorio o inválido');out.sex=p.sex;}
 for(const [key,min,max] of [['weight_kg',20,400],['height_cm',80,260]])if(required||p[key]!==undefined)out[key]=number(p[key],key,min,max);
 if(required||p.goal!==undefined)out.goal=text(p.goal,'goal',200,true);
 const map={medical_conditions:[m,4000],doctor_name:[m,120],doctor_phone:[m,30],blood_pressure:[b,20],chronic_conditions:[b,4000],injuries:[b,4000],previous_sports:[e,4000]};
 for(const [k,[block,max]]of Object.entries(map))if(block[k]!==undefined)out[k]=text(block[k],k,max);
 const health=['medical_conditions','doctor_name','doctor_phone','blood_pressure','chronic_conditions','injuries'];
 if(health.some(k=>out[k])||b.resting_hr!=null){if(m.consent!==true)fail(400,'Se requiere consentimiento para datos de salud');}
 if(m.consent!==undefined&&typeof m.consent!=='boolean')fail(400,'Consentimiento inválido');
 if(b.resting_hr!==undefined)out.resting_hr=b.resting_hr===null?null:number(b.resting_hr,'resting_hr',30,220,true);
 if(e.training_years!==undefined)out.training_years=e.training_years===null?null:number(e.training_years,'training_years',0,80);
 if(e.experience_level!==undefined){if(e.experience_level!==null&&!['principiante','intermedio','avanzado'].includes(e.experience_level))fail(400,'experience_level inválido');out.experience_level=e.experience_level;}
 return out;
}
async function updateFields(db,id,out,consent,ip){if(consent){out.medical_consent_at=new Date();out.medical_consent_ip=ip;}const entries=Object.entries(out);if(!entries.length)return;const values=entries.map(e=>e[1]);values.push(id);await db.query('UPDATE users SET '+entries.map(([k],i)=>k+'=$'+(i+1)).join(',')+' WHERE id=$'+values.length,values);}
async function issueCode(db,issuedBy,{trainer_id=null,gym_id=null,max_uses=null,expires_at=null}={}){
 for(let attempt=0;attempt<12;attempt++){const letters=Array.from({length:4},()=>String.fromCharCode(65+crypto.randomInt(26))).join('');const value=letters+'-'+String(crypto.randomInt(10000)).padStart(4,'0');const r=await db.query(`INSERT INTO access_codes(code,issued_by,trainer_id,gym_id,max_uses,expires_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code) DO NOTHING RETURNING id,code,gym_id,trainer_id,uses,max_uses,active,expires_at,created_at`,[value,issuedBy,trainer_id,gym_id,max_uses,expires_at]);if(r.rows[0])return r.rows[0];}fail(503,'No se pudo emitir código');
}
async function scopedTrainer(db,id,user){const t=(await db.query("SELECT id,role,gym_id,full_name FROM users WHERE id=$1",[uuid(id,'trainer_id')])).rows[0];if(!t||t.role!=='trainer'||t.gym_id!==user.gym_id)fail(403,'Entrenador fuera de tu gimnasio');return t;}
async function mobileContext(db,user,body){
 if(body.ticket_code){const t=(await db.query('SELECT * FROM station_tickets WHERE code=$1 AND user_id=$2',[code(body.ticket_code),user.id])).rows[0];if(!t||t.status==='cancelled'||t.status==='expired'||(t.status==='waiting'&&new Date(t.expires_at)<new Date()))fail(403,'Ticket no autorizado');if(t.status==='claimed')fail(409,'Ticket en uso por estación');return{trainer_id:t.trainer_id,trainer_mode:t.trainer_mode,source:'mobile'};}
 const mode=body.trainer_mode;if(mode!==undefined&&!['assigned','unsupervised','on_duty'].includes(mode))fail(400,'trainer_mode inválido');
 if(mode==='on_duty')fail(403,'on_duty exige solicitud aceptada');
 if(mode==='unsupervised')return{trainer_id:null,trainer_mode:mode,source:'mobile'};
 const assigned=(await db.query("SELECT ta.trainer_id FROM trainer_assignments ta JOIN users t ON t.id=ta.trainer_id WHERE ta.user_id=$1 AND t.role='trainer' AND t.gym_id IS NOT DISTINCT FROM $2",[user.id,user.gym_id])).rows;
 if(body.trainer_id){await scopedTrainer(db,body.trainer_id,user);if(!assigned.some(t=>t.trainer_id===body.trainer_id))fail(403,'Entrenador no asignado');return{trainer_id:body.trainer_id,trainer_mode:'assigned',source:'mobile'};}
 if(assigned.length>1)fail(409,'Selecciona un entrenador');
 return{trainer_id:assigned[0]?.trainer_id||null,trainer_mode:assigned.length?'assigned':'unsupervised',source:'mobile'};
}
function sessionValues(body){return {
 exercise:exercise(body.exercise||'squat'),duration:number(body.duration??0,'duration',0,86400,true),score:number(body.score??0,'score',0,100,true),knee_alerts:number(body.knee_alerts??0,'knee_alerts',0,100000,true),back_alerts:number(body.back_alerts??0,'back_alerts',0,100000,true),frames_analyzed:number(body.frames_analyzed??0,'frames_analyzed',0,10000000,true),
 resumen:text(body.resumen,'resumen',10000),patrones:text(body.patrones,'patrones',10000),filename:text(body.filename,'filename',255),
 ejercicios_complementarios:JSON.stringify(body.ejercicios_complementarios||[]),alert_details:JSON.stringify(body.alert_details||[])
};}
module.exports={HttpError,fail,wrap,uuid,text,number,date,email,exercise,code,transaction,profile,fields,updateFields,issueCode,scopedTrainer,mobileContext,sessionValues};
