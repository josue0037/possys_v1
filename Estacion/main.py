# ══════════════════════════════════════════════════════════════
#  POSSYS – MODO ESTACIÓN (Python · 2 CÁMARAS)
#  Cámara A (frontal) → valgo de rodilla
#  Cámara B (lateral) → espalda arqueada / cadera
#  Soporta: webcam USB, cámara virtual (OBS, DroidCam, Iriun),
#           RTSP/HTTP (cámaras IP), archivos de video.
#  Login obligatorio → alertas al entrenador vía backend + WebSocket.
#  Sesiones guardadas en el perfil del usuario (PostgreSQL vía API).
# ══════════════════════════════════════════════════════════════

from __future__ import annotations

import argparse
import base64
import io
import queue
import json
import math
import sys
import threading
import time
import tkinter as tk
from dataclasses import dataclass, field, replace
from pathlib import Path
from tkinter import ttk, messagebox
from typing import Callable, Optional

try:
    import cv2
except ImportError:
    sys.stderr.write(
        "[POSSYS] Falta OpenCV. Instálalo con:  pip install opencv-python\n"
    )
    raise

try:
    import mediapipe as mp
except ImportError:
    sys.stderr.write(
        "[POSSYS] Falta MediaPipe. Instálalo con:  pip install mediapipe==0.10.14\n"
    )
    raise

# ──────────────────────────────────────────────────────────────
#  Detección de API disponible: preferimos `solutions.pose` (clásica,
#  robusta, bien documentada). Si el wheel no la trae, caemos a la
#  API Tasks con `PoseLandmarker` y descargamos el modelo .task.
# ──────────────────────────────────────────────────────────────
HAS_SOLUTIONS = hasattr(mp, "solutions") and hasattr(mp.solutions, "pose")
HAS_TASKS = hasattr(mp, "tasks")

if not HAS_SOLUTIONS and not HAS_TASKS:
    sys.stderr.write(
        "[POSSYS] Tu wheel de MediaPipe no expone `solutions` ni `tasks`.\n"
        "Reinstala con:  pip install --upgrade mediapipe==0.10.14\n"
    )
    raise RuntimeError("MediaPipe sin API utilizable")

try:
    import numpy as np
except ImportError:
    sys.stderr.write("[POSSYS] Falta NumPy. Instálalo con:  pip install numpy\n")
    raise

try:
    import requests
except ImportError:
    sys.stderr.write("[POSSYS] Falta Requests. Instálalo con:  pip install requests\n")
    raise


# ───────────────────────────────────────────────────────────────
#  CLIENTE BACKEND (HTTP + WebSocket)
# ───────────────────────────────────────────────────────────────
from backend_client import BackendClient, BACKEND_URL
from session import StationSession, SessionStats, TaskWorker

# ───────────────────────────────────────────────────────────────
#  MOTOR BIOMECÁNICO v3 (biomech.py · misma lógica que la app móvil)
#  FPPA + KASR para valgo (vista frontal), tronco 3D calibrado para
#  la vista lateral, fases con histéresis y persistencia temporal.
# ───────────────────────────────────────────────────────────────
from biomech import BiomechEngine, LandmarkSmoother

# Resolución común para TODAS las fuentes (ambas cámaras quedan iguales)
CAM_WIDTH = 960
CAM_HEIGHT = 540

# Tamaño MÁXIMO de cada vista en pantalla (evita que un panel crezca sin control)
MAX_VIEW_W = 640
MAX_VIEW_H = 480

POSE_CONNECTIONS = [
    (11, 12), (11, 13), (13, 15), (12, 14), (14, 16),
    (11, 23), (12, 24), (23, 24), (23, 25), (24, 26),
    (25, 27), (26, 28), (27, 29), (28, 30), (29, 31), (30, 32),
]

STOP_ALERT_LIMIT = 3

VIEW_LABEL = {"frontal": "frontal", "lateral": "lateral", "diagonal": "diagonal", "unknown": "?"}
EXERCISE_LABEL = {"squat": "Sentadilla", "front_squat": "Sentadilla frontal", "press": "Sentadilla frontal",
                  "deadlift": "Peso muerto", "deadlift_rom": "Peso muerto rumano", "lunge": "Zancada",
                  "press_banca": "Press banca"}
PHASE_LABEL = {"descending": " ↓ BAJANDO", "ascending": " ↑ SUBIENDO", "standing": " ● ARRIBA"}


def fit_frame(frame, width, height):
    """Escala conservando la relación de aspecto y rellena con negro."""
    fh, fw = frame.shape[:2]
    scale = min(width / fw, height / fh)
    nw, nh = max(1, int(round(fw * scale))), max(1, int(round(fh * scale)))
    interp = cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR
    small = cv2.resize(frame, (nw, nh), interpolation=interp)
    out = np.zeros((height, width, 3), dtype=frame.dtype)
    x0, y0 = (width - nw) // 2, (height - nh) // 2
    out[y0:y0 + nh, x0:x0 + nw] = small
    return out


# ───────────────────────────────────────────────────────────────
#  DIBUJO DE POSE
# ───────────────────────────────────────────────────────────────
def draw_pose(frame, lm, color, knee_alert=False, back_alert=False):
    h, w = frame.shape[:2]
    pts = [(p.x * w, p.y * h, getattr(p, "visibility", 1.0)) for p in lm]

    for a, b in POSE_CONNECTIONS:
        if a >= len(pts) or b >= len(pts):
            continue
        ax, ay, av = pts[a]
        bx, by, bv = pts[b]
        if av < 0.3 or bv < 0.3:
            continue
        cv2.line(
            frame,
            (int(ax), int(ay)),
            (int(bx), int(by)),
            (0, 176, 80) if not (knee_alert or back_alert) else
            (250, 204, 21) if knee_alert else (255, 77, 77),
            3,
            cv2.LINE_AA,
        )

    for i, (x, y, v) in enumerate(pts):
        if v < 0.3:
            continue
        if knee_alert and i in (25, 26, 27, 28):
            c = (250, 204, 21)
        elif back_alert and i in (11, 12, 23, 24):
            c = (255, 77, 77)
        else:
            c = color
        cv2.circle(frame, (int(x), int(y)), 5, c, -1, cv2.LINE_AA)
        cv2.circle(frame, (int(x), int(y)), 5, (255, 255, 255), 1, cv2.LINE_AA)


