"""Disposable MySQL TLS and maintenance credential tests. Never point this tool at a live DB."""
from contextlib import contextmanager
from pathlib import Path
import argparse
import ipaddress
import json
import os
import re
import secrets
import shutil
import stat
import subprocess as sp
import tempfile
import time

if __package__:
    from . import lab
else:
    import lab


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def binary(name):
    exe = shutil.which(name, path=lab.clean()["PATH"])
    if name == "openssl" and not exe and lab.WIN:
        git = shutil.which("git")
        if git:
            for folder in ("usr", "mingw64"):
                alt = Path(git).parent.parent / folder / "bin" / "openssl.exe"
                if alt.is_file():
                    return str(alt)
    require(exe, f"Install {name} for the local MySQL checks")
    return exe


def write_private(file, content):
    with os.fdopen(os.open(file, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600), "wb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    require_private(file)


def require_private(file):
    info = file.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "Unsafe credential object")
    if not lab.WIN:
        require(info.st_uid == os.geteuid() and not info.st_mode & 0o077, "Unsafe credential permissions")


def execute(opts, cwd, *, extra=None, timeout=30):
    env = lab.clean()
    env.update(extra or {})
    env["MSYS2_ARG_CONV_EXCL"] = "*"
    # Do not pass application settings, MySQL credentials, key material or log command output.
    code = sp.run(opts, cwd=cwd, stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL,
                  creationflags=lab.FLAGS, env=env, timeout=timeout).returncode
    require(code == 0, f"TLS preparation failed in {Path(opts[0]).stem} ({code})")


