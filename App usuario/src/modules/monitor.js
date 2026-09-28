// ══════════════════════════════════════════════════════════════
//  POSSYS · Análisis en tiempo real con la cámara del teléfono
//  MediaPipe Pose (BlazePose) → biomech.js (motor v3, mismo que la estación)
//  → alertas visuales y de voz → sesión guardada en el perfil.
// ══════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const { esc, icon, toast, openModal, closeModal, EXERCISES, exerciseName } = UI;

  const COUNTDOWN_SECONDS = 15;
  const STOP_ALERT_LIMIT = 3;           // alertas seguidas → protocolo de alto
  const GOOD_POSTURE_RESET_MS = 5000;   // buena postura sostenida reinicia la racha
  const TUTORIAL_KEY = 'possys_skip_tutorial';
  const EXERCISE_KEY = 'possys_camera_exercise';
  const VOICE_KEY = 'possys_voice';

  const POSE_CONNECTIONS = [
    [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24],
    [23, 24], [23, 25], [24, 26], [25, 27], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32],
  ];
  const VIEW_HINT = {
    frontal: 'Vista frontal · evaluando rodillas',
    lateral: 'Vista lateral · evaluando tronco',
    diagonal: 'Vista diagonal · evaluando tronco',
    unknown: 'Colócate de cuerpo completo frente a la cámara',
  };
  const SPEECH = {
    valgus: 'Rodillas hacia afuera. Alinéalas con la punta de los pies.',
    trunk_lean: 'Sube el pecho. El tronco se está inclinando demasiado.',
    hip_shoot: 'La cadera sube antes que el pecho. Sube pecho y cadera juntos.',
    dl_stiff_back: 'Flexiona las rodillas y mantén la espalda neutra.',
  };

  const S = {
    exercise: localStorage.getItem(EXERCISE_KEY) || 'squat',
    facing: 'environment',
    stream: null,
    pose: null,
    camera: null,
    engine: null,
    recording: false,
    counting: null,        // intervalo del conteo regresivo
    paused: false,
    startedAt: null,
    frames: 0,
    alerts: { knee: 0, back: 0 },
    log: [],
    streak: 0,
    stopTriggered: false,
    goodSince: null,
    fps: { frames: 0, last: 0 },
  };

  const $ = id => document.getElementById(id);
  const voiceOn = () => localStorage.getItem(VOICE_KEY) !== 'off';

  // ── Audio ──
  let audioCtx = null;
  function beep(kind) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime;
      o.connect(g); g.connect(audioCtx.destination);
      o.type = kind === 'knee' ? 'sine' : 'triangle';
      o.frequency.setValueAtTime(kind === 'knee' ? 660 : 520, t);
      o.frequency.linearRampToValueAtTime(kind === 'knee' ? 880 : 300, t + 0.25);
      g.gain.setValueAtTime(0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.start(t); o.stop(t + 0.35);
    } catch { /* sin audio */ }
  }
  let speaking = false;
  function speak(text) {
    if (!voiceOn() || !window.speechSynthesis || speaking || !text) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-MX'; u.rate = 1.05;
    u.onend = u.onerror = () => { speaking = false; };
    speaking = true;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setTimeout(() => { speaking = false; }, 6000);   // algunos navegadores no emiten onend
  }

  // ── Motor ──
  function engine() {
    if (!S.engine) S.engine = new PossysBiomech.Engine('auto', S.exercise);
    S.engine.setExercise(S.exercise);
    return S.engine;
  }

  // ── Dibujo del esqueleto ──
  function drawPose(ctx, lm, w, h, kneeBad, backBad) {
    const pts = lm.map(p => ({ x: p.x * w, y: p.y * h, v: p.visibility || 0 }));
    ctx.lineWidth = Math.max(2, w / 320);
    ctx.lineCap = 'round';
    for (const [a, b] of POSE_CONNECTIONS) {
      if (pts[a].v < 0.3 || pts[b].v < 0.3) continue;
      const legs = a >= 23 && b >= 25, torso = [11, 12, 23, 24].includes(a) && [11, 12, 23, 24].includes(b);
      ctx.strokeStyle = kneeBad && legs ? '#F59E0B' : backBad && torso ? '#EF4444' : 'rgba(0,176,80,.9)';
      ctx.beginPath(); ctx.moveTo(pts[a].x, pts[a].y); ctx.lineTo(pts[b].x, pts[b].y); ctx.stroke();
    }
    for (let i = 11; i < pts.length; i++) {
      const p = pts[i];
      if (p.v < 0.3) continue;
      ctx.fillStyle = kneeBad && i >= 25 && i <= 28 ? '#F59E0B' : backBad && [11, 12, 23, 24].includes(i) ? '#EF4444' : '#00B050';
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(3, w / 220), 0, Math.PI * 2); ctx.fill();
    }
  }

  // ── Alertas ──
  function showAlert(fault) {
    const overlay = $('alert-overlay');
    const kind = fault.kind;
    overlay.querySelectorAll(`.cam-alert.${kind}`).forEach(e => e.remove());
    const reasons = (fault.detail.reasons || []).join(' · ');
    const values = Object.entries(fault.detail).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k} ${v}°`).join(' · ');
    const title = kind === 'knee' ? 'Rodillas hacia dentro' : fault.message.split(':')[0];
    const sub = kind === 'knee' ? `Empuja las rodillas hacia la punta de los pies${reasons ? ` (${reasons})` : ''}` : `${fault.message}${values ? ` (${values})` : ''}`;
    const el = document.createElement('div');
    el.className = `cam-alert ${kind}`;
    el.setAttribute('role', 'alert');
    el.innerHTML = `${icon('alert')}<div><div class="cam-alert-title">${esc(title)}</div><div class="cam-alert-sub">${esc(sub)}</div></div>`;
    overlay.appendChild(el);
    setTimeout(() => el.remove(), 4000);

    S.alerts[kind]++;
    $('rt-knee-count').textContent = S.alerts.knee;
    $('rt-back-count').textContent = S.alerts.back;
    $('rt-score').textContent = liveScore();
    beep(kind);
    speak(SPEECH[fault.code]);
    S.log.push({ type: kind, code: fault.code, detail: kind === 'knee' ? `Valgo de rodilla${reasons ? ` (${reasons})` : ''}` : sub, elapsed: Date.now() - S.startedAt });
    sendRealtimeAlert(kind, S.log[S.log.length - 1].detail);

    S.streak++;
    if (S.streak >= STOP_ALERT_LIMIT) triggerStop();
  }

  const liveScore = () => Math.max(0, 100 - 5 * (S.alerts.knee + S.alerts.back));

  async function sendRealtimeAlert(type, detail) {
    if (typeof Auth === 'undefined' || !Auth.isLoggedIn()) return;
    try {
      await Auth.apiFetch('/alerts/realtime', { method: 'POST', body: JSON.stringify({ alert_type: type, detail, exercise: S.exercise }) });
    } catch { /* la alerta local ya se mostró */ }
  }

  // ── Resultados de MediaPipe ──
  function onResults(results) {
    const canvas = $('canvas-overlay'), video = $('video');
    const w = video.videoWidth || canvas.clientWidth, h = video.videoHeight || canvas.clientHeight;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const now = performance.now();
    S.fps.frames++;
    if (now - S.fps.last >= 1000) { $('fps-display').textContent = `${S.fps.frames} fps`; S.fps.frames = 0; S.fps.last = now; }

    const analyzing = S.recording && !S.counting && !S.paused;
    if (!results.poseLandmarks) { setStatus('Buscando persona…', 'warn'); return; }
    if (analyzing) { S.frames++; $('rt-frames').textContent = S.frames; }

    const res = engine().update(results.poseLandmarks, results.poseWorldLandmarks || null, w, h, now / 1000);
    const m = res.metrics;
    const kneeBad = analyzing && res.kneeBad, backBad = analyzing && res.backBad;
    if (analyzing) res.faults.forEach(showAlert);

    setMetric('metric-knee', m.fppa_l != null ? `${Math.round(Math.max(m.fppa_l, m.fppa_r))}°` : m.knee != null ? `${Math.round(m.knee)}°` : '--', kneeBad);
    setMetric('metric-hip', m.kasr != null ? m.kasr.toFixed(2) : m.trunk_tibia != null ? `${Math.round(m.trunk_tibia)}°` : '--', false);
    setMetric('metric-torso', m.trunk != null ? `${Math.round(m.trunk)}°` : '--', backBad);
    $('metric-hip-lbl').textContent = m.kasr != null ? 'Rod./tobillos' : 'Tronco − tibia';
    $('metric-knee-lbl').textContent = m.fppa_l != null ? 'Ángulo rodilla' : 'Flexión rodilla';

    if (analyzing && res.evaluable && !res.kneeBad && !res.backBad) {
      S.goodSince = S.goodSince || now;
      if (now - S.goodSince >= GOOD_POSTURE_RESET_MS) S.streak = 0;
    } else if (analyzing) {
      S.goodSince = null;
    }

    if (S.paused) setStatus('Monitoreo en pausa', 'warn');
    else if (kneeBad) setStatus('Rodillas hacia dentro', 'bad');
    else if (backBad) setStatus('Corrige tronco y cadera', 'bad');
    else if (!res.evaluable) setStatus(VIEW_HINT.unknown, 'warn');
    else setStatus(`${VIEW_HINT[res.view] || ''} · rep ${res.reps}`, 'ok');

    drawPose(ctx, results.poseLandmarks, w, h, kneeBad, backBad);
  }

  function setMetric(id, text, bad) { const el = $(id); el.textContent = text; el.classList.toggle('bad', !!bad); }
  function setStatus(text, state) { $('status-text').textContent = text; $('status-dot').dataset.state = state; }

  // ── Cámara ──
  function initPose() {
    if (typeof Pose === 'undefined') { setStatus('Cargando modelo de pose…', 'warn'); setTimeout(initPose, 1000); return; }
    if (S.pose) return;
    S.pose = new Pose({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
    S.pose.setOptions({ modelComplexity: 1, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.6, minTrackingConfidence: 0.6 });
    S.pose.onResults(onResults);
  }

  async function startCamera() {
    const video = $('video');
    if (!window.isSecureContext || !navigator.mediaDevices) {
      setStatus('La cámara necesita una conexión segura (https)', 'bad');
      const help = $('camera-help');
      if (location.protocol === 'http:' && !help.querySelector('a')) {
        const url = `https://${location.hostname}:3443${location.pathname}`;
        help.querySelector('span').insertAdjacentHTML('beforeend', ` <a class="btn btn-secondary btn-sm mt-8" href="${esc(url)}">${icon('lock', 'icon icon-sm')}Abrir versión segura</a>`);
      }
      help.hidden = false;
      return;
    }
    try {
      if (S.stream) S.stream.getTracks().forEach(t => t.stop());
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: S.facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = S.stream;
      video.classList.toggle('mirrored', S.facing === 'user');
      $('canvas-overlay').classList.toggle('mirrored', S.facing === 'user');
      await video.play();
      initPose();
      if (S.pose && typeof Camera !== 'undefined') {
        if (S.camera) S.camera.stop();
        S.camera = new Camera(video, { onFrame: async () => { if (S.pose) await S.pose.send({ image: video }); }, width: 1280, height: 720 });
        S.camera.start();
      }
      setStatus('Cámara lista · toca Iniciar', 'ok');
    } catch (e) {
      setStatus(e.name === 'NotAllowedError' ? 'Permiso de cámara denegado' : 'No se pudo abrir la cámara', 'bad');
    }
  }

  function stopCamera() {
    if (S.recording) toggleRecording();
    if (S.camera) { S.camera.stop(); S.camera = null; }
    if (S.stream) { S.stream.getTracks().forEach(t => t.stop()); S.stream = null; }
  }

  function flipCamera() {
    S.facing = S.facing === 'environment' ? 'user' : 'environment';
    startCamera();
  }

  // ── Tutorial ──
  function enter() {
    renderExerciseChip();
    if (S.stream) return;
    if (localStorage.getItem(TUTORIAL_KEY) === 'true') { $('camera-tutorial').hidden = true; startCamera(); return; }
    $('camera-tutorial').hidden = false;
  }
  function closeTutorial(skipForever) {
    if (skipForever) localStorage.setItem(TUTORIAL_KEY, 'true');
    $('camera-tutorial').hidden = true;
    startCamera();
  }

  // ── Grabación ──
  function toggleRecording() {
    S.recording = !S.recording;
    const btn = $('rec-btn');
    btn.classList.toggle('recording', S.recording);
    btn.innerHTML = icon(S.recording ? 'stop' : 'play', 'icon icon-lg');
    btn.setAttribute('aria-label', S.recording ? 'Terminar análisis' : 'Iniciar análisis');
    if (S.recording) return startCountdown();
    if (S.counting) { clearInterval(S.counting); S.counting = null; $('countdown-overlay').hidden = true; }
    S.paused = false;
    endSession();
  }

  function startCountdown() {
    const ring = $('ring-progress'), num = $('countdown-number');
    const circ = 2 * Math.PI * 54;
    ring.style.strokeDasharray = circ;
    ring.style.strokeDashoffset = 0;
    $('countdown-overlay').hidden = false;
    let left = COUNTDOWN_SECONDS;
    num.textContent = left;
    S.counting = setInterval(() => {
      left--;
      num.textContent = left;
      ring.style.strokeDashoffset = circ * (1 - left / COUNTDOWN_SECONDS);
      if (left <= 0) beginRecording();
    }, 1000);
  }

  function beginRecording() {
    clearInterval(S.counting);
    S.counting = null;
    $('countdown-overlay').hidden = true;
    Object.assign(S, { startedAt: Date.now(), frames: 0, alerts: { knee: 0, back: 0 }, log: [], streak: 0, stopTriggered: false, paused: false, goodSince: null });
    engine().reset();
    ['rt-knee-count', 'rt-back-count', 'rt-frames'].forEach(id => { $(id).textContent = '0'; });
    $('rt-score').textContent = '100';
    beep('knee');   // desbloquea el audio en iOS con el gesto del usuario
    toast('Análisis iniciado');
  }

  function endSession() {
    if (!S.startedAt) return;
    const session = {
      exercise: S.exercise,
      session_type: 'realtime',
      duration: Math.round((Date.now() - S.startedAt) / 1000),
      score: liveScore(),
      knee_alerts: S.alerts.knee,
      back_alerts: S.alerts.back,
      frames_analyzed: S.frames,
      alert_details: S.log.map(l => ({ type: l.type, detail: l.detail, time: Math.round(l.elapsed / 100) / 10, severity: 'medium' })),
    };
    S.startedAt = null;
    if (session.frames_analyzed === 0) { toast('Sesión descartada: no se analizó ningún cuadro'); return; }
    App.saveSession(session);
  }

  // ── Protocolo de alto ──
  function triggerStop() {
    if (S.stopTriggered || !S.recording) return;
    S.stopTriggered = true;
    S.paused = true;
    sendRealtimeAlert('stop', `Se detuvo el monitoreo tras ${STOP_ALERT_LIMIT} alertas consecutivas`);
    if (window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(`Alto. Se detectaron ${STOP_ALERT_LIMIT} alertas seguidas. Detente por tu seguridad.`);
      u.lang = 'es-MX';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    }
    $('stop-overlay').hidden = false;
  }
  function dismissStop(resume) {
    $('stop-overlay').hidden = true;
    if (resume) {
      Object.assign(S, { paused: false, streak: 0, stopTriggered: false, goodSince: null });
      toast('Monitoreo reanudado');
    } else if (S.recording) {
      toggleRecording();
    }
  }

  // ── Selección de ejercicio ──
  function renderExerciseChip() {
    const e = EXERCISES.find(x => x.key === S.exercise) || EXERCISES[0];
    $('exercise-chip').innerHTML = `${icon(e.icon, 'icon')}<span>${esc(e.name)}</span>`;
  }
  function openExercisePicker() {
    $('modal-exercise-grid').innerHTML = EXERCISES.map(e => `
      <button type="button" class="exercise-card ${e.key === S.exercise ? 'selected' : ''}" data-key="${e.key}">
        ${icon(e.icon, 'exercise-icon')}<span class="exercise-name">${esc(e.name)}</span><span class="exercise-sub">${esc(e.sub)}</span>
      </button>`).join('');
    $('modal-exercise-grid').querySelectorAll('.exercise-card').forEach(c => c.addEventListener('click', () => {
      S.exercise = c.dataset.key;
      localStorage.setItem(EXERCISE_KEY, S.exercise);
      renderExerciseChip();
      closeModal('exercise-modal');
      toast(`Ejercicio: ${exerciseName(S.exercise)}`);
    }));
    openModal('exercise-modal');
  }

  window.Monitor = { enter, stopCamera, flipCamera, toggleRecording, closeTutorial, dismissStop, openExercisePicker, skipCountdown: beginRecording };
})();