# ───────────────────────────────────────────────────────────────
#  LISTADO / APERTURA DE CÁMARAS
# ───────────────────────────────────────────────────────────────
def list_available_cams(max_check: int = 8, backend: int = cv2.CAP_ANY) -> list[int]:
    """Devuelve los índices de cámara que respondan."""
    found = []
    for i in range(max_check):
        cap = cv2.VideoCapture(i, backend)
        if cap.isOpened():
            ret, _ = cap.read()
            if ret:
                found.append(i)
            cap.release()
    return found


def open_cam_source(source: str) -> cv2.VideoCapture:
    """Acepta:
       - entero  -> índice de cámara
       - '0', '1' -> índice de cámara
       - 'rtsp://...' o 'http://...' -> cámara IP
       - 'C:/ruta/video.mp4' -> archivo
    """
    if source.isdigit():
        return cv2.VideoCapture(int(source))
    if source.startswith(("rtsp://", "http://", "https://", "tcp://")):
        return cv2.VideoCapture(source)
    p = Path(source)
    if p.exists():
        # FFmpeg lee los metadatos de rotación del celular; el backend por
        # defecto de Windows (MSMF) los ignora y el video vertical sale acostado.
        cap = cv2.VideoCapture(str(p), cv2.CAP_FFMPEG)
        if not cap.isOpened():
            cap = cv2.VideoCapture(str(p))
        return cap
    # Si no existe y no es número, intentar como índice
    try:
        return cv2.VideoCapture(int(source))
    except ValueError:
        raise FileNotFoundError(f"Fuente no reconocida: {source}")


def video_rotation(cap: cv2.VideoCapture) -> Optional[int]:
    """Código cv2.rotate para enderezar un video grabado en vertical.

    Los celulares guardan los frames en horizontal (1920×1080) y anotan
    "rotate=90/270" en el archivo. Se desactiva la auto‑rotación de OpenCV
    (no todos los backends la respetan) y se rota a mano con ese dato, así el
    resultado es igual en Windows y Linux."""
    try:
        meta = int(round(cap.get(cv2.CAP_PROP_ORIENTATION_META) or 0)) % 360
        cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 0)
    except Exception:
        return None
    return {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180,
            270: cv2.ROTATE_90_COUNTERCLOCKWISE}.get(meta)


# ───────────────────────────────────────────────────────────────
#  ALERTAS SONORAS (TTS + beep)
# ───────────────────────────────────────────────────────────────
def play_beep(kind: str):
    try:
        if sys.platform == "win32":
            import winsound

            if kind == "knee":
                winsound.Beep(880, 200)
                time.sleep(0.05)
                winsound.Beep(880, 200)
            else:
                winsound.Beep(400, 500)
            return
    except Exception:
        pass

    # Fallback multiplataforma: beep por stdout
    sys.stdout.write("\a")
    sys.stdout.flush()


# ───────────────────────────────────────────────────────────────
#  HILO DE PROCESAMIENTO POR CÁMARA
# ───────────────────────────────────────────────────────────────
@dataclass
class CamMetrics:
    lock: object = field(default_factory=threading.RLock, repr=False, compare=False)

    def snapshot(self):
        with self.lock:
            return replace(self, lock=None)

    fps: float = 0.0
    knee_deg: Optional[float] = None      # FPPA máx. (frontal) o rodilla 3D (lateral)
    hip_ratio: Optional[float] = None     # KASR: separación rodillas / tobillos
    torso_deg: Optional[float] = None     # inclinación del tronco (3D calibrado)
    hip_angle_deg: Optional[float] = None
    view: str = "unknown"
    reps: int = 0
    knee_alert: bool = False
    back_alert: bool = False
    has_person: bool = False
    last_frame: Optional[np.ndarray] = None
    status: str = "Iniciando…"
    squat_phase: Optional[str] = None


