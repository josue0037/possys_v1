"""Cliente autenticado del contrato API v2. Nunca guarda tokens en disco."""
import json
import queue
import threading
from urllib.parse import urlsplit, urlunsplit, urlencode
import requests

BACKEND_URL = 'http://localhost:3000'

class BackendClient:
    def __init__(self, base_url=BACKEND_URL):
        self.base_url = base_url.rstrip('/')
        parsed = urlsplit(self.base_url)
        if parsed.scheme not in ('http', 'https') or not parsed.netloc:
            raise ValueError('URL API inválida')
        self.token = None
        self.user = None
        self.station_id = None
        self.events = queue.Queue()
        self._stop = threading.Event()
        self._ws = None
        self._ws_thread = None

    @property
    def is_logged_in(self):
        return self.token is not None and self.user is not None

    @property
    def ws_url(self):
        parsed = urlsplit(self.base_url)
        return urlunsplit(('wss' if parsed.scheme == 'https' else 'ws', parsed.netloc,
                          parsed.path or '/', urlencode({'token': self.token}), ''))

    def _headers(self):
        headers = {'Content-Type': 'application/json'}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        if self.station_id:
            headers['X-Station-Id'] = self.station_id
        return headers

    def request(self, method, route, body=None):
        response = requests.request(method, self.base_url + '/api' + route,
                                    json=body, headers=self._headers(), timeout=10)
        if response.status_code >= 400:
            try:
                message = response.json().get('error', 'Error del servidor')
            except ValueError:
                message = 'Respuesta inválida del servidor'
            raise ConnectionError(f'{response.status_code}: {message}')
        return response.json()

    def login(self, username, password):
        data = self.request('POST', '/auth/login', {'username': username, 'password': password})
        if data['user']['role'] not in ('trainer', 'admin', 'superadmin'):
            raise ValueError('La estación requiere un operador entrenador o administrador')
        self.token, self.user = data['token'], data['user']
        self._stop.clear()
        self._connect_ws()
        return data

    def register(self, gym_id=None, name='Estación'):
        body = {'name': name}
        if gym_id:
            body['gym_id'] = gym_id
        result = self.request('POST', '/station/register', body)
        self.station_id = result['station_id']
        return result

    def next_ticket(self):
        return self.request('GET', '/station/tickets/next')

    def pairing(self):
        return self.request('GET', '/station/pairing')

    def cancel(self, code):
        return self.request('POST', f'/station/tickets/{code}/cancel', {})

    def claim(self, code):
        return self.request('POST', f'/station/tickets/{code}/claim', {})

    def release(self, code):
        return self.request('POST', f'/station/tickets/{code}/release', {})

    def ticket_qr(self, code):
        response = requests.get(self.base_url + '/api/station/qr', params={'ticket': code},
                                headers=self._headers(), timeout=10)
        response.raise_for_status()
        return response.content

    def send_alert(self, ticket, kind, detail):
        if ticket['trainer_mode'] == 'unsupervised':
            return {'ok': True, 'alerted': 0}
        return self.request('POST', '/alerts/realtime', {
            'ticket_code': ticket['ticket_code'], 'alert_type': kind,
            'detail': detail, 'exercise': ticket['exercise']})

    def save_session(self, payload):
        return self.request('POST', '/station/sessions', payload)

    def _connect_ws(self):
        self._ws_thread = threading.Thread(target=self._ws_loop, daemon=True)
        self._ws_thread.start()

    def _ws_loop(self):
        import websocket
        delay = 1
        while not self._stop.is_set() and self.token:
            try:
                self._ws = websocket.create_connection(self.ws_url, timeout=5, suppress_origin=True)
                delay = 1
                while not self._stop.is_set():
                    try:
                        message = self._ws.recv()
                    except websocket.WebSocketTimeoutException:
                        continue
                    if not message:
                        break
                    self.events.put(json.loads(message))
            except Exception:
                self.events.put({'type': 'connection_status', 'connected': False})
            finally:
                if self._ws:
                    self._ws.close()
                    self._ws = None
            if self._stop.wait(delay):
                break
            delay = min(delay * 2, 30)

    def logout(self):
        self._stop.set()
        if self._ws:
            self._ws.close()
        if self._ws_thread:
            self._ws_thread.join(timeout=2)
        self.token = self.user = self.station_id = None
