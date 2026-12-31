"""Same quality gates on a disposable source checkout and on Actions."""
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import argparse
import json
import os
import re
import subprocess as sp
import sys
import time
import traceback
import xml.etree.ElementTree as ET
import zipfile

import audit
import admin_ops
import browser
from lab import ROOT, WIN, clean, sandbox, backend

UI = ROOT / "frontend"
API = ROOT / "backend"
OUT = ROOT / "qa/results"
PUBLIC = OUT / "summary"
NPM = "npm.cmd" if WIN else "npm"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def fingerprint():
    digest = sha256()
    inputs = [API / "src", API / ".mvn", ROOT / "qa", UI / "src", UI / "public", UI / "e2e",
              ROOT / ".github/workflows"]
    files = [p for d in inputs for p in d.rglob("*") if p.is_file() and
             OUT not in p.parents and "__pycache__" not in p.parts and p.suffix != ".md"]
    files += [API / name for name in ["pom.xml", "mvnw", "mvnw.cmd"]]
    files += [f for f in UI.iterdir() if f.is_file() and not f.name.startswith(".env")]
    for p in sorted(files, key=lambda f: f.relative_to(ROOT).as_posix()):
        digest.update(p.relative_to(ROOT).as_posix().encode() + b"\0")
        data = p.read_bytes()
        if p.suffix not in (".webm", ".mov", ".mp4", ".png", ".ico", ".woff2"):
            data = data.replace(b"\r\n", b"\n")
        digest.update(sha256(data).digest())
    return digest.hexdigest()


def command(args, folder=UI, env=None, log=None):
    if log:
        with log.open("wb") as output:
            result = sp.run(args, cwd=folder, env=env or clean(), stdout=output, stderr=sp.STDOUT)
    else:
        result = sp.run(args, cwd=folder, env=env or clean())
    require(result.returncode == 0, "Failed " + " ".join(args[:3]))


def install():
    command([NPM, "ci", "--no-fund", "--no-audit"])


def web(report):
    install()
    for name in ["lint", "format:check", "build"]:
        command([NPM, "run", name])
    bundles = list((UI / "dist/assets").glob("*.js"))
    require(bundles and all(not re.search("data-testid|[tT]estId:", b.read_text("utf8")) for b in bundles),
            "Test selectors leaked into production JS")
    report["bundle_bytes"] = sum(p.stat().st_size for p in bundles)
    path = OUT / "vitest.json"
    path.unlink(missing_ok=True)
    code = sp.run(["node", "node_modules/vitest/vitest.mjs", "run", "--coverage", "--maxWorkers=3",
                   "--reporter=json", "--outputFile=" + str(path)], cwd=UI, env=clean()).returncode
    tests = json.loads(path.read_text("utf8"))
    report["counts"] = {k: v for k, v in tests.items() if k.startswith("num")}
    report["files"] = [{"path": Path(f["name"]).relative_to(UI).as_posix(),
                        "tests": len(f["assertionResults"]), "status": f["status"],
                        "failures": [i for i, t in enumerate(f["assertionResults"]) if t["status"] != "passed"]}
                       for f in tests["testResults"]]
    require(not code and tests["success"] and tests["numTotalTests"] == tests["numPassedTests"]
            and tests["numTotalTests"] >= 4186 and all(f["status"] == "passed" for f in report["files"]),
            "Incomplete Vitest suite")
    coverage = json.loads((UI / "coverage/coverage-summary.json").read_text("utf8"))["total"]
    report["coverage"] = coverage
    for k, minimum in dict(lines=96, statements=94, functions=94, branches=90).items():
        require(coverage[k]["pct"] >= minimum, "Frontend coverage below threshold for " + k)


