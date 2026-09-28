"""Integración con backend real aislado; fixtures recibidas solo por entorno."""
import json
import base64
import os
import sys
import time
from pathlib import Path
import requests
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend_client import BackendClient
base = os.environ['STATION_TEST_URL']
accounts = json.loads(os.environ['STATION_TEST_ACCOUNTS'])

admin = BackendClient(base)
trainer = BackendClient(base)
checks = 0

def http(method, route, body=None, token=None, status=200):
    response = requests.request(method, base + '/api' + route, json=body,
                                headers={'Authorization': 'Bearer ' + token} if token else {}, timeout=10)
    assert response.status_code == status, (route, response.status_code)
    return response.json()

def wait_event(client, kind):
    until = time.monotonic() + 10
    while time.monotonic() < until:
        event = client.events.get(timeout=max(0.1, until - time.monotonic()))
        if event['type'] == kind:
            return event
    raise AssertionError('Evento WS ausente: ' + kind)

try:
    admin.login(**accounts['admin'])
    trainer.login(**accounts['trainer'])
    wait_event(trainer, 'connected')
    http('PUT', '/trainer/availability', {'is_available': True}, trainer.token)
    user = http('POST', '/auth/login', accounts['user'])
    one = admin.register()
    assert admin.register()['station_id'] == one['station_id']
    checks += 1
    free = admin.pairing()
    assert free['state'] == 'idle' and len(free['pair_code']) == 6
    import cv2
    import numpy as np
    png = base64.b64decode(free['qr_png'].split(',', 1)[1])
    image = cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_COLOR)
    decoded, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
    if not decoded:
        # El detector clásico falla con algunas máscaras QR válidas; ArUco ofrece
        # una segunda detección independiente, sin sustituir el dato esperado.
        decoded, _, _ = cv2.QRCodeDetectorAruco().detectAndDecode(image)
    assert decoded == free['url'] and decoded.endswith('/index.html?station=' + free['pair_code'])
    checks += 2
    ticket = http('POST', '/station/tickets', {'exercise': 'squat', 'trainer_id': trainer.user['id'], 'station_code': free['pair_code']}, user['token'], 201)
    assert admin.next_ticket()['ticket_code'] == ticket['ticket_code']
    assert admin.ticket_qr(ticket['ticket_code']).startswith(b'\x89PNG\r\n\x1a\n')
    checks += 2
    claimed = admin.claim(ticket['ticket_code'])
    assert claimed['username'] == user['user']['username']
    assert claimed['trainer']['id'] == trainer.user['id']
    checks += 2
    assert admin.send_alert(claimed, 'back', 'Prueba estación')['alerted'] == 1
    assert wait_event(trainer, 'new_alert')['alert']['session_id'] == claimed['session_id']
    checks += 2
    payload = {'ticket_code': claimed['ticket_code'], 'exercise': 'squat', 'duration': 10,
               'score': 90, 'knee_alerts': 0, 'back_alerts': 2, 'frames_analyzed': 30, 'alert_details': []}
    saved = admin.save_session(payload)
    assert admin.save_session(payload)['id'] == saved['id']
    assert admin.next_ticket() is None
    assert admin.pairing()['pair_code'] != free['pair_code']
    checks += 1
    checks += 2
    before = http('GET', '/trainer/stats', token=trainer.token)
    unsupervised = http('POST', '/station/tickets', {'exercise': 'squat', 'accept_unsupervised': True, 'station_code': admin.pairing()['pair_code']}, user['token'], 201)
    claimed = admin.claim(unsupervised['ticket_code'])
    assert claimed['trainer'] is None
    assert admin.send_alert(claimed, 'back', 'Solo local')['alerted'] == 0
    admin.save_session({**payload, 'ticket_code': claimed['ticket_code'], 'score': 95})
    after = http('GET', '/trainer/stats', token=trainer.token)
    assert before['rating'] == after['rating']
    assert before['total_sessions'] == after['total_sessions']
    checks += 4
    print('PASS cliente Python contra HTTP/WS real: ' + str(checks) + ' comprobaciones.')
finally:
    admin.logout()
    trainer.logout()
