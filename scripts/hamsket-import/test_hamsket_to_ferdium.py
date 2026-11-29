"""Tests for hamsket_to_ferdium. Run: python -I -B test_hamsket_to_ferdium.py

Optional environment:
  FERDIUM_RECIPES_DIR   directory holding the recipe folders (default:
                        <repo>/recipes/recipes when the submodule is checked out)
  HAMSKET_SERVICES_LIST path of Hamsket's app/store/ServicesList.js
"""

import contextlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import hamsket_to_ferdium as h

FIXTURES = HERE / "fixtures"
FULL = FIXTURES / "backup-full.json"


def recipes_dir():
    env = os.environ.get("FERDIUM_RECIPES_DIR")
    for cand in (Path(env) if env else None, HERE.parent.parent / "recipes" / "recipes"):
        if cand and cand.is_dir() and any(cand.iterdir()):
            return cand
    return None


def run_cli(*args):
    """Run main() quietly and return its exit code."""
    sink = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        return h.main([str(a) for a in args])


def settings_of(service):
    return json.loads(service["settings"])


class ConvertTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name) / "export.ferdium-data"

    def convert_full(self, **kw):
        data = json.loads(FULL.read_text(encoding="utf-8"))
        return h.convert(data, seed=1, **kw)

    def by_name(self, result):
        return {s["name"]: s for s in result.services}

    def test_export_shape(self):
        r = self.convert_full()
        self.assertEqual(set(r.export), {"username", "mail", "services", "workspaces"})
        self.assertEqual(r.export["workspaces"], [])
        for s in r.export["services"]:
            self.assertEqual(set(s), {"serviceId", "name", "recipeId", "settings"})
            self.assertIsInstance(s["settings"], str)  # as Ferdium's own export
            self.assertEqual(len(s["serviceId"]), 36)

    def test_round_trip_every_field(self):
        svc = self.by_name(self.convert_full())["Family chat"]
        st = settings_of(svc)
        self.assertEqual(svc["recipeId"], "whatsapp")
        self.assertEqual(st["recipeId"], "whatsapp")
        self.assertIs(st["isEnabled"], True)
        self.assertIs(st["isMuted"], True)
        self.assertIs(st["isNotificationEnabled"], False)
        self.assertIs(st["isBadgeEnabled"], False)
        self.assertEqual(st["userAgentPref"], "Mozilla/5.0 (X11; Linux x86_64) DemoAgent/1.0")
        self.assertNotIn("customUrl", st)  # default URL, the recipe's own is used
        self.assertNotIn("team", st)

    def test_report_lists_what_is_not_carried(self):
        rep = self.convert_full().report
        self.assertIn("logins, cookies and sessions", rep)
        for needle in ("custom_js", "custom_css", "js_unread", "align='right'",
                       "zoomLevel=2", "tabname=false", "trust=true",
                       "slowed_timers=false", "os_override='linux'",
                       "chrome_version='120.0.0.0'", "includeInGlobalUnreadCounter=false",
                       "passive_event_listeners=false", "custom_css_complex",
                       "custom icon (logo)", "'futureOption'"):
            self.assertIn(needle, rep)

    def test_unknown_type_is_custom_website(self):
        svc = self.by_name(self.convert_full())["Unknown thing"]
        self.assertEqual(svc["recipeId"], h.CUSTOM_RECIPE)
        self.assertEqual(settings_of(svc)["customUrl"], "https://future.example.net/")
        self.assertIn("futureapp", self.convert_full().report)

    def test_custom_type_is_custom_website_without_fallback_note(self):
        svc = self.by_name(self.convert_full())["Büro Café 日本"]
        self.assertEqual(svc["recipeId"], h.CUSTOM_RECIPE)
        self.assertEqual(settings_of(svc)["customUrl"], "https://intranet.example.org/portal")
        self.assertNotIn("'custom' (", self.convert_full().report)

    def test_team_url_and_custom_url(self):
        r = self.by_name(self.convert_full())
        slack = settings_of(r["Demo workspace"])
        self.assertEqual((r["Demo workspace"]["recipeId"], slack["team"]), ("slack", "acme-demo"))
        self.assertNotIn("customUrl", slack)
        mm = settings_of(r["Self-hosted chat"])
        self.assertEqual(r["Self-hosted chat"]["recipeId"], "mattermost")
        self.assertEqual(mm["customUrl"], "https://chat.example.org/team")
        el = settings_of(r["Matrix"])  # type "Element": looked up case-insensitively
        self.assertEqual(r["Matrix"]["recipeId"], "element")
        self.assertEqual(el["customUrl"], "https://matrix.example.org/")

    def test_customised_url_without_recipe_option_falls_back(self):
        svc = self.by_name(self.convert_full())["Company wall"]  # workplace on facebook.com
        self.assertEqual(svc["recipeId"], h.CUSTOM_RECIPE)
        self.assertEqual(settings_of(svc)["customUrl"], "https://example-co.facebook.com/")

    def test_order_is_stable_and_gap_free(self):
        r = self.convert_full()
        orders = [settings_of(s)["order"] for s in r.services]
        self.assertEqual(orders, list(range(len(orders))))
        names = [s["name"] for s in r.services]
        self.assertEqual(names, [
            "Demo workspace", "Self-hosted chat", "Büro Café 日本", "Unknown thing",
            "Family chat", "Inbox (tie with position 5)",  # tie: input order
            "Company wall", "Matrix", "Mail",
        ])
        again = [s["name"] for s in self.convert_full().services]
        self.assertEqual(names, again)

    def test_disabled_service(self):
        st = settings_of(self.by_name(self.convert_full())["Mail"])
        self.assertIs(st["isEnabled"], False)

    def test_seed_makes_ids_reproducible_and_distinct(self):
        a = [s["serviceId"] for s in self.convert_full().services]
        b = [s["serviceId"] for s in self.convert_full().services]
        self.assertEqual(a, b)
        self.assertEqual(len(set(a)), len(a))
        data = json.loads(FULL.read_text(encoding="utf-8"))
        c = [s["serviceId"] for s in h.convert(data).services]
        d = [s["serviceId"] for s in h.convert(data).services]
        self.assertNotEqual(c, d)

    def test_extra_map_overrides_and_adds(self):
        extra = h.load_extra_map(FIXTURES / "extra-map.json")
        data = json.loads(FULL.read_text(encoding="utf-8"))
        r = h.convert(data, extra, seed=1)
        names = {s["name"]: s for s in r.services}
        self.assertEqual(names["Unknown thing"]["recipeId"], "future-recipe")
        self.assertEqual(settings_of(names["Unknown thing"])["customUrl"],
                         "https://future.example.net/")

    def test_empty_backup(self):
        r = h.convert([], seed=1)
        self.assertEqual(r.export["services"], [])

    def test_non_ascii_round_trip_on_disk(self):
        src = Path(self.tmp.name) / "b.json"
        src.write_text(json.dumps([{"type": "whatsapp", "name": "Café Ünï 日本語 🚀"}],
                                  ensure_ascii=True), encoding="utf-8")
        self.assertEqual(run_cli(src, "-o", self.out, "--seed", 3), 0)
        raw = self.out.read_bytes()
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"))
        self.assertNotIn(b"\r", raw)
        data = json.loads(raw.decode("utf-8"))
        self.assertEqual(data["services"][0]["name"], "Café Ünï 日本語 🚀")
        self.assertIn("Café Ünï 日本語 🚀", raw.decode("utf-8"))  # not \u-escaped
        self.assertEqual(settings_of(data["services"][0])["name"], "Café Ünï 日本語 🚀")


class CliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.out = self.dir / "export.ferdium-data"

    def malformed(self, content, name="in.json"):
        src = self.dir / name
        src.write_bytes(content if isinstance(content, bytes) else content.encode("utf-8"))
        return src

    def test_full_run_writes_everything(self):
        rep = self.dir / "report.txt"
        code = run_cli(FULL, "-o", self.out, "--report", rep, "--seed", "7")
        self.assertEqual(code, 0)
        data = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(len(data["services"]), 9)
        self.assertIn("logins, cookies and sessions", rep.read_text(encoding="utf-8"))

    def test_custom_js_css_files_written(self):
        run_cli(FULL, "-o", self.out, "--seed", "7")
        custom = Path(str(self.out) + ".custom")
        files = sorted(p.name for p in custom.iterdir())
        self.assertIn("02-Büro Café 日本.css", files)
        self.assertIn("04-Family chat.js", files)
        self.assertIn("04-Family chat.css", files)
        self.assertEqual(len(files), 3)
        js = (custom / "04-Family chat.js").read_bytes()
        self.assertEqual(js, b"document.title = 'demo';\nconsole.log('whatsapp');\n")
        self.assertIn(".custom/04-Family chat.js", run_report(FULL))

    def test_output_is_deterministic_with_seed(self):
        a, b = self.dir / "a.ferdium-data", self.dir / "b.ferdium-data"
        run_cli(FULL, "-o", a, "--seed", "5")
        run_cli(FULL, "-o", b, "--seed", "5")
        self.assertEqual(a.read_bytes(), b.read_bytes())

    def test_malformed_inputs_exit_2_and_write_nothing(self):
        cases = {
            "not json": "this is not json",
            "wrong shape": FIXTURES.joinpath("backup-malformed.json").read_text(encoding="utf-8"),
            "item not object": '["whatsapp"]',
            "missing type": '[{"name": "x"}]',
            "bad bool": '[{"type": "whatsapp", "muted": "yes"}]',
            "bad position": '[{"type": "whatsapp", "position": "first"}]',
            "bad string": '[{"type": "whatsapp", "name": 5}]',
            "deeply nested": "[" * 100000,
        }
        for label, content in cases.items():
            with self.subTest(label):
                src = self.malformed(content)
                self.assertEqual(run_cli(src, "-o", self.out), 2)
                self.assertFalse(self.out.exists())
                self.assertFalse(Path(str(self.out) + ".custom").exists())

    def test_invalid_utf8_and_missing_file(self):
        src = self.malformed(b"[\xff\xfe]")
        self.assertEqual(run_cli(src, "-o", self.out), 2)
        self.assertEqual(run_cli(self.dir / "nope.json", "-o", self.out), 2)
        self.assertFalse(self.out.exists())

    def test_bad_map_exits_2(self):
        for content in ('["a"]', '{"x": 5}', '{"x": ""}', "nope"):
            with self.subTest(content):
                m = self.malformed(content, "map.json")
                self.assertEqual(run_cli(FULL, "-o", self.out, "--map", m), 2)
                self.assertFalse(self.out.exists())

    def test_utf8_bom_input_is_accepted(self):
        src = self.malformed(b"\xef\xbb\xbf" + b'[{"type": "whatsapp"}]')
        self.assertEqual(run_cli(src, "-o", self.out), 0)
        self.assertFalse(self.out.read_bytes().startswith(b"\xef\xbb\xbf"))


