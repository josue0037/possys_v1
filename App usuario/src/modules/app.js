// ══════════════════════════════════════════════════════════════
//  POSSYS · App del usuario (inicio, progreso, perfil, documentación)
//  Fuente de datos: GET /api/sessions (estación y teléfono). Sin sesión
//  iniciada, o si falla el guardado, las sesiones se guardan en el
//  dispositivo y se sincronizan después.
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const { esc, icon, toast, $, showTab, initTabs, initials, scoreClass, fmtDuration, fmtDateTime, exerciseName } = UI;

  const LOCAL_KEY = 'possys_local_sessions';     // sesiones sin cuenta
  const PENDING_KEY = 'possys_pending_sessions'; // con cuenta, pendientes de subir
  const VOICE_KEY = 'possys_voice';
  const DAY = 864e5;

  const read = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
  const loggedIn = () => typeof Auth !== 'undefined' && Auth.isLoggedIn();
  const dayKey = d => { const x = new Date(d); return `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`; };

  const App = {
    sessions: [],
    loading: true,

    async init() {
      initTabs(name => this.onTab(name));
      document.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', () => showTab(el.dataset.go, n => this.onTab(n))));
      if (typeof TrainFlow !== 'undefined') TrainFlow.init();
      this.renderProfile();
      this.renderAll();
      await this.syncPending();
      await this.refreshData();
      document.dispatchEvent(new Event('app:ready'));
    },

    onTab(name) {
      if (name === 'camera') Monitor.enter(); else Monitor.stopCamera();
      if (name === 'history') this.renderHistory();
      if (name === 'profile') this.renderProfile();
      // La documentación es una subpantalla de Perfil: esa pestaña queda marcada
      if (name === 'docs') document.querySelector('[data-tab="profile"]').classList.add('active');
      const page = document.getElementById(name + '-page');
      if (page) page.scrollTop = 0;
    },

    // ── Datos ──
    async refreshData() {
      if (!loggedIn()) {
        this.sessions = read(LOCAL_KEY);
      } else {
        try {
          const rows = await Auth.apiFetch('/sessions');
          this.sessions = [...read(PENDING_KEY).map(s => ({ ...s, pending: true })), ...rows];
        } catch (e) {
          this.sessions = read(PENDING_KEY).map(s => ({ ...s, pending: true }));
          toast('No se pudo cargar tu historial: ' + e.message);
        }
      }
      this.sessions.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      this.loading = false;
      this.renderAll();
    },

    async saveSession(session) {
      const local = { ...session, id: 'local-' + Date.now(), created_at: new Date().toISOString(), source: 'mobile' };
      if (!loggedIn()) {
        write(LOCAL_KEY, [local, ...read(LOCAL_KEY)].slice(0, 100));
        toast(`Sesión guardada en este dispositivo · Score ${session.score}`);
      } else {
        try {
          await Auth.apiFetch('/sessions', { method: 'POST', body: JSON.stringify(session) });
          toast(`Sesión guardada · Score ${session.score}`);
        } catch (e) {
          write(PENDING_KEY, [local, ...read(PENDING_KEY)]);
          toast('Sin conexión con el servidor: la sesión se subirá después');
        }
      }
      await this.refreshData();
    },

    async syncPending() {
      if (!loggedIn()) return;
      const pending = read(PENDING_KEY);
      if (!pending.length) return;
      const left = [];
      for (const s of pending) {
        const { id, created_at, source, pending: _p, ...body } = s;
        try { await Auth.apiFetch('/sessions', { method: 'POST', body: JSON.stringify(body) }); }
        catch { left.push(s); }
      }
      write(PENDING_KEY, left);
      if (left.length < pending.length) toast(`${pending.length - left.length} sesión(es) sincronizadas`);
    },

    // ── Métricas derivadas ──
    stats() {
      const s = this.sessions;
      const recent = s.slice(0, 20);
      const avg = list => (list.length ? Math.round(list.reduce((a, x) => a + (x.score || 0), 0) / list.length) : null);
      const share = pred => (recent.length ? Math.round(100 * recent.filter(pred).length / recent.length) : null);
      return {
        total: s.length,
        avgScore: avg(s.slice(0, 30)),
        recentScore: avg(s.slice(0, 10)),
        alerts: s.reduce((a, x) => a + (x.knee_alerts || 0) + (x.back_alerts || 0), 0),
        kneeClean: share(x => !x.knee_alerts),
        backClean: share(x => !x.back_alerts),
        allClean: share(x => !x.knee_alerts && !x.back_alerts),
      };
    },

    week() {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today.getTime() - i * DAY);
        const list = this.sessions.filter(s => dayKey(s.created_at) === dayKey(d));
        days.push({
          date: d,
          label: d.toLocaleDateString('es-MX', { weekday: 'narrow' }).toUpperCase(),
          count: list.length,
          score: list.length ? Math.round(list.reduce((a, x) => a + (x.score || 0), 0) / list.length) : null,
          today: i === 0,
        });
      }
      return days;
    },

    streak() {
      const days = new Set(this.sessions.map(s => dayKey(s.created_at)));
      let best = 0, run = 0, prev = null;
      [...days].map(k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m, d).getTime(); })
        .sort((a, b) => a - b)
        .forEach(t => { run = prev !== null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = t; });
      return best;
    },

    // ── Render ──
    renderAll() {
      this.renderHome();
      this.renderHistory();
    },

    renderHome() {
      const u = loggedIn() ? Auth.user : null;
      $('#hello-name').textContent = u ? (u.full_name || u.username).split(' ')[0] : 'Atleta';
      $('#login-hint').hidden = !!u;
      const st = this.stats();
      $('#stat-sessions').textContent = this.loading ? '…' : st.total;
      $('#stat-score').textContent = this.loading ? '…' : (st.avgScore ?? '–');
      $('#stat-alerts').textContent = this.loading ? '…' : st.alerts;

      const week = this.week();
      const sessionsWeek = week.reduce((a, d) => a + d.count, 0);
      const scored = week.filter(d => d.score !== null);
      const weekAvg = scored.length ? Math.round(scored.reduce((a, d) => a + d.score * d.count, 0) / sessionsWeek) : null;
      $('#week-summary').textContent = sessionsWeek
        ? `${sessionsWeek} ${sessionsWeek === 1 ? 'sesión' : 'sesiones'} · score promedio ${weekAvg}`
        : 'Sin sesiones en los últimos 7 días';
      $('#weekly-chart').innerHTML = week.map(d => `
        <div class="week-day ${d.today ? 'today' : ''}" title="${esc(d.date.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'short' }))}${d.count ? ` · ${d.count} sesión(es) · score ${d.score}` : ' · sin sesiones'}">
          <span class="week-val">${d.score ?? ''}</span>
          <span class="week-bar ${d.score !== null ? scoreClass(d.score) : 'empty'}" style="height:${d.score !== null ? Math.max(8, d.score) : 6}%"></span>
          <span class="week-lbl">${d.label}</span>
        </div>`).join('');
    },

    renderHistory() {
      const st = this.stats();
      const score = st.recentScore;
      const arc = $('#score-arc');
      if (arc) {
        const circ = 2 * Math.PI * 58;
        arc.style.strokeDasharray = circ;
        arc.style.strokeDashoffset = circ - circ * (score || 0) / 100;
        arc.setAttribute('class', `score-arc ${score !== null ? scoreClass(score) : ''}`);
      }
      $('#overall-score').textContent = score ?? '--';
      const bar = (id, v) => { $(`#${id}`).style.width = `${v ?? 0}%`; $(`#${id}-pct`).textContent = v === null ? '–' : `${v}%`; };
      bar('prog-knee', st.kneeClean);
      bar('prog-back', st.backClean);
      bar('prog-clean', st.allClean);

      const list = $('#history-list');
      if (this.loading) list.innerHTML = '<div class="loading"><div class="spinner"></div>Cargando historial…</div>';
      else if (!this.sessions.length) list.innerHTML = `<div class="empty">${icon('activity')}Aún no hay sesiones.<br>Entrena en una estación o con la cámara del teléfono.</div>`;
      else list.innerHTML = this.sessions.slice(0, 30).map((s, i) => this.sessionItem(s, i)).join('');
      list.querySelectorAll('.session').forEach(el => el.addEventListener('click', () => el.classList.toggle('open')));

      this.renderAchievements();
    },

    sessionItem(s, i) {
      const station = s.source === 'station';
      const alerts = (s.knee_alerts || 0) + (s.back_alerts || 0);
      const details = Array.isArray(s.alert_details) ? s.alert_details : [];
      return `
        <button type="button" class="session" aria-expanded="false">
          <span class="session-icon">${icon(station ? 'monitor' : 'camera')}</span>
          <span class="grow">
            <span class="list-title">${esc(exerciseName(s.exercise))}</span>
            <span class="list-sub">${esc(fmtDateTime(s.created_at))} · ${station ? 'Estación' : 'Teléfono'} · ${fmtDuration(s.duration)}${s.pending ? ' · <b>pendiente de subir</b>' : ''}</span>
          </span>
          <span class="score ${scoreClass(s.score)}">${s.score ?? '–'}</span>
          <span class="session-detail">
            <span class="session-tags">
              ${alerts ? '' : `<span class="badge badge-brand">${icon('check', 'icon icon-sm')}Sin alertas</span>`}
              ${s.knee_alerts ? `<span class="badge badge-warn">Rodillas: ${s.knee_alerts}</span>` : ''}
              ${s.back_alerts ? `<span class="badge badge-danger">Tronco: ${s.back_alerts}</span>` : ''}
              ${s.frames_analyzed ? `<span class="badge">${s.frames_analyzed} cuadros</span>` : ''}
              ${s.trainer_mode === 'unsupervised' ? '<span class="badge">Sin entrenador</span>' : ''}
            </span>
            ${details.length ? `<span class="session-alerts">${details.slice(0, 8).map(a => `
              <span class="session-alert ${a.type === 'knee' ? 'knee' : 'back'}"><b>${a.time != null ? fmtDuration(a.time) : ''}</b> ${esc(a.detail || '')}</span>`).join('')}</span>` : ''}
          </span>
        </button>`;
    },

    renderAchievements() {
      const s = this.sessions;
      const items = [
        { icon: 'target', name: 'Primera sesión', desc: 'Completa tu primer análisis', done: s.length > 0 },
        { icon: 'zap', name: 'Racha de 7 días', desc: `Entrena 7 días seguidos (mejor racha: ${this.streak()})`, done: this.streak() >= 7 },
        { icon: 'star', name: 'Score sobresaliente', desc: 'Obtén 95 o más en una sesión', done: s.some(x => x.score >= 95) },
        { icon: 'award', name: 'Técnica limpia', desc: 'Termina una sesión sin alertas', done: s.some(x => x.frames_analyzed > 0 && !x.knee_alerts && !x.back_alerts) },
      ];
      $('#achievements').innerHTML = items.map(a => `
        <div class="achievement ${a.done ? 'done' : ''}">
          <span class="achievement-icon">${icon(a.icon)}</span>
          <span class="grow"><span class="list-title">${a.name}</span><span class="list-sub">${esc(a.desc)}</span></span>
          ${a.done ? icon('check-circle', 'icon achievement-check') : icon('lock', 'icon icon-sm muted')}
        </div>`).join('');
    },

    renderProfile() {
      const u = loggedIn() ? Auth.user : null;
      $('#profile-avatar').textContent = u ? initials(u) : '?';
      $('#profile-name').textContent = u ? (u.full_name || u.username) : 'Invitado';
      $('#profile-role').textContent = u ? ({ superadmin: 'Superadmin', admin: 'Admin de gimnasio', trainer: 'Entrenador', user: 'Usuario' }[u.role] || 'Usuario') : 'Sin sesión iniciada';
      $('#topbar-avatar').textContent = u ? initials(u) : '';
      $('#topbar-avatar').hidden = !u;
      $('#row-edit-profile').hidden = !u;
      const panel = { superadmin: 'Panel de superadmin', admin: 'Panel del gimnasio', trainer: 'Panel de entrenador' }[u && u.role];
      $('#row-panel').hidden = !panel;
      if (panel) $('#row-panel .row-label').textContent = panel;
      $('#row-auth .row-label').textContent = u ? 'Cerrar sesión' : 'Iniciar sesión';
      $('#row-auth use').setAttribute('href', `img/icons.svg#${u ? 'log-out' : 'log-in'}`);
      $('#row-auth').classList.toggle('danger', !!u);
      const voice = localStorage.getItem(VOICE_KEY) !== 'off';
      $('#voice-toggle').checked = voice;
    },

    // ── Acciones de perfil ──
    toggleVoice(on) {
      localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
      toast(on ? 'Alertas de voz activadas' : 'Alertas de voz desactivadas');
    },
    authAction() { loggedIn() ? Auth.logout() : (window.location.href = '/login.html'); },
    openPanel() { Auth.redirectByRole(Auth.user.role); },

    exportCSV() {
      if (!this.sessions.length) return toast('No hay sesiones para exportar');
      const cols = ['fecha', 'ejercicio', 'origen', 'duracion_s', 'score', 'alertas_rodilla', 'alertas_tronco', 'cuadros_analizados', 'modo_entrenador'];
      const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const rows = this.sessions.map(s => [new Date(s.created_at).toISOString(), exerciseName(s.exercise), s.source === 'station' ? 'estacion' : 'telefono', s.duration, s.score, s.knee_alerts, s.back_alerts, s.frames_analyzed, s.trainer_mode || ''].map(q).join(','));
      const blob = new Blob(['﻿' + [cols.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `possys-historial-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },

    showDocs() { showTab('docs', n => this.onTab(n)); },
  };

  window.App = App;

  // ── Arranque: splash con la animación del logo (de pie → sentadilla) ──
  const MIN_SPLASH_MS = 1600;
  const t0 = performance.now();
  window.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
      const splash = document.getElementById('splash');
      splash.classList.add('hide');
      document.getElementById('app').hidden = false;
      setTimeout(() => splash.remove(), 400);
      App.init();
    }, Math.max(0, MIN_SPLASH_MS - (performance.now() - t0)));
  });
})();
