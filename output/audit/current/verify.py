"""Check this saved run against its CSVs and working tree. Does not rerun the app."""

import csv
import hashlib
import re
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def table(name):
    with (HERE / (name + ".csv")).open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    assert rows and all(None not in r and None not in r.values() for r in rows), name
    return rows


def verify(archive):
    if not __debug__:
        raise RuntimeError("Run without Python's -O flag so all checks are active")

    def lines(name):
        return archive.read(name).decode().splitlines()

    assert not archive.testzip()
    sources = lines("sources.sha256")
    for entry in sources:
        digest, name = entry.split("  ", 1)
        path = (ROOT / name).resolve()
        assert ROOT in path.parents and hashlib.sha256(path.read_bytes()).hexdigest() == digest, name

    for file, column, log in [("frontend-tests", "Passed", "vitest-cases.log"),
                              ("backend-tests", "Cases", "java-methods.log")]:
        rows = table(file)
        count = sum(int(r[column]) for r in rows)
        assert count == len(lines(log))
        if file == "frontend-tests":
            actual = Counter("frontend/" + row.split()[1] for row in lines(log))
            key = "Spec"
        else:
            actual = Counter(row.split()[0] for row in lines(log))
            key = "Test class"
        assert actual == {r[key]: int(r[column]) for r in rows}, file
        assert not any(int(r.get(k, 0)) for r in rows for k in ("Skipped", "Errors", "Failures"))
        print(file, count)

    cases = table("workflows")
    routes_by_path = []
    for route in table("pages"):
        pattern = route["Path"] if route["Router name"] != "not-found" else "/not-found"
        pattern = re.sub(r"/:\w+\(([^)]+)\)\?", r"(?:/(?:\1))?", pattern)
        pattern = re.sub(r":\w+\(([^)]+)\)", r"(?:\1)", pattern)
        routes_by_path.append((re.compile(pattern), route["Router name"]))
    observed_pages = {}
    groups = sorted({r["ID"].split("-")[0] for r in cases})
    recorded = {}
    for group in groups:
        planned = []
        for row in lines(group + "-list.log"):
            match = re.match(r"\s+([^:]+\.spec\.ts):(\d+):\d+\s+›\s+(.+)$", row)
            if match:
                file, line, scenario = match.groups()
                planned.append(("frontend/e2e/" + file, line, scenario))
        assert planned and len(planned) == len(set(planned)), group
        completed = []
        visits = set()
        for row in lines(group + "-playwright.log"):
            if row.startswith("UI_AUDIT "):
                path = row.split()[1]
                visits.update(name for pattern, name in routes_by_path if pattern.fullmatch(path))
            match = re.match(r"ok\s+(\d+)\s+e2e[\\/]([^:]+):(\d+):\d+\s+›\s+(.+) \([^)]+\)$", row)
            if match:
                index, file, line, scenario = match.groups()
                completed.append(("frontend/e2e/" + file, line, scenario))
                recorded[group + "-" + index.zfill(3)] = completed[-1]
                observed_pages[group + "-" + index.zfill(3)] = " | ".join(sorted(visits))
                visits.clear()
        assert planned == completed, group
        checks = lines(group + "-desktop-regression.log")
        actual = checks[checks.index("check_name\tmismatches") + 1:]
        assert len(actual) == 36
        assert actual == [r["Check"] + "\t0" for r in table("database")
                          if r["Group"] == group and r["Mismatches"] == "0"]
    assert len(cases) == len(recorded)
    assert {p.name for p in (ROOT / "frontend/e2e").glob("*.spec.ts")} == {Path(r["File"]).name for r in cases}
    assert len(set(recorded.values())) == len(cases)
    for r in cases:
        assert r["Result"] == "PASS" and recorded.pop(r["ID"]) == (r["File"], r["Line"], r["Scenario"])
        assert observed_pages[r["ID"]] == r["Named routes observed"], r["ID"]
    outcomes = table("outcomes")
    actual = Counter((g, row) for g in groups for file in archive.namelist()
                     if file.startswith(g + "-") and file.endswith("-postconditions.log")
                     for row in lines(file)[1:])
    assert actual == Counter((r["Group"], "\t".join([r["Outcome"], r["Observed"], r["Expected"]]))
                             for r in outcomes if r["Observed"] == r["Expected"])
    for file, marker in [("curriculum", "CURRICULUM_AUDIT"), ("course", "COURSE_AUDIT")]:
        actual = [r.split()[1:] for r in lines("curriculum.log") if r.startswith(marker + " ")]
        assert actual == [list(r.values()) for r in table(file)], file
    stops = table("curriculum")
    assert len({r["Stop ID"] for r in stops}) == len(stops)
    for name, value in [("Published stops completed once each", len(stops)),
                        ("Questions in finished stops", sum(int(r["Questions"]) for r in stops)),
                        ("Stored XP after replay", int(stops[-1]["Cumulative XP"]))]:
        assert [int(r["Observed"]) for r in outcomes if r["Outcome"] == name] == [value], name

    def successes(files):
        return Counter((m, p) for f in files for m, p, status in map(str.split, lines(f)) if status.startswith("2"))

    http = successes([g + "-http.log" for g in groups])
    mvc = successes(["mockmvc.log"])
    per_group = {g: successes([g + "-http.log"]) for g in groups}
    statuses = defaultdict(Counter)
    for file in ["mockmvc.log"] + [g + "-http.log" for g in groups]:
        source = "MockMvc" if file == "mockmvc.log" else "HTTP"
        for method, path, status in map(str.split, lines(file)):
            statuses[source, method, path][status] += 1
    routes = {(m, p): role for _, m, p, role in map(str.split, lines("roles.log"))}
    assert len(routes) == len(table("api-coverage")) == len(table("permissions"))
    for r in table("api-coverage"):
        key = r["Method"], r["API path"]
        assert http[key] == int(r["HTTP 2xx"]) > 0 and mvc[key] == int(r["MockMvc 2xx"]) > 0, key
        for g in groups:
            assert per_group[g][key] == int(r[g + " HTTP 2xx"]), (g, key)
        for source in ("MockMvc", "HTTP"):
            counts = {s: int(n) for s, n in (item.split("=") for item in r[source + " status=count"].split(" | "))}
            assert statuses.pop((source, *key)) == counts, (source, key)
    assert not statuses
    for r in table("permissions"):
        assert routes.pop((r["Method"], r["Route"])) == r["Access"]
        assert r["Guest denied before handler"] == ("" if r["Access"] == "PUBLIC" else "401")
        assert r["Wrong workspace denied before handler"] == ("403" if r["Access"] in {"ADMIN", "STUDENT"} else "")

    ids = {r["ID"] for r in cases}
    assert all(set(r[key].split(" | ")) <= ids for r in table("pages")
               for key in ("Observed in workflow IDs", "Observed in layout IDs"))
    measured = Counter((path, viewport, max(int(px), 0)) for group in groups
                       for row in lines(group + "-playwright.log") if row.startswith("DESKTOP_AUDIT ")
                       for _, path, viewport, px in [row.split()])
    desktop = table("desktop")
    assert measured == Counter((r["Path"], k.split()[-1], int(v)) for r in desktop for k, v in r.items()
                               if k.startswith("Overflow px"))
    assert all(overflow == 0 for _, _, overflow in measured)
    for route in table("pages"):
        for label, layout in [("Observed in workflow IDs", False), ("Observed in layout IDs", True)]:
            matching = [r["ID"] for r in cases if ("10-desktop.spec.ts" in r["File"]) == layout
                        and route["Router name"] in r["Named routes observed"].split(" | ")]
            assert matching and matching == route[label].split(" | "), route["Router name"]
    assert all(r["Seen mounted"] == "YES" for r in table("components"))
    controls = table("controls")
    assert all(set(r["Case IDs with event"].split(" | ")) <= ids for r in controls if r["Browser event types"])
    case_numbers = Counter()
    event_ids = defaultdict(set)
    mounted = set()
    for row in lines("browser-events.log"):
        group, marker, value, event = row.split(maxsplit=3)
        if marker == "ok":
            case_numbers[group] += 1
            assert case_numbers[group] == int(value)
        elif event == "mounted":
            mounted.add(value)
        else:
            assert marker == "CONTROL_AUDIT"
            event_ids[value].add(f"{group}-{case_numbers[group] + 1:03}")
    assert case_numbers == Counter(r["ID"].split("-")[0] for r in cases)
    for r in controls:
        location = ":".join((r["File"][len("frontend/src/"):], r["Line"], r["Column"]))
        assert r["Case IDs with event"] == " | ".join(sorted(event_ids[location])), location
        assert (r["Browser DOM"] == "YES") == (location in mounted), location
        evidence = [kind for kind in ("browser", "component") if r[kind.title() + " event types"]]
        assert r["Action evidence"] == (" + ".join(evidence) or "no recorded action"), location
    for file, marker, column in [("browser-events.log", "CONTROL_AUDIT", "Browser event types"),
                                 ("simulated-events.log", "UNIT_CONTROL", "Component event types")]:
        observed = {tuple(row.split()[-2:]) for row in lines(file)
                    if marker in row.split() and not row.endswith(" mounted")}
        expected = {(":".join((r["File"][len("frontend/src/"):], r["Line"], r["Column"])), event)
                    for r in controls if r[column] for event in r[column].split(", ")}
        assert observed == expected, file
    assert table("no-action") == [r for r in controls if not r["Browser event types"] and not r["Component event types"]]
    print("Checked", len(sources), "source files,", len(cases), "workflows,", len(outcomes), "outcomes")
    print("Controls", dict(Counter(r["Action evidence"] for r in controls)))


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run Python without -O to enable verification.")
    with ZipFile(HERE / "evidence.zip") as evidence:
        verify(evidence)
