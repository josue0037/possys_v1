// ═══════════════════════════════
//  POSSYS – Auth Module
// ═══════════════════════════════

// Mismo origen que sirve la app (backend Express). Así funciona desde el
// teléfono en la LAN; file:// cae a localhost para desarrollo.
const API_ORIGIN = /^https?:$/.test(location.protocol) ? location.origin : 'http://localhost:3000';
const API = `${API_ORIGIN}/api`;
const WS_URL = API_ORIGIN.replace(/^http/, 'ws');

const ROLE_LABELS = { superadmin: 'Superadmin', admin: 'Admin de gimnasio', trainer: 'Entrenador', user: 'Usuario' };

const Auth = {
  get token() { return localStorage.getItem('possys_token'); },
  set token(v) { v ? localStorage.setItem('possys_token', v) : localStorage.removeItem('possys_token'); },
  get user() { try { return JSON.parse(localStorage.getItem('possys_user')); } catch { return null; } },
  set user(v) { v ? localStorage.setItem('possys_user', JSON.stringify(v)) : localStorage.removeItem('possys_user'); },

  isLoggedIn() { return !!this.token && !!this.user; },

  logout() {
    this.token = null;
    this.user = null;
    window.location.href = '/login.html';
  },

  headers() {
    return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.token}` };
  },

  async apiFetch(path, opts = {}) {
    const resp = await fetch(`${API}${path}`, {
      ...opts,
      headers: { ...this.headers(), ...(opts.headers || {}) }
    });
    const ct = resp.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await resp.json() : null;
    if (resp.status === 401) { this.logout(); throw new Error('Sesión expirada'); }
    if (!resp.ok) {
      const err = new Error((data && data.error) || `Error de servidor (${resp.status})`);
      err.status = resp.status; err.data = data;
      throw err;
    }
    return data;
  },

  async login(username, password) {
    const data = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    }).then(r => r.json());
    if (data.error) throw new Error(data.error);
    this.token = data.token;
    this.user = data.user;
    return data.user;
  },

  // Registro v2 (API_v2.md): payload completo {code, username, ..., perfil, medico?, biometrico?, experiencia?}
  async register(payload) {
    const resp = await fetch(`${API}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Error de servidor (${resp.status})`);
    this.token = data.token;
    this.user = data.user;
    return data.user;
  },

  async validateCode(code) {
    const resp = await fetch(`${API}/codes/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 429) throw new Error('Demasiados intentos, espera un minuto');
    return data;
  },

  // WebSocket autenticado con reconexión (backoff). onMessage(msg) recibe JSON.
  connectWS(onMessage, onStatus) {
    let ws = null, retry = 0, closed = false;
    const open = () => {
      if (closed || !this.token) return;
      ws = new WebSocket(`${WS_URL}/?token=${encodeURIComponent(this.token)}`);
      ws.onopen = () => { retry = 0; };
      ws.onmessage = ev => {
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'connected' && onStatus) onStatus(true, msg);
        onMessage && onMessage(msg);
      };
      ws.onclose = () => {
        onStatus && onStatus(false);
        if (closed) return;
        const delay = Math.min(30000, 1000 * 2 ** retry++);
        setTimeout(open, delay);
      };
      ws.onerror = () => { try { ws.close(); } catch {} };
    };
    open();
    return { close() { closed = true; try { ws && ws.close(); } catch {} }, get socket() { return ws; } };
  },

  async me() {
    const data = await this.apiFetch('/auth/me');
    this.user = data;
    return data;
  },

  redirectByRole(role) {
    const map = {
      superadmin: '/superadmin.html',
      admin: '/admin.html',
      trainer: '/trainer.html',
      user: '/index.html'
    };
    window.location.href = map[role] || '/index.html';
  }
};
