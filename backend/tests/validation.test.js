'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const lib=require('../lib');
test('Validación de identidad, fechas y rangos en fronteras',()=>{
 const invalid=[()=>lib.uuid('invalid'),()=>lib.text(1,'text'),()=>lib.text('','text',10,true),()=>lib.text('long','text',2),()=>lib.number('1','n',0,2),()=>lib.number(NaN,'n',0,2),()=>lib.number(-1,'n',0,2),()=>lib.number(3,'n',0,2),()=>lib.number(1.5,'n',0,2,true),()=>lib.date('2000-02-30'),()=>lib.date('3000-01-01'),()=>lib.email('invalid'),()=>lib.exercise('unknown'),()=>lib.code('!')];
 for(const fn of invalid)assert.throws(fn,e=>e.status===400);
 assert.equal(lib.email('USER@EXAMPLE.INVALID'),'user@example.invalid');assert.equal(lib.exercise('sentadilla'),'squat');assert.equal(lib.date('2000-02-29'),'2000-02-29');assert.equal(lib.text(undefined,'optional'),null);
});
test('Perfil obligatorio y consentimiento para todos los campos de salud',()=>{
 const profile={perfil:{sex:'X',weight_kg:70,height_cm:170,goal:'Técnica'}};
 assert.equal(lib.fields(profile,true).goal,'Técnica');
 for(const key of ['sex','weight_kg','height_cm','goal']){const b=structuredClone(profile);delete b.perfil[key];assert.throws(()=>lib.fields(b,true));}
 for(const b of [{medico:[]},{biometrico:'invalid'},{medico:{consent:'true'}},{biometrico:{resting_hr:50}},{experiencia:{experience_level:'unknown'}},{experiencia:{training_years:90}},{medico:{doctor_phone:'123'}},{biometrico:{injuries:'prueba'}}])assert.throws(()=>lib.fields(b),e=>e.status===400);
 const valid=lib.fields({...profile,medico:{consent:true,doctor_name:'Doctor de prueba'},biometrico:{resting_hr:50,blood_pressure:'120/80',injuries:'prueba'},experiencia:{training_years:2,experience_level:'intermedio',previous_sports:'Carrera'}});
 assert.equal(valid.resting_hr,50);assert.equal(valid.training_years,2);
});
test('Opcionales se borran con null sin exigir consentimiento por resting_hr',()=>{
 assert.deepEqual(lib.fields({biometrico:{resting_hr:null},experiencia:{training_years:null,experience_level:null}}),{resting_hr:null,training_years:null,experience_level:null});
 for(const key of ['sex','weight_kg','height_cm','goal'])assert.throws(()=>lib.fields({perfil:{[key]:null}}),e=>e.status===400);
});
