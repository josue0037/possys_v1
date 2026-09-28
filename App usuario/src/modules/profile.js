// ══════════════════════════════════════════════════════════════
//  POSSYS · Editar perfil (PUT /auth/me)
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const { esc, icon, toast, openModal, closeModal } = UI;

  const field = (id, label, value, type = 'text', extra = '') =>
    `<div class="form-group"><label class="form-label" for="${id}">${label}</label><input class="form-input" id="${id}" type="${type}" value="${esc(value ?? '')}" ${extra}></div>`;
  const area = (id, label, value) =>
    `<div class="form-group"><label class="form-label" for="${id}">${label}</label><textarea class="form-textarea" id="${id}" maxlength="2000">${esc(value ?? '')}</textarea></div>`;
  const select = (id, label, value, opts) =>
    `<div class="form-group"><label class="form-label" for="${id}">${label}</label><select class="form-select" id="${id}">${opts.map(([k, t]) => `<option value="${k}" ${k === (value ?? '') ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
  const section = (title, optional) => `<div class="section-title">${title}${optional ? ' <span class="muted">(opcional)</span>' : ''}</div>`;

  const ProfileEdit = {
    async open() {
      if (typeof Auth === 'undefined' || !Auth.isLoggedIn()) { window.location.href = '/login.html'; return; }
      const box = document.getElementById('profile-form-body');
      box.innerHTML = '<div class="loading"><div class="spinner"></div>Cargando…</div>';
      openModal('profile-modal');
      let u;
      try { u = await Auth.me(); } catch (e) { box.innerHTML = `<div class="notice notice-error">${icon('alert')}<span>${esc(e.message)}</span></div>`; return; }
      const p = u.perfil || {}, m = u.medico || {}, b = u.biometrico || {}, x = u.experiencia || {};
      box.innerHTML = `
        <form id="pf-form" novalidate>
          ${section('Cuenta')}
          ${field('pf-name', 'Nombre completo', u.full_name, 'text', 'maxlength="120" autocomplete="name"')}
          <div class="form-row">${field('pf-phone', 'Teléfono', u.phone, 'tel', 'maxlength="30"')}${field('pf-birth', 'Nacimiento', u.birth_date, 'date')}</div>
          ${section('Perfil')}
          ${select('pf-sex', 'Sexo', p.sex, [['', 'Selecciona…'], ['F', 'Femenino'], ['M', 'Masculino'], ['X', 'Otro'], ['prefiero_no_decir', 'Prefiero no decir']])}
          <div class="form-row">${field('pf-weight', 'Peso (kg)', p.weight_kg, 'number', 'min="20" max="400" step="0.1" inputmode="decimal"')}${field('pf-height', 'Estatura (cm)', p.height_cm, 'number', 'min="80" max="260" step="0.1" inputmode="decimal"')}</div>
          ${field('pf-goal', 'Objetivo', p.goal, 'text', 'maxlength="200"')}
          ${section('Médico', true)}
          ${area('pf-med', 'Condiciones médicas', m.medical_conditions)}
          <div class="form-row">${field('pf-doc', 'Médico', m.doctor_name, 'text', 'maxlength="120"')}${field('pf-docphone', 'Tel. médico', m.doctor_phone, 'tel', 'maxlength="30"')}</div>
          ${section('Biométricos', true)}
          <div class="form-row">${field('pf-hr', 'FC en reposo', b.resting_hr, 'number', 'min="30" max="220" inputmode="numeric"')}${field('pf-bp', 'Presión arterial', b.blood_pressure, 'text', 'maxlength="20" placeholder="120/80"')}</div>
          ${area('pf-chronic', 'Enfermedades crónicas', b.chronic_conditions)}
          ${area('pf-inj', 'Lesiones', b.injuries)}
          ${section('Experiencia', true)}
          <div class="form-row">${select('pf-level', 'Nivel', x.experience_level, [['', '—'], ['principiante', 'Principiante'], ['intermedio', 'Intermedio'], ['avanzado', 'Avanzado']])}${field('pf-years', 'Años entrenando', x.training_years, 'number', 'min="0" max="80" step="0.5" inputmode="decimal"')}</div>
          ${field('pf-sports', 'Deportes previos', x.previous_sports, 'text', 'maxlength="500"')}
          <p class="card-sub">Los datos de salud que compartas podrán ser consultados por tu entrenador asignado para adaptar tu entrenamiento. <a href="legal.html" target="_blank" rel="noopener noreferrer">Consulta las políticas y privacidad</a>.</p>
          <label class="check"><input type="checkbox" id="pf-consent" ${m.consent ? 'checked' : ''}> Consiento el tratamiento de mis datos de salud (LFPDPPP). Obligatorio si guardas datos médicos o biométricos.</label>
          <div id="pf-error" class="notice notice-error" role="alert" hidden>${icon('alert')}<span></span></div>
          <button class="btn btn-primary btn-block" id="pf-save" type="submit">Guardar cambios</button>
        </form>`;
      document.getElementById('pf-form').addEventListener('submit', e => { e.preventDefault(); this.save(); });
    },

    async save() {
      const v = id => document.getElementById(id).value.trim();
      const nul = s => (s === '' ? null : s);
      const num = s => (s === '' ? null : Number(s));
      const err = msg => { const e = document.getElementById('pf-error'); e.hidden = !msg; e.querySelector('span').textContent = msg || ''; if (msg) e.scrollIntoView({ block: 'nearest' }); };
      err('');
      const w = num(v('pf-weight')), h = num(v('pf-height'));
      if (!v('pf-name')) return err('El nombre es obligatorio.');
      if (!v('pf-sex') || w === null || h === null || !v('pf-goal')) return err('El perfil (sexo, peso, estatura y objetivo) es obligatorio.');
      if (w < 20 || w > 400) return err('Peso entre 20 y 400 kg.');
      if (h < 80 || h > 260) return err('Estatura entre 80 y 260 cm.');
      const medico = { medical_conditions: nul(v('pf-med')), doctor_name: nul(v('pf-doc')), doctor_phone: nul(v('pf-docphone')) };
      const biometrico = { resting_hr: num(v('pf-hr')), blood_pressure: nul(v('pf-bp')), chronic_conditions: nul(v('pf-chronic')), injuries: nul(v('pf-inj')) };
      const consent = document.getElementById('pf-consent').checked;
      const hasHealth = [...Object.values(medico), ...Object.values(biometrico)].some(x => x !== null);
      if (hasHealth && !consent) return err('Para guardar datos médicos o biométricos marca la casilla de consentimiento.');
      const body = {
        full_name: v('pf-name'), phone: nul(v('pf-phone')), birth_date: nul(v('pf-birth')),
        perfil: { sex: v('pf-sex'), weight_kg: w, height_cm: h, goal: v('pf-goal') },
        medico: { ...medico, consent },
        biometrico,
        experiencia: { experience_level: nul(v('pf-level')), training_years: num(v('pf-years')), previous_sports: nul(v('pf-sports')) },
      };
      // El backend no acepta null en campos numéricos/teléfono/fecha: si están vacíos se omiten.
      const NO_NULL = ['phone', 'birth_date', 'resting_hr', 'training_years', 'experience_level', 'sex'];
      const prune = o => { for (const k of Object.keys(o)) { if (o[k] && typeof o[k] === 'object') prune(o[k]); else if (o[k] === null && NO_NULL.includes(k)) delete o[k]; } return o; };
      prune(body);
      const btn = document.getElementById('pf-save');
      btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        Auth.user = await Auth.apiFetch('/auth/me', { method: 'PUT', body: JSON.stringify(body) });
        if (typeof App !== 'undefined') App.renderProfile();
        closeModal('profile-modal');
        toast('Perfil actualizado');
      } catch (e) {
        err(e.message);
      } finally { btn.disabled = false; btn.textContent = 'Guardar cambios'; }
    },
  };

  window.ProfileEdit = ProfileEdit;
})();
