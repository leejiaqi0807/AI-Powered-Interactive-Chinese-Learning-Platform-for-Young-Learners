"""Validate suite partitioning without starting browsers or database processes."""
import json
import subprocess as sp
from collections import Counter
from lab import clean
from browser import SUITES, UI, cases
from check import inventory, require


def select(name):
    flags, filters = SUITES[name]
    env = dict(clean(), MS_QA_DIR="inventory-only", MS_QA_PORT="45000", DB_PORT="45000",
               DB_HOST="127.0.0.1", E2E_AUDIT="1")
    for flag in filter(bool, flags.split(",")):
        env["E2E_LOCAL_" + flag] = "1"
    data = sp.check_output(["node", "node_modules/@playwright/test/cli.js", "test", "--list",
                            "--reporter=json", *filters], cwd=UI, env=env)
    return list(cases(json.loads(data)))


if __name__ == "__main__":
    expected = {case["id"]: case["file"] for case in inventory()}
    actual = Counter()
    for name in SUITES:
        rows = select(name)
        print(name, len(rows), flush=True)
        require(rows, name)
        actual.update(case["id"] for case in rows)
    missing = set(expected) - actual.keys()
    duplicate = {case for case, n in actual.items() if n > 1}
    print("planned", len(expected), "missing", [expected[i] for i in missing], "duplicates",
          [expected[i] for i in duplicate])
    require(actual == Counter(expected.keys()), "Bad browser partition")
