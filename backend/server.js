'use strict';
const {JWT_SECRET}=require('./config');
const express=require('express');const cors=require('cors');const helmet=require('helmet');const {rateLimit}=require('express-rate-limit');const path=require('node:path');const http=require('node:http');const {Pool,types}=require('pg');const {WebSocketServer}=require('ws');const jwt=require('jsonwebtoken');
const {wrap,fail}=require('./lib');const {authenticate,authorize}=require('./middleware/auth');const {Dataset}=require('./dataset');
types.setTypeParser(1082,v=>v);
function createBackend(options={}) {
 const app=express(),server=http.createServer(app);
 app.locals.publicUrl=options.publicUrl;
 app.locals.pairingClock=options.pairingClock;
 app.locals.reservationTTL=options.reservationTTL;
 const pool=options.pool||new Pool({user:process.env.DB_USER,password:process.env.DB_PASSWORD,host:process.env.DB_HOST,port:process.env.DB_PORT,database:options.database||process.env.DB_NAME,max:10,idleTimeoutMillis:30000,connectionTimeoutMillis:5000});
 pool.on('error',()=>console.error('Error de conexión del pool PostgreSQL'));
 const clients=new Map();const wss=new WebSocketServer({noServer:true,maxPayload:64*1024});
 // El mismo WebSocket atiende al servidor HTTP y, si está activo, al HTTPS local.
 const attachUpgrade=srv=>srv.on('upgrade',(req,socket,head)=>wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req)));attachUpgrade(server);
 const origins=(process.env.CORS_ORIGINS||'http://localhost:3000,http://127.0.0.1:3000').split(',').map(v=>v.trim()).filter(Boolean);
 // Mismo origen (la app la sirve este backend): cualquier dispositivo de la red que abra http://<IP>:PUERTO se permite sin listarlo. CORS_ORIGINS queda para orígenes externos.
 const originAllowed=(origin,host)=>{if(!origin||origins.includes(origin))return true;try{return new URL(origin).host===String(host||'').toLowerCase();}catch{return false;}};
 app.locals.pool=pool;app.locals.alertRates=new Map();app.locals.alertThrottle=new Map();
 app.locals.isConnected=id=>!!clients.get(id)&&[...clients.get(id)].some(ws=>ws.readyState===1);
 app.locals.wsSend=(id,data)=>{for(const ws of clients.get(id)||[])if(ws.readyState===1)ws.send(JSON.stringify(data));};
 app.locals.closeUser=id=>{for(const ws of clients.get(id)||[])ws.close(4003,'Permisos actualizados');};
 app.locals.wsStation=async(id,data)=>{try{const s=(await pool.query('SELECT registered_by FROM stations WHERE id=$1',[id])).rows[0];if(s)app.locals.wsSend(s.registered_by,data);}catch{console.error('No se pudo notificar estación');}};
 app.disable('x-powered-by');
 app.use(helmet({hsts:false,contentSecurityPolicy:{directives:{scriptSrcAttr:["'unsafe-inline'"],upgradeInsecureRequests:null,defaultSrc:["'self'"],scriptSrc:["'self'","'unsafe-inline'","'wasm-unsafe-eval'",'https://cdn.jsdelivr.net','https://cdnjs.cloudflare.com'],styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com','https://cdnjs.cloudflare.com'],fontSrc:["'self'",'https://fonts.gstatic.com','data:'],imgSrc:["'self'",'data:','blob:'],connectSrc:["'self'",'ws:','wss:','https://cdn.jsdelivr.net'],workerSrc:["'self'",'blob:'],mediaSrc:["'self'",'blob:','data:']}}}));
 app.use(cors((req,callback)=>{const ok=originAllowed(req.headers.origin,req.headers.host);callback(ok?null:Object.assign(new Error('Origen no permitido'),{status:403}),{origin:ok});}));
 app.use(express.json({limit:'1mb'}));app.use(express.urlencoded({extended:false,limit:'1mb'}));
 const limiter=(limit)=>rateLimit({windowMs:60000,limit,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Límite de solicitudes'}});
 app.use('/api/auth/login',limiter(10));app.use('/api/auth/register',limiter(5));app.use('/api/codes/validate',limiter(30));
 const dataset=new Dataset(options.datasetPath||path.join(__dirname,'../dataset/patrones.csv'));
 app.get('/api/patrones',authenticate,(req,res)=>res.json(dataset.read()));
 app.post('/api/patrones',authenticate,authorize('superadmin','admin'),limiter(10),wrap(async(req,res)=>res.json(dataset.append(req.body.csv))));
 app.use('/api/auth',require('./routes/auth'));app.use('/api/codes',require('./routes/accessCodes'));
 const requests=require('./routes/trainerRequests');app.use('/api/trainer-requests',requests.router);app.use('/api/trainer',requests.trainerRouter);app.use('/api/trainer',require('./routes/trainer'));
 app.use('/api/admin',require('./routes/superAdmin'));app.use('/api/admin-gym',require('./routes/admin'));app.use('/api/station',require('./routes/station'));app.use('/api/sessions',require('./routes/sessions'));app.use('/api/alerts',require('./routes/alerts'));
 app.use('/api',(req,res)=>res.status(404).json({error:'Endpoint no encontrado'}));
 app.use(express.static(path.join(__dirname,'../App usuario')));app.use('/dataset',express.static(path.join(__dirname,'../dataset')));
 app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'../App usuario/index.html')));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);const status=err.status||(err.code==='23505'?409:err.code==='23503'?400:err.code==='22P02'||err.code==='23514'?400:500);if(status===500)console.error('Error interno del backend:',err.code||err.name);res.status(status).json({error:status===500?'Error interno':err.code==='23505'?'Registro duplicado':err.code==='23503'?'Referencia inválida':err.code==='22P02'||err.code==='23514'?'Datos inválidos':err.message});});
 wss.on('connection',async(ws,req)=>{
  try{const origin=req.headers.origin;if(!originAllowed(origin,req.headers.host)){ws.close(4001,'Origen no permitido');return;}const url=new URL(req.url,'http://localhost');const decoded=jwt.verify(url.searchParams.get('token')||'',JWT_SECRET);const u=(await pool.query('SELECT id,role,gym_id FROM users WHERE id=$1',[decoded.id])).rows[0];if(!u)throw new Error('Usuario inexistente');if(ws.readyState!==1)return;ws.user=u;ws.alive=true;ws.on('pong',()=>{ws.alive=true;});if(!clients.has(u.id))clients.set(u.id,new Set());clients.get(u.id).add(ws);
  const unregister=()=>{const set=clients.get(u.id);if(set){set.delete(ws);if(!set.size){clients.delete(u.id);pool.query("UPDATE users SET is_available=false WHERE id=$1 AND role='trainer'",[u.id]).catch(()=>{});}}};ws.on('close',unregister);ws.on('error',unregister);ws.send(JSON.stringify({type:'connected',userId:u.id,role:u.role}));
  }catch{ws.close(4002,'Token inválido');}
 });
 const heartbeat=setInterval(async()=>{
  for(const ws of wss.clients){if(!ws.user)continue;if(!ws.alive){ws.terminate();continue;}ws.alive=false;ws.ping();try{const u=(await pool.query('SELECT role,gym_id FROM users WHERE id=$1',[ws.user.id])).rows[0];if(!u||u.role!==ws.user.role||u.gym_id!==ws.user.gym_id)ws.close(4003,'Permisos actualizados');}catch{ws.close(1011,'Base de datos no disponible');}}
  try{await require('./tickets').expireRequests(app);}catch{console.error('No se pudieron expirar solicitudes');}
  const now=Date.now();for(const[k,v]of app.locals.alertRates)if(now-v.start>60000)app.locals.alertRates.delete(k);for(const[k,v]of app.locals.alertThrottle)if(now-v>60000)app.locals.alertThrottle.delete(k);
 },30000);heartbeat.unref();
 async function close(){clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();await new Promise(resolve=>wss.close(resolve));await new Promise(resolve=>server.close(resolve));await pool.end();}
 return{app,server,pool,close,attachUpgrade};
}
module.exports={createBackend};
if(require.main===module){
 const {lanAddresses,publicUrl}=require('./pairing');
 const backend=createBackend();const port=Number(process.env.PORT||3000);
 // HTTPS_PORT=0 lo desactiva. Por defecto 3443: sin HTTPS el teléfono no puede usar la cámara.
 const httpsPort=process.env.HTTPS_PORT===undefined||process.env.HTTPS_PORT===''?3443:Number(process.env.HTTPS_PORT);
 let httpsServer=null;
 backend.server.listen(port,async()=>{
  console.log(`POSSYS backend HTTP + WebSocket en http://localhost:${port}`);
  if(httpsPort){
   try{
    const {loadOrCreateCert}=require('./https');
    const creds=await loadOrCreateCert(lanAddresses().map(a=>a.address));
    httpsServer=require('node:https').createServer(creds,backend.app);backend.attachUpgrade(httpsServer);
    await new Promise((resolve,reject)=>{httpsServer.once('error',reject);httpsServer.listen(httpsPort,resolve);});
    backend.app.locals.httpsPort=httpsPort;
   }catch(e){httpsServer=null;console.warn('[POSSYS] HTTPS no disponible: '+e.message+'. El teléfono no podrá usar la cámara (escáner QR y monitoreo).');}
  }
  try{console.log('Teléfonos (QR de la estación): '+publicUrl(process.env,undefined,{httpsPort:backend.app.locals.httpsPort}));}catch(e){console.warn('[POSSYS] '+e.message);}
  const lan=lanAddresses();if(lan.length>1)console.log('Redes detectadas: '+lan.map(a=>`${a.address} (${a.name}${a.virtual?', virtual':''})`).join(' · '));
 });
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{if(httpsServer)httpsServer.close();backend.close().then(()=>process.exit(0));});
}
