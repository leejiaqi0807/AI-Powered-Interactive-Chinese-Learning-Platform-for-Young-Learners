"""Destructive only inside qa.lab's new loopback lab. No external SQL, connection options or dumps."""
from collections import Counter
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
from time import monotonic
import zlib

if __package__:
    from .lab import ROOT, FLAGS, clean
    from . import db_custody
else:
    from lab import ROOT, FLAGS, clean
    import db_custody

SOURCE = "mssource"
BACKUP_GRANT = "SELECT"
RESTORE_GRANT = "INSERT, CREATE, REFERENCES"
STATUS_COLUMNS = {
    "users": "id, created_at, active, deleted_at, session_version",
    "roles": "id, name",
    "user_roles": "user_id, role_id",
}
STATUS_SQL = """SELECT u.id,DATE_FORMAT(u.created_at,'%Y%m%d%H%i%s%f'),u.active+0,
 u.deleted_at IS NOT NULL,u.session_version,
 COALESCE((SELECT GROUP_CONCAT(r.name ORDER BY r.name SEPARATOR ',')
 FROM user_roles ur JOIN roles r ON ur.role_id=r.id WHERE ur.user_id=u.id),'NONE')
 FROM users u ORDER BY u.id;"""
TARGETS = {"msinterrupted": "interrupted", "msfailed": "failed", "msrestored": "restore"}
MIGRATIONS = ROOT / "backend/src/main/resources/db/migration"
# History-shaped synthetic records. Flyway execution and real checksum validation
# are independently exercised by the Java migration suite.
HISTORY = """
CREATE TABLE flyway_schema_history(
 installed_rank INT PRIMARY KEY, version VARCHAR(50), description VARCHAR(200) NOT NULL,
 type VARCHAR(20) NOT NULL, script VARCHAR(1000) NOT NULL, checksum INT,
 installed_by VARCHAR(100) NOT NULL, installed_on TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 execution_time INT NOT NULL, success BOOL NOT NULL, INDEX flyway_schema_history_s_idx(success)
) ENGINE=InnoDB;
"""
FIXTURES = r"""
SET @t=NOW(6);
INSERT INTO users(id,active,created_at,updated_at,display_name,email,password_hash,session_version,notify_review_queues,email_verified_at)
VALUES (1,1,@t,@t,'Admin','a@example.invalid',SHA2(RANDOM_BYTES(32),256),12,0,@t),
       (2,1,@t,@t,'学习，Ujian 🌱','b@example.invalid',SHA2(RANDOM_BYTES(32),256),3,1,@t),
       (3,0,@t,@t,'Closed','c@example.invalid',SHA2(RANDOM_BYTES(32),256),7,0,NULL);
UPDATE users SET deleted_at=@t WHERE id=3;
INSERT INTO roles(created_at,id,updated_at,name) VALUES (@t,1,@t,'ADMIN'),(@t,2,@t,'STUDENT');
INSERT INTO user_roles(role_id,user_id) VALUES (1,1),(2,2),(2,3);
INSERT INTO student_profiles VALUES(25,@t,7,@t,2,20,'COMPLETED','AUTOMATIC',0);
INSERT INTO points_transactions(points_delta,created_at,id,source_id,student_id,updated_at,source_type,reason)
 VALUES (25,@t,1,7,7,@t,'QUIZ','中文, O\'Neil\nMalay\\test');
INSERT INTO admin_invites(created_at,expires_at,updated_at,email,token_hash)
 VALUES (@t,@t+INTERVAL 1 DAY,@t,'invite@example.invalid',SHA2(RANDOM_BYTES(32),256));
INSERT INTO password_reset_tokens(created_at,expires_at,updated_at,user_id,token_hash)
 VALUES (@t,@t+INTERVAL 1 HOUR,@t,1,SHA2(RANDOM_BYTES(32),256));
INSERT INTO course_packages(created_at,id,updated_at,title,content_status) VALUES(@t,1,@t,'Intro','PUBLISHED');
INSERT INTO learning_modules VALUES(@t,1,@t,'First',1,1);
INSERT INTO lessons(created_at,id,module_id,updated_at,title,content_status,unit_position,revision_of_lesson_id)
 VALUES(@t,9,1,@t,'Original','PUBLISHED',1,NULL),(@t,2,1,@t,'Revision','DRAFT',2,9);
INSERT INTO uploaded_files VALUES(@t,48,1,1,@t,'video/mp4','lesson.mp4','local.mp4');
INSERT INTO recorded_lesson_videos(active,created_at,id,lesson_id,updated_at,uploaded_file_id,title,source_type,revision_source_id)
 VALUES(0,@t,9,9,@t,1,'Original','UPLOADED_FILE',NULL),(1,@t,3,9,@t,1,'New','UPLOADED_FILE',9);
INSERT INTO privacy_choices VALUES(2,'AI_TEXT','fixture',0,@t);
INSERT INTO privacy_events(user_id,purpose,policy_version,decision,language_code,recorded_at)
 VALUES(2,'AI_TEXT','fixture','WITHDRAWN','ms',@t);
INSERT INTO pending_support_erasure VALUES('fixture-only.png',@t,NULL);
UPDATE cost_service_state SET declined=5 WHERE service='MAIL';
INSERT INTO cost_reservations(service,feature,actor,fingerprint,reserved_at,usage_day,amount,outcome,input_tokens,output_tokens)
 VALUES ('CLAUDE','CHAT_TUTOR',RANDOM_BYTES(32),RANDOM_BYTES(32),UNIX_TIMESTAMP(),CURDATE(),76543,'COMPLETED',10,20);
INSERT INTO admin_factors VALUES(1,RANDOM_BYTES(48),31,@t);
INSERT INTO admin_recovery_codes VALUES(1,SHA2(RANDOM_BYTES(32),256),@t+INTERVAL 1 DAY);
INSERT INTO admin_enrollments VALUES(1,SHA2(RANDOM_BYTES(32),256),RANDOM_BYTES(48),SHA2(RANDOM_BYTES(32),256),12,@t+INTERVAL 10 MINUTE);
INSERT INTO admin_proof_limits VALUES(1,4,@t+INTERVAL 5 MINUTE);
SET @family=UUID();
INSERT INTO refresh_tokens(created_at,expires_at,updated_at,user_id,family_id,token_hash,persistent)
 VALUES (@t,@t+INTERVAL 1 HOUR,@t,1,@family,SHA2(RANDOM_BYTES(32),256),0);
INSERT INTO admin_sessions VALUES(@family,1,'Synthetic',@t,@t,@t+INTERVAL 3 MINUTE,1);
"""

