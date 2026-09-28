"""biomech.js (app móvil) debe dar exactamente las mismas alertas que biomech.py."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from biomech import BiomechEngine  # noqa: E402

JS = HERE.parents[1] / "App usuario" / "src" / "modules" / "biomech.js"
CASES = [("C_Sen_2", "squat"), ("I_Sent_VR_3", "squat"), ("I_Sent_EA_1", "squat")]

NODE_SCRIPT = r"""
const {Engine}=require(process.argv[1]); const d=require(process.argv[2]);
const obj=f=>f&&f.map(p=>({x:p[0],y:p[1],z:p[2],visibility:p[3]}));
const e=new Engine('auto',d.ex); const out=[];
d.lm.forEach((f,i)=>{const r=e.update(obj(f),obj(d.wl[i]),d.w,d.h,i/d.fps); r.faults.forEach(x=>out.push([i,x.code]));});
console.log(JSON.stringify({faults:out,reps:e.reps}));
"""


@unittest.skipIf(shutil.which("node") is None, "Node.js no instalado")
class JsParityTests(unittest.TestCase):
    def test_same_alerts_as_python(self):
        import numpy as np
        for name, ex in CASES:
            with self.subTest(video=name):
                d = np.load(HERE / "fixtures" / f"{name}.npz")
                lm, wl, fps = d["lm"].astype(float), d["wl"].astype(float), float(d["fps"])
                h, w = (int(v) for v in d["wh"])
                frames = [None if np.isnan(f[0, 0]) else [[round(float(v), 5) for v in p] for p in f] for f in lm]
                wframes = [None if np.isnan(f[0, 0]) else [[round(float(v), 5) for v in p] for p in f] for f in wl]
                eng, py = BiomechEngine("auto", ex), []
                for i, (f, g) in enumerate(zip(frames, wframes)):
                    r = eng.update([tuple(p) for p in f] if f else None, [tuple(p) for p in g] if g else None, w, h, i / fps)
                    py += [[i, x.code] for x in r.faults]
                with tempfile.TemporaryDirectory() as tmp:
                    data = Path(tmp) / "d.json"
                    data.write_text(json.dumps({"ex": ex, "w": w, "h": h, "fps": fps, "lm": frames, "wl": wframes}))
                    out = subprocess.run(["node", "-e", NODE_SCRIPT, str(JS), str(data)],
                                         capture_output=True, text=True, check=True).stdout
                js = json.loads(out)
                self.assertEqual(js["faults"], py)
                self.assertEqual(js["reps"], eng.reps)


if __name__ == "__main__":
    unittest.main()
