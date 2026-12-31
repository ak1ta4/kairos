#!/usr/bin/python3
"""Helper local de Kairos para acciones privilegiadas fijas.

Se ejecuta como root bajo systemd socket activation (Accept=yes), con
`python3 -I`. Solo admite operaciones cerradas y devuelve JSON saneado por
stdout; nunca usa shell, stderr no se reenvía y todas las salidas están
acotadas.
"""

from __future__ import annotations

from collections import deque
import ipaddress
import json
import os
import re
import selectors
import subprocess
import sys
import time

MAX_REQUEST_BYTES = 2048
MAX_RESPONSE_BYTES = 48 * 1024
MAX_COMMAND_OUTPUT_BYTES = 24 * 1024
MAX_STATUS_CHARS = 16 * 1024
MAX_LINE_CHARS = 512
MAX_RECENT_BANS = 15
COMMAND_TIMEOUT_SECONDS = 4.0

FAIL2BAN_CLIENT = "/usr/bin/fail2ban-client"
GREP = "/usr/bin/grep"
SYSTEMCTL = "/usr/bin/systemctl"
FAIL2BAN_LOG_FILES = ("/var/log/fail2ban.log", "/var/log/fail2ban.log.1")
JAIL_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$")
SAFE_ENV = {
    "PATH": "/usr/sbin:/usr/bin:/sbin:/bin",
    "LANG": "C",
    "LC_ALL": "C",
}


class ActionError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def write_response(payload: dict) -> None:
    data = (
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")
    if len(data) > MAX_RESPONSE_BYTES:
        data = b'{"ok":false,"error":"response_too_large"}\n'
    try:
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
    except OSError:
        pass


def _run(
    argv: list[str],
    timeout: float = COMMAND_TIMEOUT_SECONDS,
    *,
    max_bytes: int | None = None,
    tail_lines: int | None = None,
):
    try:
        proc = subprocess.Popen(
            argv,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            shell=False,
            close_fds=True,
            env=SAFE_ENV,
        )
    except OSError:
        raise ActionError("operation_failed") from None

    stdout = proc.stdout
    if stdout is None:
        try:
            proc.kill()
        except OSError:
            pass
        raise ActionError("operation_failed")

    fd = stdout.fileno()
    os.set_blocking(fd, False)
    selector = selectors.DefaultSelector()
    selector.register(fd, selectors.EVENT_READ)
    chunks: list[bytes] = []
    collected_lines = deque(maxlen=tail_lines) if tail_lines is not None else None
    pending = bytearray()
    total = 0
    timed_out = False
    too_large = False
    deadline = time.monotonic() + timeout

    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                break
            events = selector.select(min(remaining, 0.1))
            if events:
                try:
                    data = os.read(fd, 8192)
                except BlockingIOError:
                    continue
                if not data:
                    break
                if collected_lines is not None:
                    pending.extend(data)
                    while True:
                        newline_index = pending.find(b"\n")
                        if newline_index < 0:
                            if len(pending) > MAX_LINE_CHARS * 4:
                                del pending[: len(pending) - MAX_LINE_CHARS * 4]
                            break
                        raw_line = bytes(pending[:newline_index]).rstrip(b"\r")
                        del pending[: newline_index + 1]
                        line = raw_line.decode("utf-8", errors="replace")[:MAX_LINE_CHARS]
                        if " Ban " in line:
                            collected_lines.append(line)
                else:
                    total += len(data)
                    if max_bytes is not None and total > max_bytes:
                        too_large = True
                        break
                    chunks.append(data)
            elif proc.poll() is not None:
                break
        if not timed_out and not too_large:
            remaining = max(0.05, deadline - time.monotonic())
            try:
                proc.wait(timeout=remaining)
            except subprocess.TimeoutExpired:
                timed_out = True
    finally:
        selector.close()
        try:
            stdout.close()
        except OSError:
            pass
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
            try:
                proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                pass

    if timed_out:
        raise ActionError("timeout")
    if too_large:
        raise ActionError("output_limit")

    returncode = proc.returncode if proc.returncode is not None else -1
    if collected_lines is not None:
        if pending:
            line = (
                bytes(pending)
                .rstrip(b"\r")
                .decode("utf-8", errors="replace")[:MAX_LINE_CHARS]
            )
            if " Ban " in line:
                collected_lines.append(line)
        return returncode, list(collected_lines)
    return returncode, b"".join(chunks).decode("utf-8", errors="replace")


def run_command(argv: list[str]) -> tuple[int, str]:
    returncode, output = _run(argv, max_bytes=MAX_COMMAND_OUTPUT_BYTES)
    return returncode, output


def run_tail_lines(argv: list[str], lines: int = MAX_RECENT_BANS) -> tuple[int, list[str]]:
    returncode, output = _run(argv, tail_lines=lines)
    return returncode, output


def read_request() -> dict:
    try:
        raw = sys.stdin.buffer.readline(MAX_REQUEST_BYTES + 1)
    except OSError:
        raise ActionError("invalid_request") from None
    if not raw or len(raw) > MAX_REQUEST_BYTES or not raw.endswith(b"\n"):
        raise ActionError("invalid_request")
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ActionError("invalid_request") from None
    if not isinstance(parsed, dict):
        raise ActionError("invalid_request")
    return parsed


def handle_fail2ban_status() -> dict:
    status_code, status_output = run_command([FAIL2BAN_CLIENT, "status", "sshd"])
    _bans_code, recent_bans = run_tail_lines(
        [GREP, "-h", " Ban ", *FAIL2BAN_LOG_FILES], MAX_RECENT_BANS
    )
    if status_code != 0:
        status_output = ""
    return {
        "ok": True,
        "status": status_output[:MAX_STATUS_CHARS],
        "recent_ban_lines": recent_bans[-MAX_RECENT_BANS:],
    }


def handle_fail2ban_unban(request: dict) -> dict:
    if set(request.keys()) != {"action", "ip", "jail"}:
        raise ActionError("invalid_request")
    ip = request.get("ip")
    jail = request.get("jail")
    if not isinstance(ip, str) or not isinstance(jail, str):
        raise ActionError("invalid_request")
    try:
        normalized_ip = str(ipaddress.ip_address(ip))
    except ValueError:
        raise ActionError("invalid_request") from None
    if not JAIL_PATTERN.fullmatch(jail):
        raise ActionError("invalid_request")

    returncode, _ = run_command(
        [FAIL2BAN_CLIENT, "set", jail, "unbanip", normalized_ip]
    )
    if returncode != 0:
        return {"ok": False, "error": "operation_failed"}
    return {"ok": True}


def handle_reboot() -> dict:
    returncode, _ = run_command([SYSTEMCTL, "reboot"])
    if returncode != 0:
        return {"ok": False, "error": "operation_failed"}
    return {"ok": True}


def main() -> int:
    try:
        request = read_request()
        action = request.get("action")
        if action == "fail2ban_status":
            if set(request.keys()) != {"action"}:
                raise ActionError("invalid_request")
            response = handle_fail2ban_status()
        elif action == "fail2ban_unban":
            response = handle_fail2ban_unban(request)
        elif action == "reboot":
            if set(request.keys()) != {"action"}:
                raise ActionError("invalid_request")
            response = handle_reboot()
        else:
            raise ActionError("invalid_request")
        write_response(response)
        return 0
    except ActionError as exc:
        write_response({"ok": False, "error": exc.code})
        return 1
    except Exception:
        write_response({"ok": False, "error": "operation_failed"})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
