'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function renderer() {
  const context = vm.createContext({ window: {}, document: { addEventListener() {} } });
  const modules = path.join(__dirname, '../src/modules');
  vm.runInContext(fs.readFileSync(path.join(modules, 'ui.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(modules, 'trainer_profile.js'), 'utf8'), context);
  return context.window.TrainerProfile.render;
}

test('El perfil escapa datos de salud y distingue cero de un dato ausente', () => {
  const render = renderer();
  const html = render({
    full_name: '<img src=x onerror=alert(1)>',
    medico: { consent: true, medical_conditions: '<script>alert(1)</script>' },
    biometrico: { injuries: 'Lesión & reposo' }, experiencia: { training_years: 0 },
  });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Lesión &amp; reposo/);
  assert.match(html, /Años entrenando<\/dt><dd>0<\/dd>/);
  assert.match(html, /No registrado/);
});

test('No muestra salud ni contacto médico sin consentimiento aunque el objeto los contenga', () => {
  const render = renderer();
  for (const consent of [false, undefined, 'true']) {
    const html = render({
      medico: { consent, medical_conditions: 'SALUD_PRIVADA', doctor_phone: 'CONTACTO_PRIVADO' },
      biometrico: { injuries: 'LESION_PRIVADA', resting_hr: 65 },
    });
    assert.ok(!html.includes('SALUD_PRIVADA'));
    assert.ok(!html.includes('CONTACTO_PRIVADO'));
    assert.ok(!html.includes('LESION_PRIVADA'));
    assert.match(html, /no tiene consentimiento/);
  }
});

function detailView() {
  const events = {};
  const body = {
    innerHTML: '',
    replaceChildren() { this.innerHTML = ''; },
    insertAdjacentHTML(position, html) { this.innerHTML += html; },
  };
  const elements = {
    'modal-user-body': body, 'modal-user-name': {},
    'user-modal': { addEventListener(type, callback) { events[type] = callback; } },
  };
  const pending = [];
  const context = vm.createContext({
    window: {}, document: { addEventListener() {}, getElementById: id => elements[id] },
    AbortController, Auth: { apiFetch(url) { return new Promise((resolve, reject) => pending.push({ url, resolve, reject })); } },
  });
  const modules = path.join(__dirname, '../src/modules');
  for (const file of ['ui.js', 'trainer_profile.js']) vm.runInContext(fs.readFileSync(path.join(modules, file), 'utf8'), context);
  vm.runInContext('const UI=window.UI, TrainerProfile=window.TrainerProfile; const {esc,icon,scoreClass,fmtDateTime,exerciseName}=UI; const openModal=()=>{}; const $=id=>document.getElementById(id);', context);
  const html = fs.readFileSync(path.join(__dirname, '../trainer.html'), 'utf8');
  const start = html.indexOf('  let userDetailRequest = null;');
  const end = html.indexOf('  function loadProfile()', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(html.slice(start, end), context);
  return { open: context.showUserDetail, body, pending, close: () => events['modal:close']() };
}

test('El perfil de salud sigue visible sin sesiones y con errores de progreso', async () => {
  for (const progressError of [false, true]) {
    const view = detailView();
    const loaded = view.open('usuario', 'Usuario');
    view.pending[0].resolve({ medico: { consent: true, medical_conditions: 'SALUD_ACTUAL' } });
    if (progressError) view.pending[1].reject(new Error('Sin conexión'));
    else view.pending[1].resolve([]);
    await loaded;
    assert.match(view.body.innerHTML, /SALUD_ACTUAL/);
    assert.match(view.body.innerHTML, progressError ? /No se pudo cargar el progreso/ : /aún no tiene sesiones/);
  }
});

test('Una respuesta anterior no sobrescribe otro usuario y cerrar borra el perfil', async () => {
  const view = detailView();
  const old = view.open('primero', 'Primero');
  const current = view.open('segundo', 'Segundo');
  view.pending[2].resolve({ full_name: 'Segundo', medico: { consent: true, medical_conditions: 'SALUD_SEGUNDO' } });
  view.pending[3].resolve([]);
  await current;
  view.pending[0].resolve({ medico: { consent: true, medical_conditions: 'SALUD_PRIMERO' } });
  view.pending[1].resolve([]);
  await old;
  assert.match(view.body.innerHTML, /SALUD_SEGUNDO/);
  assert.ok(!view.body.innerHTML.includes('SALUD_PRIMERO'));
  view.close();
  assert.equal(view.body.innerHTML, '');
  const closing = view.open('tercero', 'Tercero');
  view.close();
  view.pending[4].resolve({ medico: { consent: true, medical_conditions: 'SALUD_TERCERO' } });
  view.pending[5].resolve([]);
  await closing;
  assert.equal(view.body.innerHTML, '');
});