def server_data(report, target):
    files = sorted((target / "surefire-reports").glob("TEST-*.xml"))
    counts = Counter()
    report["suites"] = []
    for file in files:
        data = ET.parse(file).getroot()
        stats = {k: int(data.attrib[k]) for k in ("tests", "skipped", "errors", "failures")}
        counts.update(stats)
        failures = []
        for case in data.iter("testcase"):
            for e in case:
                if e.tag in ("failure", "error", "skipped"):
                    frames = re.findall(r"\((\w+\.java:\d+)\)", e.text or "")
                    failures.append({"method": case.get("name", "").split("(")[0][:100],
                                     "type": e.tag, "at": frames[-3:]})
        report["suites"].append(dict(name=file.stem[5:], **stats, failures_at=failures))
    counts["passed"] = counts["tests"] - sum(counts[k] for k in ("failures", "errors", "skipped"))
    report["counts"] = counts
    require(len(files) >= 159 and counts["tests"] >= 2088 and counts["passed"] == counts["tests"],
            "Incomplete or failed Java suite")
    coverage = ET.parse(target / "site/jacoco/jacoco.xml").getroot()
    report["coverage"] = ratios(coverage)
    report["key_classes"] = {c.get("name"): ratios(c) for c in coverage.iter("class")
                             if c.get("name").split("/")[-1] in {
                                 "JwtService", "AuthService", "AiGateway", "PrivacyLedger", "OutboundCostGuard",
                                 "PersonalDataExport", "AccountDeletionService", "AdminAuthenticator", "AdminFactors",
                                 "AdminProofLimits", "AdminSessions", "AdminSessionGuard", "AdminSecurityController",
                                 "DatabaseRelease", "DatasourceGuard"}}
    for k, minimum in dict(LINE=85, BRANCH=75).items():
        require(report["coverage"][k]["pct"] >= minimum, "Java coverage below threshold for " + k)
    jars = list(target.glob("*.jar"))
    require(len(jars) == 1, "One production jar required")
    with zipfile.ZipFile(jars[0]) as archive:
        bad = [s for s in archive.namelist() if re.search(
            r"application-(demo|test)|LoopbackGateway|FixtureSupport|Tests\.class|DemoOnly|SchemaResetConfig|"
            r"BOOT-INF/lib/(mockito-|junit-|spring-test-|jacoco-)", s)]
        require(not bad, "Test dependencies in jar")
        report["token_libraries"] = [Path(path).name for path in archive.namelist()
                                     if path.startswith(("BOOT-INF/lib/jjwt-", "BOOT-INF/lib/nimbus-jose-jwt-"))]
        require(len(report["token_libraries"]) == 1 and report["token_libraries"][0].startswith("nimbus-jose-jwt-"),
                "Unexpected token library in jar")


def ratios(item):
    result = {}
    for x in item.findall("counter"):
        hit = int(x.get("covered"))
        total = hit + int(x.get("missed"))
        result[x.get("type")] = dict(covered=hit, total=total, pct=round(100 * hit / total, 3))
    return result


def server(report):
    report["admin_custody_and_alarm_selftest"] = admin_ops.verify()
    with sandbox() as env:
        code = backend(env, "clean")
    report["lab_removed"] = True
    server_data(report, API / "target")
    require(not code, "Maven verification failed")
    import db_release, db_restore, db_custody, db_health, observability
    for key, module in (("db_release", db_release), ("db_restore", db_restore), ("db_custody", db_custody),
                        ("db_health", db_health), ("observability", observability)):
        report[key] = module.verify()
        require(report[key]["result"] == "passed" and report[key]["lab_removed"] is True, "Incomplete " + key)


def inventory():
    env = dict(clean(), DB_HOST="127.0.0.1", DB_PORT="45000", MS_QA_PORT="45000",
               MS_QA_DIR="inventory-only", MS_QA_INVENTORY="1", E2E_LOCAL_MAIL="1", E2E_AUDIT="1")
    result = sp.check_output(["node", "node_modules/@playwright/test/cli.js", "test",
                              "--list", "--reporter=json"], cwd=UI, env=env)
    return list(browser.cases(json.loads(result)))


