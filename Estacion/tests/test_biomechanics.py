"""Pruebas del motor biomecánico v3 (biomech.py).

1. Casos sintéticos: geometría conocida → resultado esperado.
2. Regresión con landmarks reales extraídos (MediaPipe full) de los videos
   etiquetados de Local/Videos. Si una modificación de umbrales vuelve a
   generar falsos positivos en los videos correctos, esta prueba falla.
"""
import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import biomech  # noqa: E402
from biomech import BiomechEngine, fppa_signed, angle_deg  # noqa: E402

FIX = Path(__file__).resolve().parent / "fixtures"
W, H = 960, 540


def body(depth=0.0, knee_in=0.0, mirror=False, trunk_deg=0.0):
    """Persona de frente (coords normalizadas) con sentadilla de profundidad
    `depth` (0‒0.5) y rodillas desplazadas hacia dentro `knee_in` (px)."""
    pts = [(0.5, 0.5, 0.0, 1.0)] * 33
    pts = list(pts)
    hip_y = 0.50 + depth * 0.36
    knee_y = 0.68 + depth * 0.05
    ank_y = 0.86

    def P(xpx, y):
        x = xpx / W
        return ((1 - x) if mirror else x, y, 0.0, 1.0)

    cx = 480
    hip_dx, ank_dx = 45, 70
    knee_dx = 70 + depth * 60 - knee_in          # rodillas se abren al bajar
    pts[11], pts[12] = P(cx - 70, hip_y - 0.30), P(cx + 70, hip_y - 0.30)
    pts[23], pts[24] = P(cx - hip_dx, hip_y), P(cx + hip_dx, hip_y)
    pts[25], pts[26] = P(cx - knee_dx, knee_y), P(cx + knee_dx, knee_y)
    pts[27], pts[28] = P(cx - ank_dx, ank_y), P(cx + ank_dx, ank_y)
    # mundo 3D (metros, y hacia abajo), hombros paralelos a la cámara
    t = math.radians(trunk_deg)
    world = [(0.0, 0.0, 0.0, 1.0)] * 33
    world = list(world)
    world[23], world[24] = (-0.1, 0, 0, 1), (0.1, 0, 0, 1)
    world[11], world[12] = (-0.18, -0.5 * math.cos(t), -0.5 * math.sin(t), 1), (0.18, -0.5 * math.cos(t), -0.5 * math.sin(t), 1)
    world[25], world[26] = (-0.12, 0.4, -0.2 * depth, 1), (0.12, 0.4, -0.2 * depth, 1)
    world[27], world[28] = (-0.12, 0.8, 0, 1), (0.12, 0.8, 0, 1)
    return pts, world


def run_squats(knee_in, reps=3, mirror=False):
    eng = BiomechEngine("frontal", "squat")
    t, faults = 0.0, []
    seq = [0.0] * 20
    for _ in range(reps):
        seq += [i / 20 * 0.5 for i in range(21)] + [0.5 - i / 20 * 0.5 for i in range(21)] + [0.0] * 10
    for d in seq:
        lm, wl = body(d, knee_in * (d / 0.5), mirror)
        r = eng.update(lm, wl, W, H, t)
        faults += r.faults
        t += 1 / 30
    return eng, faults


class GeometryTests(unittest.TestCase):
    def test_angle(self):
        self.assertAlmostEqual(angle_deg((0, 0), (1, 0), (1, 1)), 90.0, places=4)

    def test_fppa_sign_medial_vs_lateral(self):
        # pierna izquierda de la imagen, línea media a la derecha (x=500)
        hip, ank = (400, 100), (400, 300)
        self.assertGreater(fppa_signed(hip, (430, 200), ank, 500), 0)   # rodilla hacia dentro
        self.assertLess(fppa_signed(hip, (370, 200), ank, 500), 0)      # rodilla hacia fuera

    def test_fppa_is_mirror_invariant(self):
        a = fppa_signed((400, 100), (430, 200), (400, 300), 500)
        b = fppa_signed((560, 100), (530, 200), (560, 300), 460)
        self.assertAlmostEqual(a, b, places=6)


class EngineSyntheticTests(unittest.TestCase):
    def test_good_squats_no_alert_and_reps_counted(self):
        eng, faults = run_squats(knee_in=0)
        self.assertEqual(faults, [])
        self.assertEqual(eng.reps, 3)

    def test_valgus_detected_once_per_rep(self):
        eng, faults = run_squats(knee_in=110)
        self.assertEqual([f.code for f in faults], ["valgus"] * 3)

    def test_mirror_gives_same_result(self):
        _, a = run_squats(knee_in=110)
        _, b = run_squats(knee_in=110, mirror=True)
        self.assertEqual(len(a), len(b))

    def test_standing_never_alerts(self):
        eng = BiomechEngine("frontal", "squat")
        for i in range(120):
            lm, wl = body(0.0, knee_in=60)
            self.assertEqual(eng.update(lm, wl, W, H, i / 30).faults, [])

    def test_low_visibility_is_not_evaluable(self):
        eng = BiomechEngine("frontal", "squat")
        lm, wl = body(0.3)
        lm[25] = (lm[25][0], lm[25][1], 0, 0.1)
        self.assertFalse(eng.update(lm, wl, W, H, 0).evaluable)


class RecordedVideoRegressionTests(unittest.TestCase):
    """Validación con los 9 videos etiquetados (ver docs/BIOMECANICA_v3.md)."""

    CASES = [
        ("C_Sen_1", "squat", "lateral", "ok"),
        ("C_Sen_2", "squat", "frontal", "ok"),
        ("C_Sen_3", "squat", "frontal", "ok"),
        ("C_Pes_1", "deadlift", "frontal", "ok"),
        ("I_Sent_VR_1", "squat", "frontal", "valgus"),
        ("I_Sent_VR_2", "squat", "frontal", "valgus"),
        ("I_Sent_VR_3", "squat", "frontal", "valgus"),
        ("I_Sent_EA_1", "squat", "lateral", "back"),
    ]

    @classmethod
    def setUpClass(cls):
        try:
            import numpy  # noqa: F401
        except ImportError:
            raise unittest.SkipTest("numpy no disponible")

    def replay(self, name, exercise, role):
        import numpy as np
        d = np.load(FIX / f"{name}.npz")
        lm, wl, fps = d["lm"].astype(float), d["wl"].astype(float), float(d["fps"])
        h, w = (int(v) for v in d["wh"])
        eng = BiomechEngine(role, exercise)
        faults = []
        for i in range(len(lm)):
            if np.isnan(lm[i, 0, 0]):
                eng.update(None, None, w, h, i / fps)
                continue
            r = eng.update([tuple(p) for p in lm[i]], [tuple(p) for p in wl[i]], w, h, i / fps)
            faults += r.faults
        return eng, faults

    def test_labelled_videos(self):
        for name, ex, role, expected in self.CASES:
            for mode in (role, "auto"):
                with self.subTest(video=name, mode=mode):
                    eng, faults = self.replay(name, ex, mode)
                    codes = {f.code for f in faults}
                    if expected == "ok":
                        self.assertEqual(faults, [], f"falso positivo en {name}")
                        self.assertGreaterEqual(eng.reps, 1)
                    elif expected == "valgus":
                        self.assertIn("valgus", codes)
                    else:
                        self.assertTrue(codes & {"trunk_lean", "hip_shoot"})


if __name__ == "__main__":
    unittest.main()
