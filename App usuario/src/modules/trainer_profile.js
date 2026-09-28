// Perfil de consulta del usuario asignado; no guarda datos de salud en el navegador.
(function (root) {
  'use strict';
  const { esc, icon } = root.UI;
  const value = (v, unit = '') => v == null || v === '' ? 'No registrado' : `${v}${unit}`;
  const row = (label, v, unit) => `<div><dt>${esc(label)}</dt><dd>${esc(value(v, unit))}</dd></div>`;
  const section = (title, rows) => `<h3 class="section-title">${title}</h3><dl class="user-profile-fields">${rows}</dl>`;

  function render(user) {
    const p = user.perfil || {}, m = user.medico || {}, b = user.biometrico || {}, x = user.experiencia || {};
    const sex = { F: 'Femenino', M: 'Masculino', X: 'Otro', prefiero_no_decir: 'Prefiero no decir' };
    const level = { principiante: 'Principiante', intermedio: 'Intermedio', avanzado: 'Avanzado' };
    const health = m.consent === true
      ? `<p class="card-sub">Información proporcionada por el usuario para adaptar su entrenamiento. No equivale a una valoración médica.</p>
        ${section('Salud y precauciones', row('Condiciones médicas', m.medical_conditions) + row('Enfermedades crónicas', b.chronic_conditions) + row('Lesiones', b.injuries))}
        ${section('Datos biométricos', row('FC en reposo', b.resting_hr, ' lpm') + row('Presión arterial', b.blood_pressure))}
        ${section('Contacto médico', row('Médico', m.doctor_name) + row('Teléfono del médico', m.doctor_phone))}`
      : `<div class="notice">${icon('shield')}<span>Este usuario no tiene consentimiento de salud registrado. Sus datos médicos y biométricos no están disponibles.</span></div>`;
    return `<section aria-label="Perfil del usuario">
      ${section('Perfil', row('Nombre', user.full_name || user.username) + row('Teléfono', user.phone) + row('Nacimiento', user.birth_date) + row('Sexo', sex[p.sex]) + row('Peso', p.weight_kg, ' kg') + row('Estatura', p.height_cm, ' cm') + row('Objetivo', p.goal))}
      ${health}
      ${section('Experiencia de entrenamiento', row('Nivel', level[x.experience_level]) + row('Años entrenando', x.training_years) + row('Deportes previos', x.previous_sports))}
      <p class="card-sub">Información confidencial. Consúltala únicamente para atender al usuario y no la compartas fuera de esa finalidad.</p>
    </section>`;
  }

  root.TrainerProfile = { render };
})(window);
