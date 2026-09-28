import tempfile, time, unittest, sys
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main
import numpy as np

class PoseStub:
    def process(self, _frame): return []
    def close(self): pass

class VideoFileSourceTests(unittest.TestCase):
    """Fuente de archivo: velocidad real, bucle al terminar y rebobinado al iniciar el monitoreo."""
    def test_file_paced_looped_and_rewound(self):
        with tempfile.TemporaryDirectory() as d:
            video = str(Path(d) / 'v.avi')
            w = main.cv2.VideoWriter(video, main.cv2.VideoWriter_fourcc(*'MJPG'), 10, (64, 64))
            for _ in range(10): w.write(np.zeros((64, 64, 3), dtype=np.uint8))   # 1 s a 10 fps
            w.release()
            state = {'analyzing': False}
            frames = []
            positions = []
            class App:
                def on_frame(self, role, bad): frames.append(time.time())
                def on_posture(self, role, bad): pass
            with patch.object(main, 'HAS_SOLUTIONS', True), patch.object(main.CameraWorker, '_SolutionsBackend', PoseStub):
                wk = main.CameraWorker(video, 'lateral', App(), lambda: 'squat', lambda: state['analyzing'], lambda: False)
                orig_read = None
                wk.start()
                time.sleep(1.6)                      # espera: el video ya pasó por el final (bucle)
                pos_before = wk._cap.get(main.cv2.CAP_PROP_POS_FRAMES)
                state['analyzing'] = True            # empieza el monitoreo → rebobina
                time.sleep(0.25)
                pos_after = wk._cap.get(main.cv2.CAP_PROP_POS_FRAMES)
                time.sleep(2.0)                      # 2 s analizando → ~20 frames si va a velocidad real
                wk.stop(); wk.join(timeout=5)
            self.assertFalse(wk.is_alive())
            self.assertLessEqual(pos_after, 4, f'debe rebobinar al iniciar el monitoreo (antes {pos_before}, después {pos_after})')
            n = len(frames)
            self.assertGreaterEqual(n, 15, f'debe seguir entregando frames tras el final del video (bucle); n={n}')
            self.assertLessEqual(n, 30, f'debe ir a velocidad real (~10 fps), no lo más rápido posible; n={n}')

if __name__ == '__main__': unittest.main()
