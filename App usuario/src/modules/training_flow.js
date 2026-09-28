// ══════════════════════════════════════════════════════════════
//  POSSYS · Comenzar entrenamiento en una estación
//  Paso 1  Estación: escanear el QR dentro de la app, escribir el código de
//          6 dígitos, o abrir el enlace del QR con la cámara del teléfono
//          (index.html?station=XXXXXX).
//  Paso 2  Ejercicio que se va a realizar.
//  Paso 3  Entrenador (asignado / en turno) o entrenar sin supervisión.
//  Después: turno ligado a la estación; la estación pulsa Comenzar.
//  Contrato de API: Expo/docs/API_v2.md
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const { esc, icon, toast, openModal, closeModal, EXERCISES, exerciseName } = UI;

  const MODE_LABELS = { assigned: 'Tu entrenador asignado', on_duty: 'Entrenador en turno', unsupervised: 'Sin entrenador' };
  const TICKET_KEY = 'possys_ticket';
  const PENDING_STATION_KEY = 'possys_pending_station';
  const LAST_EXERCISE_KEY = 'possys_last_exercise';
  const HTTPS_PORT = 3443;

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch { /* sin almacenamiento */ } },
    sget(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    sset(k, v) { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch { /* sin almacenamiento */ } },
  };

  const TrainFlow = {
    exercise: null,
    station: null,          // { code, name }
    pendingRequest: null,   // { id, trainer_id, trainer_name }
    pollTimer: null,
    ws: null,

    get ticket() { return store.get(TICKET_KEY); },
    set ticket(t) { store.set(TICKET_KEY, t); },

    init() {
      const t = this.ticket;
      if (t && t.expires_at && t.status === 'waiting' && new Date(t.expires_at) < new Date()) this.ticket = null;
      this.renderHomeBadge();
      document.getElementById('train-modal').addEventListener('modal:close', () => { this.stopPolling(); QRScanner.stop(); });

      // ¿Se abrió desde el QR de la estación? (index.html?station=123456)
      const params = new URLSearchParams(location.search);
      const fromUrl = params.get('station');
      if (fromUrl) {
        store.sset(PENDING_STATION_KEY, fromUrl.trim());
        params.delete('station');
        const qs = params.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
      }
      const loggedIn = typeof Auth !== 'undefined' && Auth.isLoggedIn();
      const pending = store.sget(PENDING_STATION_KEY);
      if (pending && !loggedIn) { window.location.href = '/login.html'; return; }
      if (loggedIn && Auth.user.role === 'user') {
        this.ws = Auth.connectWS(msg => this.onWS(msg));
        if (pending) {
          store.sset(PENDING_STATION_KEY, null);
          document.addEventListener('app:ready', () => this.start(pending), { once: true });
        }
      }
    },

    // ── Estructura del modal ──
    open() { openModal('train-modal'); },
    close() { closeModal('train-modal'); },
    render(step, html) {
      const steps = step ? `<div class="steps" aria-label="Paso ${step} de 3">${[1, 2, 3].map(i => `<span class="${i <= step ? 'on' : ''}"></span>`).join('')}</div>` : '';
      document.getElementById('train-body').innerHTML = steps + html;
    },
    error(msg) {
      const el = document.getElementById('train-error');
      if (!el) return;
      el.hidden = !msg;
      el.querySelector('span').textContent = msg || '';
    },
    errorSlot(msg = '') {
      return `<div id="train-error" class="notice notice-error" role="alert" ${msg ? '' : 'hidden'}>${icon('alert')}<span>${esc(msg)}</span></div>`;
    },
    stationLine() {
      return this.station ? `<p class="tf-context">${icon('monitor', 'icon icon-sm')}${esc(this.station.name)} · código ${esc(this.station.code)}</p>` : '';
    },

    // ── Entrada ──
    start(stationCode) {
      if (typeof Auth === 'undefined' || !Auth.isLoggedIn()) {
        if (stationCode) store.sset(PENDING_STATION_KEY, stationCode);
        window.location.href = '/login.html';
        return;
      }
      if (Auth.user.role !== 'user') { toast('Este flujo es para usuarios'); return; }
      this.open();
      if (this.ticket) return this.showTicket(this.ticket);
      if (this.pendingRequest) return this.showPending();
      if (stationCode) return this.checkStation(stationCode);
      this.showScan();
    },

    // ── Paso 1: estación ──
    showScan(msg) {
      this.station = null;
      const cam = QRScanner.cameraAvailable();
      const secureUrl = `https://${location.hostname}:${HTTPS_PORT}${location.pathname}`;
      const canUpgrade = !cam.ok && cam.reason === 'insecure' && location.protocol === 'http:';
      this.render(1, `
        <h3 class="tf-title">Conecta con la estación</h3>
        <p class="muted small">Escanea el QR que muestra la pantalla de la estación o escribe su código.</p>
        ${cam.ok ? `
          <div class="scanner" id="tf-scanner">
            <video id="tf-video" playsinline muted></video>
            <div class="scanner-frame" aria-hidden="true"></div>
            <div class="scanner-hint" id="tf-scan-hint">${icon('scan', 'icon icon-sm')}Apunta al código QR</div>
          </div>` : `
          <div class="notice notice-info">${icon('info')}<div>
            ${cam.reason === 'insecure'
              ? 'El navegador solo permite usar la cámara en una conexión segura (https).'
              : 'Este navegador no permite usar la cámara.'}
            ${canUpgrade ? `<a class="btn btn-secondary btn-sm mt-8" href="${esc(secureUrl)}">${icon('lock', 'icon icon-sm')}Abrir versión segura</a>
              <div class="form-hint">La primera vez el navegador te pedirá confirmar el certificado local de POSSYS.</div>` : ''}
          </div></div>`}
        <div class="divider"><span>o escribe el código</span></div>
        <form class="tf-code-form" id="tf-code-form" novalidate>
          <input id="tf-station-code" class="form-input code-input" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" aria-label="Código de 6 dígitos de la estación">
          <button class="btn btn-primary" type="submit">Continuar</button>
        </form>
        ${this.errorSlot(msg)}
        <p class="form-hint center">También puedes escanear el QR con la cámara normal del teléfono.</p>`);
      document.getElementById('tf-code-form').addEventListener('submit', e => {
        e.preventDefault();
        this.checkStation(document.getElementById('tf-station-code').value);
      });
      if (cam.ok) this.startScanner();
    },

    async startScanner() {
      const video = document.getElementById('tf-video');
      const hint = document.getElementById('tf-scan-hint');
      try {
        await QRScanner.start(video, text => {
          const code = QRScanner.parseStationCode(text);
          if (!code) { hint.textContent = 'Ese QR no es de una estación POSSYS'; return this.startScanner(); }
          if (navigator.vibrate) navigator.vibrate(60);
          QRScanner.stop();
          this.checkStation(code);
        });
      } catch (e) {
        const box = document.getElementById('tf-scanner');
        if (!box) return;
        const txt = { denied: 'Permiso de cámara denegado. Actívalo en la configuración del navegador o escribe el código.', notfound: 'No se encontró una cámara.' }[e.reason] || 'No se pudo abrir la cámara. Escribe el código.';
        box.outerHTML = `<div class="notice notice-warn">${icon('alert')}<span>${esc(txt)}</span></div>`;
      }
    },

    async checkStation(raw) {
      const code = String(raw || '').replace(/\D/g, '');
      if (!/^\d{6}$/.test(code)) return this.showScan('El código de la estación tiene 6 dígitos.');
      QRScanner.stop();
      this.render(1, `<div class="loading"><div class="spinner"></div>Conectando con la estación…</div>`);
      try {
        const r = await Auth.apiFetch(`/station/pairing/${encodeURIComponent(code)}`);
        if (!r || !r.valid) return this.showScan('Código inválido o vencido. Escanea el QR que aparece ahora en la estación.');
        this.station = { code, name: r.station_name || 'Estación' };
        this.chooseExercise();
      } catch (e) {
        if (e.status === 409) return this.showScan('Esa estación está ocupada. Espera a que muestre un QR nuevo.');
        this.showScan(e.message);
      }
    },

    // ── Paso 2: ejercicio ──
    chooseExercise() {
      if (!this.station) return this.showScan();
      const last = this.exercise || store.get(LAST_EXERCISE_KEY) || 'squat';
      this.render(2, `
        ${this.stationLine()}
        <h3 class="tf-title">¿Qué ejercicio vas a realizar?</h3>
        <div class="exercise-grid" role="radiogroup" aria-label="Ejercicio">
          ${EXERCISES.map(e => `
            <button type="button" class="exercise-card ${e.key === last ? 'selected' : ''}" role="radio" aria-checked="${e.key === last}" data-key="${e.key}">
              ${icon(e.icon, 'exercise-icon')}
              <span class="exercise-name">${esc(e.name)}</span>
              <span class="exercise-sub">${esc(e.sub)}</span>
            </button>`).join('')}
        </div>
        <div class="btn-row mt-16">
          <button class="btn btn-ghost" type="button" id="tf-back">${icon('arrow-left')}Estación</button>
          <button class="btn btn-primary" type="button" id="tf-next">Continuar${icon('arrow-right')}</button>
        </div>`);
      let selected = last;
      document.querySelectorAll('#train-body .exercise-card').forEach(card => card.addEventListener('click', () => {
        selected = card.dataset.key;
        document.querySelectorAll('#train-body .exercise-card').forEach(c => {
          const on = c === card;
          c.classList.toggle('selected', on);
          c.setAttribute('aria-checked', on);
        });
      }));
      document.getElementById('tf-back').onclick = () => this.showScan();
      document.getElementById('tf-next').onclick = () => {
        this.exercise = selected;
        store.set(LAST_EXERCISE_KEY, selected);
        this.chooseTrainer();
      };
    },

    exerciseLine() {
      return `<p class="tf-context">${icon('dumbbell', 'icon icon-sm')}${esc(exerciseName(this.exercise))}
        <button type="button" class="link-btn" onclick="TrainFlow.chooseExercise()">Cambiar</button></p>`;
    },

    // ── Paso 3: supervisión ──
    async chooseTrainer() {
      if (!this.station) return this.showScan();
      if (!this.exercise) return this.chooseExercise();
      this.render(3, `${this.stationLine()}${this.exerciseLine()}<div class="loading"><div class="spinner"></div>Buscando entrenadores activos…</div>`);
      let active = [];
      try { active = await Auth.apiFetch('/trainer/active'); }
      catch (e) {
        return this.render(3, `${this.stationLine()}${this.exerciseLine()}${this.errorSlot(e.message)}
          <button class="btn btn-secondary btn-block" onclick="TrainFlow.chooseTrainer()">${icon('refresh')}Reintentar</button>`);
      }
      this.render(3, `
        ${this.stationLine()}${this.exerciseLine()}
        <h3 class="tf-title">¿Quién te supervisa?</h3>
        ${active.length ? `
          <div class="tf-list">
            ${active.map(t => `
              <button type="button" class="tf-option" data-id="${esc(t.id)}" data-name="${esc(t.full_name)}">
                <span class="avatar">${esc(t.avatar_initials || UI.initials(t))}</span>
                <span class="grow"><span class="list-title">${esc(t.full_name)}</span><span class="list-sub tf-online">Disponible</span></span>
                ${icon('chevron-right')}
              </button>`).join('')}
          </div>` : `<div class="empty">${icon('users')}No hay entrenadores activos en este momento.</div>`}
        ${this.errorSlot()}
        <div class="card tf-solo">
          <div class="card-title">Entrenar sin entrenador</div>
          <p class="card-sub">Las alertas se registran y tu score se guarda, pero nadie las recibe en tiempo real.</p>
          <label class="check"><input type="checkbox" id="tf-consent"> Entiendo y acepto entrenar sin supervisión</label>
          <button class="btn btn-secondary btn-block" type="button" onclick="TrainFlow.goUnsupervised()">Continuar sin entrenador</button>
        </div>
        <button class="btn btn-ghost btn-block" type="button" onclick="TrainFlow.chooseTrainer()">${icon('refresh')}Actualizar lista</button>`);
      document.querySelectorAll('#train-body .tf-option').forEach(b =>
        b.addEventListener('click', () => this.pickTrainer(b.dataset.id, b.dataset.name)));
    },

    handleStationError(e) {
      if (e.status === 409 && e.data && (e.data.mode === 'station_busy' || e.data.reason === 'station_busy')) {
        this.showScan('La estación ya fue ocupada por otra persona. Escanea el QR nuevo o usa otra estación.');
        return true;
      }
      if (e.status === 400 && /estaci[oó]n|station/i.test(e.message)) {
        this.showScan('El código de la estación ya no es válido. Escanea el QR nuevo.');
        return true;
      }
      return false;
    },

    async pickTrainer(trainerId, trainerName) {
      this.error('');
      try {
        const t = await Auth.apiFetch('/station/tickets', {
          method: 'POST', body: JSON.stringify({ exercise: this.exercise, trainer_id: trainerId, station_code: this.station.code }),
        });
        this.saveTicket(t, trainerName);
      } catch (e) {
        if (e.status === 409 && e.data && e.data.mode === 'trainer_unavailable') return this.showUnavailable(trainerId, trainerName, e.data);
        if (this.handleStationError(e)) return;
        this.error(e.message);
      }
    },

    async goUnsupervised() {
      const c = document.getElementById('tf-consent');
      if (!c || !c.checked) return this.error('Marca la casilla para confirmar que entrenarás sin entrenador.');
      try {
        const t = await Auth.apiFetch('/station/tickets', {
          method: 'POST', body: JSON.stringify({ exercise: this.exercise, accept_unsupervised: true, station_code: this.station.code }),
        });
        this.saveTicket(t, null);
      } catch (e) { if (!this.handleStationError(e)) this.error(e.message); }
    },

    // ── Entrenador no disponible / requiere solicitud ──
    showUnavailable(trainerId, trainerName, data) {
      const list = data.active_trainers || [];
      const why = data.reason === 'request_required'
        ? `<b>${esc(trainerName)}</b> no es tu entrenador asignado: envíale una solicitud y espera a que la acepte.`
        : `<b>${esc(trainerName)}</b> ya no está activo.`;
      this.render(3, `
        ${this.stationLine()}${this.exerciseLine()}
        <div class="notice notice-warn">${icon('alert')}<span>${why}</span></div>
        ${this.errorSlot()}
        ${list.length ? `<div class="section-title">Entrenadores activos</div>
          <div class="tf-list">
            ${list.map(t => `
              <div class="tf-option tf-static">
                <span class="avatar">${esc(t.avatar_initials || UI.initials(t))}</span>
                <span class="grow list-title">${esc(t.full_name)}</span>
                <button class="btn btn-primary btn-sm" data-id="${esc(t.id)}" data-name="${esc(t.full_name)}" onclick="TrainFlow.sendRequest(this.dataset.id, this.dataset.name)">Solicitar</button>
              </div>`).join('')}
          </div>` : `<div class="empty">No hay otros entrenadores activos.</div>`}
        <button class="btn btn-ghost btn-block mt-16" type="button" onclick="TrainFlow.chooseTrainer()">${icon('arrow-left')}Volver</button>`);
    },

    async sendRequest(trainerId, trainerName) {
      this.error('');
      try {
        const r = await Auth.apiFetch('/trainer-requests', {
          method: 'POST', body: JSON.stringify({ trainer_id: trainerId, exercise: this.exercise, station_code: this.station.code }),
        });
        this.pendingRequest = { id: r.id, trainer_id: trainerId, trainer_name: trainerName };
        this.showPending();
      } catch (e) {
        if (this.handleStationError(e)) return;
        this.error(e.status === 409 ? 'Ya tienes una solicitud pendiente con este entrenador para este ejercicio.' : e.message);
      }
    },

    showPending() {
      const r = this.pendingRequest;
      this.render(null, `
        ${this.stationLine()}
        <div class="tf-state">
          <div class="spinner"></div>
          <h3 class="tf-title">Solicitud enviada a ${esc(r.trainer_name)}</h3>
          <p class="muted small">La estación queda apartada para ti hasta 5 minutos mientras responde.</p>
        </div>
        ${this.errorSlot()}
        <button class="btn btn-secondary btn-block" onclick="TrainFlow.cancelRequest()">Cancelar solicitud</button>`);
    },

    async cancelRequest() {
      const r = this.pendingRequest;
      if (!r) return this.chooseTrainer();
      try { await Auth.apiFetch(`/trainer-requests/${encodeURIComponent(r.id)}`, { method: 'DELETE' }); }
      catch (e) { if (e.status !== 404 && e.status !== 409) return this.error(e.message); }
      this.pendingRequest = null;
      // Al cancelar, la estación genera un QR nuevo
      this.showScan('Solicitud cancelada. Para continuar, escanea el QR nuevo de la estación.');
    },

    // ── Turno ligado a la estación ──
    saveTicket(t, trainerName) {
      this.ticket = {
        ...t, trainer_name: trainerName, exercise: this.exercise, status: 'waiting',
        station_name: t.station_name || (this.station && this.station.name) || 'la estación',
      };
      this.pendingRequest = null;
      this.renderHomeBadge();
      this.showTicket(this.ticket);
    },

    showTicket(t) {
      this.render(null, `
        <div class="tf-state">
          <div class="tf-state-icon">${icon('check-circle', 'icon icon-lg')}</div>
          <h3 class="tf-title">Ve a ${esc(t.station_name || 'la estación')}</h3>
          <p class="muted small">${esc(exerciseName(t.exercise))} · ${esc(MODE_LABELS[t.mode] || '')}${t.trainer_name ? ' · ' + esc(t.trainer_name) : ''}</p>
          <p class="small">La estación ya muestra tu nombre. Pulsa <b>Comenzar</b> en su pantalla.</p>
          <div id="tf-ticket-status" class="tf-status">${this.statusText(t.status)}</div>
          <div class="muted small mono">Turno ${esc(t.ticket_code)}</div>
        </div>
        ${this.errorSlot()}
        <button class="btn btn-secondary btn-block" onclick="TrainFlow.cancelTicket()">Cancelar mi turno</button>`);
      this.startPolling();
    },

    statusText(s) {
      return ({
        waiting: 'Esperando que la estación comience…',
        claimed: 'Entrenando en la estación',
        done: 'Sesión terminada y guardada',
        expired: 'Turno vencido',
        cancelled: 'Turno cancelado',
      })[s] || '';
    },

    setStatus(s, extra) {
      const t = this.ticket;
      if (!t) return;
      t.status = s;
      this.ticket = t;
      const el = document.getElementById('tf-ticket-status');
      if (el) { el.textContent = this.statusText(s) + (extra || ''); el.dataset.state = s; }
      this.renderHomeBadge();
      if (['done', 'expired', 'cancelled'].includes(s)) {
        this.stopPolling();
        if (s === 'done' && typeof App !== 'undefined') App.refreshData();
        setTimeout(() => { if (this.ticket && this.ticket.status === s) { this.ticket = null; this.renderHomeBadge(); } }, 4000);
      }
    },

    startPolling() {
      this.stopPolling();
      const tick = async () => {
        const t = this.ticket;
        if (!t) return this.stopPolling();
        try {
          const r = await Auth.apiFetch(`/station/tickets/${encodeURIComponent(t.ticket_code)}`);
          if (r && r.status && r.status !== t.status) this.setStatus(r.status);
        } catch (e) {
          if (e.status === 410) this.setStatus('expired');
          else if (e.status === 404 || e.status === 403) { this.ticket = null; this.renderHomeBadge(); this.stopPolling(); }
        }
      };
      tick();
      this.pollTimer = setInterval(tick, 4000);
    },
    stopPolling() { clearInterval(this.pollTimer); this.pollTimer = null; },

    async cancelTicket() {
      const t = this.ticket;
      if (t && t.status === 'claimed') return this.error('La estación ya empezó tu sesión; termínala desde la estación.');
      if (t) {
        try { await Auth.apiFetch(`/station/tickets/${encodeURIComponent(t.ticket_code)}`, { method: 'DELETE' }); }
        catch (e) { if (![404, 409, 410].includes(e.status)) return this.error(e.message); }
      }
      this.ticket = null;
      this.renderHomeBadge();
      this.close();
      toast('Turno cancelado');
    },

    // ── WebSocket del usuario ──
    onWS(msg) {
      if (msg.type === 'request_accepted') {
        const r = this.pendingRequest;
        toast('Tu solicitud fue aceptada');
        this.saveTicket({ ticket_code: msg.ticket_code, mode: msg.mode, expires_at: msg.expires_at, station_name: msg.station_name }, r ? r.trainer_name : null);
        this.open();
      } else if (msg.type === 'request_updated') {
        if (this.pendingRequest && this.pendingRequest.id === msg.request_id) {
          const txt = { rejected: 'rechazó tu solicitud', expired: 'no respondió a tiempo', cancelled: 'canceló la solicitud' }[msg.status] || msg.status;
          const name = this.pendingRequest.trainer_name;
          this.pendingRequest = null;
          toast(`${name} ${txt}`);
          if (document.getElementById('train-modal').classList.contains('open')) {
            this.showScan(`${name} ${txt}. La estación mostrará un QR nuevo: escanéalo para elegir otro entrenador o entrenar sin supervisión.`);
          }
        }
      } else if (msg.type === 'ticket_updated') {
        if (this.ticket && this.ticket.ticket_code === msg.ticket_code) this.setStatus(msg.status);
      } else if (msg.type === 'session_saved') {
        if (this.ticket && this.ticket.ticket_code === msg.ticket_code) {
          this.setStatus('done', ` · Score ${msg.score}`);
          toast(`Sesión guardada · Score ${msg.score}`);
        }
      }
    },

    renderHomeBadge() {
      const el = document.getElementById('train-ticket-badge');
      if (!el) return;
      const t = this.ticket;
      el.hidden = !t;
      if (t) el.querySelector('.ticket-text').textContent = `Turno en ${t.station_name || 'la estación'} · ${this.statusText(t.status)}`;
    },
  };

  window.TrainFlow = TrainFlow;
})();
