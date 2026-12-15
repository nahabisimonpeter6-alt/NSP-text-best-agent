import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from abilities import Abilities, _app_fallback


class Modes(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.agent = Abilities(Path(d.name), lambda: {})

    def test_local_timer(self):
        name, args, _ = self.agent.route("set a timer for 5 minutes")
        self.assertEqual(name, "set_reminder")
        self.assertTrue(self.agent.execute(name, args)["ok"])

    def test_web_disabled(self):
        a = self.agent
        for tool in ["web_search", "read_webpage", "open_url"]:
            self.assertNotIn(tool, [t["name"] for t in a.tool_specs()])
            self.assertIn("Web access is off", a.execute(tool, {})["say"])
        self.assertFalse(_app_fallback("youtube", False)["ok"])

    @patch("abilities.web_search")
    def test_web_enabled_then_disabled(self, search):
        a = self.agent
        search.return_value = {"ok": True, "items": [{"url": "https://example.org"}]}
        a.settings.update({"web": True})
        name, args, _ = a.route("search the web for Kampala")
        self.assertTrue(a.execute(name, args)["ok"])
        search.assert_called_once()
        a.settings.update({"web": False})
        self.assertFalse(a.open_result(1)["ok"])

    def test_local_app(self):
        self.assertEqual(self.agent.route("open calculator")[0], "open_app")
