// ══════════════════════════════════════════════════════════════
//  POSSYS · Utilidades de interfaz compartidas (todas las pantallas)
// ══════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  const ICONS = 'img/icons.svg';

  /** Escapa texto para insertarlo en HTML. */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** SVG del sprite de iconos. */
  const icon = (name, cls = 'icon') => `<svg class="${cls}" aria-hidden="true"><use href="${ICONS}#${name}"/></svg>`;

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

  function toast(msg, ms = 2600) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // ── Modales ──
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.classList.add('open');
    m._lastFocus = document.activeElement;
    const first = m.querySelector('input, select, textarea, button:not(.modal-close)');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
  }
  function closeModal(id) {
    const m = typeof id === 'string' ? document.getElementById(id) : id;
    if (!m) return;
    m.classList.remove('open');
    m.dispatchEvent(new CustomEvent('modal:close'));
    if (m._lastFocus && m._lastFocus.focus) m._lastFocus.focus({ preventScroll: true });
  }
  // Cerrar con clic en el fondo, botón .modal-close o tecla Escape
  document.addEventListener('click', e => {
    if (e.target.classList && e.target.classList.contains('modal-backdrop')) closeModal(e.target);
    const btn = e.target.closest && e.target.closest('.modal-close');
    if (btn) closeModal(btn.closest('.modal-backdrop'));
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const open = $$('.modal-backdrop.open').pop();
    if (open) closeModal(open);
  });

  // ── Pestañas (data-tab="nombre" → #nombre-page) ──
  function initTabs(onChange) {
    $$('[data-tab]').forEach(tab => tab.addEventListener('click', () => showTab(tab.dataset.tab, onChange)));
  }
  function showTab(name, onChange) {
    $$('.page').forEach(p => p.classList.toggle('active', p.id === name + '-page'));
    $$('[data-tab]').forEach(t => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    if (onChange) onChange(name);
  }

  // ── Formato ──
  const initials = u => (u?.avatar_initials || (u?.full_name || u?.username || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2)).toUpperCase();
  const scoreClass = s => (s >= 80 ? 'good' : s >= 60 ? 'mid' : 'bad');
  const fmtDuration = sec => { sec = Math.round(sec || 0); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  const fmtDate = d => new Date(d).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
  const fmtDateTime = d => new Date(d).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fmtAgo = d => {
    const s = Math.max(0, (Date.now() - new Date(d)) / 1000);
    if (s < 60) return 'hace un momento';
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return fmtDate(d);
  };

  // Catálogo de ejercicios (mismo orden en toda la app)
  const EXERCISES = [
    { key: 'squat', name: 'Sentadilla', sub: 'Back squat', icon: 'ex-squat' },
    { key: 'front_squat', name: 'Sentadilla frontal', sub: 'Front squat', icon: 'ex-front-squat' },
    { key: 'deadlift', name: 'Peso muerto', sub: 'Convencional', icon: 'ex-deadlift' },
    { key: 'deadlift_rom', name: 'Peso muerto rumano', sub: 'RDL', icon: 'ex-rdl' },
    { key: 'lunge', name: 'Zancada', sub: 'Lunge', icon: 'ex-lunge' },
    { key: 'press_banca', name: 'Press banca', sub: 'Solo registro, sin alertas', icon: 'ex-bench' },
  ];
  const exerciseName = key => (EXERCISES.find(e => e.key === key) || { press: { name: 'Sentadilla frontal' } }[key] || { name: key || '—' }).name;

  root.UI = { esc, icon, $, $$, toast, openModal, closeModal, initTabs, showTab, initials, scoreClass, fmtDuration, fmtDate, fmtDateTime, fmtAgo, EXERCISES, exerciseName };
})(window);
