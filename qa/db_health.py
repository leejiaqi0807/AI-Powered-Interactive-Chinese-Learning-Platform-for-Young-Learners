"""Exercise local MySQL health checks only in db_custody's disposable, TLS-enabled lab."""
from pathlib import Path
import json
import os
import re
import secrets
import socket
import subprocess as sp
import time

if __package__:
    from . import db_custody as custody, lab
else:
    import db_custody as custody
    import lab


ACCOUNT = "'ms_health'@'127.0.0.1'"
# Count known message categories on the server. Never request message text or client output in CI.
METRICS = """
SELECT
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME='Aborted_connects'),
  (SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME='Aborted_clients'),
  COUNT(*),
  COUNT(CASE WHEN INSTR(LOWER(data), 'sha256_password') > 0
              AND INSTR(LOWER(data), 'deprecated') > 0
              AND INSTR(LOWER(data), 'caching_sha2_password') > 0 THEN 1 END),
  COUNT(CASE WHEN INSTR(LOWER(data), 'mysql_native_password') > 0 THEN 1 END)
FROM performance_schema.error_log WHERE error_code='MY-013360';
"""
FIELDS = ('aborted_connects', 'aborted_clients', 'warning_013360', 'deprecated_sha256_to_caching_sha2',
          'mentions_mysql_native_password')


def counters(tls):
    return dict(zip(FIELDS, map(int, tls.admin(METRICS).split('\t')), strict=True))


def delta(tls, before):
    return {k: v - before[k] for k, v in counters(tls).items()}


