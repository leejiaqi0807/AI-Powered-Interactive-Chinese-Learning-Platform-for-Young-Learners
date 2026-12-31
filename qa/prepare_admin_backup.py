"""Offline P1-02 companion to the private P0 backup job. No network or Docker commands.
Use --check to exercise the pinned collector against synthetic inventory and file data.
No CLI mode overwrites the running job, provisions keys, or modifies a database.
"""
import argparse
import ast
import hashlib
import inspect
import json
import os
from pathlib import Path
import stat
from types import SimpleNamespace

BASE = 'a3844272b28ed4f5a8b156b584912d53dccbc35126871a1040058d3d5a5f0014'


def check_admin_mount(name, container, expected):
    source = Path('/etc/ms-admin-runtime')
    target = '/run/ms-admin'
    env = container['Config']['Env']
    configured = [v for v in env if v.startswith('APP_ADMIN_DIRECTORY=')]
    required = [v for v in env if v.startswith('APP_ADMIN_REQUIRED=')]
    matched = [m for m in container['Mounts'] if m['Source'] == str(source)
               or m['Destination'] == target or m['Destination'].startswith(target + '/')]
    if not configured and not matched:
        require(not required or required == ['APP_ADMIN_REQUIRED=false'], 'missing admin key mount')
        return
    require(name == 'api' and configured == ['APP_ADMIN_DIRECTORY=' + target] and len(matched) == 1,
            'admin directory mismatch')
    mount = matched[0]
    require(mount['Source'] == str(source) and mount['Destination'] == target and
            mount.get('RW') is False and mount.get('Type') == 'bind', 'unsafe admin mount')
    require(not any(source.is_relative_to(root) or root.is_relative_to(source) for root in INPUTS),
            'admin key archive overlap')
    meta = source.lstat()
    require(stat.S_ISDIR(meta.st_mode) and (meta.st_uid, meta.st_gid, stat.S_IMODE(meta.st_mode))
            == (0, 10001, 0o750), 'admin mount ownership')
    present = False
    for path in source.iterdir():
        item = path.lstat()
        require(stat.S_ISREG(item.st_mode) and item.st_nlink == 1 and item.st_size > 0 and
                (item.st_uid, item.st_gid, stat.S_IMODE(item.st_mode)) == (0, 10001, 0o440),
                'admin file mode')
        if path.name == 'factor.key':
            present = True
        else:
            require(path.suffix == '.permit' and path.stem.isascii() and path.stem.isdecimal(),
                    'unexpected admin file')
    require(present, 'missing admin key')
    expected[str(source)] = target


def transform(raw):
    if hashlib.sha256(raw).hexdigest() != BASE:
        raise ValueError('Unrecognized backup version. Review before proceeding.')
    original = raw.decode('utf-8')
    code = original
    for anchor, before in [('def inventory():', inspect.getsource(check_admin_mount) + '\n\n'),
                           ("  for m in c['Mounts']:", '  check_admin_mount(name,c,expected)\n')]:
        if code.count(anchor) != 1:
            raise ValueError('Unrecognized inventory format')
        code = code.replace(anchor, before + anchor)
    ast.parse(code)
    return code.encode()