class DisposableTLS:
    def __init__(self, env):
        self.env = env.copy()
        self.data = Path(env["MS_QA_DIR"]).resolve()
        self.base = self.data.parent
        self.port = int(env["MS_QA_PORT"])
        require(self.base.parent == Path(tempfile.gettempdir()).resolve() and self.data.name == "mysql" and self.base.name.startswith("spark-qa-")
                and env["DB_HOST"] == "127.0.0.1" and int(env["DB_PORT"]) == self.port
                and self.data.is_dir() and not self.data.is_symlink(), "Non-lab MySQL refused")
        self.ca = self.data / "ca.pem"
        self.truststore = self.base / "public-ca.jks"
        self.java_env = dict(self.env, JAVA_TOOL_OPTIONS=(
            '-Djavax.net.ssl.trustStore="' + self.truststore.as_posix() + '" -Djavax.net.ssl.trustStoreType=JKS'
        ))
        self._client = binary("mysql")
        self._openssl = binary("openssl")
        self._owner = self.base / "root-client.cnf"
        for file in (self.ca, self.data / "ca-key.pem", self.data / "server-cert.pem", self.data / "server-key.pem"):
            require(stat.S_ISREG(file.lstat().st_mode) and not file.is_symlink(), "Check lab TLS bootstrap files")
        self._credentials(self._owner, "root", self.env["DB_PASSWORD"])
        self._prepare()

    @staticmethod
    def _credentials(file, user, password):
        require(re.fullmatch(r"[a-z_]+", user) and re.fullmatch(r"[A-Za-z0-9!._-]{48,96}", password),
                "Unexpected ephemeral login format")
        write_private(file, (f"[client]\nuser={user}\npassword={password}\n"
                             "ssl-mode=VERIFY_IDENTITY\nlocal-infile=0\n").encode("ascii"))

    def _options(self, file, mode="VERIFY_IDENTITY", ca=None):
        require_private(file)
        require(re.fullmatch(rb"\[client]\nuser=[a-z_]+\npassword=[A-Za-z0-9!._-]{48,96}\n"
                             rb"ssl-mode=VERIFY_IDENTITY\nlocal-infile=0\n", file.read_bytes()),
                "Unexpected client options")
        args = [self._client, "--defaults-file=" + str(file.resolve()), "--no-login-paths",
                "--protocol=TCP", "--host=127.0.0.1", "--port=" + str(self.port),
                "--connect-timeout=4", "--local-infile=OFF", "--skip-reconnect", "-BN", "--ssl-mode=" + mode]
        if mode != "DISABLED":
            args.append("--ssl-ca=" + str(ca or self.ca))
        return args

    def _sql(self, file, sql, *, mode="VERIFY_IDENTITY", ca=None, deny=()):
        args = self._options(file, mode, ca)
        proc = sp.run(args, cwd=self.base, input=sql, text=True, encoding="utf8", errors="replace",
                      capture_output=True, env=lab.clean(), timeout=30, creationflags=lab.FLAGS)
        error = re.search(r"\bERROR (\d+)", proc.stderr)
        code = int(error.group(1)) if error else 0
        if deny:
            require(proc.returncode != 0 and code in deny, f"Expected refusal was not proven (code {code})")
            return code
        require(proc.returncode == 0, f"Local MySQL statement failed (code {code})")
        return proc.stdout.strip()

    def admin(self, sql):
        return self._sql(self._owner, sql)

    def _prepare(self):
        # The server generated this CA inside our newly initialized data directory.
        state = self._sql(self._owner,
                          "SELECT @@datadir,@@bind_address,@@port,@@ssl_ca,@@ssl_cert,@@ssl_key;",
                          mode="VERIFY_CA").split("\t")
        require(Path(state[0]).resolve() == self.data and state[1:] ==
                ["127.0.0.1", str(self.port), "ca.pem", "server-cert.pem", "server-key.pem"],
                "Refusing unexpected TLS target")
        self._issue_server("valid", "IP:127.0.0.1,DNS:localhost")
        self._install("valid", bootstrap=True)
        require(self.admin("SELECT 1") == "1", "Identity-checked connection failed")
        # Trust certificates only. No key is imported into the JKS. No password in JVM arguments.
        public_jks(self.truststore, [self.ca])

    def _issue_server(self, label, san, *, authority="ca", new_key=False):
        cfg = label + ".cnf"
        write_private(self.data / cfg, ("[req]\nprompt=no\ndistinguished_name=subject\n"
                     "[subject]\nCN=qa-db.invalid\n[leaf]\nbasicConstraints=critical,CA:FALSE\n"
                     "keyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n"
                     "subjectAltName=" + san + "\n").encode("ascii"))
        key_args = (["-newkey", "rsa:2048", "-nodes", "-keyout", label + "-key.pem"]
                    if new_key else ["-key", "server-key.pem"])
        execute([self._openssl, "req", "-new", *key_args, "-config", cfg,
                 "-out", label + ".csr"], self.data)
        execute([self._openssl, "x509", "-req", "-in", label + ".csr", "-CA", authority + ".pem",
                 "-CAkey", authority + "-key.pem", "-set_serial", "0x" + secrets.token_hex(15),
                 "-days", "1", "-sha256", "-extfile", cfg, "-extensions", "leaf",
                 "-out", label + ".pem"], self.data)

    def _install(self, label, *, bootstrap=False):
        pending = self.data / ("cert-" + secrets.token_hex(8))
        write_private(pending, (self.data / (label + ".pem")).read_bytes())
        os.replace(pending, self.data / "server-cert.pem")
        self._sql(self._owner, "ALTER INSTANCE RELOAD TLS;", mode="VERIFY_CA" if bootstrap else "VERIFY_IDENTITY")


@contextmanager
def secure_lab():
    """Only accepts a brand-new lab. tls.env and tls.java_env contain temporary lab settings."""
    with lab.sandbox() as env:
        tls = DisposableTLS(env)
        try:
            yield tls
        finally:
            tls._owner.unlink(missing_ok=True)



def _new_password():
    # Uniform CSPRNG characters with no SQL, option-file or shell quoting requirements.
    import string
    while True:
        value = "".join(secrets.choice(string.ascii_letters + string.digits + "!.-_") for _ in range(64))
        if all(any(c in group for c in value) for group in
               (string.ascii_lowercase, string.ascii_uppercase, string.digits, "!.-_")):
            return value


def expected_grants(data, schema, operator, source, slot, *, locked):
    """Strictly compare the seven-column inspection with the approved MySQL grant profile."""
    if not (re.fullmatch("[a-z][a-z0-9_]{0,63}", schema) and re.fullmatch("[a-z]{3,14}", operator)
            and slot in ("a", "b") and re.fullmatch("[0-9.]{7,15}", source)):
        return False
    role = f"`ms_review_{operator}`@`localhost`"
    user = f"`ms_check_{operator}_{slot}`@`{source}`"
    identity = "Y" if locked else "N"
    table = f"`{schema}`.`flyway_schema_history`"
    expected = {f"GRANT USAGE ON *.* TO {role}", f"GRANT USAGE ON *.* TO {user}",
                f"GRANT {role} TO {user}", identity + "\tANY\t2\t1\t1\tY\t1"}
    for target in (role, user):
        expected.add(f"GRANT SELECT (`installed_rank`, `success`, `version`) ON {table} TO {target}")
    observed = data.splitlines()
    return len(observed) == len(expected) and set(observed) == expected