def require(value, label):
    if not value:
        raise RuntimeError("Logical recovery: " + label)


def identifier(name):
    require(re.fullmatch('[a-z][a-z0-9_]*', name), 'unsupported identifier')
    return chr(96) + name + chr(96)


def lines(text):
    return text.rstrip('\n').split('\n') if text else []


def connection_name(role):
    return "'" + role + "'@'127.0.0.1'"


class Lab:
    def __init__(self, tls):
        env = tls.env
        self.tls = tls
        data = Path(env['MS_QA_DIR']).resolve()
        self.folder = data.parent
        port = env['MS_QA_PORT']
        require(data.name == 'mysql' and self.folder.name.startswith('spark-qa-') and
                env['DB_HOST'] == '127.0.0.1' and port == env['DB_PORT'], 'not a new sandbox')
        self.tools = {n:shutil.which(n, path=env['PATH']) for n in ('mysql','mysqldump')}
        require(all(self.tools.values()), 'matching MySQL command line tools required')
        self.secrets = {'root':env['DB_PASSWORD']}
        self.base = ['--no-login-paths', '--ssl-mode=VERIFY_IDENTITY', '--ssl-ca='+str(tls.ca), '--protocol=TCP', '--host=127.0.0.1',
                     '--port='+port, '--default-character-set=utf8mb4']
        directory, host, tcp, fk, native, uq, self.version = self.query(
            'root', 'SELECT @@datadir,@@bind_address,@@port,@@foreign_key_checks,'
                    '@@innodb_native_foreign_keys,@@unique_checks,VERSION();').split('\t')
        require(Path(directory).resolve() == data and (host,tcp,fk,native,uq) == ('127.0.0.1',port,'1','1','1'),
                'not the isolated MySQL or constraints disabled')
        self.cases = []
        self.masking_flag = []
        help_text = self.run('mysqldump','backup',['--help'], b'', help_only=True)
        if '--skip-masking-policies' in help_text:
            # The 26.10 client can otherwise emit a system-table access error with exit code 0.
            self.masking_flag.append('--skip-masking-policies')

    def test(self, label, ok):
        require(ok, label)
        self.cases.append(label)

    def run(self, exe, role, options, body, expect=(), help_only=False):
        proc_env = clean()
        defaults = '--no-defaults'
        if not help_only:
            config = self.folder / (role + '-' + exe + '-restore.cnf')
            if not config.exists():
                if exe == 'mysqldump':
                    # mysqldump rejects the mysql client's local-infile option.
                    db_custody.write_private(config, ("[client]\nuser="+role+"\npassword="+self.secrets[role]+
                                                       "\nssl-mode=VERIFY_IDENTITY\n").encode('ascii'))
                else:
                    self.tls._credentials(config,role,self.secrets[role])
            db_custody.require_private(config)
            defaults = '--defaults-file=' + str(config)
        result = sp.run([self.tools[exe],defaults,*self.base,*options],cwd=self.folder,
                        input=body,env=proc_env,capture_output=True,creationflags=FLAGS,timeout=75)
        error = re.search(rb'\bERROR (\d+)',result.stderr)
        code = int(error[1]) if error else 0
        if expect:
            require(result.returncode != 0 and code in expect, f'unexpected denial result ({code})')
            return ''
        # Never include the SQL, stderr, result rows or account materials in a failure.
        require(result.returncode == 0 and not result.stderr.strip(), f'{exe} failed for {role} ({code})')
        return result.stdout.decode('utf8').replace('\r\n','\n').rstrip('\n')

    def query(self, role, sql, database=None, expect=()):
        return self.run('mysql',role,['--connect-timeout=3','--batch','--raw','--binary-mode',
                    '--skip-column-names',*([database] if database else [])], (sql+'\n').encode(), expect)

    def denied(self, role, sql, label, database=None, codes=(1142,1143,1044)):
        self.query(role, sql, database, expect=codes)
        self.cases.append(label)

    def create_role(self, role, grants):
        self.secrets[role] = secrets.token_hex(32)
        who = connection_name(role)
        statements = ["CREATE USER "+who+" IDENTIFIED BY '"+self.secrets[role]+"' REQUIRE SSL;"]
        statements += ['GRANT '+rights+' ON '+identifier(schema)+'.'+table+' TO '+who+';'
                       for rights,schema,table in grants]
        self.query('root','\n'.join(statements))
        raw = self.query(role, 'SHOW GRANTS;')
        self.test('scoped grants '+role, len(lines(raw)) == len(grants)+1 and
                  all('GRANT OPTION' not in line and (' ON *.*' not in line or
                      line.startswith('GRANT USAGE ON *.*')) for line in lines(raw)))
        if role == 'statusreader':
            observed = set(lines(self.query(role, "SELECT TABLE_NAME,COLUMN_NAME,PRIVILEGE_TYPE "
                                      "FROM information_schema.COLUMN_PRIVILEGES WHERE TABLE_SCHEMA='mssource';")))
            expected = {table+'\t'+col+'\tSELECT' for table,cols in STATUS_COLUMNS.items() for col in cols.split(', ')}
        else:
            observed = set(lines(self.query(role, "SELECT TABLE_SCHEMA,PRIVILEGE_TYPE FROM "
                                      "information_schema.SCHEMA_PRIVILEGES;")))
            expected = {db+'\t'+privilege for rights,db,_ in grants for privilege in rights.split(', ')}
        self.test('exact effective grants '+role,observed==expected)

    def initialize(self):
        for db in (SOURCE,*TARGETS):
            self.query('root','CREATE DATABASE '+identifier(db)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;')
        self.query('root',HISTORY,SOURCE)
        migrations = sorted(MIGRATIONS.glob('V*.sql'),key=lambda f:int(f.name[1:].split('__')[0]))
        self.test('reviewed V1-V7 migration sequence', [x.name.split('__')[0] for x in migrations] ==
                  ['V'+str(i) for i in range(1,8)])
        for i,path in enumerate(migrations,1):
            require(re.fullmatch(r'V\d+__[A-Za-z0-9_]+\.sql',path.name),'unrecognized migration filename')
            script = path.read_text('utf-8-sig')
            require(not re.search(r'\b(foreign_key_checks|unique_checks)\s*=',script,re.I),'constraint change')
            checksum = zlib.crc32(''.join(script.splitlines()).encode())
            if checksum >= 2**31:
                checksum -= 2**32
            self.query('root',script + f"\nINSERT INTO flyway_schema_history VALUES ({i},'{i}','test',"
                       f"'SQL','{path.name}',{checksum},'isolated',CURRENT_TIMESTAMP,1,1);",SOURCE)
        self.query('root',FIXTURES,SOURCE)
        # A SELECT-only reader cannot prove absence of opaque objects itself.
        extra = self.query('root',"""SELECT
            (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
              AND (table_type<>'BASE TABLE' OR engine<>'InnoDB')),
            (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE()),
            (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema=DATABASE()),
            (SELECT COUNT(*) FROM information_schema.events WHERE event_schema=DATABASE()),
            (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='mysql' AND table_name LIKE '%mask%');""",SOURCE)
        self.test('reviewed InnoDB tables only and no masking metadata tables',extra=='0\t0\t0\t0\t0')
        self.create_role('backup', [(BACKUP_GRANT,SOURCE,'*')])
        self.create_role('statusreader',[('SELECT ('+cols+')',SOURCE,identifier(table))
                                         for table,cols in STATUS_COLUMNS.items()])
        self.create_role('auditcopy',[('SELECT',target,'*') for target in TARGETS])
        for target,role in TARGETS.items():
            self.create_role(role,[(RESTORE_GRANT,target,'*')])
        self.denied('backup','UPDATE users SET active=0 WHERE 1=0;', 'backup cannot update', SOURCE)
        self.denied('backup','CREATE TABLE forbidden (id INT);','backup cannot create',SOURCE)
        self.denied('backup','SELECT user FROM mysql.user LIMIT 0;', 'backup cannot read grant store')
        self.denied('statusreader','SELECT email FROM users LIMIT 0;', 'status excludes mailbox',SOURCE)
        self.denied('statusreader','SELECT password_hash FROM users LIMIT 0;', 'status excludes password hashes',SOURCE)
        self.denied('statusreader','SELECT user_id FROM admin_factors LIMIT 0;', 'status excludes MFA',SOURCE)
        self.denied('auditcopy','SELECT id FROM users LIMIT 0;', 'auditor cannot read source',SOURCE)
        for target,role in TARGETS.items():
            self.denied(role,'SELECT id FROM users LIMIT 0;',role+' cannot read source',SOURCE)
            self.denied('backup','SHOW TABLES;', 'backup cannot enter '+target,target)
            self.denied('statusreader','SHOW TABLES;', 'status cannot enter '+target,target)
        status = self.query('statusreader',STATUS_SQL,SOURCE)
        self.test('column-only state query preserves later revocation evidence',status ==
                  self.query('backup',STATUS_SQL,SOURCE) and len(lines(status))==3 and
                  lines(status)[-1].endswith('\t0\t1\t7\tSTUDENT'))

    def lock(self, role):
        self.query('root','ALTER USER '+connection_name(role)+' ACCOUNT LOCK;')
        self.denied(role,'SELECT 1;',role+' locked against a new connection',codes=(3118,))

    def dump(self, role, db):
        return self.run('mysqldump',role,[
            '--single-transaction','--quick','--skip-lock-tables','--skip-add-locks','--skip-disable-keys',
            '--skip-triggers','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob','--no-create-info',
            # --compact resets tz-utc. Export in the same explicit UTC used by the loader.
            '--skip-extended-insert','--complete-insert','--compact','--tz-utc',
            '--order-by-primary',*self.masking_flag,db], b'')


@dataclass
class Image:
    ddl: dict
    foreign: list
    indexes: list
    generated: list
    rows: list


def metadata(lab, role, db):
    def select(query):
        return lines(lab.query(role,query,db))
    tables = select('SHOW TABLES;')
    require(tables and all(re.fullmatch('[a-z][a-z0-9_]*',t) for t in tables), 'empty or unreviewed catalog')
    raw = lab.query(role,'\n'.join('SHOW CREATE TABLE '+identifier(t)+';' for t in tables),db)
    ddl = {}
    for block in re.split(r'\n(?=[a-z][a-z0-9_]*\tCREATE TABLE )',raw):
        table,statement = block.split('\t',1)
        require(statement.startswith('CREATE TABLE '+identifier(table)+' (') and
                'ENGINE=InnoDB' in statement and ';' not in statement,'unexpected table definition')
        ddl[table] = statement + ';'
    require(list(ddl)==tables,'incomplete DDL')
    foreign = [tuple(x.split('\t')) for x in select("""
        SELECT TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION
        FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
        ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION;""")]
    require(all(position == '1' and parent in ddl for _,_,parent,_,position in foreign),'unreviewed FK shape')
    indexes = select("""SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME,INDEX_TYPE,IS_VISIBLE
        FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
        ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX;""")
    generated = select("""SELECT TABLE_NAME,COLUMN_NAME,EXTRA,GENERATION_EXPRESSION FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND GENERATION_EXPRESSION<>'' ORDER BY TABLE_NAME,COLUMN_NAME;""")
    return ddl,foreign,indexes,generated


def snapshot(lab, role, db):
    # This is a quiescent synthetic schema. Production must also exclude concurrent DDL.
    before = metadata(lab,role,db)
    rows = lines(lab.dump(role,db))
    require(before == metadata(lab,role,db), 'catalog drift')
    return Image(*before,rows)


def history_times(lab, role, db):
    rows = lines(lab.query(role, 'SELECT installed_rank,UNIX_TIMESTAMP(installed_on) '
                           'FROM flyway_schema_history ORDER BY installed_rank;', db))
    require(rows and all(re.fullmatch(r'[0-9]+\t[0-9]+', row) for row in rows),
            'Invalid migration timestamps')
    return rows


# Only accept single-row data output from this process's own mysqldump.
# Do not replay client SET directives, table locks or other executable instructions.
LITERAL = re.compile(r"(?:'(?:[^'\\]|\\.|'')*'|NULL|0x[0-9A-Fa-f]+|-?[0-9]+(?:\.[0-9]+)?(?:[Ee][-+]?[0-9]+)?)")
QUOTED = chr(96)+r'([a-z][a-z0-9_]*)'+chr(96)
INSERT = re.compile(r'INSERT INTO '+QUOTED+r' \((.+?)\) VALUES \((.*)\);')


def split_row(line):
    parsed = INSERT.fullmatch(line)
    require(parsed,'unexpected dump instruction')
    table,names,body = parsed.groups()
    names = names.split(', ')
    require(all(re.fullmatch(QUOTED,f) for f in names),'unsupported column')
    values = []
    pos = 0
    while True:
        part = LITERAL.match(body,pos)
        require(part,'unsupported data literal')
        values.append(part[0])
        pos = part.end()
        if pos == len(body):
            break
        require(body[pos]==',','unsupported literal boundary')
        pos += 1
    return table,dict(zip([x[1:-1] for x in names],values,strict=True))


def ordered(image):
    from graphlib import TopologicalSorter
    dependencies = {name:set() for name in image.ddl}
    self_refs = {name:[] for name in image.ddl}
    buckets = {name:[] for name in image.ddl}
    for table,col,parent,key,_ in image.foreign:
        if parent != table:
            dependencies[table].add(parent)
        else:
            require(key=='id','unexpected self reference')
            self_refs[table].append(col)
    for line in image.rows:
        table,values = split_row(line)
        buckets[table].append((values,line))
    order = list(TopologicalSorter(dependencies).static_order())
    data = []
    for name in order:
        rows = buckets[name]
        if self_refs[name]:
            items = {values['id']:(values,line) for values,line in rows}
            require(len(items)==len(rows),'duplicate key in self-referencing table')
            refs = {key:{v[c] for c in self_refs[name] if v[c]!='NULL'} for key,(v,_) in items.items()}
            require(all(parents<=items.keys() for parents in refs.values()), 'missing parent')
            rows = [items[i] for i in TopologicalSorter(refs).static_order()]
        data.extend(statement for _,statement in rows)
    require(Counter(data)==Counter(image.rows),'row inventory mismatch')
    return [image.ddl[t] for t in order],data


def verify_data(lab, target):
    query = """SELECT
     (SELECT COUNT(*) FROM recorded_lesson_videos WHERE active_lesson_id=9 AND revision_source_id=9 AND id=3),
     (SELECT COUNT(*) FROM points_transactions WHERE source_key='QUIZ#7' AND points_delta=25),
     (SELECT COUNT(*) FROM admin_invites WHERE unaccepted_email='invite@example.invalid'),
     (SELECT COUNT(*) FROM password_reset_tokens WHERE active_token_user_id=1),
     (SELECT COUNT(*) FROM cost_reservations WHERE amount=76543 AND OCTET_LENGTH(actor)=32),
     (SELECT COUNT(*) FROM admin_factors WHERE OCTET_LENGTH(sealed_seed)=48 AND last_step=31),
     (SELECT COUNT(*) FROM admin_recovery_codes WHERE user_id=1),
     (SELECT COUNT(*) FROM privacy_choices WHERE allowed=0),
     (SELECT COUNT(*) FROM users WHERE id=3 AND active=0 AND deleted_at IS NOT NULL),
     (SELECT COUNT(*) FROM student_profiles p WHERE p.total_points=(SELECT SUM(points_delta)
         FROM points_transactions t WHERE t.student_id=p.id)),
     (SELECT COUNT(*) FROM uploaded_files u JOIN recorded_lesson_videos v ON u.id=v.uploaded_file_id
         WHERE u.file_size=48 AND v.active=1);"""
    lab.test('recomputed generated values, file link, points, MFA, cost and privacy',
             lab.query('auditcopy',query,target).split('\t') == ['1']*11)
    history = 'SELECT installed_rank,version,script,checksum,success FROM flyway_schema_history ORDER BY installed_rank;'
    old = lab.query('backup',history,SOURCE)
    lab.test('complete synthetic history preserved',len(lines(old))==7 and old==lab.query('auditcopy',history,target))
    lab.test('account ledger preserved',lab.query('statusreader',STATUS_SQL,SOURCE)==lab.query('auditcopy',STATUS_SQL,target))


def require_new(lab,target):
    require(target in TARGETS and lab.query('auditcopy','SHOW TABLES;',target)=='', 'nonempty destination')



def run_matrix(lab):
    lab.initialize()
    source_times = history_times(lab, 'backup', SOURCE)
    original = snapshot(lab,'backup',SOURCE)
    ddl,rows = ordered(original)
    lab.test('all generated columns present',len(original.generated)==4)
    lab.test('legacy and V7 tables present',len(ddl)>=78 and len(original.foreign)>=83)
    lab.test('unordered revision dependencies handled',len([1 for a,_,b,_,_ in original.foreign if a==b])>=6)
    lab.test('nonempty snapshot',len(rows)>=30)
    for bad in ('COMMIT;', rows[0]+' SELECT 1;'):
        try:
            split_row(bad)
        except RuntimeError:
            continue
        raise RuntimeError('Unexpected instruction accepted')
    lab.cases.append('non-data input rejected')
    writes = "SET time_zone='+00:00';\nSTART TRANSACTION;\n" + '\n'.join(rows)
    for target,role in TARGETS.items():
        # No user-provided path, target or archive. Do not reuse failed DDL.
        try:
            require_new(lab,target)
            lab.query(role,'\n'.join(ddl),target)
            lab.test(role+' constraints active',lab.query(role,
                     'SELECT @@foreign_key_checks,@@unique_checks;',target)=='1\t1')
            lab.denied(role,'SELECT id FROM users LIMIT 0;',role+' cannot read target',target)
            lab.denied(role,'DELETE FROM users WHERE 1=0;',role+' cannot erase target',target)
            lab.denied(role,'ALTER TABLE users ADD COLUMN forbidden INT;',role+' cannot alter schema',target)
            lab.denied(role,'DROP TABLE pending_support_erasure;',role+' cannot drop table',target)
            if role == 'interrupted':
                # Deliberate EOF before COMMIT. MySQL must roll back this connection's DML.
                lab.query(role,writes,target)
            elif role == 'failed':
                lab.denied(role,writes+'\nINSERT INTO user_roles(role_id,user_id) VALUES(1,999);',
                           'FK error aborts late import',target,(1452,))
                lab.denied(role,writes+'\nINSERT INTO user_roles(role_id,user_id) VALUES(1,1);',
                           'duplicate key aborts late import',target,(1062,))
                lab.denied(role,writes+"\nINSERT INTO points_transactions(points_delta,created_at,id,source_id,"
                           "student_id,updated_at,source_type,reason) VALUES(1,NOW(),2,7,7,NOW(),'QUIZ','duplicate');",
                           'generated secondary unique key enforced',target,(1062,))
                lab.denied(role,writes+'\nINSERT INTO student_profiles VALUES(0,NOW(),99,NOW(),3,999,'
                           "'COMPLETED','AUTOMATIC',0);",'CHECK error aborts late import',target,(3819,))
            else:
                flags = lab.query(role,writes+'\nSELECT @@foreign_key_checks,@@unique_checks; COMMIT;',target)
                lab.test('same load connection preserved both checks',flags=='1\t1')
        finally:
            lab.lock(role)
        if role != 'restore':
            try:
                require_new(lab,target)
            except RuntimeError as error:
                lab.test(role+' leftover DDL cannot be reused', str(error)=='Logical recovery: nonempty destination')
            else:
                raise RuntimeError('Accepted a partial destination')
            lab.test(role+' uncommitted rows absent',not lab.dump('auditcopy',target))
            continue
        copy = snapshot(lab,'auditcopy',target)
        lab.test('UTC restore preserves migration instants under a non-UTC server default',
                 history_times(lab, 'auditcopy', target) == source_times)
        lab.test('full DDL including sequence values preserved',original.ddl==copy.ddl)
        lab.test('foreign keys preserved',original.foreign==copy.foreign)
        lab.test('index definitions preserved',original.indexes==copy.indexes)
        lab.test('generation expressions preserved',original.generated==copy.generated)
        lab.test('all data rows with multiplicities preserved',Counter(original.rows)==Counter(copy.rows))
        checks = []
        for table,col,parent,key,_ in copy.foreign:
            t,c,p,k = map(identifier,(table,col,parent,key))
            checks.append(f'SELECT COUNT(*) FROM {t} a LEFT JOIN {p} b ON a.{c}=b.{k} '
                          f'WHERE a.{c} IS NOT NULL AND b.{k} IS NULL')
        orphans = lines(lab.query('auditcopy',' UNION ALL '.join(checks)+';',target))
        lab.test('zero orphaned references',orphans==['0']*len(checks))
        verify_data(lab,target)
    lab.test('source unchanged',snapshot(lab,'backup',SOURCE)==original)
    return dict(result='passed',transport='VERIFY_IDENTITY',database=lab.version,tables=len(ddl),rows=len(rows),
                foreign_keys=len(original.foreign),generated_columns=len(original.generated),
                indexes=len({tuple(r.split('\t')[:2]) for r in original.indexes}),orphans=0,
                history='V1-V7 SQL with synthetic history',quarantined=2,
                masking_option=bool(lab.masking_flag),checks=lab.cases,
                backup_privileges=[BACKUP_GRANT],restore_privileges=RESTORE_GRANT.split(', '),
                status_reader_columns=STATUS_COLUMNS)


def verify():
    start = monotonic()
    with db_custody.secure_lab() as tls:
        tls.admin("SET GLOBAL require_secure_transport=ON; SET GLOBAL time_zone='+08:00';")
        lab = Lab(tls)
        require(lab.query('root','SELECT @@session.time_zone;') == '+08:00', 'Lab timezone')
        result = run_matrix(lab)
    require(not lab.folder.exists(), 'lab removal incomplete')
    result.update(lab_removed=True,seconds=round(monotonic()-start,2))
    return result


if __name__ == '__main__':
    if len(sys.argv)!=1:
        raise SystemExit('Only the disposable built-in fixture is supported')
    print(json.dumps(verify(),sort_keys=True))
