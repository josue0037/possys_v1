const {test}=require('node:test');const {run}=require('../../scripts/run-smoke');
test('Smoke de API y WS sobre una base nueva',async()=>{await run();});
