"""Canonical direct grants for this release. Offline output contains no passwords and never connects."""
import argparse
import ipaddress
import json
import hashlib
import re
from pathlib import Path

DB = Path(__file__).resolve().parents[1] / "backend/src/main/resources/db"
TICK = chr(96)


def grants(schema, user, host, source=None):
    if not re.fullmatch('[a-z][a-z0-9_]{0,63}', schema) or schema in {'sys', 'mysql', 'information_schema', 'performance_schema'}:
        raise ValueError('Invalid schema')
    address = ipaddress.IPv4Address(host)
    if not any(address in ipaddress.IPv4Network(net) for net in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','127.0.0.1/32')):
        raise ValueError('Require one explicit private source IPv4 address')
    runtime = user in ('ms_app_a', 'ms_app_b') and source is None
    if not runtime and (user != 'ms_migrate' or source not in (0, 3, 4, 7)):
        raise ValueError('Use a dedicated account and an approved source version')
    acl = (DB / ('runtime.acl' if runtime else f'from-{source}.acl')).read_text('utf8')
    scope = TICK + schema + TICK
    wildcard = TICK + schema.replace('_', r'\_') + TICK
    sql = []
    for line in acl.splitlines():
        table, permissions = line.split(' ', 1)
        if table == '*' and not runtime:
            table_name = wildcard + '.*'
        elif re.fullmatch('[a-z_]+', table):
            table_name = scope + '.' + TICK + table + TICK
        else:
            raise ValueError('Unknown object')
        sql.append(f"GRANT {permissions} ON {table_name} TO '{user}'@'{host}';")
    return '\n'.join(sql)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('schema')
    parser.add_argument('user', choices=['ms_app_a','ms_app_b','ms_migrate'])
    parser.add_argument('host')
    parser.add_argument('directory', type=Path)
    parser.add_argument('--source-version', type=int, choices=[0, 3, 4, 7])
    args = parser.parse_args()
    sql = grants(args.schema, args.user, args.host, args.source_version) + '\n'
    args.directory.mkdir(mode=0o700, exist_ok=False)
    out = args.directory / 'review-grants.sql'
    with out.open('x', encoding='utf8', newline='\n') as f:
        f.write(sql)
    print(json.dumps(dict(digest=hashlib.sha256(out.read_bytes()).hexdigest(),
                          template='runtime' if args.source_version is None else 'migration',
                          grants=len(sql.splitlines()), executed=False)))
