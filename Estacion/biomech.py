"""POSSYS · Motor biomecánico v3 (compartido con App usuario/src/modules/biomech.js).

Cambios frente a v2 (ver docs/BIOMECANICA_v3.md):
  * Valgo por FPPA (Frontal Plane Projection Angle) y KASR (knee-to-ankle
    separation ratio), métricas 2D validadas clínicamente, calculadas en
    PÍXELES (no en coordenadas normalizadas, que deforman los ángulos con la
    relación de aspecto) y con el lado medial definido respecto a la línea
    media del cuerpo (funciona con imagen espejada).
  * Solo se evalúa dentro de una repetición (profundidad >= umbral), con
    persistencia temporal y como máximo UNA alerta por tipo y repetición.
  * Tronco con landmarks 3D (world) calibrados con la postura de pie, así la
    inclinación de la cámara no se suma al ángulo. Regla tronco–tibia para
    sentadilla, "cadera se dispara" en el ascenso y piernas rígidas con tronco
    horizontal en peso muerto.
  * Visibilidad mínima por landmark y clasificación automática de la vista
    (frontal / lateral) para no evaluar reglas en una vista que no las permite.

Entrada por frame: `update(lm, world, width, height, t)` donde lm y world son
secuencias de 33 elementos con atributos x, y, z, visibility (o tuplas).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Optional

# ── Índices MediaPipe ──
NOSE = 0
L_SH, R_SH = 11, 12
L_HIP, R_HIP = 23, 24
L_KNEE, R_KNEE = 25, 26
L_ANK, R_ANK = 27, 28

# ── Parámetros (todos en un solo lugar; mismos valores en biomech.js) ──
CFG = {
    "min_vis": 0.5,              # visibilidad mínima de los landmarks usados
    "rep_enter": 0.12,           # profundidad que abre una repetición
    "rep_exit": 0.06,            # profundidad que la cierra (histéresis)
    "bottom_drop": 0.03,         # retroceso desde el máximo = inicio del ascenso
    "eval_depth": 0.15,          # profundidad mínima para evaluar valgo
    "fppa_valgus": 12.0,         # grados de FPPA medial (rodilla hacia dentro)
    "thigh_min_ratio": 0.6,      # muslo proyectado mínimo para confiar en FPPA
    "kasr_min": 0.90,            # rodillas más juntas que 90 % de los tobillos…
    "kasr_open_min": 1.10,       # …y abiertas menos de 10 % respecto a de pie
    "kasr_depth": 0.30,          # profundidad desde la que aplica kasr_min
    "kasr_drop": 0.20,           # caída relativa de KASR vs. de pie
    "persist_ms": 160,           # tiempo sostenido para confirmar un fallo
    "trunk_tibia_max": 15.0,     # sentadilla: tronco más inclinado que tibia
    "squat_knee_eval": 130.0,    # evaluar tronco solo con rodilla < 130°
    "hip_shoot_trunk": 8.0,      # ascenso: el tronco se inclina 8° más…
    "hip_shoot_depth": 0.10,     # …mientras la cadera ya subió 10 %
    "dl_trunk_max": 60.0,        # peso muerto: tronco > 60° de la vertical…
    "dl_knee_straight": 150.0,   # …con rodillas casi extendidas
    "rdl_trunk_max": 85.0,       # rumano: tolera más inclinación
    "yaw_frontal": 15.0,         # giro medido (3D) por debajo = cámara frontal
    "yaw_lateral": 40.0,         # por encima = lateral; entre ambos = diagonal
    "view_frontal": 0.45,        # respaldo 2D: ancho hombros / largo tronco
    "view_lateral": 0.30,
}

FRONTAL_EXERCISES = {"squat", "lunge", "deadlift", "deadlift_rom"}
# La sentadilla frontal usa las mismas reglas que la sentadilla ("press" es su clave antigua)
EXERCISE_ALIASES = {"front_squat": "squat", "press": "squat"}


# ───────────────────────── utilidades ─────────────────────────
def _get(p, k):
    if isinstance(p, (tuple, list)):
        return p[{"x": 0, "y": 1, "z": 2, "visibility": 3}[k]] if len(p) > 3 or k != "visibility" else 1.0
    return getattr(p, k, 1.0 if k == "visibility" else 0.0)


def _vis(lm, idx):
    if lm is None or idx >= len(lm) or lm[idx] is None:
        return 0.0
    v = _get(lm[idx], "visibility")
    return 1.0 if v is None else float(v)


def _px(lm, idx, w, h):
    return (_get(lm[idx], "x") * w, _get(lm[idx], "y") * h)


def _w3(lm, idx):
    return (_get(lm[idx], "x"), _get(lm[idx], "y"), _get(lm[idx], "z"))


def _sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def _mid(a, b):
    return tuple((x + y) / 2 for x, y in zip(a, b))


def _norm(v):
    return math.sqrt(sum(x * x for x in v))


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def angle_deg(a, b, c):
    """Ángulo ABC (vértice B) en grados; funciona en 2D o 3D."""
    v1, v2 = _sub(a, b), _sub(c, b)
    n1, n2 = _norm(v1), _norm(v2)
    if n1 < 1e-9 or n2 < 1e-9:
        return 180.0
    return math.degrees(math.acos(max(-1.0, min(1.0, _dot(v1, v2) / (n1 * n2)))))


def angle_between(v1, v2):
    n1, n2 = _norm(v1), _norm(v2)
    if n1 < 1e-9 or n2 < 1e-9:
        return 0.0
    return math.degrees(math.acos(max(-1.0, min(1.0, _dot(v1, v2) / (n1 * n2)))))


def fppa_signed(hip, knee, ankle, mid_x):
    """FPPA en grados: + = rodilla medial (valgo), − = lateral (varo).

    180 − ángulo(cadera, rodilla, tobillo) en el plano de la imagen. El signo se
    obtiene comparando el desplazamiento de la rodilla respecto a la recta
    cadera→tobillo con la dirección de la línea media del cuerpo, por lo que no
    depende de qué lado es izquierdo/derecho ni de si la imagen está espejada.
    """
    base = 180.0 - angle_deg(hip, knee, ankle)
    dy = ankle[1] - hip[1]
    if abs(dy) < 1e-6:
        return 0.0
    t = (knee[1] - hip[1]) / dy
    x_line = hip[0] + (ankle[0] - hip[0]) * t
    off = knee[0] - x_line
    toward_mid = mid_x - hip[0]
    medial = (off > 0) == (toward_mid > 0)
    return base if medial else -base


class OneEuro:
    """One Euro Filter (Casiez et al., CHI 2012)."""

    def __init__(self, min_cutoff=1.0, beta=0.02, d_cutoff=1.0):
        self.min_cutoff, self.beta, self.d_cutoff = min_cutoff, beta, d_cutoff
        self.x = None
        self.dx = 0.0
        self.t = None

    @staticmethod
    def _alpha(cutoff, dt):
        tau = 1.0 / (2 * math.pi * cutoff)
        return 1.0 / (1.0 + tau / dt)

    def __call__(self, x, t):
        if self.x is None:
            self.x, self.t = x, t
            return x
        dt = max(1e-3, t - self.t)
        self.t = t
        dx = (x - self.x) / dt
        a_d = self._alpha(self.d_cutoff, dt)
        self.dx = a_d * dx + (1 - a_d) * self.dx
        cutoff = self.min_cutoff + self.beta * abs(self.dx)
        a = self._alpha(cutoff, dt)
        self.x = a * x + (1 - a) * self.x
        return self.x


@dataclass
class _P:
    x: float
    y: float
    z: float
    visibility: float


class LandmarkSmoother:
    """Aplica One Euro a x/y/z de los 33 landmarks (usar si el backend no suaviza)."""

    def __init__(self, min_cutoff=1.5, beta=10.0):
        self._f = [[OneEuro(min_cutoff, beta) for _ in range(3)] for _ in range(33)]

    def __call__(self, lm, t):
        if not lm:
            return lm
        out = []
        for i, p in enumerate(lm[:33]):
            fx, fy, fz = self._f[i]
            out.append(_P(fx(_get(p, "x"), t), fy(_get(p, "y"), t), fz(_get(p, "z"), t), _get(p, "visibility")))
        return out


class _StandHeight:
    """Altura de pie robusta: mediana de 7 frames y máximo móvil de 6 s.

    El máximo móvil olvida lecturas erróneas (p. ej. al entrar a cuadro) y se
    adapta si la persona se acerca o se aleja de la cámara."""

    WINDOW_S = 6.0

    def __init__(self):
        self.buf = []
        self.hist = []          # (t, altura mediana)
        self.ref = None

    def depth(self, raw, t):
        self.buf = (self.buf + [max(1.0, raw)])[-7:]
        if len(self.buf) < 5:
            return None
        v = sorted(self.buf)[len(self.buf) // 2]
        self.hist.append((t, v))
        while self.hist and t - self.hist[0][0] > self.WINDOW_S:
            self.hist.pop(0)
        self.ref = max(x[1] for x in self.hist)
        return max(0.0, min(1.0, 1.0 - v / self.ref))


class _Median:
    def __init__(self, n=5):
        self.n, self.buf = n, []

    def __call__(self, v):
        if v is None:
            return None
        self.buf = (self.buf + [v])[-self.n:]
        return sorted(self.buf)[len(self.buf) // 2]


# ───────────────────────── resultados ─────────────────────────
@dataclass
class Fault:
    kind: str        # "knee" | "back"
    code: str        # valgus | trunk_lean | hip_shoot | dl_stiff_back
    message: str
    detail: dict = field(default_factory=dict)


@dataclass
class FrameResult:
    view: str = "unknown"          # frontal | lateral | diagonal | unknown
    evaluable: bool = False
    phase: str = "standing"        # standing | descending | ascending
    depth: float = 0.0
    reps: int = 0
    knee_bad: bool = False         # fallo de rodilla sostenido en este frame
    back_bad: bool = False
    faults: list = field(default_factory=list)   # alertas NUEVAS (1 por rep y tipo)
    metrics: dict = field(default_factory=dict)


# ───────────────────────── motor ─────────────────────────
class BiomechEngine:
    """Estado por cámara. `role` = frontal | lateral | auto (móvil)."""

    def __init__(self, role: str = "auto", exercise: str = "squat", cfg: Optional[dict] = None):
        self.role = role
        self.exercise = EXERCISE_ALIASES.get(exercise, exercise)
        self.cfg = dict(CFG, **(cfg or {}))
        self.reset()

    def reset(self):
        self._hip_h = _StandHeight()  # altura cadera→tobillo de pie (px)
        self._sh_h = _StandHeight()   # altura hombro→tobillo de pie (px)
        self.stand_thigh = None      # largo de muslo de pie (px)
        self.kasr0 = None            # KASR de pie
        self.up = None               # eje vertical del cuerpo en coords world
        self.reps = 0
        self.in_rep = False
        self.max_depth = 0.0
        self.phase = "standing"
        self._alerted = set()        # códigos ya alertados en la rep actual
        self._since = {}             # código → t en que empezó a cumplirse
        self._bottom_trunk = None
        self._bottom_depth = None
        self._view_votes = []
        self._m_fl, self._m_fr, self._m_kasr = _Median(), _Median(), _Median()

    def set_exercise(self, exercise: str):
        exercise = EXERCISE_ALIASES.get(exercise, exercise)
        if exercise != self.exercise:
            self.exercise = exercise
            self.reset()

    # ── vista ──
    def _classify_view(self, lm, world, w, h):
        """Vista real de la cámara respecto al cuerpo.

        Con landmarks 3D se usa el giro (yaw) de la línea de hombros y caderas
        respecto al plano de la imagen: MediaPipe subestima la profundidad, por
        lo que ~15° medidos equivalen a ~25° reales. Sin 3D se usa la razón
        ancho de hombros / largo de tronco en 2D."""
        if min(_vis(lm, i) for i in (L_SH, R_SH, L_HIP, R_HIP)) < 0.3:
            return "unknown"
        if world is not None and len(world) >= 25:
            yaws = []
            for a_, b_ in ((L_SH, R_SH), (L_HIP, R_HIP)):
                v = _sub(_w3(world, b_), _w3(world, a_))
                yaws.append(math.degrees(math.atan2(abs(v[2]), abs(v[0]) + 1e-9)))
            yaw = sum(yaws) / 2
            v = "frontal" if yaw < self.cfg["yaw_frontal"] else "lateral" if yaw > self.cfg["yaw_lateral"] else "diagonal"
        else:
            ls, rs = _px(lm, L_SH, w, h), _px(lm, R_SH, w, h)
            lh, rh = _px(lm, L_HIP, w, h), _px(lm, R_HIP, w, h)
            torso = _norm(_sub(_mid(ls, rs), _mid(lh, rh)))
            if torso < 1:
                return "unknown"
            r = abs(ls[0] - rs[0]) / torso
            v = "frontal" if r >= self.cfg["view_frontal"] else "lateral" if r <= self.cfg["view_lateral"] else "diagonal"
        self._view_votes = (self._view_votes + [v])[-15:]
        return max(set(self._view_votes), key=self._view_votes.count)

    # ── persistencia ──
    def _held(self, code, cond, t):
        if not cond:
            self._since.pop(code, None)
            return False
        start = self._since.setdefault(code, t)
        return (t - start) * 1000 >= self.cfg["persist_ms"]

    def _emit(self, res, code, kind, msg, detail):
        if code in self._alerted:
            return
        self._alerted.add(code)
        res.faults.append(Fault(kind, code, msg, detail))

    # ── principal ──
    def update(self, lm, world, width, height, t) -> FrameResult:
        c = self.cfg
        res = FrameResult(reps=self.reps, phase=self.phase)
        if not lm or len(lm) < 29:
            self._since.clear()
            return res
        w, h = float(width), float(height)
        view = self._classify_view(lm, world, w, h)
        res.view = view

        legs = (L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANK, R_ANK)
        # En vista lateral basta con la pierna visible
        side = self._near_side(lm)
        if view == "lateral" or view == "diagonal":
            need = (side["sh"], side["hip"], side["knee"], side["ank"])
        else:
            need = legs + (L_SH, R_SH)
        if min(_vis(lm, i) for i in need) < c["min_vis"]:
            self._since.clear()
            return res
        res.evaluable = True

        # ── profundidad (común) ──
        lh, rh = _px(lm, L_HIP, w, h), _px(lm, R_HIP, w, h)
        lk, rk = _px(lm, L_KNEE, w, h), _px(lm, R_KNEE, w, h)
        la, ra = _px(lm, L_ANK, w, h), _px(lm, R_ANK, w, h)
        if view in ("lateral", "diagonal"):
            hip_y = _px(lm, side["hip"], w, h)[1]
            sh_y = _px(lm, side["sh"], w, h)[1]
            ank_y = _px(lm, side["ank"], w, h)[1]
        else:
            hip_y, ank_y = (lh[1] + rh[1]) / 2, (la[1] + ra[1]) / 2
            sh_y = (_px(lm, L_SH, w, h)[1] + _px(lm, R_SH, w, h)[1]) / 2
        hip_depth = self._hip_h.depth(ank_y - hip_y, t)
        sh_depth = self._sh_h.depth(ank_y - sh_y, t)
        if hip_depth is None or sh_depth is None:
            return res                      # calibrando altura de pie
        # En el peso muerto la cadera casi no baja (bisagra): la repetición se
        # sigue con la altura de los hombros. En sentadilla/zancada, con la cadera.
        depth = sh_depth if self.exercise in ("deadlift", "deadlift_rom") else hip_depth
        res.depth = round(depth, 3)
        self._update_phase(depth, res)
        depth = hip_depth                   # para las reglas de rodilla
        standing = depth < c["rep_exit"] and not self.in_rep

        # ── eje vertical 3D calibrado de pie ──
        trunk3 = tibia3 = knee3 = None
        if world is not None and len(world) >= 29:
            sh3 = _mid(_w3(world, L_SH), _w3(world, R_SH))
            hp3 = _mid(_w3(world, L_HIP), _w3(world, R_HIP))
            kn3 = _mid(_w3(world, L_KNEE), _w3(world, R_KNEE))
            an3 = _mid(_w3(world, L_ANK), _w3(world, R_ANK))
            if view in ("lateral", "diagonal"):
                sh3, hp3, kn3, an3 = (_w3(world, side[k]) for k in ("sh", "hip", "knee", "ank"))
            if standing:
                axis = _sub(sh3, an3)
                n = _norm(axis)
                if n > 1e-6:
                    axis = tuple(a / n for a in axis)
                    self.up = axis if self.up is None else tuple(0.9 * u + 0.1 * a for u, a in zip(self.up, axis))
            up = self.up or (0.0, -1.0, 0.0)
            trunk3 = angle_between(_sub(sh3, hp3), up)
            tibia3 = angle_between(_sub(kn3, an3), up)
            knee3 = angle_deg(hp3, kn3, an3)
            res.metrics.update(trunk=round(trunk3, 1), tibia=round(tibia3, 1), knee=round(knee3, 1))

        ex = self.exercise
        if view == "frontal" and self.role in ("frontal", "auto") and ex in FRONTAL_EXERCISES:
            self._eval_frontal(res, lh, rh, lk, rk, la, ra, depth, standing, t)
        if view in ("lateral", "diagonal") and self.role in ("lateral", "auto") and trunk3 is not None:
            self._eval_sagittal(res, trunk3, tibia3, knee3, depth, t)
        if not self.in_rep:
            # fuera de repetición no hay fallos sostenidos
            self._since.clear()
        res.reps = self.reps
        res.phase = self.phase
        return res

    def _near_side(self, lm):
        lv = sum(_vis(lm, i) for i in (L_SH, L_HIP, L_KNEE, L_ANK))
        rv = sum(_vis(lm, i) for i in (R_SH, R_HIP, R_KNEE, R_ANK))
        if lv >= rv:
            return {"sh": L_SH, "hip": L_HIP, "knee": L_KNEE, "ank": L_ANK}
        return {"sh": R_SH, "hip": R_HIP, "knee": R_KNEE, "ank": R_ANK}

    def _update_phase(self, depth, res):
        c = self.cfg
        if not self.in_rep:
            if depth >= c["rep_enter"]:
                self.in_rep = True
                self.max_depth = depth
                self.phase = "descending"
                self._alerted.clear()
                self._bottom_trunk = None
                self._bottom_depth = None
            else:
                self.phase = "standing"
            return
        if depth > self.max_depth:
            self.max_depth = depth
            if self.phase == "ascending" and depth > (self._bottom_depth or 0):
                self.phase = "descending"
        elif self.phase == "descending" and depth < self.max_depth - c["bottom_drop"]:
            self.phase = "ascending"
            self._bottom_depth = self.max_depth
        if depth < c["rep_exit"]:
            self.in_rep = False
            if self.max_depth >= c["rep_enter"] + 0.03:
                self.reps += 1
            self.phase = "standing"

    # ── rodilla (vista frontal) ──
    def _eval_frontal(self, res, lh, rh, lk, rk, la, ra, depth, standing, t):
        c = self.cfg
        mid_x = (lh[0] + rh[0]) / 2
        fl = self._m_fl(fppa_signed(lh, lk, la, mid_x))
        fr = self._m_fr(fppa_signed(rh, rk, ra, mid_x))
        ank_w = abs(la[0] - ra[0])
        kasr = self._m_kasr(abs(lk[0] - rk[0]) / ank_w if ank_w > 1 else None)
        thigh = (_norm(_sub(lh, lk)) + _norm(_sub(rh, rk))) / 2
        if standing:
            self.stand_thigh = thigh if self.stand_thigh is None else 0.9 * self.stand_thigh + 0.1 * thigh
            if kasr is not None:
                self.kasr0 = kasr if self.kasr0 is None else 0.9 * self.kasr0 + 0.1 * kasr
        res.metrics.update(fppa_l=round(fl, 1), fppa_r=round(fr, 1),
                           kasr=round(kasr, 2) if kasr is not None else None)
        if not self.in_rep or depth < c["eval_depth"]:
            self._since.pop("valgus", None)
            return
        reasons = []
        thigh_ok = self.stand_thigh is None or thigh >= c["thigh_min_ratio"] * self.stand_thigh
        worst = max(fl, fr)
        if thigh_ok and worst >= c["fppa_valgus"]:
            reasons.append(f"FPPA {worst:.0f}°")
        # Rodillas que no acompañan a los pies: KASR bajo en absoluto Y sin
        # abrirse respecto a la postura de pie (evita castigar posturas anchas).
        if (kasr is not None and depth >= c["kasr_depth"] and kasr < c["kasr_min"]
                and (self.kasr0 is None or kasr < self.kasr0 * c["kasr_open_min"])):
            reasons.append(f"KASR {kasr:.2f}")
        if kasr is not None and self.kasr0 and kasr < self.kasr0 * (1 - c["kasr_drop"]):
            reasons.append(f"rodillas se juntan {100 * (1 - kasr / self.kasr0):.0f}%")
        bad = self._held("valgus", bool(reasons), t)
        res.knee_bad = bad
        if bad:
            self._emit(res, "valgus", "knee", "Rodillas hacia dentro (valgo)",
                       {"reasons": reasons, "fppa_l": round(fl, 1), "fppa_r": round(fr, 1),
                        "kasr": round(kasr, 2) if kasr is not None else None, "phase": self.phase})

    # ── tronco (vista lateral / diagonal) ──
    def _eval_sagittal(self, res, trunk, tibia, knee, depth, t):
        c = self.cfg
        ex = self.exercise
        if not self.in_rep:
            return
        found = []
        if ex in ("squat", "lunge"):
            diff = trunk - tibia
            res.metrics["trunk_tibia"] = round(diff, 1)
            if knee < c["squat_knee_eval"] and self._held("trunk_lean", diff > c["trunk_tibia_max"], t):
                found.append(("trunk_lean", "Tronco demasiado inclinado: sube el pecho",
                              {"trunk": round(trunk), "tibia": round(tibia), "diff": round(diff)}))
            # cadera se dispara: en el ascenso el tronco se inclina más aunque la cadera ya subió
            if self.phase == "descending" and depth >= self.max_depth - 0.01:
                self._bottom_trunk = trunk
            if self.phase == "ascending" and self._bottom_trunk is not None and self._bottom_depth:
                rose = self._bottom_depth - depth
                cond = trunk - self._bottom_trunk >= c["hip_shoot_trunk"] and rose >= c["hip_shoot_depth"]
                if self._held("hip_shoot", cond, t):
                    found.append(("hip_shoot", "La cadera sube antes que el pecho",
                                  {"trunk": round(trunk), "bottom_trunk": round(self._bottom_trunk)}))
        elif ex in ("deadlift", "deadlift_rom"):
            limit = c["rdl_trunk_max"] if ex == "deadlift_rom" else c["dl_trunk_max"]
            cond = trunk > limit and (ex == "deadlift_rom" or knee > c["dl_knee_straight"])
            if self._held("dl_stiff_back", cond, t):
                msg = ("Tronco casi horizontal con piernas rígidas: flexiona rodillas y mantén la espalda neutra"
                       if ex == "deadlift" else "Inclinación excesiva del tronco en peso muerto rumano")
                found.append(("dl_stiff_back", msg, {"trunk": round(trunk), "knee": round(knee)}))
        for code, msg, det in found:
            res.back_bad = True
            self._emit(res, code, "back", msg, det)
