'use strict';
const fs=require('node:fs');
const files=fs.readdirSync('database/migrations').filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
let sql='-- Instalación limpia POSSYS v2. Ejecutar con psql -v ON_ERROR_STOP=1.\nBEGIN;\n';
for(const f of files){let part=fs.readFileSync('database/migrations/'+f,'utf8');if(f.startsWith('001')){part=part.replace(/^\\(?:un)?restrict .*\r?\n/gm,'').replace(/^ALTER .* OWNER TO .*;\r?\n/gm,'');part+="\nSET search_path TO public;\nINSERT INTO _migrations(id,name) VALUES(1,'001_baseline');\n";}sql+='\n-- '+f+'\n'+part;}
sql+="\nSELECT setval('_migrations_id_seq',(SELECT max(id) FROM _migrations));\nCOMMIT;\n";
fs.writeFileSync('database/schema.sql',sql.replace(/^SET transaction_timeout\b[^\r\n]*\r?\n/gm,'').replace(/[ \t]+$/gm,''));
