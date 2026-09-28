// ══════════════════════════════════════════════════════════════
//  POSSYS · Escáner de QR dentro del navegador
//  1) BarcodeDetector nativo (Chrome/Edge en Android) si soporta qr_code.
//  2) Si no (Safari/iOS, Firefox), jsQR (Apache 2.0) cargado bajo demanda.
//  La cámara del navegador solo funciona en contexto seguro (https o localhost).
// ══════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  let stream = null, timer = null, running = false, detector = null, canvas = null;

  function cameraAvailable() {
    if (!window.isSecureContext) return { ok: false, reason: 'insecure' };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { ok: false, reason: 'unsupported' };
    return { ok: true };
  }

  function loadJsQR() {
    if (root.jsQR) return Promise.resolve(root.jsQR);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'src/vendor/jsqr.min.js';
      s.onload = () => (root.jsQR ? resolve(root.jsQR) : reject(new Error('jsQR no cargó')));
      s.onerror = () => reject(new Error('No se pudo cargar el lector de QR'));
      document.head.appendChild(s);
    });
  }

  async function makeDetector() {
    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) {
          const d = new window.BarcodeDetector({ formats: ['qr_code'] });
          return async video => { const r = await d.detect(video); return r[0] && r[0].rawValue; };
        }
      } catch { /* se usa jsQR */ }
    }
    const jsQR = await loadJsQR();
    canvas = canvas || document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return async video => {
      const w = video.videoWidth, h = video.videoHeight;
      if (!w || !h) return null;
      const scale = Math.min(1, 640 / Math.max(w, h));      // reducir = más rápido
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      return r && r.data;
    };
  }

  /**
   * Abre la cámara trasera en `video` y llama onResult(texto) al leer un QR.
   * Devuelve una promesa que falla con err.reason = insecure | unsupported | denied | notfound.
   */
  async function start(video, onResult) {
    stop();
    const avail = cameraAvailable();
    if (!avail.ok) { const e = new Error(avail.reason); e.reason = avail.reason; throw e; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (err) {
      const e = new Error(err.name || 'camera');
      e.reason = err.name === 'NotAllowedError' ? 'denied' : err.name === 'NotFoundError' ? 'notfound' : 'unsupported';
      throw e;
    }
    video.setAttribute('playsinline', '');
    video.muted = true;
    video.srcObject = stream;
    await video.play().catch(() => {});
    detector = await makeDetector();
    running = true;
    const tick = async () => {
      if (!running) return;
      try {
        const text = await detector(video);
        if (text && running) { onResult(text); return; }
      } catch { /* frame inválido: seguir */ }
      timer = setTimeout(tick, 160);
    };
    tick();
  }

  function stop() {
    running = false;
    clearTimeout(timer);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
  }

  /** Extrae el código de 6 dígitos de la estación del texto leído (URL ?station= o número). */
  function parseStationCode(text) {
    const raw = String(text || '').trim();
    try {
      const u = new URL(raw);
      const c = u.searchParams.get('station');
      if (c && /^\d{6}$/.test(c)) return c;
    } catch { /* no es URL */ }
    const m = raw.match(/(?:^|\D)(\d{6})(?:\D|$)/);
    return m ? m[1] : null;
  }

  root.QRScanner = { start, stop, parseStationCode, cameraAvailable };
})(window);
