"""Fault/recovery check for a packaged JAR. No credentials, network addresses or database arguments accepted."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPConnection
from pathlib import Path
from threading import Event
import json
import re
import secrets
import subprocess as sp
import sys
import time

import db_custody
import db_release
import lab

HOST = "127.0.0.1"
POOL = 2
ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
CATALOG = "/api/v1/public/categories"
HEALTH = "/api/v1/health"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def until(read, message, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = read()
        if value:
            return value
        time.sleep(.25)
    raise RuntimeError(message)


def isolated(tls):
    # Check the identity again immediately before taking a lock or invalidating any session.
    directory, bind, port, logins = tls.admin(
        "SELECT @@datadir,@@bind_address,@@port,(SELECT COUNT(*) FROM mysql.user"
        " WHERE user='ms_app_a' AND host='127.0.0.1');").split("\t")
    require(tls.base.name.startswith("spark-qa-") and Path(directory).resolve() == tls.data
            and tls.data.parent == tls.base and (bind, port, logins) == (HOST, str(tls.port), "1"),
            "Foreign database refused")


@contextmanager
def hold_catalog(tls):
    isolated(tls)
    client = sp.Popen(tls._options(tls._owner) + ["--unbuffered"], cwd=tls.base, env=lab.clean(),
                      stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.DEVNULL, creationflags=lab.FLAGS)
    try:
        client.stdin.write(b"LOCK TABLES mslab.learning_categories WRITE;\n")
        client.stdin.flush()
        until(lambda: client.poll() is None and lock_count(tls, "root", "GRANTED") >= 1,
              "Synthetic table lock not acquired")
        yield
    finally:
        try:
            client.communicate(b"UNLOCK TABLES;\n",timeout=6)
        except sp.TimeoutExpired:
            client.kill()
            client.communicate(timeout=5)
        require(client.returncode == 0, "Synthetic lock client failed")


def lock_count(tls, owner, status):
    require((owner, status) in {("root", "GRANTED"), ("ms_app_a", "PENDING")}, "Not a lab lock")
    return int(tls.admin(
        "SELECT COUNT(DISTINCT t.thread_id) FROM performance_schema.metadata_locks l "
        "JOIN performance_schema.threads t ON t.thread_id=l.owner_thread_id "
        "WHERE l.object_schema='mslab' AND l.object_name='learning_categories' "
        f"AND t.processlist_user='{owner}' AND l.lock_status='{status}';"))


@contextmanager
def runtime_unavailable(tls):
    isolated(tls)
    sessions = (" FROM performance_schema.threads WHERE type='FOREGROUND' "
                "AND processlist_user='ms_app_a' AND processlist_db='mslab'")
    who = "'ms_app_a'@'127.0.0.1'"
    check = "SELECT account_locked FROM mysql.user WHERE user='ms_app_a' AND host='127.0.0.1';"
    require(tls.admin(check) == "N", "Lab login did not start unlocked")
    until(lambda: tls.admin("SELECT COUNT(*)" + sessions + " AND processlist_command='Sleep';") == str(POOL),
          "No idle runtime pool")
    try:
        tls.admin("ALTER USER " + who + " ACCOUNT LOCK;")
        require(tls.admin(check) == "Y", "Lab account was not locked")
        ids = tls.admin("SELECT processlist_id" + sessions + " AND processlist_command='Sleep';").splitlines()
        require(len(set(ids)) == POOL and all(x.isdecimal() for x in ids), "Unexpected lab session count")
        for connection in ids:
            require(tls.admin("SELECT COUNT(*)" + sessions + " AND processlist_id=" + connection + ";") == "1",
                    "Runtime session changed before drain")
            tls.admin("KILL CONNECTION " + connection + ";")
        until(lambda: tls.admin("SELECT COUNT(*)" + sessions + ";") == "0", "Runtime sessions remained")
        yield
    finally:
        tls.admin("ALTER USER " + who + " ACCOUNT UNLOCK;")
        require(tls.admin(check) == "N", "Lab account was not unlocked")


def count(snapshot, name, result):
    return snapshot["operations"][name]["counts"][result]


class Drill:
    def __init__(self, tls, process, folder, private):
        self.tls = tls
        self.process = process
        self.folder = folder
        self.private = private
        self.marker = "qa" + secrets.token_hex(16)
        self.ids = []
        self.liveness = set()
        self.checks = []
        self.samples = []
        self.health = []

    def protect(self, data):
        require(not any(value.encode() in data for value in (*self.private, self.marker)),
                "Synthetic private marker escaped")

    def alive(self):
        require(self.process.poll() is None, "Isolated JAR terminated unexpectedly")

    def start(self, log, port):
        def boot():
            self.alive()
            return b"Started AichineseApplication" in log.read_bytes() and (self.folder / "metrics.json").exists()
        # Production log filtering intentionally excludes the Tomcat address. Wait for this JVM's own
        # ApplicationReadyEvent snapshot before contacting the preselected ephemeral loopback port.
        until(boot, "No isolated observation writer", 150)
        self.port = int(port)
        require(0 < self.port < 65536 and self.port != self.tls.port, "Unexpected local HTTP port")
        self.tls.admin("INSERT INTO mslab.learning_categories(name,sort_order,created_at,updated_at) "
                       f"VALUES ('{self.marker}',991,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));")
        self.checks.append("Fresh loopback MySQL and packaged prod-profile application")

    def get(self, path, timeout=18):
        self.alive()
        started = time.monotonic()
        http = HTTPConnection(HOST, self.port, timeout=timeout)
        try:
            # No redirect following, bearer tokens or outbound proxy. These strings must never become labels.
            http.request("GET", path + "?probe=" + self.marker,
                         headers={"X-Request-Id": self.marker, "User-Agent": self.marker, "Accept": "application/json"})
            reply = http.getresponse()
            raw = reply.read(131073)
            require(len(raw) <= 131072, "Oversize synthetic response")
            rid = reply.getheader("X-Request-Id") or ""
            require(ID.fullmatch(rid) and self.marker not in str(reply.headers), "Unsafe response identifier")
            if path != CATALOG or reply.status != 200:
                self.protect(raw)
            if path.startswith(HEALTH):
                require("no-store" in reply.getheader("Cache-Control", ""), "Health result is cacheable")
            if reply.status >= 400:
                require(not re.search(rb"jdbc:|ms_app_a|mslab|SQLException|HikariPool|stackTrace|learning_categories",
                                      raw, re.I), "Private diagnostics in response")
            elapsed = round((time.monotonic() - started) * 1000)
            return reply.status, json.loads(raw), rid, elapsed
        finally:
            http.close()

    def probe(self, label, up):
        live, obj, live_id, duration = self.get(HEALTH + "/live", 5)
        require(live == 200 and obj == {"status": "UP"}, "Liveness depended on database")
        status, body, ready_id, elapsed = self.get(HEALTH + "/ready", 9)
        require(status == (200 if up else 503) and body == {"status": "UP" if up else "DOWN"},
                "Wrong readiness state at " + label)
        if not up:
            legacy, combined, _, _ = self.get(HEALTH, 9)
            require(legacy == 503 and combined["success"] is False
                    and combined["data"] == {"status":"DOWN","ai":"UNAVAILABLE"},
                    "Existing health API masked the outage")
        self.liveness.add(live_id)
        self.ids.append((live_id, "health", "ok"))
        self.ids.append((ready_id, "health", "ok" if up else "unavailable"))
        self.health.append(dict(phase=label,live=live,live_ms=duration,ready=status,ready_ms=elapsed))

    def catalog(self, up=True, timeout=18):
        status, body, rid, duration = self.get(CATALOG, timeout)
        if up is None:
            up = status == 200
        require(status == (200 if up else 503) and body["success"] is up and body["requestId"] == rid,
                "Wrong business result during recovery drill")
        if up:
            require(sum(item["name"] == self.marker for item in body["data"]) == 1, "Wrong catalog recovered")
        self.ids.append((rid, "api", "ok" if up else "unavailable"))
        return duration

    def keep_waiter(self, done):
        # Stay queued across the 30-second sample. An in-flight request either times out
        # with the normal 503 body or succeeds as soon as the two held connections return.
        while not done.is_set():
            self.catalog(None)

    def file(self, name):
        path = self.folder / name
        if not path.exists():
            return None
        db_custody.require_private(path)
        raw = path.read_bytes()
        self.protect(raw)
        require(0 < len(raw) <= 131072 and not re.search(
            rb"jdbc:|ms_app_a|mslab|learning_categories|127\.0\.0\.1|password|.example\.invalid|/api/v1/", raw, re.I),
            "Unsafe snapshot contents")
        return json.loads(raw)

    def snapshot(self, label, condition):
        def current():
            self.alive()
            row = self.file("metrics.json")
            if row and (not self.samples or row["at"] > self.samples[-1]["at"]) and condition(row):
                return row
        snap = until(current, "Missing expected measurements at " + label, 65)
        gauges = snap["gauges"]
        require(ID.fullmatch(snap["process"]) and (not self.samples or self.samples[0]["process"] == snap["process"]),
                "Unexpected process replacement")
        require(gauges["poolMax"] == POOL and gauges["heapUsedBytes"] > 0 and gauges["threads"] > 0
                and gauges["queueCapacity"] == 100 and gauges["workerMax"] == 4, "Missing JVM/pool/worker metrics")
        require(all(isinstance(v,int) and v >= 0 for v in gauges.values()), "Unexpected gauge")
        self.samples.append(snap)
        return snap

    def traces(self):
        def current():
            trace = self.file("trace.json")
            if not trace:
                return None
            require(len(trace) <= 256 and all(set(e) == {"at","id","name","outcome","us"} and
                    ID.fullmatch(e["id"]) and e["us"] >= 0 for e in trace), "Unexpected trace payload")
            events = {(e["id"], e["name"], e["outcome"]) for e in trace}
            return trace if set(self.ids).issubset(events) else None
        trace = until(current, "Missing per-request trace evidence", 8)
        require(len(self.ids) == len({x[0] for x in self.ids}), "Server reused a request identifier")
        by_id = {}
        for item in trace:
            by_id.setdefault(item["id"], []).append(item["name"])
        for rid, name, outcome in self.ids:
            names = by_id[rid]
            require(names.count(name) == 1, "Duplicate request counter")
            if name == "api" and outcome == "ok":
                require({"db_statement","transaction","pool_wait"}.issubset(names), "Missing database correlation")
            if name == "api" and outcome == "unavailable":
                waits = [e for e in trace if e["id"] == rid and e["name"] == "pool_wait"]
                failures = [e for e in trace if e["id"] == rid and e["name"] == "pool_timeout"]
                require(len(waits) == len(failures) == 1 and waits[0]["outcome"] == "completed"
                        and waits[0]["us"] >= 7_000_000 and failures[0]["outcome"] == "timeout"
                        and failures[0]["us"] == 0, "Duplicate or missing pool timeout measurement")
        for rid in self.liveness:
            require(by_id[rid] == ["health"], "Liveness accessed a database dependency")
        self.checks.append("Request IDs link API, Hikari and Hibernate. Liveness made no DB call")
        self.checks.append("One wait duration and one timeout event per failed pool acquisition")
        return len(trace)

    def exercise(self):
        self.probe("baseline", True)
        self.catalog()
        for path in ("/metrics.json", "/trace.json"):
            status, *_ = self.get(path)
            require(status in (401,403,404), "Observation file publicly accessible")
        baseline = self.snapshot("baseline", lambda row: count(row,"api","ok") >= 1 and row["gauges"]["poolTotal"] == POOL)
        self.checks.append("Public category and private observations separated")
        with ThreadPoolExecutor(max_workers=POOL + 1) as workers:
            with hold_catalog(self.tls):
                reads = [workers.submit(self.catalog, True, 100) for _ in range(POOL)]
                until(lambda: lock_count(self.tls, "ms_app_a", "PENDING") == POOL, "Pool not saturated by synthetic reads")
                # Wait out the three-second readiness cache and let the normal Hikari timeout fire.
                time.sleep(3.2)
                self.probe("saturated", False)
                timed_out = self.catalog(False)
                require(timed_out >= 7000, "No real pool acquisition timeout")
                done = Event()
                waiter = workers.submit(self.keep_waiter, done)
                try:
                    saturated = self.snapshot("saturated", lambda row: row["gauges"]["poolActive"] == POOL
                        and row["gauges"]["poolWaiting"] >= 1
                        and count(row,"pool_timeout","timeout") > count(baseline,"pool_timeout","timeout")
                        and count(row,"db_probe","timeout") > count(baseline,"db_probe","timeout"))
                finally:
                    done.set()
                require(not any(f.done() for f in reads), "In-flight reads disappeared")
            held = [f.result(timeout=12) for f in reads]
            waiter.result(timeout=12)
        self.checks.append("Two blocked reads occupied the full pool. A third timed out and both resumed on unlock")
        self.probe("table_unlocked", True)
        self.catalog()
        with runtime_unavailable(self.tls):
            time.sleep(3.2)
            self.probe("login_locked", False)
            unavailable = self.catalog(False)
            outage = self.snapshot("login_locked", lambda row: row["gauges"]["poolTotal"] == 0
                and count(row,"api","unavailable") > count(saturated,"api","unavailable")
                and count(row,"pool_timeout","timeout") > count(saturated,"pool_timeout","timeout"))
            require(count(outage,"db_slow","completed") >= count(baseline,"db_slow","completed") + POOL,
                    "Hibernate missed slow statements")
        self.checks.append("Only the synthetic login was locked and drained. Readiness and business calls returned 503")
        until(lambda: self.get(HEALTH + "/ready", 9)[0] == 200, "Readiness never recovered", 40)
        self.probe("reconnected", True)
        restored = self.catalog()
        status, body, *_ = self.get(HEALTH)
        require(status == 200 and body["data"] == {"status":"UP","ai":"UNAVAILABLE"}, "Optional AI affected health")
        final = self.snapshot("reconnected", lambda row: row["gauges"]["poolIdle"] == POOL
            and count(row,"api","ok") > count(outage,"api","ok")
            and count(row,"db_probe","ok") > count(outage,"db_probe","ok"))
        for name, outcome in (("pool_wait","completed"),("pool_create","completed"),("pool_usage","completed"),
                              ("db_statement","completed"),("transaction","ok")):
            require(count(final,name,outcome) > count(outage,name,outcome), "No recovery in " + name)
        require(count(final,"http_5xx","unavailable") >= 2 and count(final,"health","unavailable") >= 2,
                "Missing API or health failures")
        require(all(sum(final["operations"][name]["counts"].values()) == 0
                    for name in ("ai","speech","mail","mail_dispatch")), "Unexpected outbound activity")
        self.checks.append("Same application recovered with verified business data and fresh Hikari/Hibernate activity")
        events = self.traces()
        self.checks.append("Private atomic snapshots and synthetic markers checked. No real provider calls")
        return dict(health=self.health, trace_events=events,
                    business_ms=dict(pool_timeout=timed_out, locked=unavailable, resumed_reads=held, recovered=restored),
                    measurements=[dict(phase=phase, pool_active=r["gauges"]["poolActive"],
                        pool_size=r["gauges"]["poolTotal"], pool_waiting=r["gauges"]["poolWaiting"],
                        pool_timeout=count(r,"pool_timeout","timeout"), pool_wait_samples=count(r,"pool_wait","completed"),
                        pool_creation_attempts=count(r,"pool_create","completed"),
                        pool_usage=count(r,"pool_usage","completed"), readiness_timeout=count(r,"db_probe","timeout"),
                        sql_completed=count(r,"db_statement","completed"), sql_slow=count(r,"db_slow","completed"),
                        committed=count(r,"transaction","ok"), unavailable=count(r,"api","unavailable"))
                        for phase,r in zip(("baseline","saturated","login_locked","reconnected"),self.samples,strict=True)])


def verify():
    jar = db_release.BASE / "target/mandarinspark.jar"
    require(jar.is_file() and not jar.is_symlink(), "Isolated packaged artifact required")
    before = time.monotonic()
    artifact = sha256(jar.read_bytes()).hexdigest()
    java = [db_custody.binary("java"), "-Xmx480m", "-jar", str(jar)]
    with db_custody.secure_lab() as tls:
        db_release.init(tls, "mslab")
        db_release.release(tls, "mslab", 0, java)
        env, password = db_release.runtime(tls, "mslab")
        folder = tls.base / "observe"
        folder.mkdir(mode=0o700)
        env.update(SPRING_PROFILES_ACTIVE="prod", SPRING_CONFIG_LOCATION="classpath:/",
                   SERVER_ADDRESS=HOST, SERVER_PORT=lab.free_port(), JWT_REFRESH_COOKIE_SECURE="true",
                   DB_MAX_POOL_SIZE=str(POOL), DB_MIN_IDLE=str(POOL), APP_OBSERVABILITY_DIR=str(folder),
                   SMTP_ENABLED="true", SMTP_HOST=HOST, SMTP_PORT="1", SMTP_USERNAME="lab@example.invalid",
                   SMTP_PASSWORD=secrets.token_hex(32), SMTP_FROM="lab@example.invalid",
                   FRONTEND_BASE_URL="https://study.example.invalid", AI_ENABLE_REAL_PROVIDER="false",
                   APP_CORS_ALLOWED_ORIGINS="https://study.example.invalid", APP_SCHEDULING_ENABLED="false",
                   UPLOAD_DIR=str(tls.base/"uploads"), RECORDED_VIDEO_UPLOAD_DIR=str(tls.base/"video"))
        require(env["DB_HOST"] == HOST and env["DB_PORT"] == str(tls.port)
                and "MYSQL_PWD" not in env and "DB_PASSWORD" not in env, "Isolation boundary failed")
        log = tls.base / "server.log"
        with log.open("xb") as output:
            process = sp.Popen(java, cwd=tls.base, env=env, stdin=sp.DEVNULL, stdout=output,
                               stderr=sp.STDOUT, creationflags=lab.FLAGS)
            try:
                drill = Drill(tls,process,folder,[password,env["JWT_SECRET"],env["SMTP_PASSWORD"],tls.env["DB_PASSWORD"]])
                drill.start(log, env["SERVER_PORT"])
                results = drill.exercise()
                drill.alive()
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(15)
                    except sp.TimeoutExpired:
                        process.kill()
                        process.wait(10)
        raw = log.read_bytes()
        drill.protect(raw)
        for state in (b"state=down", b"state=recovered"):
            require(raw.count(b"event=database_readiness " + state) == 2, "Missing or duplicate state transitions")
        require(not any(folder.glob("*.tmp")), "Temporary observation file left behind")
        drill.checks.append("Two database outage and recovery log pairs, synthetic data excluded from logs")
        require(sha256(jar.read_bytes()).hexdigest() == artifact, "Artifact changed during drill")
    require(not tls.base.exists() and process.poll() is not None, "Lab cleanup incomplete")
    return dict(result="passed",lab_removed=True,checks=drill.checks,jar_sha256=artifact,
                seconds=round(time.monotonic()-before,2),**results)


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Only a new, built-in loopback lab is supported")
    print(json.dumps(verify(),indent=2))