def maintenance_bundle(directory, schema, operator, source, slot, *, exercise=False):
    """Prepare a non-overwriting, offline handoff in a separate private directory for one operator."""
    require(re.fullmatch("[a-z][a-z0-9_]{0,63}", schema)
            and schema not in {"mysql", "performance_schema", "information_schema", "sys"}, "Check business schema")
    require(re.fullmatch("[a-z]{3,14}", operator) and slot in ("a", "b"), "Check personal alias and slot")
    address = ipaddress.IPv4Address(source)
    require(any(address in ipaddress.ip_network(block) for block in
                ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.1/32")),
            "Specify one approved private client address")
    require(not directory.resolve().is_relative_to(lab.ROOT), "Keep credential directories outside the checkout")
    require(directory.is_absolute() and directory.resolve(strict=True) == directory and directory.is_dir()
            and not directory.is_symlink() and not any(directory.iterdir()), "Use a new empty private directory")
    if lab.WIN:
        require(exercise, "Real provisioning requires a protected POSIX directory")
    else:
        require(directory.stat().st_uid == os.geteuid() and not directory.stat().st_mode & 0o077,
                "Use a private, owner-only directory")
    name = f"ms_check_{operator}_{slot}"
    account = f"'{name}'@'{address}'"
    role = f"'ms_review_{operator}'@'localhost'"
    table = f"`{schema}`.`flyway_schema_history`"
    # Separate statements allow reviewing the locked account before releasing any access.
    # Each login uses a distinct random secret. Never print the SQL or run it with tracing.
    secret = _new_password()
    commands = {
        "role": f"CREATE ROLE {role};\nGRANT SELECT (installed_rank,version,success) ON {table} TO {role};",
        "prepare": (f"CREATE USER {account} IDENTIFIED BY '{secret}' REQUIRE SSL "
                    f"WITH MAX_USER_CONNECTIONS 2 ACCOUNT LOCK;\nGRANT {role} TO {account};\n"
                    f"SET DEFAULT ROLE {role} TO {account};"),
        "inspect": (f"SHOW GRANTS FOR {role};\nSHOW GRANTS FOR {account} USING {role};\n"
                    "SELECT account_locked,ssl_type,max_user_connections,"
                    f"(SELECT COUNT(*) FROM mysql.default_roles WHERE USER='{name}' AND HOST='{address}' "
                    f"AND DEFAULT_ROLE_USER='ms_review_{operator}' AND DEFAULT_ROLE_HOST='localhost'),"
                    "IF(COALESCE(@@global.mandatory_roles,'') IN ('','NONE'),1,0),"
                    f"(SELECT account_locked FROM mysql.user WHERE User='ms_review_{operator}' AND Host='localhost'),"
                    f"(SELECT COUNT(*) FROM mysql.user WHERE User='{name}') FROM mysql.user "
                    f"WHERE user='{name}' AND host='{address}';"),
        "enable": f"ALTER USER {account} ACCOUNT UNLOCK;",
        "probe": ("SHOW SESSION STATUS LIKE 'Ssl_version';\n"
                  f"SELECT installed_rank,version,success FROM {table} ORDER BY installed_rank DESC LIMIT 1;"),
        "retire": (f"ALTER USER {account} IDENTIFIED BY '{_new_password()}' ACCOUNT LOCK;\n"
                   f"SET DEFAULT ROLE NONE TO {account};\nREVOKE {role} FROM {account};"),
    }
    for key, sql in commands.items():
        write_private(directory / (key + ".sql"), (sql + "\n").encode("ascii"))
    DisposableTLS._credentials(directory / "client.cnf", name, secret)
    return name


def _script(folder, name):
    file = folder / (name + ".sql")
    require_private(file)
    return file.read_text("ascii")


def _live_session(tls, file):
    # Keep one connection open to prove that retiring a login and draining its connections differ.
    proc = sp.Popen(tls._options(file) + ["--unbuffered"], cwd=tls.base, env=lab.clean(),
                    stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.PIPE, creationflags=lab.FLAGS)
    proc.stdin.write(b"SELECT SLEEP(80);\n")
    proc.stdin.flush()
    return proc


def _live_id(tls, name):
    require(re.fullmatch("ms_check_[a-z]{3,14}_[ab]", name), "Unexpected lab session")
    rows = tls.admin("SELECT PROCESSLIST_ID FROM performance_schema.threads WHERE "
                     f"PROCESSLIST_USER='{name}' AND TYPE='FOREGROUND' AND PROCESSLIST_INFO='SELECT SLEEP(80)';")
    require(not rows or rows.isdecimal(), "Refusing ambiguous lab session")
    return rows


def _wait_for_live(tls, name):
    for _ in range(70):
        connection = _live_id(tls, name)
        if connection:
            return connection
        time.sleep(.1)
    raise RuntimeError("Test session did not become active")


def _close_client(proc):
    if proc.poll() is None:
        proc.terminate()
    try:
        proc.communicate(timeout=5)
    except sp.TimeoutExpired:
        proc.kill()
        proc.communicate(timeout=5)




def public_anchor(raw):
    # Some MySQL builds terminate an auto-generated PEM with NUL, hiding a subsequent certificate.
    pem = raw.strip(b"\x00\t\n\r ")
    require(re.fullmatch(rb"-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----", pem),
            "Expected one public CA certificate")
    return pem + b"\n"


def trust_bundle(first, second):
    old, new = public_anchor(first), public_anchor(second)
    require(old != new, "Expected two separate public CA certificates")
    return old + new


def public_jks(output, anchors):
    """Build a public-only truststore from one approved root or an overlapping pair."""
    require(len(anchors) in (1, 2), "Expected one root or two rotation roots")
    roots = [public_anchor(anchor.read_bytes()) for anchor in anchors]
    require(len(set(roots)) == len(roots), "Duplicate CA")
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        cwd = Path(tmp)
        state = {"MS_STORE_TMP": secrets.token_hex(20)}
        for index, pem in enumerate(roots):
            file = f"anchor-{index}.pem"
            write_private(cwd / file, pem)
            cert = sp.run([binary("openssl"), "x509", "-in", file, "-checkend", "0",
                           "-ext", "basicConstraints", "-noout"], cwd=cwd, capture_output=True,
                          stdin=sp.DEVNULL, env=lab.clean(), timeout=10, creationflags=lab.FLAGS)
            require(cert.returncode == 0 and b"CA:TRUE" in cert.stdout, "Expected an unexpired CA")
            execute([binary("openssl"), "verify", "-CAfile", file, file], cwd)
            for operation in (["-importcert", "-noprompt", "-file", file], ["-list"]):
                execute([binary("keytool"), *operation, "-alias", f"ms-db-{index}",
                         "-keystore", "public.jks", "-storetype", "JKS", "-storepass:env", "MS_STORE_TMP"],
                        cwd, extra=state)
        write_private(output, (cwd / "public.jks").read_bytes())


def _rollover(tls, client, event, denied):
    # Overlap old and new public anchors before reloading a distinct leaf, key and issuer.
    previous = tls.base / "previous.pem"
    write_private(previous, tls.ca.read_bytes())
    config = ("[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=QA Next Authority\n"
              "[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n")
    write_private(tls.data / "next-ca.cnf", config.encode("ascii"))
    execute([tls._openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
             "-config", "next-ca.cnf", "-extensions", "ca", "-keyout", "next-ca-key.pem",
             "-out", "next-ca.pem"], tls.data)
    next_ca = tls.data / "next-ca.pem"
    tls._issue_server("next", "IP:127.0.0.1,DNS:localhost", authority="next-ca", new_key=True)
    require((tls.data / "server-key.pem").read_bytes() != (tls.data / "next-key.pem").read_bytes()
            and next_ca.read_bytes() != previous.read_bytes(), "Expected an independent issuer and leaf key")
    overlap = tls.base / "transition.pem"
    write_private(overlap, trust_bundle(previous.read_bytes(), next_ca.read_bytes()))
    require(overlap.read_bytes() == trust_bundle(previous.read_bytes() + b"\x00", next_ca.read_bytes())
            and not b"\x00" in overlap.read_bytes(), "Invalid PEM boundary")
    event("public_pem_boundaries")
    require(tls._sql(client, "SELECT 1;", ca=overlap) == "1", "Old server did not validate during transition")
    denied("new_anchor_before_switch", client, "SELECT 1;", (2026,), ca=next_ca)
    # Keep public anchors separate from private client files. Validate aliases in fresh service-specific JKS.
    for stage, anchors in (("overlap", [previous, next_ca]), ("final", [next_ca])):
        public_jks(tls.base / (stage + ".jks"), anchors)
    event("independent_service_truststores")
    # Only the throwaway lab has the CA signing keys. In production keep those outside MySQL.
    os.replace(tls.data / "next-key.pem", tls.data / "server-key.pem")
    os.replace(tls.data / "next.pem", tls.data / "server-cert.pem")
    os.replace(next_ca, tls.ca)
    tls._sql(tls._owner, "ALTER INSTANCE RELOAD TLS;", ca=overlap)
    require(tls._sql(client, "SELECT 1;", ca=overlap) == "1", "New server failed overlapping trust")
    denied("old_anchor_after_switch", client, "SELECT 1;", (2026,), ca=previous)
    require(tls._sql(client, "SELECT 1;") == "1", "New CA alone did not validate")
    event("fresh_leaf_and_authority_active")


def _test(tls):
    audit = []

    def event(key, expected_refusal=None):
        require(re.fullmatch("[a-z][a-z_]+", key) and all(a["event"] != key for a in audit),
                "Invalid audit category")
        audit.append({"event": key, "time_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                      "outcome": "allowed" if not expected_refusal else "rejected",
                      "mysql_error": expected_refusal if expected_refusal != -1 else None})

    def denied(key, file, sql, expected, **options):
        code = tls._sql(file, sql, deny=expected, **options)
        event(key, code)

    schema = "ms_custody_lab"
    source = "127.0.0.1"
    tls.admin(f"""CREATE DATABASE {schema};
        CREATE TABLE {schema}.flyway_schema_history (
          installed_rank int PRIMARY KEY, version varchar(50), success tinyint NOT NULL, script varchar(100));
        INSERT INTO {schema}.flyway_schema_history VALUES (1,'7',1,'fixture');
        CREATE TABLE {schema}.users(id bigint PRIMARY KEY, display_name varchar(60));
        INSERT INTO {schema}.users VALUES(1,'fixture');
        SET GLOBAL log_output='TABLE';
        SET GLOBAL general_log=ON;""")
    folders = [tls.base / ("custody-" + slot) for slot in ("a", "b")]
    names = []
    for folder, slot in zip(folders, ("a", "b")):
        folder.mkdir(mode=0o700)
        names.append(maintenance_bundle(folder, schema, "fixture", source, slot, exercise=True))
    a, b = folders
    af, bf = [d / "client.cnf" for d in folders]
    require(af.read_bytes().split(b"password=")[1] != bf.read_bytes().split(b"password=")[1],
            "Rotation must use independent secrets")
    event("independent_secrets")
    try:
        maintenance_bundle(a, schema, "fixture", source, "a", exercise=True)
    except RuntimeError:
        event("disallowed_bundle_overwrite", -1)
    else:
        raise RuntimeError("Credential overwrite was not rejected")
    bad_file = tls.base / "unsupported.cnf"
    write_private(bad_file, af.read_bytes() + b"host=forbidden.invalid\n")
    try:
        tls._options(bad_file)
    except RuntimeError:
        event("unexpected_client_settings_rejected", -1)
    else:
        raise RuntimeError("Foreign settings were accepted")
    finally:
        bad_file.unlink()
    tls.admin(_script(a, "role"))

    def prepare(folder, slot):
        tls.admin(_script(folder, "prepare"))
        raw = tls.admin(_script(folder, "inspect"))
        require(expected_grants(raw, schema, "fixture", source, slot, locked=True), "Unexpected grants")
        require(not expected_grants(raw + "\nEXTRA", schema, "fixture", source, slot, locked=True),
                "Unexpected extra grant accepted")
        event("review_locked_grants_" + slot)
        denied("staged_" + slot, folder / "client.cnf", "SELECT 1;", (3118,))
        tls.admin(_script(folder, "enable"))
        require(expected_grants(tls.admin(_script(folder, "inspect")), schema, "fixture", source, slot,
                                locked=False), "Unexpected grants after unlock")
        event("enabled_" + slot)

    def probe(folder, name):
        file = folder / "client.cnf"
        identity, role = tls._sql(file, "SELECT CURRENT_USER(), CURRENT_ROLE();").split("\t")
        require(identity == name + "@" + source and "ms_review_fixture" in role, "Unexpected account scope")
        status, row = tls._sql(file, _script(folder, "probe")).splitlines()
        protocol = status.split("\t")[-1]
        require(protocol in ("TLSv1.2", "TLSv1.3") and row == "1\t7\t1", "Unverified maintenance result")
        return protocol

    prepare(a, "a")
    protocol = probe(a, names[0])
    event("maintenance_identity_and_projection")
    require(tls.admin("SELECT GROUP_CONCAT(CONCAT(Column_name,':',Column_priv) ORDER BY Column_name) "
                      "FROM mysql.columns_priv WHERE User='ms_review_fixture' AND Host='localhost'") ==
            "installed_rank:Select,success:Select,version:Select", "Expected exactly three readable columns")
    event("only_three_columns_granted")
    denied("restricted_columns", af, f"SELECT script FROM {schema}.flyway_schema_history;", (1143,))
    denied("restricted_users", af, f"SELECT display_name FROM {schema}.users;", (1142,))
    denied("restricted_system", af, "SELECT User FROM mysql.user;", (1142,))
    denied("restricted_write", af, f"UPDATE {schema}.flyway_schema_history SET success=0;", (1142, 1143))
    denied("restricted_ddl", af, f"CREATE TABLE {schema}.no_ddl(id INT);", (1142,))
    denied("restricted_grant", af,
           f"GRANT SELECT ON {schema}.users TO '{names[0]}'@'{source}';", (1142, 1044, 1227))
    denied("plaintext_account", af, "SELECT 1;", (1045, 3159), mode="DISABLED")
    # Test the server policy independently. The scoped identity already requires SSL and rejects plaintext first.
    control = tls.base / "transport-control.cnf"
    value = secrets.token_hex(32)
    tls._credentials(control, "ms_transport_probe", value)
    tls.admin(f"CREATE USER 'ms_transport_probe'@'127.0.0.1' IDENTIFIED BY '{value}' REQUIRE NONE;")
    require(tls._sql(control, "SELECT 1;") == "1", "Control account did not authenticate")
    tls.admin("SET GLOBAL require_secure_transport=ON;")
    denied("plaintext_global", control, "SELECT 1;", (3159,), mode="DISABLED")
    tls.admin("ALTER USER 'ms_transport_probe'@'127.0.0.1' ACCOUNT LOCK;")
    write_private(tls.data / "unrelated.cnf",
                  b"[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=Unrelated-CA\n")
    execute([tls._openssl, "req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
             "-config", "unrelated.cnf", "-keyout", "unrelated-key.pem", "-out", "unrelated-ca.pem"], tls.data)
    denied("wrong_ca", af, "SELECT 1;", (2026,), ca=tls.data / "unrelated-ca.pem")
    tls._issue_server("wrong", "DNS:qa-db.invalid")
    tls._install("wrong")
    try:
        # Successful chain validation isolates the hostname mismatch from a broken CA or unavailable server.
        require(tls._sql(af, "SELECT 1;", mode="VERIFY_CA") == "1", "Unexpected certificate chain failure")
        denied("wrong_hostname", af, "SELECT 1;", (2026,))
    finally:
        tls._install("valid", bootstrap=True)
    require(probe(a, names[0]) == protocol, "Identity-checked transport did not recover")
    event("verified_transport_recovered")
    prepare(b, "b")
    require(probe(b, names[1]) == protocol and probe(a, names[0]) == protocol, "Rotation overlap failed")
    event("dual_identity_handover")
    old = _live_session(tls, af)
    try:
        old_id = _wait_for_live(tls, names[0])
        _rollover(tls, bf, event, denied)
        require(old_id == _live_id(tls, names[0]), "Certificate change interrupted existing session")
        event("connection_survives_ca_transition")
        tls.admin(_script(a, "retire"))
        # No production drain SQL is generated. Only terminate the exact fixture connection we started.
        require(old_id == _live_id(tls, names[0]), "Unexpected test connection after lock")
        event("existing_session_survives_lock")
        tls.admin("KILL CONNECTION " + old_id + ";")
        _, errors = old.communicate(timeout=8)
        require(old.returncode and re.search(rb"\bERROR (2013|2006)\b", errors) and not _live_id(tls, names[0]),
                "Old connection drain was not proven")
        event("exact_old_session_drained")
    finally:
        _close_client(old)
    denied("retired_login", af, "SELECT 1;", (3118, 1045))
    # The credential is invalid independently of the account lock. Only test this on an empty synthetic service.
    tls.admin(_script(a, "enable"))
    try:
        denied("old_secret_invalidated", af, "SELECT 1;", (1045,))
    finally:
        tls.admin(f"ALTER USER '{names[0]}'@'{source}' ACCOUNT LOCK;")
    require(tls.admin("SELECT COUNT(*) FROM mysql.role_edges "
                      f"WHERE TO_USER='{names[0]}' AND TO_HOST='{source}';") == "0",
            "Retired identity kept a role")
    event("retired_role_detached")
    require(probe(b, names[1]) == protocol, "New identity unavailable after cutover")
    event("new_identity_preserved")
    denied("new_identity_no_ddl", bf, f"CREATE TABLE {schema}.no_ddl(id INT);", (1142,))
    require(tls.admin(f"SELECT success FROM {schema}.flyway_schema_history;") == "1"
            and tls.admin(f"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='{schema}';") == "2",
            "Maintenance changed protected data")
    event("unchanged_database")
    tls.admin("SET GLOBAL general_log=OFF;")
    records = tls.admin("SELECT argument FROM mysql.general_log WHERE command_type='Query';")
    require("CREATE USER" in records.upper() and "ALTER USER" in records.upper(), "No audit observations")
    observations = records + (tls.base / "init.log").read_text("utf8", errors="ignore") + json.dumps(audit)
    require(value not in observations, "Unexpected transport credential in logs")
    for folder in folders:
        for step in ("prepare", "retire"):
            value = re.search(r"IDENTIFIED BY '([A-Za-z0-9!._-]{64})'", _script(folder, step)).group(1)
            require(value not in observations, "Unexpected credential in diagnostic records")
    event("no_cleartext_in_checked_diagnostics")
    return {"protocol": protocol, "mysql": tls.admin("SELECT VERSION();"), "events": audit}


def verify():
    with secure_lab() as tls:
        report = _test(tls)
    require(not tls.base.exists(), "Lab was not removed")
    return dict(result="passed", lab_removed=True, **report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("verify")
    bundle = modes.add_parser("prepare")
    bundle.add_argument("directory", type=Path)
    bundle.add_argument("schema")
    bundle.add_argument("operator")
    bundle.add_argument("source")
    bundle.add_argument("slot", choices=("a", "b"))
    anchors = modes.add_parser("trust-bundle")
    anchors.add_argument("current", type=Path)
    anchors.add_argument("next", type=Path)
    anchors.add_argument("output", type=Path)
    store = modes.add_parser("truststore")
    store.add_argument("output", type=Path)
    store.add_argument("anchors", type=Path, nargs="+")
    audit = modes.add_parser("audit")
    audit.add_argument("schema")
    audit.add_argument("operator")
    audit.add_argument("source")
    audit.add_argument("slot", choices=("a", "b"))
    audit.add_argument("status", choices=("locked", "enabled"))
    opts = parser.parse_args()
    if opts.mode == "verify":
        print(json.dumps(verify(), sort_keys=True))
    elif opts.mode == "audit":
        import sys
        matched = expected_grants(sys.stdin.read(65536), opts.schema, opts.operator, opts.source, opts.slot,
                                  locked=opts.status == "locked")
        print(json.dumps({"time_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          "event": "review_grants", "slot": opts.slot, "status": opts.status,
                          "result": "passed" if matched else "failed"}))
        sys.exit(0 if matched else 1)
    elif opts.mode == "truststore":
        public_jks(opts.output, opts.anchors)
        print("Candidate truststore created. Verify approved public CA fingerprints before use.")
    elif opts.mode == "trust-bundle":
        write_private(opts.output, trust_bundle(opts.current.read_bytes(), opts.next.read_bytes()))
        print("Candidate public CA bundle created. Verify the approved issuer fingerprints before use.")
    else:
        maintenance_bundle(opts.directory, opts.schema, opts.operator, opts.source, opts.slot)
        print("Offline bundle created. No connection made or credentials displayed.")
