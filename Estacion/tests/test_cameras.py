import tempfile
from contextlib import ExitStack
import unittest
from pathlib import Path
from unittest.mock import patch
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import main
import numpy as np
from session import StationSession

class PoseStub:
    def process(self, _frame): return []
    def close(self): pass

class CamerasTests(unittest.TestCase):
    def test_two_workers_count_frames_without_pose(self):
        self._video_workers()

    @unittest.skipUnless((Path(__file__).resolve().parents[1] / 'models/pose_landmarker_lite.task').exists(), 'Modelo local requerido para prueba de inferencia')
    def test_two_real_tasks_workers(self):
        self._video_workers(real=True)

    def _video_workers(self, real=False):
        with tempfile.TemporaryDirectory() as directory:
            video = str(Path(directory) / 'test.avi')
            writer = main.cv2.VideoWriter(video, main.cv2.VideoWriter_fourcc(*'MJPG'), 10, (64, 64))
            self.assertTrue(writer.isOpened())
            for _ in range(5): writer.write(np.zeros((64, 64, 3), dtype=np.uint8))
            writer.release()
            session = StationSession()
            session.start()
            counts = {'frontal': 0, 'lateral': 0}
            workers = {}
            class App:
                def on_frame(self, role, bad):
                    session.on_frame(role, bad)
                    counts[role] += 1
                    if counts[role] >= 3: workers[role].stop()
                def on_posture(self, role, bad): session.on_posture(role, bad)
            app = App()
            with ExitStack() as patches:
                patches.enter_context(patch.object(main, 'HAS_SOLUTIONS', not real))
                if not real:
                    patches.enter_context(patch.object(main.CameraWorker, '_SolutionsBackend', PoseStub))
                for role in counts:
                    workers[role] = main.CameraWorker(video, role, app, lambda: 'squat', lambda: True, lambda: False)
                for worker in workers.values(): worker.start()
                for worker in workers.values():
                    worker.join(timeout=10)
                    self.assertFalse(worker.is_alive())
                    self.assertFalse(hasattr(worker, '_logged_err'), 'MediaPipe debe procesar los frames sin excepción')
            self.assertEqual(counts, {'frontal': 3, 'lateral': 3})
            self.assertEqual(session.snapshot().total_frames, 6)
            self.assertEqual(session.snapshot().back_alerts, 0)

if __name__ == '__main__': unittest.main()