def check(original=None, candidate=None):
    # Compile only the identified inventory functions from the exact audited revision.
    def ensure(ok, msg):
        if not ok:
            raise ValueError(msg)

    from pathlib import PurePosixPath
    Path = PurePosixPath
    class Item:
        def __init__(self, name, mode):
            self.name = name
            self.suffix = Path(name).suffix
            self.stem = Path(name).stem
            self.mode = mode
        def lstat(self):
            return SimpleNamespace(st_uid=0, st_gid=10001, st_mode=self.mode, st_nlink=1, st_size=1)

    src = '/etc/ms-admin-runtime'
    dest = '/run/ms-admin'
    bind = dict(Type='bind', Source=src, Destination=dest, RW=False)
    key = Item('factor.key', stat.S_IFREG | 0o440)
    files = [key, Item('7.permit', stat.S_IFREG | 0o440)]

    class FakePath(PurePosixPath):
        def iterdir(self):
            ensure(str(self) == src, 'unexpected directory access')
            return iter(files)
        def lstat(self):
            ensure(str(self) == src, 'unexpected metadata access')
            return Item(src, stat.S_IFDIR | 0o750).lstat()

    containers = []
    for role in ('api', 'web', 'db'):
        containers.append(dict(Id=role, Image=role, State=dict(Running=True),
            Config=dict(Env=[], Image=role, Labels={'com.docker.compose.service':role}), Mounts=[]))
    api, web, db = containers
    for service, source, target in [(api, '/etc/mandarinspark/ai.properties', '/run/mandarinspark-ai.properties'),
                                    (api, '/data/up', '/var/lib/mandarinspark'), (web, '/data/caddy', '/data'),
                                    (web, '/data/cfg', '/config'), (web, '/app/web', '/srv/www'),
                                    (web, '/app/Caddyfile', '/etc/caddy/Caddyfile'),
                                    (db, '/vol/mandarinspark_mysql_data/_data', '/var/lib/mysql')]:
        service['Mounts'].append(dict(Source=source, Destination=target))

    def mock(*cmd):
        if cmd[1:3] == ('compose','ps'):
            return 'api\nweb\ndb'
        if cmd[1] == 'inspect':
            return json.dumps(containers)
        if cmd[1] == 'image':
            return '[]' if 'RepoDigests' in cmd[-2] else cmd[-1]
        if cmd[1] == 'exec':
            return 'same'
        ensure(cmd[1:3] == ('compose','config'), 'unexpected command')
        return ''

    roots = [Path('/etc/mandarinspark'), Path('/app'), Path('/data'), Path('/etc/ms-backup')]
    def load(body):
        scope = dict(run=mock, require=ensure, digest=lambda x:'same', json=json, hashlib=hashlib,
                     stat=stat, Path=FakePath, ETC=Path('/etc/ms-backup'), UP=Path('/data/up'),
                     CADDY=Path('/data/caddy'), CFG=Path('/data/cfg'), ROOT=Path('/app'),
                     VOL=Path('/vol'), INPUTS=roots)
        nodes = [n for n in ast.parse(body).body if isinstance(n,ast.FunctionDef)
                 and n.name in ('inventory','check_admin_mount')]
        exec(compile(ast.Module(body=nodes,type_ignores=[]), 'pinned-inventory','exec'), scope)
        return scope['inventory']

    def fixture():
        # CI has no production backup collector or live metadata. Verify the same mount policy.
        scope = dict(require=ensure, Path=FakePath, INPUTS=roots, stat=stat)
        exec(compile(inspect.getsource(check_admin_mount), 'mount-policy', 'exec'), scope)
        check_mount = scope['check_admin_mount']
        for c in containers:
            check_mount(c['Id'], c, {})
        return containers

    new = fixture if original is None else load(candidate)
    checks = []
    def result(label, job, expected):
        try:
            ensure(len(job()) == 3, 'service count')
        except ValueError as exc:
            if str(exc) != expected:
                raise
        else:
            if expected is not None:
                raise RuntimeError('Expected rejection: ' + label)
        checks.append(label)
    result('legacy inventory accepted',new,None)
    api['Config']['Env'].append('APP_ADMIN_DIRECTORY=' + dest)
    result('missing mount rejected',new,'admin directory mismatch')
    api['Mounts'].append(bind)
    if original is not None:
        result('old collector rejects added mount',load(original),'unmapped mount')
    result('read-only API bind accepted',new,None)
    bind['RW'] = True
    result('write access rejected',new,'unsafe admin mount')
    bind['RW'] = False
    key.mode = stat.S_IFREG | 0o444
    result('public read rejected',new,'admin file mode')
    key.mode = stat.S_IFLNK | 0o440
    result('link rejected',new,'admin file mode')
    key.mode = stat.S_IFREG | 0o440
    files.append(Item('unexpected', stat.S_IFREG | 0o440))
    result('unexpected material rejected',new,'unexpected admin file')
    files.pop()
    files.remove(key)
    result('absent protection key rejected',new,'missing admin key')
    files.append(key)
    roots.append(Path('/etc'))
    result('overlap rejected',new,'admin key archive overlap')
    roots.pop()
    web['Mounts'].append(bind)
    result('non API mount rejected',new,'admin directory mismatch')
    web['Mounts'].pop()
    if original is None:
        return checks
    web['Mounts'].append(dict(Source='/unexpected',Destination='/unexpected'))
    result('original closed inventory retained',new,'unmapped mount')
    if b'INPUTS=' not in original or [x for x in original.splitlines() if x.startswith(b'INPUTS=')] != [
            x for x in candidate.splitlines() if x.startswith(b'INPUTS=')]:
        raise RuntimeError('Archive inputs changed')
    checks.append('archive inputs unchanged')
    try:
        transform(original+b' ')
    except ValueError:
        checks.append('source drift rejected')
    else:
        raise RuntimeError('Unknown backup accepted')
    return checks


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('original', type=Path)
    group = args.add_mutually_exclusive_group(required=True)
    group.add_argument('--check', action='store_true')
    group.add_argument('--candidate', type=Path)
    options = args.parse_args()
    data = options.original.read_bytes()
    patched = transform(data)
    tests = check(data, patched)
    if options.candidate:
        with os.fdopen(os.open(options.candidate, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as f:
            f.write(patched)
            f.flush()
            os.fsync(f.fileno())
    print(json.dumps(dict(base=BASE, candidate=hashlib.sha256(patched).hexdigest(),
                          simulated=True, passed=tests)))
