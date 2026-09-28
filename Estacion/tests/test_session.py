import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from session import StationSession

class SessionTests(unittest.TestCase):
    def test_count_all_analyzed_frames(self):
        s = StationSession()
        s.start()
        for _ in range(8):
            s.on_frame('frontal', False)
        self.assertEqual(s.snapshot().total_frames, 8)
        self.assertEqual(s.snapshot().knee_alerts, 0)

    def test_debounce_and_stop_after_three_consecutive_alerts(self):
        s = StationSession()
        s.start()
        self.assertTrue(s.record_alert('knee', {'detail': 'prueba'}, now=10))
        self.assertFalse(s.record_alert('knee', {}, now=11))
        self.assertTrue(s.record_alert('knee', {}, now=14))
        self.assertFalse(s.snapshot().paused)
        self.assertTrue(s.record_alert('back', {}, now=18))
        self.assertTrue(s.snapshot().paused)
        self.assertTrue(s.snapshot().stop_triggered)
        s.resume()
        self.assertEqual(s.snapshot().cumulative_alerts, 0)
        self.assertFalse(s.snapshot().paused)

    def test_a_single_good_frame_does_not_clear_the_streak(self):
        # Entre repeticiones casi siempre hay algún frame con buena postura
        # (p. ej. arriba de la sentadilla). Un solo frame así NO debe borrar
        # la racha, o el protocolo de alto casi nunca se dispararía en un
        # entrenamiento real.
        s = StationSession()
        s.start()
        self.assertTrue(s.record_alert('knee', {}, now=0))
        s.on_frame('frontal', False, now=0.2)
        s.on_frame('lateral', False, now=0.2)
        self.assertTrue(s.record_alert('knee', {}, now=3))
        s.on_frame('frontal', False, now=3.2)
        s.on_frame('lateral', False, now=3.2)
        self.assertTrue(s.record_alert('knee', {}, now=6))
        self.assertTrue(s.snapshot().paused)
        self.assertTrue(s.snapshot().stop_triggered)

    def test_sustained_good_posture_clears_the_streak(self):
        s = StationSession()
        s.start()
        self.assertTrue(s.record_alert('knee', {}, now=0))
        self.assertTrue(s.record_alert('knee', {}, now=3))
        # Postura correcta sostenida (más que recovery_hold): sí cuenta como
        # recuperación real y limpia el conteo.
        s.on_frame('frontal', False, now=6)
        s.on_frame('lateral', False, now=6)
        s.on_frame('frontal', False, now=6 + s.recovery_hold + 0.1)
        s.on_frame('lateral', False, now=6 + s.recovery_hold + 0.1)
        self.assertEqual(s.snapshot().cumulative_alerts, 0)
        self.assertTrue(s.record_alert('knee', {}, now=6 + s.recovery_hold + 1))
        self.assertFalse(s.snapshot().paused)

    def test_disabled_monitoring_does_not_record(self):
        s = StationSession()
        s.on_frame('frontal', False)
        self.assertFalse(s.record_alert('back', {}))
        self.assertEqual(s.snapshot().total_frames, 0)

if __name__ == '__main__':
    unittest.main()
