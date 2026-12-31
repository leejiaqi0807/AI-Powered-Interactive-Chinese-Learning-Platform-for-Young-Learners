"""Run only with private, disposable MySQL created by db_custody, never a supplied DB address."""
import json
import os
import secrets
import subprocess as sp
import sys
import time
import re
from pathlib import Path
from contextlib import contextmanager
from collections import Counter
from dataclasses import replace

import lab
import db_custody
import db_restore
from db_policy import grants

BASE = lab.ROOT / 'backend'
MAIN = 'com.example.aichinese.AichineseApplication'
HOST = '127.0.0.1'
USER = 'ms_app_a'


def require(value, message):
    if not value:
        raise RuntimeError(message)


def credentials(tls, tag, metadata):
    path = tls.base / (tag + '-' + secrets.token_hex(5))
    path.mkdir(mode=0o700)
    for key, value in metadata.items():
        db_custody.write_private(path / key, str(value).encode('utf8'))
    return path


def account(tls, schema, user, source=None):
    password = secrets.token_hex(32)
    tls.admin(f"CREATE USER '{user}'@'{HOST}' IDENTIFIED BY '{password}' REQUIRE SSL;" +
              grants(schema, user, HOST, source))
    return password


def release(tls, schema, version, java, refusal=None):
    password = account(tls, schema, 'ms_migrate', version)
    path = credentials(tls, 'migration', {'host': HOST, 'port':tls.port, 'schema':schema,
                                           'from':version,'password':password})
    try:
        p = sp.run([*java, '--database-migrate', str(path)], env=dict(lab.clean(),
                   JAVA_TOOL_OPTIONS=tls.java_env['JAVA_TOOL_OPTIONS']), cwd=BASE,
                   capture_output=True, timeout=120)
        output = p.stdout + p.stderr
        require(password.encode() not in output, "Credential appeared in tool output")
        errors = re.findall(rb'Database contract refused: [A-Za-z ._-]+|Database release failed', output)
        if refusal:
            require(p.returncode != 0 and b"Database contract refused: " + refusal in output,
                    "Expected migration refusal missing: " + str(errors[:1]))
        else:
            require(not p.returncode and b"Database release validated" in output,
                    "Migration process failed " + str(errors[:1]))
            require(b"latest verified version of MySQL is 9.4" in output,
                    "Review Flyway compatibility and build before changing the verified release")
    finally:
        tls.admin("DROP USER 'ms_migrate'@'127.0.0.1'")
        (path / 'password').unlink()


def runtime(tls, schema):
    pwd = account(tls, schema, USER)
    files = credentials(tls, 'runtime', {'spring.datasource.username':USER,'spring.datasource.password':pwd})
    env = dict(lab.clean(), DB_HOST=HOST, DB_PORT=str(tls.port), DB_NAME=schema,
               MS_QA_DIR=str(tls.data), MS_QA_PORT=str(tls.port), DB_CREDENTIALS_DIR=files.as_posix(),
               DB_CA_STORE=tls.truststore.as_posix(), JWT_SECRET=secrets.token_hex(48),
               APP_STORAGE_ROOT=str(tls.base / 'storage'))
    return env, pwd


