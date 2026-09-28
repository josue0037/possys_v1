const {test}=require('node:test');const assert=require('node:assert/strict');
test('R2 construye URL pública y exige códigos de seis dígitos',()=>{
 const {publicUrl,pairCode}=require('../pairing');
 assert.equal(publicUrl({PUBLIC_URL:'https://example.invalid/'}),'https://example.invalid');
 assert.equal(publicUrl({PORT:'3000'},{lan:[{family:'IPv4',internal:false,address:'192.168.10.20'}]}),'http://192.168.10.20:3000');
 assert.throws(()=>publicUrl({},{}),/PUBLIC_URL/);
 assert.throws(()=>publicUrl({PUBLIC_URL:'ftp://example.invalid'}),/PUBLIC_URL/);
 assert.equal(pairCode('012345'),'012345');
 for(const code of [undefined,'ABCD-1234','12345',123456])assert.throws(()=>pairCode(code),e=>e.status===400);
});
test('R2 recupera un ticket claimed ligado antes de crear un QR libre',async()=>{
 const {refresh}=require('../pairing');
 const station={id:'station',ticket_id:null,request_id:null,reserved_user_id:null};
 const recovered={...station,ticket_id:'ticket',reserved_user_id:'user',pair_consumed:true};
 const replies=[{rows:[{id:'ticket',user_id:'user'}]},{rows:[recovered]},{rows:[{status:'claimed'}]}];
 const result=await refresh({locals:{}},{query:async()=>{assert.ok(replies.length);return replies.shift();}},station);
 assert.equal(result.ticket_id,'ticket');assert.equal(result.reserved_user_id,'user');assert.equal(replies.length,0);
});
test('URL pública: prefiere Wi-Fi/Ethernet sobre adaptadores virtuales y descarta PUBLIC_URL vencida',()=>{
 const {publicUrl,lanAddresses}=require('../pairing');
 const nets={
  'VirtualBox Host-Only Network':[{family:'IPv4',internal:false,address:'192.168.56.1'}],
  'vEthernet (WSL)':[{family:'IPv4',internal:false,address:'172.25.160.1'}],
  'Wi-Fi':[{family:'IPv4',internal:false,address:'192.168.1.70'}],
  'Loopback Pseudo-Interface 1':[{family:'IPv4',internal:true,address:'127.0.0.1'}],
 };
 assert.equal(lanAddresses(nets)[0].address,'192.168.1.70');
 assert.equal(publicUrl({PORT:'3000'},nets),'http://192.168.1.70:3000');
 assert.equal(publicUrl({PORT:'3000'},nets,{httpsPort:3443}),'https://192.168.1.70:3443');
 // IP de otra red (DHCP cambió): se ignora y se usa la detectada
 assert.equal(publicUrl({PORT:'3000',PUBLIC_URL:'http://192.168.1.85:3000'},nets),'http://192.168.1.70:3000');
 // Si la IP sigue siendo del equipo, se respeta
 assert.equal(publicUrl({PUBLIC_URL:'http://192.168.1.70:3000'},nets),'http://192.168.1.70:3000');
 // Solo adaptadores virtuales: se usa el mejor disponible
 assert.equal(publicUrl({PORT:'3000'},{'VirtualBox Host-Only Network':[{family:'IPv4',internal:false,address:'192.168.56.1'}]}),'http://192.168.56.1:3000');
});
test('HTTPS local: el certificado cubre las IP del equipo y se regenera si cambian',async()=>{
 const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
 const {loadOrCreateCert,certCovers}=require('../https');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'possys-cert-'));
 try{
  const a=await loadOrCreateCert(['192.168.1.70'],dir);
  assert.ok(certCovers(a.cert,['localhost','127.0.0.1','192.168.1.70']));
  const again=await loadOrCreateCert(['192.168.1.70'],dir);
  assert.equal(again.cert,a.cert);
  const moved=await loadOrCreateCert(['192.168.0.12'],dir);
  assert.notEqual(moved.cert,a.cert);
  assert.ok(certCovers(moved.cert,['192.168.0.12']));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
