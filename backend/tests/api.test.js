const {test}=require('node:test');
const assert=require('node:assert/strict');
test('El backend expone arranque y cierre controlados para la prueba aislada',()=>{
 const {createBackend}=require('../server');
 assert.equal(typeof createBackend,'function');
});
test('CSP permite handlers del frontend y HTTP en LAN',async()=>{
 const {createBackend}=require('../server');
 const backend=createBackend({pool:{on:()=>{},query:async()=>({rows:[]}),end:async()=>{}},datasetPath:require('node:path').resolve('_backup/csp-test.csv')});
 try {
  await new Promise(resolve=>backend.server.listen(0,'127.0.0.1',resolve));
  const response=await fetch('http://127.0.0.1:'+backend.server.address().port+'/login.html');
  assert.equal(response.status,200);
  const csp=response.headers.get('content-security-policy');
  assert.match(csp,/script-src-attr 'unsafe-inline'/);
  assert.doesNotMatch(csp,/upgrade-insecure-requests/);
 }finally{await backend.close();}
});

