#!/usr/bin/env python3
"""PLAN-064 B-A03 / AC-A03 acceptance suite for jade-garden.

Exercises the real `auto-ui-tool --internal-vm-exec-ace` package lane against an
isolated `jade-garden-back.exe` daemon (`JADE_GARDEN_CONFIG_PATH`,
`JADE_GARDEN_DEFAULT_WORKSPACE`, ephemeral `JADE_GARDEN_PORT`):
  1. Cold boot + collection & article creation/edit/save + fresh-restart
     persistence.
  2. Real backend errors (missing article 404 / missing workspace 400 / daemon
     offline) and live daemon restart + `Reconnect` recovery.
  3. Search & article deletion (`file_count` and disk state).
  4. Negative `AUTO_UI_ENGINE=vm` refusal (`VM_SESSION_FATAL`) & clean daemon
     shutdown.
"""

from __future__ import annotations

import json
import os
import pathlib
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.request

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
ACE_DIR = REPO_ROOT / "front" / "ace"
APP_ENTRY = ACE_DIR / "src" / "front" / "app.at"
DEFAULT_TOOL = pathlib.Path(
    r"D:\autostack\plan-artifacts\plan-064\auto-os\build\debug\auto-ui-tool.exe"
)
DEFAULT_DAEMON = (
    REPO_ROOT
    / "back"
    / "server"
    / "target"
    / "release"
    / "jade-garden-back.exe"
)

WELCOME_AD = "---\ntitle: Welcome\n---\n\n# Welcome\nHello Jade.\n"


def resolve_tool_bin() -> pathlib.Path:
    env_bin = os.environ.get("AUTO_UI_ACE_BIN") or os.environ.get("AUTO_UI_TOOL_BIN")
    if env_bin:
        p = pathlib.Path(env_bin)
        if not p.is_file():
            raise FileNotFoundError(f"AUTO_UI_TOOL_BIN not found: {p}")
        return p
    if DEFAULT_TOOL.is_file():
        return DEFAULT_TOOL
    raise FileNotFoundError(
        f"auto-ui-tool.exe not found at {DEFAULT_TOOL}; set AUTO_UI_TOOL_BIN"
    )


def resolve_daemon_bin() -> pathlib.Path:
    env_bin = os.environ.get("JADE_GARDEN_DAEMON_BIN")
    if env_bin:
        p = pathlib.Path(env_bin)
        if not p.is_file():
            raise FileNotFoundError(f"JADE_GARDEN_DAEMON_BIN not found: {p}")
        return p
    if DEFAULT_DAEMON.is_file():
        return DEFAULT_DAEMON
    raise FileNotFoundError(f"jade-garden-back.exe not found at {DEFAULT_DAEMON}")


def pick_ephemeral_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def package_states(ev: dict, instance: int = 0) -> dict:
    sessions = ev.get("sessions") or []
    if not sessions:
        raise AssertionError("evidence missing sessions")
    pkg = sessions[0].get("package_states") or []
    if instance >= len(pkg):
        raise AssertionError(f"missing package_states[{instance}] (len={len(pkg)})")
    return dict(pkg[instance])


def run_ace_jade_garden(
    *,
    daemon_port: int,
    script: str = "",
    hold_ms: int = 45000,
    min_frames: int = 4,
    tick_ms: int = 500,
    engine: str = "ace",
    timeout: int = 240,
) -> tuple[int, str, str, dict | None]:
    tool = resolve_tool_bin()
    tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="jade-garden-ace-ev-"))
    ev_path = tmp_dir / "evidence.json"
    try:
        env = os.environ.copy()
        env["JADE_GARDEN_DAEMON"] = f"http://127.0.0.1:{daemon_port}"
        env["AUTO_UI_ENGINE"] = engine
        env["AUTO_UI_BACK_TOPOLOGY"] = "split"
        env["AUTO_UI_EVIDENCE_PATH"] = str(ev_path)
        env["AUTO_UI_HOLD_MS"] = str(hold_ms)
        env["AUTO_UI_MIN_FRAMES"] = str(min_frames)
        env["AUTO_UI_TICK_INTERVAL_MS"] = str(tick_ms)
        env.pop("AUTO_UI_HEADLESS", None)
        if script:
            env["AUTO_UI_SCRIPT"] = script
        else:
            env.pop("AUTO_UI_SCRIPT", None)

        with tempfile.TemporaryFile() as out_f, tempfile.TemporaryFile() as err_f:
            proc = subprocess.run(
                [str(tool), "--internal-vm-exec-ace", str(APP_ENTRY)],
                cwd=str(ACE_DIR),
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=out_f,
                stderr=err_f,
                timeout=timeout,
            )
            out_f.seek(0)
            err_f.seek(0)
            stdout = out_f.read().decode("utf-8", errors="replace")
            stderr = err_f.read().decode("utf-8", errors="replace")

        ev = None
        if ev_path.is_file():
            ev = json.loads(ev_path.read_text(encoding="utf-8"))
        return proc.returncode, stdout, stderr, ev
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