def run_report(path):
    return h.convert(json.loads(Path(path).read_text(encoding="utf-8")), seed=1).report


class TableTests(unittest.TestCase):
    def test_every_recipe_id_exists(self):
        rdir = recipes_dir()
        if rdir is None:
            print("NOTE: recipes directory not found (set FERDIUM_RECIPES_DIR); "
                  "recipe-id check skipped")
            self.skipTest("no recipes directory")
        have = {p.name for p in rdir.iterdir() if p.is_dir()}
        used = {r for _u, r in h.HAMSKET_TYPES.values() if r}
        used |= set(h.RECIPE_URL_OPTIONS)
        used.add(h.CUSTOM_RECIPE)
        self.assertEqual(sorted(used - have), [])

    def test_recipe_url_options_match_package_json(self):
        rdir = recipes_dir()
        if rdir is None:
            self.skipTest("no recipes directory")
        for rid, (custom, suffix) in h.RECIPE_URL_OPTIONS.items():
            cfg = json.loads((rdir / rid / "package.json").read_text(encoding="utf-8"))["config"]
            self.assertEqual(bool(cfg.get("hasCustomUrl")), custom, rid)
            self.assertEqual(cfg.get("urlInputSuffix") if cfg.get("hasTeamId") else None,
                             suffix, rid)

    def test_table_matches_hamsket_service_list(self):
        path = os.environ.get("HAMSKET_SERVICES_LIST")
        if not path or not Path(path).is_file():
            self.skipTest("HAMSKET_SERVICES_LIST not set")
        text = Path(path).read_text(encoding="utf-8")
        ids = re.findall(r"^\s*,?\s*id:\s*'([^']+)'", text, flags=re.MULTILINE)
        self.assertEqual(sorted(i.lower() for i in ids), sorted(h.HAMSKET_TYPES))

    def test_table_size_and_fallbacks(self):
        mapped = [t for t, (_u, r) in h.HAMSKET_TYPES.items() if r]
        self.assertEqual(len(h.HAMSKET_TYPES), 76)
        self.assertGreaterEqual(len(mapped), 50)

    def test_keys_are_lowercase(self):
        self.assertTrue(all(k == k.lower() for k in h.HAMSKET_TYPES))


if __name__ == "__main__":
    unittest.main(verbosity=2)