def verify():
    """No host, credentials, application settings or external target parameters are accepted."""
    checks = []
    start = time.monotonic()

    def check(ok, name):
        if not ok:
            raise RuntimeError('Health check regression: ' + name)
        checks.append(name)

    with custody.secure_lab() as tls:
        tls.admin('SET GLOBAL require_secure_transport=ON;')
        version, secure, general, slow, binary = tls.admin(
            'SELECT VERSION(), @@require_secure_transport, @@general_log, @@slow_query_log, @@log_bin;'
        ).split('\t')
        check((secure, general, slow, binary) == ('1', '0', '0', '0'), 'isolated TLS and logging policy')
        plugins = sorted(tls.admin(
            "SELECT PLUGIN_NAME FROM information_schema.plugins WHERE PLUGIN_STATUS='ACTIVE' "
            "AND PLUGIN_NAME IN ('mysql_native_password','sha256_password','caching_sha2_password');"
        ).splitlines())
        check('caching_sha2_password' in plugins and 'mysql_native_password' not in plugins,
              'modern authentication available without native password')
        check(tls.admin("SELECT COUNT(*) FROM mysql.user WHERE plugin<>'caching_sha2_password';") == '0',
              'initial accounts use caching SHA-2')
        folder = tls.base / 'health'
        folder.mkdir(mode=0o700)
        env = lab.clean()
        env.update(HOME=str(folder), USERPROFILE=str(folder), APPDATA=str(folder), MYSQL_HISTFILE=os.devnull)
        client = custody.binary('mysql')
        ping = custody.binary('mysqladmin')
        good = folder / 'probe.cnf'
        wrong = folder / 'wrong.cnf'
        secret, invalid = (secrets.token_hex(32) for _ in range(2))
        custody.DisposableTLS._credentials(good, 'ms_health', secret)
        custody.DisposableTLS._credentials(wrong, 'ms_health', invalid)
        tls.admin(f"CREATE USER {ACCOUNT} IDENTIFIED WITH caching_sha2_password BY '{secret}' "
                  "REQUIRE SSL WITH MAX_USER_CONNECTIONS 1; CREATE DATABASE mshealth;"
                  "CREATE TABLE mshealth.sample (id INT PRIMARY KEY);")
        check(tls.admin(f'SHOW GRANTS FOR {ACCOUNT};') ==
              'GRANT USAGE ON *.* TO ' + chr(96) + 'ms_health' + chr(96) + '@' + chr(96) + '127.0.0.1' + chr(96),
              'dedicated login only has USAGE')
        check(tls.admin("SELECT plugin,ssl_type,max_user_connections,account_locked FROM mysql.user "
                        "WHERE user='ms_health' AND host='127.0.0.1';") == 'caching_sha2_password\tANY\t1\tN',
              'loopback account requires TLS with one session maximum')
        check(not any(k.upper() in ('DB_PASSWORD', 'MYSQL_PWD', 'MYSQL_TEST_LOGIN_FILE') for k in env),
              'no inherited database credentials')
        calls = 0

        def execute(args):
            nonlocal calls
            if any(x in item for item in [*args, *env.values()] for x in (secret, invalid)):
                raise RuntimeError('Credential in health invocation')
            proc = sp.run(args, env=env, cwd=folder, capture_output=True, stdin=sp.DEVNULL,
                          timeout=5, creationflags=lab.FLAGS)
            if any(x.encode() in pipe for x in (secret, invalid) for pipe in (proc.stdout, proc.stderr)):
                raise RuntimeError('Credential in health client output')
            calls += 1
            return proc

        def legacy(user=None):
            # Preserve the old command. Override only file lookup, the local port and timeout.
            args = [ping, '--no-defaults', '--no-login-paths', '--port=' + str(tls.port), '--connect-timeout=2']
            if user:
                args.append('--user=' + user)
            args.extend(['ping', '--protocol=TCP', '-h', '127.0.0.1', '--silent'])
            proc = execute(args)
            return proc.returncode == 0 and not proc.stdout and not proc.stderr

        observations = {}
        for label, user in (('default', None), ('unmapped', 'ms_health_absent'), ('known', 'ms_health')):
            before = counters(tls)
            check(legacy(user) and legacy(user), 'legacy ping silently succeeded: ' + label)
            changes = delta(tls, before)
            observations[label] = changes
            check(changes['aborted_connects'] == 2 and changes['aborted_clients'] == 0,
                  'both unauthenticated connections rejected: ' + label)
            # A missing login can use a different authentication plugin in a new instance.
            # Do not require a warning for every rejection or mistake the message for a native login.
            check(changes['warning_013360'] == changes['deprecated_sha256_to_caching_sha2']
                  and not changes['mentions_mysql_native_password'], 'warning attribution: ' + label)

        def probe(file=good, port=None):
            custody.require_private(file)
            args = [client, '--defaults-file=' + str(file), '--no-login-paths', '--protocol=TCP',
                    '--host=127.0.0.1', '--port=' + str(tls.port if port is None else port),
                    '--connect-timeout=2', '--skip-reconnect', '--local-infile=OFF',
                    '--ssl-mode=VERIFY_IDENTITY', '--ssl-ca=' + str(tls.ca), '--batch', '--skip-column-names',
                    '--execute=SELECT 1']
            proc = execute(args)
            if proc.returncode == 0:
                return 0 if proc.stdout.splitlines() == [b'1'] and not proc.stderr else -1
            error = re.search(rb'\bERROR (\d+)', proc.stderr)
            return int(error[1]) if error else -1

        check(tls._sql(good, "SHOW SESSION STATUS LIKE 'Ssl_version';") in
              ('Ssl_version\tTLSv1.2', 'Ssl_version\tTLSv1.3'), 'authenticated session negotiates TLS')
        check(tls._sql(good, 'SELECT CURRENT_ROLE();') == 'NONE', 'no default or mandatory role active')
        for verb, sql in (('read', 'SELECT id FROM mshealth.sample LIMIT 0;'),
                          ('write', 'INSERT INTO mshealth.sample VALUES (1);'),
                          ('metadata', 'SELECT User FROM mysql.user LIMIT 0;')):
            tls._sql(good, sql, deny=(1044, 1142, 1143))
            checks.append('no ' + verb + ' access to protected tables')

        def healthy(label):
            baseline = counters(tls)
            check(all(probe() == 0 for _ in range(3)), 'three authenticated SELECT 1 checks: ' + label)
            difference = delta(tls, baseline)
            check(not any(difference.values()), 'no rejection, disconnect or warning growth: ' + label)
            return difference

        normal = healthy('initial')
        baseline = counters(tls)
        check(probe(wrong) == 1045, 'wrong credential rejected')
        failed = delta(tls, baseline)
        check(failed['aborted_connects'] == 1, 'wrong credential visible in aborted connections')
        check(probe() == 0, 'credential recovery')
        # Reserve a known, non-listening loopback socket; never use an arbitrary other service.
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as reserved:
            reserved.bind(('127.0.0.1', 0))
            check(probe(port=reserved.getsockname()[1]) == 2003, 'unavailable server rejected')
        check(probe() == 0, 'endpoint recovery')
        tls._issue_server('health-other', 'DNS:other.invalid')
        tls._install('health-other')
        try:
            check(probe() == 2026, 'trusted CA with mismatching server identity rejected')
        finally:
            tls._install('valid', bootstrap=True)
        check(probe() == 0, 'certificate recovery')
        tls.admin(f'ALTER USER {ACCOUNT} ACCOUNT LOCK;')
        check(probe() == 3118, 'locked account rejected')
        tls.admin(f'ALTER USER {ACCOUNT} ACCOUNT UNLOCK;')
        recovered = healthy('after unlock')
        check(tls.admin('SELECT COUNT(*) FROM mshealth.sample;') == '0', 'sample unchanged')
        checks.append('no test secret in probe argv, environment or client diagnostic streams')
        tls.admin(f'ALTER USER {ACCOUNT} ACCOUNT LOCK;')
        good.unlink()
        wrong.unlink()
    check(not tls.base.exists(), 'disposable lab and client files removed')
    return dict(result='passed', lab_removed=True, database=version, checks=checks,
                seconds=round(time.monotonic() - start, 2), probe_calls=calls,
                plugins=plugins, legacy=observations, healthy=normal, wrong_login=failed,
                recovered=recovered, transport='VERIFY_IDENTITY', privileges=['USAGE'],
                environment='local MySQL only; no Docker daemon or production connection')


if __name__ == '__main__':
    print(json.dumps(verify()))