class JadeGardenAceAcceptanceTests(unittest.TestCase):
    tmp_root: pathlib.Path
    ws_dir: pathlib.Path
    config_path: pathlib.Path
    daemon_port: int
    daemon_proc: subprocess.Popen | None = None
    daemon_exit_code: int | None = None

    s1_rc: int
    s1_out: str
    s1_err: str
    s1_states: dict
    guide_text_s1: str

    s2_rc: int
    s2_err: str
    s2_states: dict

    s3_err_rc: int
    s3_err_states: dict
    s3_ws_err_rc: int
    s3_ws_err_states: dict

    s4_down_rc: int
    s4_down_states: dict

    s5_reconn_rc: int
    s5_reconn_states: dict

    s6_del_rc: int
    s6_del_states: dict
    temp_del_exists_after: bool

    s7_vm_rc: int
    s7_vm_err: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp_root = pathlib.Path(tempfile.mkdtemp(prefix="jade-garden-ace-"))
        cls.ws_dir = cls.tmp_root / "ws"
        (cls.ws_dir / "wiki" / "notes").mkdir(parents=True, exist_ok=True)
        (cls.ws_dir / "wiki" / "notes" / "welcome.ad").write_bytes(
            WELCOME_AD.encode("utf-8")
        )
        cls.config_path = cls.tmp_root / "jade-garden-config.json"
        cls.daemon_port = pick_ephemeral_port()
        try:
            cls._run_sessions()
        except Exception:
            cls.tearDownClass()
            raise

    @classmethod
    def _start_daemon(cls) -> None:
        env = os.environ.copy()
        env["JADE_GARDEN_CONFIG_PATH"] = str(cls.config_path)
        env["JADE_GARDEN_DEFAULT_WORKSPACE"] = str(cls.ws_dir)
        env["JADE_GARDEN_PORT"] = str(cls.daemon_port)
        cls.daemon_proc = subprocess.Popen(
            [str(resolve_daemon_bin())],
            cwd=str(REPO_ROOT),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        for _ in range(40):
            if cls.daemon_proc.poll() is not None:
                raise RuntimeError(
                    f"daemon exited early with {cls.daemon_proc.returncode}"
                )
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{cls.daemon_port}/api/health", timeout=1
                ) as resp:
                    if resp.status == 200:
                        return
            except Exception:
                time.sleep(0.25)
        raise RuntimeError(f"daemon failed health check on port {cls.daemon_port}")

    @classmethod
    def _stop_daemon(cls) -> None:
        proc = cls.daemon_proc
        if proc is not None:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
            cls.daemon_exit_code = proc.returncode
            for stream in (proc.stdout, proc.stderr):
                if stream is not None:
                    stream.close()
            cls.daemon_proc = None

    @classmethod
    def _run_sessions(cls) -> None:
        cls._start_daemon()

        # Session 1: cold boot + create collection + create/edit/save article + search
        s1_script = ",".join(
            [
                "6:send:0:CreateCollection:guides",
                "16:send:0:CreateArticle:guides/ace_guide.ad",
                "26:send:0:EditTitle:ACE Guide Title",
                "36:send:0:EditBody:Updated ACE guide body.",
                "46:send:0:SaveArticle",
                "56:send:0:Search:Updated",
            ]
        )
        cls.s1_rc, cls.s1_out, cls.s1_err, s1_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script=s1_script,
            hold_ms=60000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s1_states = package_states(s1_ev) if s1_ev else {}
        guide_file = cls.ws_dir / "wiki" / "guides" / "ace_guide.ad"
        cls.guide_text_s1 = (
            guide_file.read_text(encoding="utf-8") if guide_file.is_file() else ""
        )

        # Session 2: fresh restart + open persisted article
        cls.s2_rc, _, _, s2_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script="6:send:0:OpenArticle:guides/ace_guide.ad",
            hold_ms=25000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s2_states = package_states(s2_ev) if s2_ev else {}

        # Session 3a: real backend 404 error (missing article)
        cls.s3_err_rc, _, _, s3_err_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script="6:send:0:OpenArticle:does_not_exist.ad",
            hold_ms=20000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s3_err_states = package_states(s3_err_ev) if s3_err_ev else {}

        # Session 3b: real backend 400 error (nonexistent workspace)
        cls.s3_ws_err_rc, _, _, s3_ws_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script="6:send:0:OpenWorkspace:/nonexistent_jade_ws",
            hold_ms=20000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s3_ws_err_states = package_states(s3_ws_ev) if s3_ws_ev else {}

        # Session 4: daemon offline -> connected=False + last_error
        cls._stop_daemon()
        cls.s4_down_rc, _, _, s4_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            hold_ms=15000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s4_down_states = package_states(s4_ev) if s4_ev else {}

        # Session 5: restart daemon on same port -> Reconnect recovers
        cls._start_daemon()
        cls.s5_reconn_rc, _, _, s5_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script="6:send:0:Reconnect,16:send:0:OpenArticle:guides/ace_guide.ad",
            hold_ms=30000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s5_reconn_states = package_states(s5_ev) if s5_ev else {}

        # Session 6: create & delete temporary article
        cls.s6_del_rc, _, _, s6_ev = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            script="6:send:0:CreateArticle:notes/temp_del.ad,16:send:0:DeleteArticle:notes/temp_del.ad",
            hold_ms=30000,
            min_frames=4,
            tick_ms=500,
            engine="ace",
        )
        cls.s6_del_states = package_states(s6_ev) if s6_ev else {}
        cls.temp_del_exists_after = (
            cls.ws_dir / "wiki" / "notes" / "temp_del.ad"
        ).exists()

        # Session 7: negative VM engine refusal
        cls.s7_vm_rc, _, cls.s7_vm_err, _ = run_ace_jade_garden(
            daemon_port=cls.daemon_port,
            hold_ms=5000,
            min_frames=1,
            tick_ms=200,
            engine="vm",
            timeout=120,
        )

        # Clean daemon shutdown
        cls._stop_daemon()

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            cls._stop_daemon()
        finally:
            if getattr(cls, "tmp_root", None) and cls.tmp_root.exists():
                shutil.rmtree(cls.tmp_root, ignore_errors=True)

    def test_01_cold_boot_collection_and_article_read_write_persist(self) -> None:
        self.assertEqual(self.s1_rc, 0, f"session 1 failed:\n{self.s1_err}")
        self.assertEqual(self.s2_rc, 0)
        self.assertRegex(
            self.s1_out + self.s1_err,
            r"\[ace-desktop\] topology: split \(loopback http://127\.0\.0\.1:\d+/apps/checked-desktop\)",
        )
        self.assertTrue(self.s1_states.get("connected"))
        self.assertEqual(self.s1_states.get("last_error"), "")
        self.assertGreaterEqual(self.s1_states.get("save_count", 0), 1)
        self.assertFalse(self.s1_states.get("dirty"))
        self.assertIn("ACE Guide Title", self.guide_text_s1)
        self.assertIn("Updated ACE guide body.", self.guide_text_s1)

        self.assertEqual(self.s2_states.get("active_path"), "guides/ace_guide.ad")
        self.assertEqual(self.s2_states.get("active_title"), "ACE Guide Title")
        self.assertEqual(
            (self.s2_states.get("active_body") or "").strip(),
            "Updated ACE guide body.",
        )
        self.assertEqual(self.s2_states.get("file_count"), 4)

    def test_02_real_backend_error_and_reconnect(self) -> None:
        self.assertEqual(self.s3_err_rc, 0)
        self.assertTrue(self.s3_err_states.get("last_error"))
        self.assertEqual(self.s3_ws_err_rc, 0)
        self.assertTrue(self.s3_ws_err_states.get("last_error"))

        self.assertEqual(self.s4_down_rc, 0)
        self.assertFalse(self.s4_down_states.get("connected"))
        self.assertTrue(self.s4_down_states.get("last_error"))

        self.assertEqual(self.s5_reconn_rc, 0)
        self.assertTrue(self.s5_reconn_states.get("connected"))
        self.assertEqual(self.s5_reconn_states.get("last_error"), "")
        self.assertGreaterEqual(self.s5_reconn_states.get("reconnect_count", 0), 1)
        self.assertEqual(self.s5_reconn_states.get("active_title"), "ACE Guide Title")

    def test_03_search_and_delete_article(self) -> None:
        self.assertGreaterEqual(self.s1_states.get("search_count", 0), 1)
        self.assertEqual(self.s6_del_rc, 0)
        self.assertFalse(self.temp_del_exists_after)
        self.assertEqual(self.s6_del_states.get("file_count"), 4)

    def test_04_vm_engine_refusal_and_daemon_cleanup(self) -> None:
        self.assertNotEqual(self.s7_vm_rc, 0)
        self.assertIn("VM_SESSION_FATAL", self.s7_vm_err)
        self.assertIsNone(self.daemon_proc)
        self.assertIsNotNone(self.daemon_exit_code)


if __name__ == "__main__":
    unittest.main()