class CameraWorker(threading.Thread):
    """Lee una fuente, corre MediaPipe y reporta métricas."""

    # ── Backend unificado: prueba `solutions.pose`, si no existe usa la
    #    API Tasks con `PoseLandmarker`. La interfaz queda igual:
    #    backend.process(rgb) -> landmarks_list (vacío si no detecta).
    class _SolutionsBackend:
        def __init__(self):
            self._pose = mp.solutions.pose.Pose(
                static_image_mode=False,
                model_complexity=1,
                smooth_landmarks=True,
                min_detection_confidence=0.6,
                min_tracking_confidence=0.6,
            )

        smooths = True   # solutions.pose ya suaviza los landmarks

        def process(self, rgb):
            res = self._pose.process(rgb)
            if not res or not res.pose_landmarks:
                return [], None
            world = list(res.pose_world_landmarks.landmark) if res.pose_world_landmarks else None
            return list(res.pose_landmarks.landmark), world

        def close(self):
            try:
                self._pose.close()
            except Exception:
                pass

    class _TasksBackend:
        smooths = False  # PoseLandmarker no suaviza → One Euro en biomech.py
        # Se prefiere el modelo FULL (más preciso en rodillas/tobillos que lite).
        # Copiar pose_landmarker_full.task a Estacion/models/ para usarlo.
        _PREFERRED = ("pose_landmarker_full.task", "pose_landmarker_heavy.task")
        _MODEL_URL = (
            "https://storage.googleapis.com/mediapipe-models/"
            "pose_landmarker/pose_landmarker_lite/float16/latest/"
            "pose_landmarker_lite.task"
        )
        _MODEL_FILENAME = "pose_landmarker_lite.task"
        _MODEL_LOCK = threading.Lock()

        def __init__(self):
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision as mp_vision

            model_path = self._ensure_model()
            base_options = mp_python.BaseOptions(model_asset_path=model_path)
            options = mp_vision.PoseLandmarkerOptions(
                base_options=base_options,
                running_mode=mp_vision.RunningMode.VIDEO,
                num_poses=1,
                min_pose_detection_confidence=0.6,
                min_pose_presence_confidence=0.6,
                min_tracking_confidence=0.6,
            )
            self._landmarker = mp_vision.PoseLandmarker.create_from_options(options)
            self._ts0 = time.monotonic()
            self._last_ts = -1

        def process(self, rgb):
            from mediapipe import Image as MPImage

            ts_ms = max(self._last_ts + 1, int((time.monotonic() - self._ts0) * 1000))
            self._last_ts = ts_ms
            mp_img = MPImage(image_format=mp.ImageFormat.SRGB, data=rgb)
            res = self._landmarker.detect_for_video(mp_img, ts_ms)
            if not res or not res.pose_landmarks:
                return [], None
            world = res.pose_world_landmarks[0] if res.pose_world_landmarks else None
            return res.pose_landmarks[0], world  # solo la primera persona

        def close(self):
            try:
                self._landmarker.close()
            except Exception:
                pass

        @classmethod
        def _ensure_model(cls):
            import urllib.request
            cache = Path(__file__).resolve().parent / "models"
            cache.mkdir(parents=True, exist_ok=True)
            for name in cls._PREFERRED:
                if (cache / name).exists():
                    print(f"[POSSYS] Modelo de pose: {name}")
                    return str(cache / name)
            target = cache / cls._MODEL_FILENAME
            with cls._MODEL_LOCK:
                if not target.exists():
                    print(f"[POSSYS] Descargando modelo de pose: {cls._MODEL_URL}")
                    pending = target.with_suffix('.download')
                    urllib.request.urlretrieve(cls._MODEL_URL, pending)
                    pending.replace(target)
            return str(target)

    def __init__(
        self,
        source: str,
        role: str,
        app: "StationApp",
        exercise_getter: Callable[[], str],
        analyzing_getter: Callable[[], bool],
        paused_getter: Callable[[], bool],
    ):
        super().__init__(daemon=True)
        self.source = source
        self.role = role  # "frontal" o "lateral"
        self.app = app
        self._exercise = exercise_getter
        self._analyzing = analyzing_getter
        self._paused = paused_getter

        self._stop_event = threading.Event()
        self._cap: Optional[cv2.VideoCapture] = None
        self._pose = None
        self.metrics = CamMetrics()

        # Motor biomecánico por cámara: la frontal evalúa valgo, la lateral tronco
        self.engine = BiomechEngine(role=role, exercise=exercise_getter() or "squat")
        self._smoother: Optional[LandmarkSmoother] = None
        self._smoother_w: Optional[LandmarkSmoother] = None

    # ── API pública ──
    def stop(self):
        self._stop_event.set()

    # ── Ciclo principal ──
    def run(self):
        try:
            self._capture_loop()
        except Exception as exc:
            with self.metrics.lock:
                self.metrics.status = f'Error de procesamiento: {type(exc).__name__}'
        finally:
            if self._pose is not None:
                self._pose.close()
            if self._cap is not None:
                self._cap.release()

    def _capture_loop(self):
        try:
            self._cap = open_cam_source(self.source)
        except Exception as exc:
            with self.metrics.lock:
                self.metrics.status = f"❌ No abre fuente: {exc}"
            return

        if not self._cap.isOpened():
            with self.metrics.lock:
                self.metrics.status = "❌ Fuente no disponible"
            return

        # Forzar la misma resolución en todas las fuentes
        self._cap.set(cv2.CAP_PROP_FRAME_WIDTH, CAM_WIDTH)
        self._cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAM_HEIGHT)

        # ── Backend MediaPipe (solutions si está, si no la API Tasks) ──
        try:
            if HAS_SOLUTIONS:
                self._pose = self._SolutionsBackend()
                print(f"[POSSYS][{self.role}] Backend: mediapipe.solutions.pose")
            else:
                self._pose = self._TasksBackend()
                print(f"[POSSYS][{self.role}] Backend: mediapipe.tasks (PoseLandmarker)")
        except Exception as exc:
            with self.metrics.lock:
                self.metrics.status = f"❌ MediaPipe: {exc}"
            print(f"[POSSYS][{self.role}] Error iniciando MediaPipe: {exc!r}")
            return

        with self.metrics.lock:
            self.metrics.status = "Buscando persona…"
        frame_count = 0
        last_fps_t = time.time()

        # Fuente de ARCHIVO de video (pruebas sin cámaras): reproducir a su
        # velocidad real, repetir en bucle y rebobinar al empezar el monitoreo
        # para que frontal y lateral arranquen sincronizados.
        is_file = (not self.source.isdigit()
                   and not self.source.startswith(("rtsp://", "http://", "https://", "tcp://"))
                   and Path(self.source).is_file())
        video_fps = (self._cap.get(cv2.CAP_PROP_FPS) or 0) if is_file else 0
        rotate_code = video_rotation(self._cap) if is_file else None
        if rotate_code is not None:
            print(f"[POSSYS][{self.role}] Video vertical: se endereza con metadatos de rotación")
        frame_interval = 1.0 / video_fps if 1 <= video_fps <= 240 else 1.0 / 30
        next_frame_t = time.time()
        was_analyzing = False
        was_analyzing_engine = False
        if is_file:
            print(f"[POSSYS][{self.role}] Video: {self.source} · {video_fps:.1f} fps (bucle)")

        while not self._stop_event.is_set():
            if is_file:
                now_analyzing = bool(self._analyzing())
                if now_analyzing and not was_analyzing:
                    self._cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    next_frame_t = time.time()
                was_analyzing = now_analyzing
                wait = next_frame_t - time.time()
                if wait > 0:
                    time.sleep(wait)
                next_frame_t = max(next_frame_t + frame_interval, time.time() - frame_interval)
            try:
                ok, frame = self._cap.read()
            except Exception:
                # Cámara inestable: intentar reconectar en vez de morir
                with self.metrics.lock:
                    self.metrics.status = "↻ Reconectando…"
                time.sleep(0.3)
                try:
                    self._cap.release()
                    self._cap = open_cam_source(self.source)
                    self._cap.set(cv2.CAP_PROP_FRAME_WIDTH, CAM_WIDTH)
                    self._cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAM_HEIGHT)
                except Exception:
                    pass
                continue

            if ok and frame is not None and rotate_code is not None:
                frame = cv2.rotate(frame, rotate_code)

            if not ok or frame is None:
                if is_file:
                    self._cap.set(cv2.CAP_PROP_POS_FRAMES, 0)   # fin del video → bucle
                    continue
                time.sleep(0.02)
                continue

            # Normalizar tamaño SIN deformar (letterbox): estirar un video
            # vertical a 16:9 cambia los ángulos articulares medidos.
            if frame.shape[1] != CAM_WIDTH or frame.shape[0] != CAM_HEIGHT:
                frame = fit_frame(frame, CAM_WIDTH, CAM_HEIGHT)

            # Espejo para vista más natural
            frame = cv2.flip(frame, 1)

            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            world = None
            try:
                out = self._pose.process(rgb)
                landmarks, world = out if isinstance(out, tuple) else (out, None)
                if landmarks and not getattr(self._pose, "smooths", True):
                    if self._smoother is None:
                        self._smoother, self._smoother_w = LandmarkSmoother(), LandmarkSmoother(min_cutoff=1.0, beta=5.0)
                    t_s = time.monotonic()
                    landmarks = self._smoother(landmarks, t_s)
                    world = self._smoother_w(world, t_s) if world else None
            except Exception as exc:
                # si una API falla en un frame, continuamos
                landmarks, world = [], None
                if not hasattr(self, "_logged_err"):
                    print(f"[POSSYS][{self.role}] Error procesando frame: {exc!r}")
                    self._logged_err = True

            with self.metrics.lock:
                frame_count += 1
                now = time.time()
                if now - last_fps_t >= 1.0:
                    self.metrics.fps = frame_count / (now - last_fps_t)
                    frame_count = 0
                    last_fps_t = now

                analyzing = self._analyzing() and not self._paused()
                if analyzing:
                    self.app.on_frame(self.role, None)
                if analyzing and not was_analyzing_engine:
                    self.engine.reset()          # nueva sesión: recalibra de pie
                was_analyzing_engine = analyzing
                self.engine.set_exercise(self._exercise() or "squat")
                knee_alert = False
                back_alert = False

                fh, fw = frame.shape[:2]
                res = self.engine.update(landmarks if landmarks else None, world, fw, fh, time.monotonic())
                if landmarks:
                    lm = landmarks
                    self.metrics.has_person = True
                    self.metrics.view = res.view
                    self.metrics.reps = res.reps
                    self.metrics.squat_phase = res.phase
                    m = res.metrics
                    if "fppa_l" in m:
                        self.metrics.knee_deg = max(m["fppa_l"], m["fppa_r"])
                        self.metrics.hip_ratio = m.get("kasr")
                    if "trunk" in m:
                        self.metrics.torso_deg = m["trunk"]
                        if self.role == "lateral":
                            self.metrics.knee_deg = m.get("knee")

                    knee_alert = res.knee_bad and analyzing
                    back_alert = res.back_bad and analyzing
                    if analyzing:
                        for fault in res.faults:
                            if fault.kind == "knee":
                                self.app.on_knee_alert(fault, self)
                            else:
                                self.app.on_back_alert(fault, self)

                    # Dibuja pose
                    color = (34, 211, 238) if self.role == "frontal" else (244, 114, 182)
                    draw_pose(frame, lm, color, knee_alert, back_alert)

                    self.metrics.knee_alert = knee_alert
                    self.metrics.back_alert = back_alert
                    expected = ("frontal",) if self.role == "frontal" else ("lateral", "diagonal")
                    wrong_view = res.view != "unknown" and res.view not in expected
                    phase_str = PHASE_LABEL.get(res.phase, "") if analyzing else ""
                    if wrong_view:
                        self.metrics.status = f"⚠ Cámara {VIEW_LABEL[res.view]}: colócala {'de frente' if self.role == 'frontal' else 'de lado'}"
                    elif not res.evaluable:
                        self.metrics.status = "Cuerpo completo no visible"
                    else:
                        self.metrics.status = (
                            "⚠ RODILLAS HACIA DENTRO" if knee_alert else
                            "🚨 TRONCO / CADERA" if back_alert else
                            (f"⏸ Pausado{phase_str}" if self._paused() else f"✅ OK · rep {res.reps}{phase_str}")
                        )
                else:
                    self.metrics.has_person = False
                    self.metrics.status = "Buscando persona…"

                # HUD local por cámara
                self._draw_hud(frame, analyzing)

                if analyzing:
                    self.app.on_posture(self.role, (knee_alert or back_alert) if landmarks else None)
                self.metrics.last_frame = frame


    # ── HUD interno ──
    def _draw_hud(self, frame, analyzing: bool):
        # Solo usamos el ancho; el alto se ignora a propósito
        w = frame.shape[1]
        overlay = frame.copy()
        cv2.rectangle(overlay, (0, 0), (w, 38), (0, 0, 0), -1)
        cv2.addWeighted(overlay, 0.55, frame, 0.45, 0, frame)
        label = "A · FRONTAL" if self.role == "frontal" else "B · LATERAL"
        cv2.putText(
            frame, f"{label} · {self.metrics.fps:.0f} fps",
            (12, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2,
        )
        if analyzing:
            cv2.circle(frame, (w - 20, 19), 7, (0, 0, 255), -1)
            cv2.putText(
                frame, "REC", (w - 70, 25),
                cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2,
            )


# ───────────────────────────────────────────────────────────────
#  APP · TKINTER
# ───────────────────────────────────────────────────────────────
class LoginWindow:
    """Ventana de inicio de sesión. Bloquea hasta que el usuario se autentique
    o cierre la ventana. Al éxito devuelve (user, backend)."""

    def __init__(self, base_url=BACKEND_URL):
        self.completions = queue.Queue()
        self.tasks = TaskWorker(self.completions)
        self.root = tk.Tk()
        self.root.title("Possys · Iniciar Sesión")
        self.root.configure(bg="#0a0f1a")
        self.root.geometry("420x380")
        self.root.resizable(False, False)

        self.backend = BackendClient(base_url)
        self.user: Optional[dict] = None
        self._login_ok = False

        self._build_ui()
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

    def _build_ui(self):
        # Título
        tk.Label(
            self.root, text="Possys", fg="#22D3EE", bg="#0a0f1a",
            font=("Segoe UI", 24, "bold"),
        ).pack(pady=(30, 4))
        tk.Label(
            self.root, text="Modo Estación · Iniciar Sesión", fg="#aaa", bg="#0a0f1a",
            font=("Segoe UI", 11),
        ).pack(pady=(0, 20))

        # Formulario
        form = tk.Frame(self.root, bg="#0a0f1a")
        form.pack(padx=40)

        tk.Label(form, text="Usuario", fg="#ccc", bg="#0a0f1a",
                 font=("Segoe UI", 10)).pack(anchor="w")
        self.entry_user = tk.Entry(
            form, font=("Segoe UI", 12), bg="#161b22", fg="white",
            insertbackground="white", relief="flat", width=30,
        )
        self.entry_user.pack(pady=(2, 12), ipady=6)
        self.entry_user.focus_set()

        tk.Label(form, text="Contraseña", fg="#ccc", bg="#0a0f1a",
                 font=("Segoe UI", 10)).pack(anchor="w")
        self.entry_pass = tk.Entry(
            form, font=("Segoe UI", 12), bg="#161b22", fg="white",
            insertbackground="white", relief="flat", width=30, show="•",
        )
        self.entry_pass.pack(pady=(2, 16), ipady=6)
        self.entry_pass.bind("<Return>", lambda _: self._do_login())

        # Botón login
        self.btn_login = tk.Button(
            form, text="Iniciar Sesión", bg="#00B050", fg="white",
            font=("Segoe UI", 11, "bold"), relief="flat", width=22,
            command=self._do_login,
        )
        self.btn_login.pack(pady=(0, 8))

        # Label de error
        self.lbl_error = tk.Label(
            form, text="", fg="#FF4D4D", bg="#0a0f1a",
            font=("Segoe UI", 9), wraplength=280,
        )
        self.lbl_error.pack()

    def _do_login(self):
        username = self.entry_user.get().strip()
        password = self.entry_pass.get()
        if not username or not password:
            self._show_error('Ingresa usuario y contraseña')
            return
        self.btn_login.config(state='disabled', text='Conectando…')
        self.tasks.submit(lambda: self.backend.login(username, password), self._login_result, self._show_error)

    def _login_result(self, data):
        self.user = data['user']
        self._login_ok = True
        self.root.destroy()

    def _pump(self):
        try:
            while True:
                callback, value = self.completions.get_nowait()
                callback(value)
                if self._login_ok:
                    return
        except queue.Empty:
            pass
        if self.root.winfo_exists():
            self.root.after(50, self._pump)

    def _show_error(self, msg: str):
        self.lbl_error.config(text=str(msg))
        self.btn_login.config(state="normal", text="Iniciar Sesión")

    def _on_login_success(self):
        self.root.destroy()

    def _on_close(self):
        self._login_ok = False
        self.root.destroy()

    def run(self) -> tuple[Optional[dict], Optional[BackendClient]]:
        """Muestra la ventana de login. Devuelve (user, backend) o (None, None) si se cerró."""
        self.root.after(50, self._pump)
        self.root.mainloop()
        self.tasks.close()
        if self._login_ok and self.user:
            return self.user, self.backend
        return None, None


class StationApp:
    def __init__(self, sources, user, backend, gym_id=None, name='Estación'):
        self.sources, self.user, self.backend = sources, user, backend
        self._gym_id = gym_id
        self._station_name = name
        self.exercise = 'squat'
        self.session = StationSession(STOP_ALERT_LIMIT)
        self.state = 'registering'
        self.ticket = None
        self.pending_result = None
        self.relogin = False
        self._closing = None
        self._stop_event = threading.Event()
        self._completions = queue.Queue()
        self.tasks = TaskWorker(self._completions, audio=True)
        self.root = tk.Tk()
        self.root.title('POSSYS · Estación de cámara dual')
        self.root.geometry('1380x820')
        self.root.minsize(1050, 650)
        self.root.configure(bg='#0a0f1a')
        self._build_ui()
        self._start_workers()
        self._poll_busy = False
        self._warned = False
        self._countdown_id = None
        self.tasks.submit(lambda: self.backend.register(gym_id, self._station_name), self._registered, self._error)
        self.root.after(50, self._pump)
        self.root.after(33, self._refresh_loop)

    def _build_ui(self):
        style = ttk.Style()
        style.theme_use('clam')
        style.configure('TFrame', background='#0a0f1a')
        style.configure('TLabel', background='#0a0f1a', foreground='#eeeeee')
        top = ttk.Frame(self.root)
        top.pack(fill='x', padx=12, pady=10)
        ttk.Label(top, text='POSSYS · Frontal + lateral', font=('Segoe UI', 16, 'bold')).pack(side='left')
        ttk.Label(top, text='Operador: ' + (self.user.get('full_name') or self.user['username'])).pack(side='left', padx=20)
        ttk.Button(top, text='Cerrar sesión', command=lambda: self._request_close(True)).pack(side='right')
        body = ttk.Frame(self.root)
        body.pack(fill='both', expand=True, padx=12)
        body.columnconfigure(0, weight=1, uniform='camera')
        body.columnconfigure(1, weight=1, uniform='camera')
        body.columnconfigure(2, minsize=365)
        body.rowconfigure(0, weight=1)
        self.canvas_frontal, self._fps_frontal = self._camera_panel(body, 0, 'A · FRONTAL')
        self.canvas_lateral, self._fps_lateral = self._camera_panel(body, 1, 'B · LATERAL')
        side = ttk.Frame(body)
        side.grid(row=0, column=2, sticky='nsew', padx=(12, 0))
        self.lbl_user = ttk.Label(side, text='Esperando usuario', wraplength=260, font=('Segoe UI', 14, 'bold'))
        self.lbl_user.pack(pady=8)
        self.lbl_trainer = ttk.Label(side, text='', wraplength=260)
        self.lbl_trainer.pack(pady=4)
        self.lbl_exercise = ttk.Label(side, text='')
        self.lbl_exercise.pack(pady=4)
        self.lbl_qr = ttk.Label(side)
        self.lbl_qr.pack(pady=6)
        self.lbl_code = ttk.Label(side, text='—', font=('Consolas', 40, 'bold'))
        self.lbl_code.pack(pady=8)
        self.lbl_ticket_status = ttk.Label(side, text='Registrando estación…', wraplength=260)
        self.lbl_ticket_status.pack(pady=6)
        self.btn_begin = ttk.Button(side, text='Comenzar', command=self._claim, state='disabled')
        self.btn_begin.pack(fill='x', pady=4)
        self.btn_skip = ttk.Button(side, text='Saltar countdown', command=self._begin, state='disabled')
        self.btn_skip.pack(fill='x', pady=4)
        self.btn_cancel = ttk.Button(side, text='Cancelar', command=self._cancel, state='disabled')
        self.btn_cancel.pack(fill='x', pady=4)
        self.btn_resume = ttk.Button(side, text='Reanudar tras corregir postura', command=self._resume, state='disabled')
        self.btn_resume.pack(fill='x', pady=4)
        self.btn_stop = ttk.Button(side, text='Detener y guardar', command=self._save, state='disabled')
        self.btn_stop.pack(fill='x', pady=4)
        self.btn_retry = ttk.Button(side, text='Reintentar guardado', command=self._retry_save, state='disabled')
        self.btn_retry.pack(fill='x', pady=4)
        bottom = ttk.Frame(self.root)
        bottom.pack(fill='x', padx=12, pady=10)
        self.lbl_stats = ttk.Label(bottom, text='Frames 0 · Alertas 0 · Score 100')
        self.lbl_stats.pack(side='left')
        self.lbl_status = ttk.Label(bottom, text='En espera')
        self.lbl_status.pack(side='right')

    def _camera_panel(self, parent, column, label):
        frame = tk.Frame(parent, bg='#000000')
        frame.grid(row=0, column=column, sticky='nsew', padx=4)
        frame.grid_propagate(False)
        bar = tk.Frame(frame, bg='#000000')
        bar.pack(fill='x')
        tk.Label(bar, text=label, fg='white', bg='#000000').pack(side='left', padx=8)
        fps = tk.Label(bar, text='0 fps', fg='#bbbbbb', bg='#000000')
        fps.pack(side='right', padx=8)
        canvas = tk.Label(frame, text='Esperando cámara…', fg='#bbbbbb', bg='#000000')
        canvas.pack(fill='both', expand=True)
        return canvas, fps

    def _start_workers(self):
        self.worker_frontal = CameraWorker(self.sources['frontal'], 'frontal', self,
            lambda: self.exercise, lambda: self.session.snapshot().active, lambda: self.session.snapshot().paused)
        self.worker_lateral = CameraWorker(self.sources['lateral'], 'lateral', self,
            lambda: self.exercise, lambda: self.session.snapshot().active, lambda: self.session.snapshot().paused)
        self.worker_frontal.start()
        self.worker_lateral.start()

    def _registered(self, _result):
        self.state = 'waiting'
        self._poll()

    def _error(self, exc):
        if self._stop_event.is_set():
            return
        self.lbl_ticket_status.config(text=str(exc))
        self._poll_busy = False
        if self.state == 'registering':
            self.root.after(3000, lambda: self.tasks.submit(lambda: self.backend.register(self._gym_id, self._station_name), self._registered, self._error))

    def _poll(self):
        if self._stop_event.is_set():
            return
        if self.state in ('waiting', 'confirmation') and not self._poll_busy:
            self._poll_busy = True
            def task():
                return self.backend.pairing()
            self.tasks.submit(task, self._present, self._error)
        self.root.after(3000, self._poll)

    def _present(self, result):
        self._poll_busy = False
        if self.state not in ('waiting', 'confirmation'):
            return
        ticket = result.get('ticket')
        self.ticket = ticket
        if result['state'] == 'idle':
            self.state = 'waiting'
            self.lbl_user.config(text=result['station_name'])
            self.lbl_trainer.config(text='')
            self.lbl_exercise.config(text='')
            self.lbl_code.config(text=result['pair_code'])
            from PIL import Image, ImageTk
            png = base64.b64decode(result['qr_png'].split(',', 1)[1])
            image = ImageTk.PhotoImage(Image.open(io.BytesIO(png)).resize((340, 340), Image.Resampling.NEAREST))
            self.lbl_qr.config(image=image)
            self.lbl_qr.image = image
            # La URL visible permite comprobar que el QR apunta a la IP correcta del servidor
            self.lbl_ticket_status.config(text='Escanea con tu teléfono o escribe el código en la app\n' + (result.get('url') or '').split('/index.html')[0])
            self.btn_begin.config(state='disabled')
            self.btn_cancel.config(state='disabled')
            return
        self.lbl_qr.config(image='')
        self.lbl_code.config(text='—')
        if result['state'] == 'reserved_request':
            self.state = 'waiting'
            self.lbl_user.config(text=result['user']['full_name'] or result['user']['username'])
            self.lbl_trainer.config(text='Esperando a que ' + result['request']['trainer']['full_name'] + ' acepte…')
            self.lbl_exercise.config(text='Ejercicio: ' + EXERCISE_LABEL.get(result['request']['exercise'], result['request']['exercise']))
            self.lbl_ticket_status.config(text='Estación reservada')
            self.btn_begin.config(state='disabled')
            self.btn_cancel.config(state='disabled')
            return
        if result['state'] == 'busy':
            self.lbl_ticket_status.config(text='Sesión en curso. Recuperando ticket reclamado.')
            self._claimed(ticket)
            return
        self.exercise = ticket['exercise']
        self.state = 'confirmation'
        self.lbl_user.config(text=ticket['username'])
        self.lbl_trainer.config(text='Entrenador: ' + (ticket['trainer']['full_name'] if ticket['trainer'] else 'SIN ENTRENADOR · supervisión propia'))
        self.lbl_exercise.config(text='Ejercicio: ' + EXERCISE_LABEL.get(self.exercise, self.exercise))
        self.lbl_ticket_status.config(text='Confirma los datos antes de comenzar.')
        self.btn_begin.config(state='normal')
        self.btn_cancel.config(state='normal')

    def _claim(self):
        if self.state != 'confirmation' or not self.ticket:
            return
        self.state = 'claiming'
        self.btn_begin.config(state='disabled')
        self.btn_cancel.config(state='disabled')
        self.tasks.submit(lambda: self.backend.claim(self.ticket['ticket_code']), self._claimed, self._claim_error)

    def _claim_error(self, exc):
        self.state = 'waiting'
        self._error(exc)

    def _claimed(self, ticket):
        self.ticket = ticket
        self.state = 'countdown'
        self._remaining = 15
        self.btn_skip.config(state='normal')
        self.btn_cancel.config(state='normal')
        self._countdown()

    def _countdown(self):
        if self.state != 'countdown':
            return
        self.lbl_ticket_status.config(text=f'Prepárate: {self._remaining} s')
        if self._remaining <= 0:
            self._begin()
            return
        self._remaining -= 1
        self._countdown_id = self.root.after(1000, self._countdown)

    def _begin(self):
        if self.state != 'countdown':
            return
        if self._countdown_id:
            self.root.after_cancel(self._countdown_id)
            self._countdown_id = None
        self.session.start()
        self._warned = False
        self.state = 'monitoring'
        self.btn_skip.config(state='disabled')
        self.btn_cancel.config(state='disabled')
        self.btn_stop.config(state='normal')
        self.lbl_ticket_status.config(text='Monitoreando · ' + self.ticket['username'])

    def _cancel(self):
        if not self.ticket:
            return
        if self.state == 'confirmation' and self.ticket['status'] == 'waiting':
            self.state = 'cancelling'
            self.btn_cancel.config(state='disabled')
            self.btn_begin.config(state='disabled')
            self.tasks.submit(lambda: self.backend.cancel(self.ticket['ticket_code']), self._released, self._claim_error)
            return
        if self.state != 'countdown':
            return
        self.state = 'releasing'
        self.btn_skip.config(state='disabled')
        self.btn_cancel.config(state='disabled')
        self.tasks.submit(lambda: self.backend.release(self.ticket['ticket_code']), self._released, self._release_error)

    def _released(self, _result):
        self.ticket = None
        self.state = 'waiting'
        self.lbl_ticket_status.config(text='Ticket liberado')

    def _release_error(self, exc):
        self.state = 'countdown'
        self._error(exc)
        self.btn_skip.config(state='normal')
        self.btn_cancel.config(state='normal')

    def _resume(self):
        self.session.resume()
        self._warned = False
        self.btn_resume.config(state='disabled')
        self.lbl_ticket_status.config(text='Monitoreando · ' + self.ticket['username'])

    def on_frame(self, role, bad):
        self.session.on_frame(role, bad)

    def on_posture(self, role, bad):
        self.session.on_posture(role, bad)

    def on_knee_alert(self, fault, _worker):
        reasons = ', '.join(fault.detail.get('reasons', []))
        detail = f'{fault.message}. {reasons}. Empuja las rodillas en la dirección de la punta de los pies.'
        self._alert('knee', detail, 'Rodillas hacia afuera. Alinéalas con la punta de los pies.')

    def on_back_alert(self, fault, _worker):
        speech = {
            'trunk_lean': 'Sube el pecho. El tronco se está inclinando demasiado.',
            'hip_shoot': 'La cadera sube antes que el pecho. Sube pecho y cadera juntos.',
            'dl_stiff_back': 'Flexiona las rodillas y mantén la espalda neutra.',
        }.get(fault.code, 'Corrige la postura del tronco.')
        values = ' · '.join(f'{k} {v}°' for k, v in fault.detail.items() if isinstance(v, (int, float)))
        self._alert('back', f'{fault.message} ({values})', speech)

    def _alert(self, kind, detail, speech):
        if not self.session.record_alert(kind, {'detail': detail}):
            return
        ticket = dict(self.ticket)
        if ticket['trainer_mode'] != 'unsupervised':
            self.tasks.submit(lambda: self.backend.send_alert(ticket, kind, detail), error=self._error)
        self.tasks.submit(lambda: (play_beep(kind), self.tasks.speak(speech)))

    def _save(self):
        if self.state != 'monitoring':
            return
        self.pending_result = self.session.finish(self.ticket)
        self.btn_stop.config(state='disabled')
        self.btn_resume.config(state='disabled')
        self._retry_save()

    def _retry_save(self):
        if not self.pending_result:
            return
        self.state = 'saving'
        self.btn_retry.config(state='disabled')
        self.lbl_ticket_status.config(text='Guardando resultado…')
        self.tasks.submit(lambda: self.backend.save_session(self.pending_result), self._saved, self._save_error)

    def _save_error(self, exc):
        self.state = 'save_failed'
        self._error(exc)
        self.btn_retry.config(state='normal')
        messagebox.showerror('Resultado pendiente', 'El resultado sigue en memoria. Reintenta el guardado antes de cerrar.\n' + str(exc))

    def _saved(self, result):
        self.pending_result = None
        self.ticket = None
        self.state = 'waiting'
        self.lbl_ticket_status.config(text='Sesión guardada. Esperando siguiente usuario.')
        messagebox.showinfo('Resumen', f"Score: {result['score']}\nSesión guardada en el perfil del usuario.")
        if self._closing is not None:
            self._finish_close()

    def _render_cam(self, worker, canvas, fps_label):
        metrics = worker.metrics.snapshot()
        fps_label.config(text=f'{metrics.fps:.0f} fps · {metrics.status}')
        if metrics.last_frame is None:
            return
        frame = metrics.last_frame
        cw, ch = canvas.winfo_width(), canvas.winfo_height()
        if min(cw, ch) < 2:
            return
        fh, fw = frame.shape[:2]
        scale = min(cw / fw, ch / fh, MAX_VIEW_W / fw, MAX_VIEW_H / fh)
        small = cv2.resize(frame, (max(1, int(fw * scale)), max(1, int(fh * scale))), interpolation=cv2.INTER_AREA)
        from PIL import Image, ImageTk
        image = ImageTk.PhotoImage(Image.fromarray(cv2.cvtColor(small, cv2.COLOR_BGR2RGB)))
        canvas.config(image=image, text='')
        canvas.image = image

    def _refresh_loop(self):
        if self._stop_event.is_set():
            return
        self._render_cam(self.worker_frontal, self.canvas_frontal, self._fps_frontal)
        self._render_cam(self.worker_lateral, self.canvas_lateral, self._fps_lateral)
        stats = self.session.snapshot()
        score = max(0, 100 - (stats.knee_alerts + stats.back_alerts) * 5)
        self.lbl_stats.config(text=f'Frames {stats.total_frames} · Rodilla {stats.knee_alerts} · Espalda {stats.back_alerts} · Score {score}')
        self.lbl_status.config(text='Pausado: corrige postura' if stats.paused else self.state)
        if stats.stop_triggered and not self._warned:
            self._warned = True
            self.btn_resume.config(state='normal')
            self.tasks.submit(lambda: self.tasks.speak('Alto. Se detectaron 3 alertas consecutivas. Detente por tu seguridad. El monitoreo se ha pausado.'))
            messagebox.showwarning('Protocolo de alto', '3 alertas consecutivas. Monitoreo pausado.\nCorrige tu postura antes de reanudar.')
        self.root.after(33, self._refresh_loop)

    def _pump(self):
        if self._stop_event.is_set():
            return
        for messages in (self._completions, self.backend.events):
            while True:
                try:
                    item = messages.get_nowait()
                except queue.Empty:
                    break
                if messages is self._completions:
                    callback, value = item
                    callback(value)
                    if self._stop_event.is_set():
                        return
                elif item['type'] in ('station_updated', 'ticket_updated', 'session_saved') and self.state in ('waiting', 'confirmation'):
                    if not self._poll_busy:
                        self._poll_busy = True
                        self.tasks.submit(self.backend.pairing, self._present, self._error)
                elif item['type'] == 'connection_status':
                    self.lbl_ticket_status.config(text='WS desconectado; polling HTTP continúa.')
        self.root.after(50, self._pump)

    def _request_close(self, relogin=False):
        if self.state in ('saving', 'claiming', 'releasing', 'cancelling'):
            return
        self._closing = relogin
        if self.pending_result:
            self._retry_save()
        elif self.session.snapshot().active:
            self._save()
        elif self.ticket and self.ticket['status'] == 'claimed':
            self.state = 'releasing'
            self.tasks.submit(lambda: self.backend.release(self.ticket['ticket_code']), lambda _: self._finish_close(), self._release_error)
        else:
            self._finish_close()

    def _finish_close(self):
        self.relogin = bool(self._closing)
        self._stop_event.set()
        for worker in (self.worker_frontal, self.worker_lateral):
            worker.stop()
        for worker in (self.worker_frontal, self.worker_lateral):
            worker.join(timeout=2)
        self.tasks.close()
        self.backend.logout()
        self.root.destroy()

    def run(self):
        self.root.protocol('WM_DELETE_WINDOW', lambda: self._request_close(False))
        self.root.mainloop()


def main():
    parser = argparse.ArgumentParser(description='POSSYS · Estación PC con cámara dual')
    parser.add_argument('--frontal', default='0')
    parser.add_argument('--lateral', default='1')
    parser.add_argument('--api', default=BACKEND_URL, help='URL HTTP/HTTPS del backend')
    parser.add_argument('--name', default='Estación', help='Nombre visible de esta estación')
    parser.add_argument('--gym-id', help='Gimnasio al registrar un operador superadmin')
    parser.add_argument('--list', action='store_true')
    args = parser.parse_args()
    if args.list:
        cameras = list_available_cams()
        print('Cámaras disponibles:', cameras or 'ninguna')
        return
    if args.frontal == args.lateral:
        parser.error('Las cámaras frontal y lateral deben ser distintas')
    while True:
        login = LoginWindow(args.api)
        user, backend = login.run()
        if not user or not backend:
            return
        app = StationApp({'frontal': args.frontal, 'lateral': args.lateral}, user, backend, args.gym_id, args.name)
        app.run()
        if not app.relogin:
            break

if __name__ == '__main__':
    main()
