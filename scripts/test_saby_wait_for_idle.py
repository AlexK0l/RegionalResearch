"""Offline deployment guards. No browser, HTTP, systemd or Git required."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("installer", Path(__file__).with_name("saby-verified-names-vps.py"))
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class WaitForIdle(unittest.TestCase):
    initial = dict(state="active", latest=True, idle=False, alone=True, scope="fixture", full=12, attempts=14)
    done = dict(initial, state="completed", idle=True, attempts=18)

    def simulate(self, answers, start=None, seconds=100):
        with patch.object(installer, "probe", side_effect=answers) as probe, \
                patch.object(installer.time, "sleep"), patch("builtins.print"), \
                patch.object(installer, "run", side_effect=AssertionError):
            result = installer.wait_for_target("fixture", start or self.initial, seconds=seconds)
            if answers:
                self.assertTrue(all(call.kwargs == {"poll": True} for call in probe.call_args_list[:-1]))
                self.assertEqual(probe.call_args_list[-1].kwargs, {})
            else:
                probe.assert_not_called()
            return result

    def test_waits_until_target_finished_and_queue_empty(self):
        self.assertEqual(self.simulate([self.initial, dict(self.done,idle=False), self.done, self.done]), self.done)

    def test_no_wait_for_already_finished_or_shared_queue(self):
        for state in (self.done, dict(self.initial,alone=False)):
            self.assertEqual(self.simulate([], start=state), state)

    def test_does_not_follow_new_work(self):
        for key in ("latest", "alone"):
            with self.assertRaisesRegex(RuntimeError, "QUEUE_CHANGED"):
                self.simulate([dict(self.initial, **{key:False})])

    def test_no_retry_for_interruption_or_failure(self):
        for state in ("interrupted", "failed", "cancelled", "waiting"):
            with self.assertRaisesRegex(RuntimeError, "TARGET_STOPPED"):
                self.simulate([dict(self.initial,state=state)])

    def test_rechecks_scope_progress_and_idleness(self):
        for change in (dict(scope="other"), dict(full=11), dict(attempts=13),
                       dict(idle=False), dict(latest=False), dict(state="active")):
            with self.assertRaisesRegex(RuntimeError, "CONTINUATION_CHANGED"):
                self.simulate([self.done, dict(self.done, **change)])

    def test_timeout_has_no_server_action(self):
        with self.assertRaisesRegex(RuntimeError, "WAIT_TIMEOUT"):
            self.simulate([], seconds=0)


if __name__ == "__main__":
    unittest.main()
