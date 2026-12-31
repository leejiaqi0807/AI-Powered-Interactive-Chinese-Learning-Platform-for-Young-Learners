"""Offline administrator custody and monitor preparation. No network or database access."""
import argparse
import ast
import base64
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import tempfile
import time

MONITOR_HASH = "d4c93206385460448b308e962885524f7373f8e9b7fd258d5404fe50c4823286"
URGENT = r"MS_ADMIN_SECURITY event=ADMIN_(?:DEVICE_MISMATCH|SESSION_REPLAY|PROOF_LOCKED|RESCUE_STARTED|PASSWORD_RECOVERED|EMAIL_CHANGED|DISABLED)\b"
REVIEW = r"MS_ADMIN_SECURITY event=ADMIN_(?:NEW_DEVICE|FACTOR_ACTIVATED|PASSWORD_RESET|PASSWORD_CHANGED|CREATED|REACTIVATED|REPLACE_STARTED)\b"


def exclusive(path, data):
    # Never overwrite an existing live key, ticket, or monitor.
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())


def private(directory):
    if not directory.is_absolute() or not directory.is_dir() or directory.is_symlink():
        raise ValueError("Choose an existing, absolute, private directory")
    if os.name != "posix" or directory.stat().st_uid != os.geteuid() or directory.stat().st_mode & 0o077:
        raise ValueError("Use a private owner-only POSIX directory")


def new_key(directory):
    exclusive(directory / 'factor.key', base64.b64encode(secrets.token_bytes(32)))


def proven_copy(directory, escrow):
    source = directory / 'factor.key'
    if (source.samefile(escrow) or escrow.resolve().is_relative_to(directory.resolve()) or
            source.is_symlink() or escrow.is_symlink()):
        raise ValueError("Use a separate custody copy")
    key = base64.b64decode(source.read_bytes().strip(), validate=True)
    if len(key) != 32 or not hmac.compare_digest(key, base64.b64decode(escrow.read_bytes().strip(), validate=True)):
        raise ValueError("Escrow verification failed")


def permit(directory, delivery, uid, version):
    if uid <= 0 or version < 0 or delivery.resolve().is_relative_to(directory.resolve()):
        raise ValueError("Check account id, generation and separate delivery directory")
    raw = secrets.token_urlsafe(32).encode("ascii")
    expires = int(time.time()) + 900
    digest = hashlib.sha256(raw).hexdigest()
    path = directory / (str(uid) + ".permit")
    if path.exists():
        raise ValueError("Retire the previous permit before issuing another")
    exclusive(delivery, raw)
    exclusive(path, f"{version} {expires} {digest}".encode("ascii"))


def admin_alerts(history):
    recent = history[-5:]
    urgent = any(row.get('admin_urgent', 0) for row in recent)
    review = any(row.get('admin_review', 0) for row in recent)
    return {('P1', 'admin_security'): bool(urgent), ('P2', 'admin_security'): bool(review and not urgent)}


def transform(source):
    import inspect
    if hashlib.sha256(source).hexdigest() != MONITOR_HASH:
        raise ValueError("Unknown monitor revision. Reconcile with the running collector before use.")
    content = source.decode("utf8")
    anchors = {
        # Keep publishing if a future optional signal appears, without dropping the heartbeat.
        " assert len(batch)<=150\n cloud.request(": " for offset in range(0,len(batch),150):\n  cloud.request(",
        "{'timeSeries':batch}": "{'timeSeries':batch[offset:offset+150]}",
        " for key in rules:m[key]=0": f" rules.update(admin_urgent={URGENT!r}, admin_review={REVIEW!r})\n for key in rules:m[key]=0",
        "def alarms(m,h):": inspect.getsource(admin_alerts) + "\ndef alarms(m,h):",
        "\n cost_alarms(m,h,a)": "\n cost_alarms(m,h,a)\n a.update(admin_alerts(h))",
        # Keep the two counters local. 121 signals, 26 existing alarms, 2 additional alarms, 1 heartbeat.
        "for k,v in m.items()]+[series('alarm'": "for k,v in m.items() if k not in ('admin_urgent','admin_review')]+[series('alarm'",
    }
    for old, new in anchors.items():
        if content.count(old) != 1:
            raise ValueError("Monitor layout changed")
        content = content.replace(old, new)
    ast.parse(content)
    return content.encode('utf8')


def verify():
    import prepare_admin_backup
    if len(prepare_admin_backup.check()) != 10:
        raise RuntimeError("Missing backup mount checks")
    with tempfile.TemporaryDirectory(prefix="admin-proof-") as tmp:
        directory = Path(tmp) / 'private'
        directory.mkdir(mode=0o700)
        new_key(directory)
        try:
            new_key(directory)
        except FileExistsError:
            pass
        else:
            raise RuntimeError("Key overwrite")
        backup = Path(tmp) / 'escrow'
        exclusive(backup, (directory/'factor.key').read_bytes())
        proven_copy(directory, backup)
        delivery = Path(tmp) / 'owner'
        permit(directory, delivery, 1, 3)
        version, end, proof = (directory/'1.permit').read_text().split()
        if version != '3' or not 895 <= int(end)-int(time.time()) <= 900 or not hmac.compare_digest(
                hashlib.sha256(delivery.read_bytes()).hexdigest(), proof):
            raise RuntimeError("Permit check failed")
    normal = {'admin_review': len(re.findall(REVIEW, 'MS_ADMIN_SECURITY event=ADMIN_NEW_DEVICE'))}
    lock = {'admin_urgent': len(re.findall(URGENT, 'MS_ADMIN_SECURITY event=ADMIN_PROOF_LOCKED'))}
    for history, expected in [([{}], (False, False)), ([normal], (False, True)),
                              ([normal, lock], (True, False)), ([lock]+[{}]*4, (True, False)),
                              ([lock]+[{}]*5, (False, False))]:
        if tuple(admin_alerts(history).values()) != expected:
            raise RuntimeError("Administrator alert check failed")
    return "passed"


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="task", required=True)
    sub.add_parser("selftest")
    monitor = sub.add_parser("prepare-monitor")
    monitor.add_argument("original", type=Path)
    monitor.add_argument("output", type=Path)
    init = sub.add_parser("new-key")
    init.add_argument("directory", type=Path)
    ticket = sub.add_parser("permit")
    ticket.add_argument("directory", type=Path)
    ticket.add_argument("escrow", type=Path)
    ticket.add_argument("delivery", type=Path)
    ticket.add_argument("user_id", type=int)
    ticket.add_argument("session_version", type=int)
    args = parser.parse_args()
    if args.task == 'selftest':
        verify()
    elif args.task == 'prepare-monitor':
        exclusive(args.output, transform(args.original.read_bytes()))
    else:
        private(args.directory)
        if args.task == 'new-key':
            new_key(args.directory)
        else:
            private(args.delivery.parent)
            private(args.escrow.parent)
            proven_copy(args.directory, args.escrow)
            permit(args.directory, args.delivery, args.user_id, args.session_version)
    print("Verified. No credentials displayed.")
