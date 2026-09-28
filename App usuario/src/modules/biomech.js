// ══════════════════════════════════════════════════════════════
//  POSSYS · Motor biomecánico v3 (navegador)
//  Port 1:1 de Estacion/biomech.py — mismos parámetros y reglas.
//  Si cambias un umbral aquí, cámbialo también en biomech.py (y viceversa);
//  tests/test_biomechanics.py valida los umbrales con videos etiquetados.
//
//  • Valgo: FPPA (Frontal Plane Projection Angle) + KASR (knee-to-ankle
//    separation ratio) en PÍXELES, con lado medial relativo a la línea media.
//  • Tronco: landmarks 3D (poseWorldLandmarks) con eje vertical calibrado de pie.
//  • Fases con histéresis, persistencia temporal, 1 alerta por tipo y repetición.
//  • Vista automática (frontal / lateral / diagonal): cada regla solo se evalúa
//    en la vista que la permite.
// ══════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  const L_SH = 11, R_SH = 12, L_HIP = 23, R_HIP = 24, L_KNEE = 25, R_KNEE = 26, L_ANK = 27, R_ANK = 28;

  const CFG = {
    min_vis: 0.5, rep_enter: 0.12, rep_exit: 0.06, bottom_drop: 0.03, eval_depth: 0.15,
    fppa_valgus: 12.0, thigh_min_ratio: 0.6,
    kasr_min: 0.90, kasr_open_min: 1.10, kasr_depth: 0.30, kasr_drop: 0.20,
    persist_ms: 160,
    trunk_tibia_max: 15.0, squat_knee_eval: 130.0, hip_shoot_trunk: 8.0, hip_shoot_depth: 0.10,
    dl_trunk_max: 60.0, dl_knee_straight: 150.0, rdl_trunk_max: 85.0,
    yaw_frontal: 15.0, yaw_lateral: 40.0, view_frontal: 0.45, view_lateral: 0.30,
  };
  const FRONTAL_EXERCISES = new Set(['squat', 'lunge', 'deadlift', 'deadlift_rom']);
  // La sentadilla frontal usa las mismas reglas que la sentadilla ('press' es su clave antigua)
  const EXERCISE_ALIASES = { front_squat: 'squat', press: 'squat' };

  // ── utilidades ──
  const vis = (lm, i) => (lm && lm[i]) ? (lm[i].visibility == null ? 1 : lm[i].visibility) : 0;
  const px = (lm, i, w, h) => [lm[i].x * w, lm[i].y * h];
  const w3 = (lm, i) => [lm[i].x, lm[i].y, lm[i].z || 0];
  const sub = (a, b) => a.map((v, k) => v - b[k]);
  const mid = (a, b) => a.map((v, k) => (v + b[k]) / 2);
  const norm = v => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
  const DEG = 180 / Math.PI;

  function angleDeg(a, b, c) {
    const v1 = sub(a, b), v2 = sub(c, b), n1 = norm(v1), n2 = norm(v2);
    if (n1 < 1e-9 || n2 < 1e-9) return 180;
    return Math.acos(Math.max(-1, Math.min(1, dot(v1, v2) / (n1 * n2)))) * DEG;
  }
  function angleBetween(v1, v2) {
    const n1 = norm(v1), n2 = norm(v2);
    if (n1 < 1e-9 || n2 < 1e-9) return 0;
    return Math.acos(Math.max(-1, Math.min(1, dot(v1, v2) / (n1 * n2)))) * DEG;
  }
  // + = rodilla medial (valgo), − = lateral. Independiente de espejo/lado.
  function fppaSigned(hip, knee, ankle, midX) {
    const base = 180 - angleDeg(hip, knee, ankle);
    const dy = ankle[1] - hip[1];
    if (Math.abs(dy) < 1e-6) return 0;
    const t = (knee[1] - hip[1]) / dy;
    const xLine = hip[0] + (ankle[0] - hip[0]) * t;
    const off = knee[0] - xLine;
    const medial = (off > 0) === ((midX - hip[0]) > 0);
    return medial ? base : -base;
  }

  class StandHeight {            // mediana de 7 + máximo móvil de 6 s
    constructor() { this.buf = []; this.hist = []; this.ref = null; }
    depth(raw, t) {
      this.buf.push(Math.max(1, raw)); if (this.buf.length > 7) this.buf.shift();
      if (this.buf.length < 5) return null;
      const v = [...this.buf].sort((a, b) => a - b)[this.buf.length >> 1];
      this.hist.push([t, v]);
      while (this.hist.length && t - this.hist[0][0] > 6.0) this.hist.shift();
      this.ref = Math.max(...this.hist.map(x => x[1]));
      return Math.max(0, Math.min(1, 1 - v / this.ref));
    }
  }
  class Median {
    constructor(n = 5) { this.n = n; this.buf = []; }
    push(v) {
      if (v == null) return null;
      this.buf.push(v); if (this.buf.length > this.n) this.buf.shift();
      return [...this.buf].sort((a, b) => a - b)[this.buf.length >> 1];
    }
  }

  class Engine {
    constructor(role = 'auto', exercise = 'squat', cfg = {}) {
      this.role = role; this.exercise = EXERCISE_ALIASES[exercise] || exercise; this.cfg = Object.assign({}, CFG, cfg);
      this.reset();
    }
    reset() {
      this.hipH = new StandHeight(); this.shH = new StandHeight();
      this.standThigh = null; this.kasr0 = null; this.up = null;
      this.reps = 0; this.inRep = false; this.maxDepth = 0; this.phase = 'standing';
      this.alerted = new Set(); this.since = {}; this.bottomTrunk = null; this.bottomDepth = null;
      this.viewVotes = []; this.mFl = new Median(); this.mFr = new Median(); this.mKasr = new Median();
    }
    setExercise(ex) { ex = EXERCISE_ALIASES[ex] || ex; if (ex !== this.exercise) { this.exercise = ex; this.reset(); } }

    classifyView(lm, world, w, h) {
      const c = this.cfg;
      if (Math.min(vis(lm, L_SH), vis(lm, R_SH), vis(lm, L_HIP), vis(lm, R_HIP)) < 0.3) return 'unknown';
      let v;
      if (world && world.length >= 25) {
        let yaw = 0;
        for (const [a, b] of [[L_SH, R_SH], [L_HIP, R_HIP]]) {
          const d = sub(w3(world, b), w3(world, a));
          yaw += Math.atan2(Math.abs(d[2]), Math.abs(d[0]) + 1e-9) * DEG / 2;
        }
        v = yaw < c.yaw_frontal ? 'frontal' : yaw > c.yaw_lateral ? 'lateral' : 'diagonal';
      } else {
        const ls = px(lm, L_SH, w, h), rs = px(lm, R_SH, w, h), lh = px(lm, L_HIP, w, h), rh = px(lm, R_HIP, w, h);
        const torso = norm(sub(mid(ls, rs), mid(lh, rh)));
        if (torso < 1) return 'unknown';
        const r = Math.abs(ls[0] - rs[0]) / torso;
        v = r >= c.view_frontal ? 'frontal' : r <= c.view_lateral ? 'lateral' : 'diagonal';
      }
      this.viewVotes.push(v); if (this.viewVotes.length > 15) this.viewVotes.shift();
      const cnt = {}; let best = v;
      for (const x of this.viewVotes) { cnt[x] = (cnt[x] || 0) + 1; if (cnt[x] > (cnt[best] || 0)) best = x; }
      return best;
    }
    held(code, cond, t) {
      if (!cond) { delete this.since[code]; return false; }
      if (this.since[code] == null) this.since[code] = t;
      return (t - this.since[code]) * 1000 >= this.cfg.persist_ms;
    }
    emit(res, code, kind, message, detail) {
      if (this.alerted.has(code)) return;
      this.alerted.add(code);
      res.faults.push({ kind, code, message, detail });
    }
    nearSide(lm) {
      const lv = [L_SH, L_HIP, L_KNEE, L_ANK].reduce((s, i) => s + vis(lm, i), 0);
      const rv = [R_SH, R_HIP, R_KNEE, R_ANK].reduce((s, i) => s + vis(lm, i), 0);
      return lv >= rv ? { sh: L_SH, hip: L_HIP, knee: L_KNEE, ank: L_ANK } : { sh: R_SH, hip: R_HIP, knee: R_KNEE, ank: R_ANK };
    }

    // lm/world: arrays de 33 {x,y,z,visibility}; w,h: tamaño REAL del frame en px; t: segundos
    update(lm, world, w, h, t) {
      const c = this.cfg;
      const res = { view: 'unknown', evaluable: false, phase: this.phase, depth: 0, reps: this.reps,
                    kneeBad: false, backBad: false, faults: [], metrics: {} };
      if (!lm || lm.length < 29) { this.since = {}; return res; }
      const view = this.classifyView(lm, world, w, h);
      res.view = view;
      const side = this.nearSide(lm);
      const sag = view === 'lateral' || view === 'diagonal';
      const need = sag ? [side.sh, side.hip, side.knee, side.ank] : [L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANK, R_ANK, L_SH, R_SH];
      if (Math.min(...need.map(i => vis(lm, i))) < c.min_vis) { this.since = {}; return res; }
      res.evaluable = true;

      const lh = px(lm, L_HIP, w, h), rh = px(lm, R_HIP, w, h), lk = px(lm, L_KNEE, w, h), rk = px(lm, R_KNEE, w, h);
      const la = px(lm, L_ANK, w, h), ra = px(lm, R_ANK, w, h);
      let hipY, shY, ankY;
      if (sag) { hipY = px(lm, side.hip, w, h)[1]; shY = px(lm, side.sh, w, h)[1]; ankY = px(lm, side.ank, w, h)[1]; }
      else { hipY = (lh[1] + rh[1]) / 2; ankY = (la[1] + ra[1]) / 2; shY = (px(lm, L_SH, w, h)[1] + px(lm, R_SH, w, h)[1]) / 2; }
      const hipDepth = this.hipH.depth(ankY - hipY, t);
      const shDepth = this.shH.depth(ankY - shY, t);
      if (hipDepth == null || shDepth == null) return res;
      const repDepth = (this.exercise === 'deadlift' || this.exercise === 'deadlift_rom') ? shDepth : hipDepth;
      res.depth = Math.round(repDepth * 1000) / 1000;
      this.updatePhase(repDepth);
      const depth = hipDepth;
      const standing = repDepth < c.rep_exit && !this.inRep;

      let trunk = null, tibia = null, knee = null;
      if (world && world.length >= 29) {
        let sh3 = mid(w3(world, L_SH), w3(world, R_SH)), hp3 = mid(w3(world, L_HIP), w3(world, R_HIP));
        let kn3 = mid(w3(world, L_KNEE), w3(world, R_KNEE)), an3 = mid(w3(world, L_ANK), w3(world, R_ANK));
        if (sag) { sh3 = w3(world, side.sh); hp3 = w3(world, side.hip); kn3 = w3(world, side.knee); an3 = w3(world, side.ank); }
        if (standing) {
          const axis = sub(sh3, an3), n = norm(axis);
          if (n > 1e-6) {
            const a = axis.map(x => x / n);
            this.up = this.up ? this.up.map((u, k) => 0.9 * u + 0.1 * a[k]) : a;
          }
        }
        const up = this.up || [0, -1, 0];
        trunk = angleBetween(sub(sh3, hp3), up);
        tibia = angleBetween(sub(kn3, an3), up);
        knee = angleDeg(hp3, kn3, an3);
        Object.assign(res.metrics, { trunk: +trunk.toFixed(1), tibia: +tibia.toFixed(1), knee: +knee.toFixed(1) });
      }
      if (view === 'frontal' && (this.role === 'frontal' || this.role === 'auto') && FRONTAL_EXERCISES.has(this.exercise))
        this.evalFrontal(res, lh, rh, lk, rk, la, ra, depth, standing, t);
      if (sag && (this.role === 'lateral' || this.role === 'auto') && trunk != null)
        this.evalSagittal(res, trunk, tibia, knee, depth, t);
      if (!this.inRep) this.since = {};
      res.reps = this.reps; res.phase = this.phase;
      return res;
    }

    updatePhase(depth) {
      const c = this.cfg;
      if (!this.inRep) {
        if (depth >= c.rep_enter) {
          this.inRep = true; this.maxDepth = depth; this.phase = 'descending';
          this.alerted.clear(); this.bottomTrunk = null; this.bottomDepth = null;
        } else this.phase = 'standing';
        return;
      }
      if (depth > this.maxDepth) {
        this.maxDepth = depth;
        if (this.phase === 'ascending' && depth > (this.bottomDepth || 0)) this.phase = 'descending';
      } else if (this.phase === 'descending' && depth < this.maxDepth - c.bottom_drop) {
        this.phase = 'ascending'; this.bottomDepth = this.maxDepth;
      }
      if (depth < c.rep_exit) {
        this.inRep = false;
        if (this.maxDepth >= c.rep_enter + 0.03) this.reps += 1;
        this.phase = 'standing';
      }
    }

    evalFrontal(res, lh, rh, lk, rk, la, ra, depth, standing, t) {
      const c = this.cfg;
      const midX = (lh[0] + rh[0]) / 2;
      const fl = this.mFl.push(fppaSigned(lh, lk, la, midX));
      const fr = this.mFr.push(fppaSigned(rh, rk, ra, midX));
      const ankW = Math.abs(la[0] - ra[0]);
      const kasr = this.mKasr.push(ankW > 1 ? Math.abs(lk[0] - rk[0]) / ankW : null);
      const thigh = (norm(sub(lh, lk)) + norm(sub(rh, rk))) / 2;
      if (standing) {
        this.standThigh = this.standThigh == null ? thigh : 0.9 * this.standThigh + 0.1 * thigh;
        if (kasr != null) this.kasr0 = this.kasr0 == null ? kasr : 0.9 * this.kasr0 + 0.1 * kasr;
      }
      Object.assign(res.metrics, { fppa_l: +fl.toFixed(1), fppa_r: +fr.toFixed(1), kasr: kasr != null ? +kasr.toFixed(2) : null });
      if (!this.inRep || depth < c.eval_depth) { delete this.since.valgus; return; }
      const reasons = [];
      const thighOk = this.standThigh == null || thigh >= c.thigh_min_ratio * this.standThigh;
      const worst = Math.max(fl, fr);
      if (thighOk && worst >= c.fppa_valgus) reasons.push(`FPPA ${Math.round(worst)}°`);
      if (kasr != null && depth >= c.kasr_depth && kasr < c.kasr_min && (this.kasr0 == null || kasr < this.kasr0 * c.kasr_open_min))
        reasons.push(`KASR ${kasr.toFixed(2)}`);
      if (kasr != null && this.kasr0 && kasr < this.kasr0 * (1 - c.kasr_drop))
        reasons.push(`rodillas se juntan ${Math.round(100 * (1 - kasr / this.kasr0))}%`);
      const bad = this.held('valgus', reasons.length > 0, t);
      res.kneeBad = bad;
      if (bad) this.emit(res, 'valgus', 'knee', 'Rodillas hacia dentro (valgo)',
        { reasons, fppa_l: +fl.toFixed(1), fppa_r: +fr.toFixed(1), kasr: kasr != null ? +kasr.toFixed(2) : null, phase: this.phase });
    }

    evalSagittal(res, trunk, tibia, knee, depth, t) {
      const c = this.cfg, ex = this.exercise;
      if (!this.inRep) return;
      const found = [];
      if (ex === 'squat' || ex === 'lunge') {
        const diff = trunk - tibia;
        res.metrics.trunk_tibia = +diff.toFixed(1);
        if (knee < c.squat_knee_eval && this.held('trunk_lean', diff > c.trunk_tibia_max, t))
          found.push(['trunk_lean', 'Tronco demasiado inclinado: sube el pecho', { trunk: Math.round(trunk), tibia: Math.round(tibia), diff: Math.round(diff) }]);
        if (this.phase === 'descending' && depth >= this.maxDepth - 0.01) this.bottomTrunk = trunk;
        if (this.phase === 'ascending' && this.bottomTrunk != null && this.bottomDepth) {
          const rose = this.bottomDepth - depth;
          const cond = trunk - this.bottomTrunk >= c.hip_shoot_trunk && rose >= c.hip_shoot_depth;
          if (this.held('hip_shoot', cond, t))
            found.push(['hip_shoot', 'La cadera sube antes que el pecho', { trunk: Math.round(trunk), bottom_trunk: Math.round(this.bottomTrunk) }]);
        }
      } else if (ex === 'deadlift' || ex === 'deadlift_rom') {
        const limit = ex === 'deadlift_rom' ? c.rdl_trunk_max : c.dl_trunk_max;
        const cond = trunk > limit && (ex === 'deadlift_rom' || knee > c.dl_knee_straight);
        if (this.held('dl_stiff_back', cond, t))
          found.push(['dl_stiff_back', ex === 'deadlift'
            ? 'Tronco casi horizontal con piernas rígidas: flexiona rodillas y mantén la espalda neutra'
            : 'Inclinación excesiva del tronco en peso muerto rumano', { trunk: Math.round(trunk), knee: Math.round(knee) }]);
      }
      for (const [code, msg, det] of found) { res.backBad = true; this.emit(res, code, 'back', msg, det); }
    }
  }

  const api = { Engine, CFG, fppaSigned, angleDeg };
  root.PossysBiomech = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
