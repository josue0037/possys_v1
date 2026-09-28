"""Valida el motor biomecánico contra videos etiquetados.

Uso (desde Expo/):
    Estacion\\.venv\\Scripts\\python.exe Estacion\\tools\\validar_videos.py CARPETA [--modelo full|lite]

Convención de nombres (la misma de Local/Videos):
    C_Sen_*.mp4     sentadilla correcta          → no debe haber alertas
    I_Sent_VR_*.mp4 sentadilla con valgo         → debe alertar "valgus"
    I_Sent_EA_*.mp4 sentadilla con tronco/cadera → debe alertar trunk_lean/hip_shoot
    C_Pes_*.mp4     peso muerto correcto
    I_Pes_EA_*.mp4  peso muerto incorrecto (espalda)
La vista (frontal / lateral / diagonal) se detecta sola (modo "auto").

Imprime por video: repeticiones, alertas y si coincide con la etiqueta, y al
final la tabla de aciertos. Úsalo cada vez que cambies un umbral en CFG y
agrega videos nuevos (otras personas, cámaras, ropa, iluminación) para que
la validación sea cada vez más representativa.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mpp
from mediapipe.tasks.python import vision as mpv

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from biomech import BiomechEngine  # noqa: E402


def video_rotation(cap):
    """Misma lógica que main.video_rotation (videos verticales de celular)."""
    meta = int(round(cap.get(cv2.CAP_PROP_ORIENTATION_META) or 0)) % 360
    cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 0)
    return {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180,
            270: cv2.ROTATE_90_COUNTERCLOCKWISE}.get(meta)


def label_of(name: str):
    n = name.upper()
    ex = "deadlift" if "_PES" in n else "squat"
    if n.startswith("C_"):
        return ex, "ok"
    if "_VR" in n:
        return ex, "valgus"
    if "_EA" in n:
        return ex, "back"
    return ex, None


def analyze(path: Path, model: Path, exercise: str):
    opts = mpv.PoseLandmarkerOptions(
        base_options=mpp.BaseOptions(model_asset_path=str(model)),
        running_mode=mpv.RunningMode.VIDEO, num_poses=1,
        min_pose_detection_confidence=0.5, min_pose_presence_confidence=0.5, min_tracking_confidence=0.5)
    engine = BiomechEngine("auto", exercise)
    faults, views = [], {}
    with mpv.PoseLandmarker.create_from_options(opts) as lmk:
        cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        rotate_code = video_rotation(cap)
        i = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if rotate_code is not None:
                frame = cv2.rotate(frame, rotate_code)
            h, w = frame.shape[:2]
            s = 960 / max(h, w)
            frame = cv2.resize(frame, (int(w * s), int(h * s)))
            h, w = frame.shape[:2]
            res = lmk.detect_for_video(
                mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)),
                int(i * 1000 / fps))
            t = i / fps
            i += 1
            if res.pose_landmarks:
                r = engine.update(res.pose_landmarks[0], res.pose_world_landmarks[0], w, h, t)
            else:
                r = engine.update(None, None, w, h, t)
            views[r.view] = views.get(r.view, 0) + 1
            for f in r.faults:
                faults.append((round(t, 1), f.code, f.detail.get("reasons", f.detail)))
    return engine.reps, faults, views


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("carpeta")
    ap.add_argument("--modelo", default="full", choices=["full", "lite", "heavy"])
    a = ap.parse_args()
    model = ROOT / "models" / f"pose_landmarker_{a.modelo}.task"
    if not model.exists():
        sys.exit(f"No existe {model}. Copia el modelo .task a Estacion/models/.")
    rows = []
    for path in sorted(Path(a.carpeta).rglob("*.mp4")):
        ex, expected = label_of(path.stem)
        reps, faults, views = analyze(path, model, ex)
        codes = {f[1] for f in faults}
        if expected == "ok":
            hit = not faults
        elif expected == "valgus":
            hit = "valgus" in codes
        elif expected == "back":
            hit = bool(codes & {"trunk_lean", "hip_shoot", "dl_stiff_back"})
        else:
            hit = None
        main_view = max(views, key=views.get) if views else "?"
        rows.append((path.stem, expected, reps, len(faults), hit))
        print(f"{path.stem:16s} etiqueta={expected!s:7s} vista={main_view:8s} reps={reps:2d} alertas={len(faults):2d} "
              f"{'✔' if hit else '✘' if hit is False else '·'}")
        for f in faults[:10]:
            print("      ", f)
    evaluated = [r for r in rows if r[4] is not None]
    if evaluated:
        ok = sum(1 for r in evaluated if r[4])
        print(f"\nCoinciden con la etiqueta: {ok}/{len(evaluated)} videos")


if __name__ == "__main__":
    main()
