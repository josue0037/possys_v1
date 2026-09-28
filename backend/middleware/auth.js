const jwt=require('jsonwebtoken');
const {JWT_SECRET}=require('../config');
async function authenticate(req,res,next){
 const header=req.headers.authorization;
 if(!header||!header.startsWith('Bearer '))return res.status(401).json({error:'Token no proporcionado'});
 let decoded;try{decoded=jwt.verify(header.slice(7),JWT_SECRET);}catch{return res.status(401).json({error:'Token inválido o expirado'});}
 try{const result=await req.app.locals.pool.query('SELECT id,username,role,gym_id FROM users WHERE id=$1',[decoded.id]);if(!result.rows[0])return res.status(401).json({error:'Usuario no encontrado'});req.user=result.rows[0];next();}catch(e){next(e);}
}
function authorize(...roles){return(req,res,next)=>{if(!req.user||!roles.includes(req.user.role))return res.status(403).json({error:'No tienes permiso para esta acción'});next();};}
module.exports={authenticate,authorize};
