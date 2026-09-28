import io
import base64
import json
import queue
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main
from backend_client import BackendClient

class ClientTests(unittest.TestCase):
    def test_websocket_uses_api_scheme_host_and_path(self):
        c = BackendClient('https://example.invalid:8443/possys')
        c.token = 'fixture token'
        self.assertEqual(c.ws_url, 'wss://example.invalid:8443/possys?token=fixture+token')

    def test_unsupervised_never_sends_alert_request(self):
        c = BackendClient()
        with patch.object(c, 'request') as request:
            self.assertEqual(c.send_alert({'trainer_mode': 'unsupervised'}, 'back', 'prueba')['alerted'], 0)
            request.assert_not_called()

class FakeWorker:
    def __init__(self, *_args, **_kwargs):
        self.metrics = main.CamMetrics()
    def start(self): pass
    def stop(self): pass
    def join(self, **_kwargs): pass

class InlineTasks:
    def __init__(self, *_args, **_kwargs): pass
    def submit(self, fn, success=None, error=None):
        try:
            value = fn()
            if success: success(value)
        except Exception as exc:
            if error: error(exc)
            else: raise
        return True
    def speak(self, _text): pass
    def close(self): pass

class FakeBackend:
    def __init__(self):
        self.events = queue.Queue()
        self.saved = []
        self.index = 0
        self.mode = 'ticket'
    def register(self, _gym, _name='Estación'): return {'station_id': 'fixture'}
    def pairing(self):
        return {'state': self.mode, 'station_name': 'Estación 1', 'pair_code': f'{482913+self.index}',
                'qr_png': 'data:image/png;base64,' + base64.b64encode(self.ticket_qr('')).decode(),
                'ticket': self.next_ticket() if self.mode == 'ticket' else None,
                'user': {'full_name': 'Nombre del usuario', 'username': 'usuario'},
                'request': {'trainer': {'full_name': 'Entrenador'}, 'exercise': 'squat'}}
    def cancel(self, _code):
        self.mode = 'idle'
        self.index += 1
        return {'ok': True}
    def next_ticket(self):
        return {'ticket_code': f'TEST-000{self.index}', 'username': 'Usuario de prueba',
                'trainer': None, 'trainer_mode': 'unsupervised', 'exercise': 'squat', 'status': 'waiting'}
    def ticket_qr(self, _code):
        b = io.BytesIO()
        Image.new('RGB', (64, 64), 'white').save(b, format='PNG')
        return b.getvalue()
    def claim(self, _code): return {**self.next_ticket(), 'status': 'claimed'}
    def release(self, _code): return {'ok': True}
    def save_session(self, payload):
        self.saved.append(dict(payload))
        self.index += 1
        self.mode = 'idle'
        return {'id': 'fixture', 'score': payload['score']}
    def logout(self): pass

class StationFlowTests(unittest.TestCase):
    def test_idle_qr_reservation_and_station_cancel(self):
        backend = FakeBackend()
        backend.mode = 'idle'
        with patch.object(main, 'CameraWorker', FakeWorker), patch.object(main, 'TaskWorker', InlineTasks):
            app = main.StationApp({'frontal':'0','lateral':'1'}, {'username':'Operador'}, backend, name='Estación 1')
            app.root.withdraw()
            self.assertEqual(app.lbl_code.cget('text'), '482913')
            self.assertIn('Escanea con tu teléfono', app.lbl_ticket_status.cget('text'))
            backend.mode = 'reserved_request'
            app._poll()
            self.assertIn('Entrenador', app.lbl_trainer.cget('text'))
            self.assertEqual(app.lbl_user.cget('text'), 'Nombre del usuario')
            backend.mode = 'ticket'
            app._poll()
            app._cancel()
            app._poll()
            self.assertEqual(app.lbl_code.cget('text'), '482914')
            self.assertIsNone(app.ticket)
            app._request_close(False)
    def test_confirm_skip_monitor_save_and_next_user(self):
        backend = FakeBackend()
        with patch.object(main, 'CameraWorker', FakeWorker), patch.object(main, 'TaskWorker', InlineTasks), patch.object(main.messagebox, 'showinfo'), patch.object(main.messagebox, 'showwarning'):
            app = main.StationApp({'frontal': '0', 'lateral': '1'}, {'username': 'Operador'}, backend)
            app.root.withdraw()
            self.assertEqual(app.state, 'confirmation')
            self.assertEqual(app.lbl_user.cget('text'), 'Usuario de prueba')
            self.assertIn('SIN ENTRENADOR', app.lbl_trainer.cget('text'))
            self.assertEqual(app.lbl_code.cget('text'), '—')
            app._claim()
            self.assertEqual(app.state, 'countdown')
            app._begin()
            self.assertEqual(app.state, 'monitoring')
            for _ in range(5): app.on_frame('frontal', False)
            app._save()
            self.assertEqual(backend.saved[0]['frames_analyzed'], 5)
            self.assertEqual(backend.saved[0]['score'], 100)
            self.assertEqual(app.state, 'waiting')
            app._poll()
            self.assertIsNone(app.ticket)
            self.assertEqual(app.lbl_code.cget('text'), '482914')
            app._request_close(False)

    def test_failed_save_retains_result_for_retry(self):
        backend = FakeBackend()
        with patch.object(main, 'CameraWorker', FakeWorker), patch.object(main, 'TaskWorker', InlineTasks), patch.object(main.messagebox, 'showinfo'), patch.object(main.messagebox, 'showerror'):
            app = main.StationApp({'frontal': '0', 'lateral': '1'}, {'username': 'Operador'}, backend)
            app.root.withdraw()
            app._claim()
            app._begin()
            with patch.object(backend, 'save_session', side_effect=ConnectionError('sin conexión')):
                app._save()
            self.assertEqual(app.state, 'save_failed')
            self.assertIsNotNone(app.pending_result)
            app._retry_save()
            self.assertEqual(app.state, 'waiting')
            self.assertIsNone(app.pending_result)
            app._request_close(False)

if __name__ == '__main__': unittest.main()
