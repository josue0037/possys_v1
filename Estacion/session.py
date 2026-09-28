"""Estado de sesión y cola de trabajo; independientes de cámaras y Tkinter."""
from dataclasses import dataclass, replace, field
import queue
import threading
import time

@dataclass
class SessionStats:
    start_ts: float | None = None
    knee_alerts: int = 0
    back_alerts: int = 0
    total_frames: int = 0
    cumulative_alerts: int = 0
    paused: bool = False
    active: bool = False
    stop_triggered: bool = False
    lock: object = field(default_factory=threading.RLock, repr=False, compare=False)

class StationSession:
    def __init__(self, stop_limit=3, debounce=3.0, recovery_hold=5.0):
        self.stats = SessionStats()
        self.stop_limit = stop_limit
        self.debounce = debounce
        # Segundos de postura correcta sostenida necesarios para "limpiar" la
        # racha de alertas consecutivas. Un solo frame bueno (ruido, el
        # instante superior de la repetición, etc.) no debe borrar el
        # conteo: si no, 3 alertas "seguidas" casi nunca se alcanzan en un
        # entrenamiento real, porque entre repeticiones siempre hay algún
        # frame con buena postura.
        self.recovery_hold = recovery_hold
        self.details = []
        self._last_alert = {}
        self._posture = {'frontal': None, 'lateral': None}
        self._good_since = None

    def start(self):
        with self.stats.lock:
            self.stats.start_ts = time.monotonic()
            self.stats.knee_alerts = self.stats.back_alerts = 0
            self.stats.total_frames = self.stats.cumulative_alerts = 0
            self.stats.active = True
            self.stats.paused = self.stats.stop_triggered = False
            self.details = []
            self._last_alert = {}
            self._posture = {'frontal': None, 'lateral': None}
            self._good_since = None

    def snapshot(self):
        with self.stats.lock:
            return replace(self.stats, lock=None)

    def on_frame(self, role, bad, now=None):
        now = time.monotonic() if now is None else now
        with self.stats.lock:
            if not self.stats.active or self.stats.paused:
                return
            self.stats.total_frames += 1
            if bad is not None:
                self._update_posture(role, bad, now)

    def on_posture(self, role, bad, now=None):
        now = time.monotonic() if now is None else now
        with self.stats.lock:
            if bad is not None:
                self._update_posture(role, bad, now)

    def _update_posture(self, role, bad, now):
        self._posture[role] = bad
        # Ningún rol activo reporta mala postura ahora mismo (un rol que
        # nunca se ha evaluado, None, no cuenta como "malo").
        if not any(self._posture.values()):
            if self._good_since is None:
                self._good_since = now
            elif self.stats.cumulative_alerts and now - self._good_since >= self.recovery_hold:
                self.stats.cumulative_alerts = 0
        else:
            self._good_since = None

    def record_alert(self, kind, detail, now=None):
        now = time.monotonic() if now is None else now
        with self.stats.lock:
            if not self.stats.active or self.stats.paused:
                return False
            if now - self._last_alert.get(kind, float('-inf')) < self.debounce:
                return False
            self._last_alert[kind] = now
            if kind == 'knee':
                self.stats.knee_alerts += 1
                self._posture['frontal'] = True
            else:
                self.stats.back_alerts += 1
                self._posture['lateral'] = True
            self._good_since = None
            # 'time' = segundos desde el inicio: la app lo muestra en el historial
            self.details.append({'type': kind, 'time': round(now - (self.stats.start_ts or now), 1), **detail})
            self.stats.cumulative_alerts += 1
            if self.stats.cumulative_alerts >= self.stop_limit:
                self.stats.paused = self.stats.stop_triggered = True
            return True

    def resume(self):
        with self.stats.lock:
            self.stats.cumulative_alerts = 0
            self.stats.paused = self.stats.stop_triggered = False
            self._good_since = None

    def finish(self, ticket):
        with self.stats.lock:
            self.stats.active = False
            self.stats.paused = False
            elapsed = max(0, time.monotonic() - (self.stats.start_ts or time.monotonic()))
            return {'ticket_code': ticket['ticket_code'], 'exercise': ticket['exercise'],
                    'duration': round(elapsed), 'score': max(0, 100 - 5 * (self.stats.knee_alerts + self.stats.back_alerts)),
                    'knee_alerts': self.stats.knee_alerts, 'back_alerts': self.stats.back_alerts,
                    'frames_analyzed': self.stats.total_frames, 'alert_details': list(self.details)}

class TaskWorker:
    """Un worker persistente; callbacks entregados a la cola del hilo Tk."""
    def __init__(self, completions, audio=False):
        self.tasks = queue.Queue(maxsize=64)
        self.completions = completions
        self.audio = audio
        self.engine = None
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def submit(self, fn, success=None, error=None):
        try:
            self.tasks.put_nowait((fn, success, error))
            return True
        except queue.Full:
            if error:
                self.completions.put((error, RuntimeError('Cola ocupada; vuelve a intentar')))
            return False

    def _run(self):
        if self.audio:
            try:
                import pyttsx3
                self.engine = pyttsx3.init()
                self.engine.setProperty('rate', 165)
            except Exception:
                self.engine = None
        while True:
            task = self.tasks.get()
            try:
                if task is None:
                    return
                fn, success, error = task
                try:
                    result = fn()
                    if success:
                        self.completions.put((success, result))
                except Exception as exc:
                    if error:
                        self.completions.put((error, exc))
            finally:
                self.tasks.task_done()

    def speak(self, message):
        if self.engine:
            self.engine.say(message)
            self.engine.runAndWait()
        else:
            print('[POSSYS]', message)

    def close(self):
        self.tasks.put(None)
