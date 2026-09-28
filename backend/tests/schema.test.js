const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('Instalación limpia no exige transaction_timeout de PostgreSQL 17',()=>{
 assert.doesNotMatch(fs.readFileSync(path.resolve(__dirname,'../../database/schema.sql'),'utf8'),/^SET transaction_timeout\b/m);
});
