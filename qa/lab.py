"""One local ephemeral MySQL per suite. Never borrow an existing service."""
from contextlib import contextmanager
from pathlib import Path
import os
import secrets
import shutil
import socket
import subprocess as sp
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
WIN = os.name == "nt"
FLAGS = sp.CREATE_NO_WINDOW if WIN else 0
MVN = "mvnw.cmd" if WIN else "mvnw"


def clean():
    allowed = set(("systemdrive programdata allusersprofile systemroot windir comspec path pathext programfiles programfiles(x86) "
                   "localappdata appdata userprofile homedrive homepath java_home home "
                   "tmpdir tmp temp lang lc_all playwright_browsers_path").split())
    env = {k: v for k, v in os.environ.items() if k.lower() in allowed}
    env.update(CI="true", TZ="Asia/Kuala_Lumpur", PYTHONUTF8="1")
    if WIN:
        base = Path(os.environ["LOCALAPPDATA"]) / "Programs/DevTools"
        env["PATH"] = os.pathsep.join([str(d) for d in base.glob("*/bin")] + [env["PATH"]])
    return env


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return str(sock.getsockname()[1])


@contextmanager
def sandbox():
    env = clean()
    decoder = shutil.which("ffmpeg", path=env["PATH"])
    if not decoder:
        raise RuntimeError("Install FFmpeg before starting the suite")
    env["AI_FFMPEG_PATH"] = decoder
    server, client = [shutil.which(exe, path=env["PATH"]) for exe in ("mysqld", "mysql")]
    if not server or not client:
        raise RuntimeError("Add MySQL server and client to PATH")
    with tempfile.TemporaryDirectory(prefix="spark-qa-") as tmp:
        root = Path(tmp).resolve()
        data = root / "mysql"
        port = free_port()
        args = [server, "--no-defaults", f"--datadir={data}", "--innodb-native-foreign-keys=ON"]
        client_args = [client, "--no-defaults", "--no-login-paths", "--protocol=TCP", "--host=127.0.0.1",
                       "--user=root", "--port=" + port, "--connect-timeout=2", "-BN"]
        env.update(DB_HOST="127.0.0.1", DB_PORT=port, DB_USERNAME="root",
                   MS_QA_DIR=str(data), MS_QA_PORT=port, JWT_SECRET=secrets.token_hex(48),
                   APP_STORAGE_ROOT=str(root / "storage"))
        if not WIN:
            args.extend([f"--socket={root}/qa.sock", f"--pid-file={root}/qa.pid"])
        with (root / "init.log").open("w") as log:
            sp.run([*args, "--initialize-insecure"], cwd=root, env=env, stdout=log,
                   stderr=sp.STDOUT, check=True, creationflags=FLAGS)
            db = sp.Popen([*args, "--bind-address=127.0.0.1", "--port=" + port, "--mysqlx=0",
                           "--secure-file-priv=NULL", "--local-infile=OFF", "--skip-log-bin",
                           "--innodb-buffer-pool-size=256M", "--innodb-flush-log-at-trx-commit=2"],
                          cwd=root, env=env, stdout=log, stderr=sp.STDOUT, creationflags=FLAGS)
            def query(sql):
                return sp.run(client_args, input=sql, cwd=root, env=env, capture_output=True,
                              text=True, timeout=10, creationflags=FLAGS)
            verified = False
            try:
                for _ in range(100):
                    if db.poll() is not None:
                        raise RuntimeError("Disposable MySQL startup failed")
                    result = query("SELECT @@datadir, @@bind_address, @@port, @@innodb_native_foreign_keys")
                    if result.returncode == 0:
                        directory, host, tcp, native = result.stdout.strip().split("\t")
                        if Path(directory) != data or (host, tcp, native) != ("127.0.0.1", port, "1"):
                            raise RuntimeError("Refusing foreign database")
                        break
                    time.sleep(.25)
                else:
                    raise RuntimeError("Disposable MySQL startup timed out")
                password = secrets.token_hex(24)
                if query("ALTER USER 'root'@'localhost' IDENTIFIED BY '" + password + "';").returncode:
                    raise RuntimeError("Failed to secure disposable server")
                env.update(DB_PASSWORD=password, MYSQL_PWD=password)
                verified = True
                yield env
            finally:
                try:
                    if verified and db.poll() is None:
                        query("SHUTDOWN")
                        db.wait(20)
                finally:
                    if db.poll() is None:
                        db.kill()
                        db.wait(10)
    if root.exists():
        raise RuntimeError("Lab cleanup incomplete")
    print("Lab removed, MySQL process stopped", flush=True)


def backend(env, *args):
    base = ROOT / "backend"
    env = dict(env, SPRING_CONFIG_LOCATION="classpath:/")
    return sp.run([str(base / MVN), "-Pcoverage", *args, "verify"], env=env, cwd=base,
                  creationflags=FLAGS).returncode


if __name__ == "__main__":
    import sys
    with sandbox() as isolated:
        code = backend(isolated, *sys.argv[1:])
    sys.exit(code)