def init(tls, schema):
    require(schema in ('mslab','ms_lab','ai_chinese_learning_e2e','ai_chinese_learning_e2e_library',
                       'ai_chinese_learning_e2e_timers','ai_chinese_learning_e2e_digest'), "Not a QA schema")
    tls.admin('SET GLOBAL require_secure_transport=ON; CREATE DATABASE ' + schema +
              ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;')


@contextmanager
def desktop(flags):
    installed = next((i.lower() for i in flags.split(',') if i in ('DIGEST','TIMERS','LIBRARY')), '')
    db = 'ai_chinese_learning_e2e' + ('_' + installed if installed else '')
    with db_custody.secure_lab() as tls:
        init(tls,db)
        release(tls,db,0,[db_custody.binary('java'),'@target-e2e/classpath.args',MAIN])
        env,pwd = runtime(tls,db)
        if not installed:
            del env["DB_NAME"]
        env.update(DB_USERNAME=USER,DB_PASSWORD=pwd,MS_QA_RESTRICTED="true")
        require('MYSQL_PWD' not in env and 'JAVA_TOOL_OPTIONS' not in env, 'Bootstrap settings inherited')
        # Only the synthetic fixture client can backdate points and badges. Never grant this to Spring.
        teacher = secrets.token_hex(32)
        login = "'ms_lab_fixture'@'127.0.0.1'"
        tls.admin(f"CREATE USER {login} IDENTIFIED BY '{teacher}' REQUIRE SSL;"
                  + f"GRANT SELECT ON {chr(96)}{db.replace('_',chr(92)+'_')}{chr(96)}.* TO {login};"
                  + ''.join(f"GRANT {op} ON {db}.{table} TO {login};" for op, tables in (
                      ('INSERT','ai_usage_logs audit_logs notifications privacy_choices support_messages support_requests user_roles'),
                      ('DELETE', 'user_roles'),
                      ('UPDATE (created_at, expires_at)', 'email_confirmation_tokens'),
                      ('UPDATE','admin_invites ai_practice_checks ai_usage_quota_counters daily_streaks email_change_tokens '
                       'flashcards learn_lesson_completions learning_mistakes learning_plans level_check_questions '
                       'password_reset_tokens points_transactions student_badges support_request_numbers support_requests '
                       'system_settings xiaomei_memory_notes privacy_choices')) for table in tables.split()))
        tls._credentials(tls.base / 'fixture.cnf', 'ms_lab_fixture', teacher)
        yield env


def fixture(tls, version):
    cp=BASE / 'target/runtime.classpath'
    if not cp.exists():
        sp.run([str(BASE / lab.MVN), '-B', 'dependency:build-classpath', '-DincludeScope=runtime',
                '-Dmdep.outputFile=target/runtime.classpath'], cwd=BASE, env=lab.clean(),check=True)
    classes=str(BASE / 'target/classes') + os.pathsep + cp.read_text().strip()
    options=tls.base / 'baseline.args'
    options.write_text('-cp "' + classes.replace("\\","/") + '"\n', encoding='utf8')
    result=sp.run([db_custody.binary('java'),'@'+str(options),str(lab.ROOT/'qa/DatabaseBaseline.java'),str(version)],
                  env=tls.java_env,cwd=BASE,capture_output=True,timeout=120)
    require(result.returncode==0,'Independent Flyway baseline failed')


def boot(tls, env, java, *, reject=False):
    tmp = tls.base / ('log-' + secrets.token_hex(5))
    runtime_env = dict(env, SPRING_PROFILES_ACTIVE='prod', SPRING_CONFIG_LOCATION='classpath:/',
                       SERVER_ADDRESS=HOST, SERVER_PORT='0', JWT_REFRESH_COOKIE_SECURE='true',
                       SMTP_ENABLED='true', SMTP_HOST=HOST, SMTP_PORT='1', SMTP_USERNAME='lab@example.invalid',
                       SMTP_PASSWORD=secrets.token_hex(32), SMTP_FROM='lab@example.invalid',
                       FRONTEND_BASE_URL='https://study.example.invalid', AI_ENABLE_REAL_PROVIDER='false',
                       APP_CORS_ALLOWED_ORIGINS='https://study.example.invalid', APP_SCHEDULING_ENABLED='false',
                       UPLOAD_DIR=str(tls.base/'uploads'), RECORDED_VIDEO_UPLOAD_DIR=str(tls.base/'video'))
    with tmp.open('wb') as log:
        process=sp.Popen([*java],env=runtime_env,cwd=tls.base,stdout=log,stderr=sp.STDOUT,
                         creationflags=lab.FLAGS)
        try:
            end=time.monotonic()+150
            ready=False
            while time.monotonic()<end and process.poll() is None:
                time.sleep(.5)
                if b'Started AichineseApplication' in tmp.read_bytes():
                    time.sleep(1)
                    if process.poll() is None and tls.admin('select count(*) from mslab.roles')=='2':
                        ready=True
                        break
            logs=tmp.read_bytes()
            for item in (env['JWT_SECRET'],runtime_env['SMTP_PASSWORD'],
                         (Path(env['DB_CREDENTIALS_DIR'])/'spring.datasource.password').read_text()):
                require(item.encode() not in logs,'Credential present in application output')
            if reject:
                require(not ready and process.poll() not in (None,0) and b'Database contract refused:' in logs,
                        "Invalid runtime was not refused at database guard")
            else:
                require(ready and process.poll() is None, 'Restricted production-profile start failed')
                require(tls.admin("select count(*)>0 from performance_schema.threads t join "
                             "performance_schema.status_by_thread s on t.thread_id=s.thread_id "
                             "where processlist_user='ms_app_a' and s.variable_name='Ssl_version' "
                             "and s.variable_value in ('TLSv1.2','TLSv1.3')")=='1', 'Missing encrypted runtime')
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(15)
                except sp.TimeoutExpired:
                    process.kill()
                    process.wait(10)
    tmp.unlink()


def historical_copy():
    with db_custody.secure_lab() as tls:
        init(tls,'mslab')
        # Exercise TIMESTAMP conversion even on a runner whose system zone is UTC.
        tls.admin("SET GLOBAL time_zone='+08:00';")
        fixture(tls,4)
        tls.admin("SET time_zone='+08:00'; use mslab; insert into roles (created_at,updated_at,name) values (now(),now(),'ADMIN');"
                  "insert into users (id,active,created_at,updated_at,display_name,email,password_hash,session_version,"
                  "notify_review_queues,email_verified_at) values(1,1,now(),now(),'Lab','lab@example.invalid',"
                  "sha2(uuid(),256),6,1,now()); insert into user_roles(user_id,role_id) select 1,id from roles;"
                  "insert into refresh_tokens(user_id,family_id,token_hash,created_at,updated_at,expires_at,persistent)"
                  " values(1,uuid(),sha2(uuid(),256),now(),now(),now()+interval 1 hour,0);"
                  "insert into users(id,active,created_at,updated_at,display_name,email,password_hash,session_version,"
                  "notify_review_queues) values(2,1,now(),now(),'Learner','student@example.invalid',sha2(uuid(),256),0,1);"
                  "insert into student_profiles(id,total_points,created_at,updated_at,user_id,daily_goal_xp,hint_mode,"
                  "plan_setup_state,plan_skip_revision) values(1,319,now(),now(),2,20,'AUTOMATIC','COMPLETED',0);"
                  "update cost_service_state set declined=17 where service='MAIL';")
        lab_db=db_restore.Lab(tls)
        lab_db.create_role('backup',[('SELECT','mslab','*')])
        require(lab_db.query('backup', 'SELECT @@session.time_zone;') == '+08:00', 'V4 source timezone')
        instants = db_restore.history_times(lab_db, 'backup', 'mslab')
        image=db_restore.snapshot(lab_db,'backup','mslab')
        lab_db.lock('backup')
    require(not tls.base.exists(), 'Source remained after capture')
    return image, instants


def compare_history(image, copy):
    # Separate checks also identify the failing invariant in the redacted CI frames.
    require(image.ddl.keys() == copy.ddl.keys(), 'V4 table inventory changed')
    require(image.ddl == copy.ddl, 'V4 DDL or sequence changed')
    require(image.foreign == copy.foreign, 'V4 foreign keys changed')
    require(image.indexes == copy.indexes, 'V4 indexes changed')
    require(image.generated == copy.generated, 'V4 generated expressions changed')
    require(len(image.rows) == len(copy.rows), 'V4 row count changed')
    require(Counter(image.rows) == Counter(copy.rows), 'V4 row content or multiplicity changed')


def check_history_comparison(image):
    # A logical restore can change dump order. Keep every value and duplicate count.
    require(len(set(image.rows)) > 1, 'Expected distinct fixture rows')
    compare_history(image, replace(image, rows=image.rows[::-1]))
    changed = dict(image.ddl)
    changed['users'], n = re.subn(r' AUTO_INCREMENT=\d+', ' AUTO_INCREMENT=99999',
                                   changed['users'])
    require(n == 1, 'Expected users sequence in fixture')
    for altered in (replace(image, ddl=changed),
                    replace(image, rows=image.rows[1:]),
                    replace(image, rows=[image.rows[1], *image.rows[1:]]),
                    replace(image, foreign=image.foreign[1:]),
                    replace(image, indexes=image.indexes[1:]),
                    replace(image, generated=image.generated[1:])):
        try:
            compare_history(image, altered)
        except RuntimeError:
            continue
        raise RuntimeError('V4 comparison accepted a changed fixture')


def restore_history(tls, image, instants):
    db=db_restore.Lab(tls)
    db.create_role('restore',[(db_restore.RESTORE_GRANT,'mslab','*')])
    db.create_role('auditcopy',[('SELECT','mslab','*')])
    try:
        require(not db.query('auditcopy','SHOW TABLES;', 'mslab'), 'Destination already exists')
        ddl,rows=db_restore.ordered(image)
        db.query('restore','\n'.join(ddl),'mslab')
        checks=db.query('restore',"SET time_zone='+00:00'; START TRANSACTION;\n"+'\n'.join(rows)
                        +'\nSELECT @@foreign_key_checks,@@unique_checks; COMMIT;', 'mslab')
        require(checks=='1\t1', 'Restore checks missing')
        copy = db_restore.snapshot(db,'auditcopy','mslab')
        require(db_restore.history_times(db, 'auditcopy', 'mslab') == instants, 'V4 migration times shifted')
        compare_history(image, copy)
        return image.rows == copy.rows
    finally:
        db.lock('restore')
        db.lock('auditcopy')


def check_expiry(tls,env):
    # Invoke the real job once without waiting three minutes or enabling unrelated scheduled tasks.
    opts=tls.base/'runtime.args'
    cp=BASE/'target/runtime.classpath'
    classes=str(BASE / 'target/classes') + os.pathsep + cp.read_text().strip()
    opts.write_text('-cp "' + classes.replace("\\","/") + '"\n',encoding='utf8')
    outcome=sp.run([db_custody.binary('java'),'@'+str(opts),str(lab.ROOT/'qa/DatabaseJob.java')],
                   env=dict(env,JAVA_TOOL_OPTIONS=tls.java_env['JAVA_TOOL_OPTIONS']),cwd=BASE,
                   capture_output=True,timeout=90)
    require(outcome.returncode==0, 'Restricted scheduled cost expiry failed')


def check_lock(tls, java):
    # Hold only the application's named release lock, in this newly created lab.
    name = "'mandarinspark.schema.release'"
    with sp.Popen([*tls._options(tls._owner), '--unbuffered'], cwd=tls.base, env=lab.clean(),
                  stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.DEVNULL, creationflags=lab.FLAGS) as session:
        try:
            session.stdin.write(("SELECT GET_LOCK("+name+",0);\n").encode())
            session.stdin.flush()
            for _ in range(30):
                if tls.admin("SELECT IS_FREE_LOCK("+name+")")=='0':
                    break
                time.sleep(.2)
            else:
                raise RuntimeError("No isolated lock holder")
            release(tls,'mslab',4,java,b'release already running')
        finally:
            session.stdin.close()
            try:
                session.wait(8)
            except sp.TimeoutExpired:
                session.kill()
                session.wait(5)
    require(tls.admin("SELECT IS_FREE_LOCK("+name+")")=='1', 'Lingering lock')


def verify():
    jar = BASE/'target/mandarinspark.jar'
    require(jar.is_file(), "Build production jar first")
    java=[db_custody.binary('java'),'-Xmx480m','-jar',str(jar)]
    passed=[]
    for version in (0,3,4):
        if version == 4:
            backup, instants = historical_copy()
        with db_custody.secure_lab() as tls:
            init(tls,'mslab')
            if version==3:
                fixture(tls,version)
            if version==4:
                check_history_comparison(backup)
                same_order = restore_history(tls, backup, instants)
                passed.append("V4 UTC reload preserved migration timestamps from a +08:00 source")
                passed.append("V4 dump imported with constraints, dedicated identities, matching DDL and data after source destruction")
                check_lock(tls,java)
                passed.append("Concurrent release refused and advisory lock released")
                tls.admin("alter table mslab.roles add column unexpected int")
                release(tls,'mslab',version,java,b'schema drift')
                require(tls.admin("select count(*) from mslab.flyway_schema_history")=='4','Unexpected history write')
                tls.admin("alter table mslab.roles drop column unexpected")
                passed.append("V4 schema drift blocked before DDL")
            release(tls,'mslab',version,java)
            passed.append(f"V{version} to V7 with pinned checksums, catalog and release permissions")
            if version==4:
                require(tls.admin("select count(*) from mslab.admin_sessions where user_id=1 and verified_until is null "
                                  "and with_factor=0")=='1' and
                        tls.admin("select declined from mslab.cost_service_state where service='MAIL'")=='17' and
                        tls.admin('select total_points from mslab.student_profiles where user_id=2')=='319',
                        'V4 business state not preserved')
                passed.append("Admin session migrated without step-up, cost state and 319 points preserved")
                release(tls,'mslab',7,java)
                passed.append("V7 read-only release verification")
                env,pwd=runtime(tls,'mslab')
                check_expiry(tls,env)
                passed.append("Runtime OutboundCostGuard removed 36-day usage only, retaining current reservation")
                f=tls.base/'runtime.cnf'
                tls._credentials(f,USER,pwd)
                for sql in ("CREATE TABLE mslab.extra(id int)", "ALTER TABLE mslab.users ADD extra int",
                            "UPDATE mslab.flyway_schema_history SET checksum=0 WHERE 1=0",
                            "DELETE FROM mslab.flyway_schema_history WHERE 1=0",
                            "DELETE FROM mslab.audit_logs WHERE 1=0", "DELETE FROM mslab.users WHERE 1=0",
                            "UPDATE mslab.audit_logs SET action_type='x' WHERE 1=0",
                            "DELETE FROM mslab.ai_usage_logs WHERE 1=0",
                            "UPDATE mslab.points_transactions SET points_delta=1 WHERE 1=0",
                            "SELECT * FROM mysql.user LIMIT 0"):
                    tls._sql(f,sql,deny=(1142,1143,1044))
                    passed.append('Refusal: '+sql.split(' WHERE')[0])
                metrics=[]
                for _ in range(2):
                    boot(tls,env,java)
                    metrics.append(tls.admin("use mslab;select (select count(*) from roles),"
                              "(select count(*) from system_settings),(select count(*) from users),"
                              "(select count(*) from badges),(select count(*) from learning_categories),"
                              "(select total_points from student_profiles where user_id=2),(select count(*) from flyway_schema_history)"))
                require(metrics[0]==metrics[1] and metrics[0].split('\t')[-2:]==['319','7'],'Repeated seeding')
                passed.append("Two production-profile boots preserved catalog, reference data and account counts")
                tls.admin("GRANT ALTER ON mslab.users TO 'ms_app_a'@'127.0.0.1'")
                boot(tls,env,java,reject=True)
                passed.append("Overprivileged runtime refused")
            elif version==3:
                # Add a failed record after the seven real migrations, never edit a successful one.
                tls.admin("insert into mslab.flyway_schema_history (installed_rank,version,description,type,script,"
                          "installed_by,execution_time,success) values(8,'8','fixture','SQL','fixture','lab',0,0)")
                release(tls,'mslab',7,java,b'history drift')
                require(tls.admin("select count(*) from mslab.flyway_schema_history where success=0")=='1',
                        'Failed history not preserved')
                passed.append("Failed history retained and automatic repair refused")
        require(not tls.base.exists(), 'Lab remained')
    return dict(result='passed',lab_removed=True,checks=passed,original_dump_order=same_order,
                comparison_controls=dict(permutations_accepted=1,changes_rejected=6),
                historical_restore=dict(tables=len(backup.ddl),rows=len(backup.rows),source_removed=True,
                                        same_catalog_and_data=True,history='Flyway V1-V4',constraints_enabled=True),
                source_versions=[0,3,4],target=7,
                flyway_verified_mysql='9.4',compatibility_warning_observed=True)


if __name__ == '__main__':
    print(json.dumps(verify()))