def release(report):
    install()
    planned = inventory()
    require(len(planned) >= 643, "Incomplete browser inventory")
    suites = []
    for check in ["web", "server", "dependencies", *browser.SUITES]:
        data = json.loads((PUBLIC / (check + ".json")).read_text("utf8"))
        require(data["result"] == "passed" and data["source"] == report["source"]
                and data["commit"] == report["commit"] and data["run"] == report["run"],
                "Failed, missing or stale result for " + check)
        if check == "server":
            for section in ("db_release", "db_restore", "db_custody", "db_health", "observability"):
                evidence = data.get(section, {})
                require(evidence.get("result") == "passed" and evidence.get("lab_removed") is True
                        and (evidence.get("checks") or evidence.get("events")), "Missing " + section)
            probe = data["db_health"]
            require(probe["privileges"] == ["USAGE"] and probe["transport"] == "VERIFY_IDENTITY"
                    and probe["legacy"]["default"]["aborted_connects"] > 0
                    and all(not any(probe[stage].values()) for stage in ("healthy", "recovered")),
                    "Probe did not distinguish a rejected connection from a verified query")
            require(data["db_release"]["target"] == 7 and data["db_restore"]["orphans"] == 0
                    and data['db_restore']['transport'] == 'VERIFY_IDENTITY'
                    and data['db_release']['historical_restore']['same_catalog_and_data'] is True
                    and data['db_release']['historical_restore']['source_removed'] is True
                    and data["db_release"]["compatibility_warning_observed"] is True, "Database checks incomplete")
            require(data.get("admin_custody_and_alarm_selftest") == "passed", "Missing administrator policy tests")
        if check == "server" or check in browser.SUITES:
            require(data.get("lab_removed") is True, "Unconfirmed cleanup for " + check)
        if check in browser.SUITES:
            require(data.get("restricted_db") is True, "Missing restricted runtime evidence for " + check)
            require(data.get("global_errors") == 0 and data.get("cases")
                    and all(case["outcome"] == "passed" for case in data["cases"]),
                    "Invalid browser results for " + check)
        suites.extend(data.get("cases", []))
    expected = Counter(c["id"] for c in planned)
    seen = Counter(c["id"] for c in suites)
    report["expected"] = len(planned)
    report["executed"] = len(suites)
    report["missing"] = list(expected - seen)
    report["extra"] = list(seen - expected)
    require(seen == expected and max(seen.values()) == 1, "Incorrect desktop suite selection")


def dependencies(report):
    install()
    npm = sp.run([NPM, "audit", "--json", "--audit-level=high"], cwd=UI, env=clean(), capture_output=True)
    report["npm"] = json.loads(npm.stdout)["metadata"]["vulnerabilities"]
    try:
        audit.audit()
    finally:
        if (OUT / "maven-osv.json").exists():
            report["maven"] = json.loads((OUT / "maven-osv.json").read_text())
    require(not npm.returncode, "npm audit blocked release")


def check(name, ready=False):
    PUBLIC.mkdir(exist_ok=True, parents=True)
    start = time.monotonic()
    report = dict(source=fingerprint(), result="failed", name=name,
                  started=datetime.now(timezone.utc).isoformat(),
                  commit=os.getenv("GITHUB_SHA"), run=os.getenv("GITHUB_RUN_ID"))
    try:
        if name in browser.SUITES:
            if not ready:
                install()
                browser.prepare()
            code = browser.browser(name, record=report)
            report["lab_removed"] = True
            require(not code, "Desktop regression failed")
        else:
            {"web": web, "server": server, "dependencies": dependencies, "release": release}[name](report)
        require(fingerprint() == report["source"], "Sources changed during this run")
        report["result"] = "passed"
    except Exception as ex:
        report["error"] = type(ex).__name__
        report["frames"] = [f"{Path(f.filename).name}:{f.lineno}" for f in traceback.extract_tb(ex.__traceback__)
                            if Path(f.filename).parent == ROOT / "qa"]
        traceback.print_exc()
    finally:
        report["seconds"] = round(time.monotonic() - start, 2)
        (PUBLIC / (name + ".json")).write_text(json.dumps(report, indent=2), encoding="utf8")
        print(name, report["result"], report["seconds"], flush=True)
    return int(report["result"] != "passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("job", choices=["web", "server", "dependencies", "release", "all", *browser.SUITES])
    options = parser.parse_args()
    if options.job == "all":
        status = sum(check(name) for name in ["web", "server", "dependencies"])
        browser.prepare()
        status += sum(check(name, ready=True) for name in browser.SUITES)
        status += check("release")
        sys.exit(int(status != 0))
    sys.exit(check(options.job))
