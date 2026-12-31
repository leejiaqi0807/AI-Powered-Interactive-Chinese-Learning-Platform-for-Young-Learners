"""Real desktop Playwright, per-stack ephemeral MySQL, SMTP and model stubs."""
import json
import os
from pathlib import Path
import shutil
import subprocess as sp
import sys
from lab import ROOT, MVN, WIN, clean, free_port, sandbox

UI = ROOT / "frontend"
API = ROOT / "backend"
BUILD = API / "target-e2e"
RESULTS = UI / "test-results"
SUITES = {
    "desktop": ("", []),
    "admin_mfa": ("ADMIN_MFA", ["77-admin-mfa.spec.ts"]),
    "mail": ("MAIL", ["mail.spec.ts"]),
    "identity": ("MAIL", ["58-identity"]),
    "visitors": ("MAIL", ["74-visitor"]),
    "account": ("MAIL", ["40-account-audit"]),
    "closure": ("MAIL", ["70-account-completion"]),
    "conflicts": ("MAIL", ["75-class-conflicts"]),
    "expiry": ("MAIL", ["48-link-expiry"]),
    "operations": ("AI", ["39-operations"]),
    "providers": ("AI,MAIL", ["provider.spec.ts"]),
    "provider": ("AI,MAIL", ["43-continuity", "44-provider", "50-operations", "53-admin",
                               "69-service"]),
    # Accepting, then rechecking the same invitation needs its own IP window.
    "editor": ("AI,MAIL", ["62-editor"]),
    "retention": ("AI,MAIL", ["63-retention", "64-learning", "65-class", "66-account", "68-learning"]),
    # Each language has a real, unchanged ten-message IP window, including delivery retries.
    **{"service-" + lang.lower(): ("AI,MAIL", ["56-service", "--grep", "service " + lang])
       for lang in ("EN", "BM", "ZH")},
    "delivery": ("AI,MAIL", ["76-notification"]),
    "study": ("EDGES,CONDITIONS,TRANSITIONS,REENTRY", []),
    "sessions": ("NOTICES,VISIBILITY,CLASS_COMPLETION,RENEWAL", []),
    "multi": ("ROLES,CONCURRENCY", []),
    "catalogue": ("AI,COURSES", ["55-large-catalogue"]),
    "midnight-ai": ("AI,MIDNIGHT", []),
    **{s.lower(): (s, []) for s in (
        "BUSINESS", "LIBRARY", "MAIL_LIFECYCLE", "CURRICULUM", "VOICE", "JOBS",
        "COURSES", "TIMERS", "MIDNIGHT", "VOLUME", "BATCH", "DIGEST", "REVISION")},
}


def prepare(compile_java=True):
    env = clean()
    if compile_java:
        sp.run([str(API / MVN), "-Dmandarinspark.build.directory=target-e2e", "test-compile",
                "dependency:build-classpath", "-DincludeScope=test", "-Dmdep.outputFile=target-e2e/test.cp"],
               cwd=API, env=env, check=True)
    cp = os.pathsep.join([str(BUILD / "test-classes"), str(BUILD / "classes"),
                          (BUILD / "test.cp").read_text().strip()])
    args = BUILD / "classpath.args"
    args.write_text('-cp "' + cp.replace("\\", "/") + '"\n', encoding="utf8")
    sp.run(["javac", "-proc:none", "@" + str(args), "-d", str(BUILD / "test-classes"),
            str(UI / "e2e/fixtures/LoopbackVoice.java")], cwd=API, env=env, check=True)
    sp.run(["node", "node_modules/vite/bin/vite.js", "build", "--mode", "e2e",
            "--outDir", "test-results/site", "--emptyOutDir"], cwd=UI, env=env, check=True)


def cases(group):
    for suite in group.get("suites", []):
        yield from cases(suite)
    for spec in group.get("specs", []):
        for test in spec["tests"]:
            results = test["results"]
            status = results[0]["status"] if len(results) == 1 and test["expectedStatus"] == "passed" else "invalid"
            case = {"id": spec["id"], "file": spec["file"].replace("\\", "/"), "line": spec["line"],
                    "outcome": status, "ms": sum(run["duration"] for run in results)}
            if status != "passed" and results:
                # Only publish a line number from the same spec, never traces, text or local paths.
                place = (results[0].get("error") or {}).get("location") or {}
                if (Path(place.get("file", "")).name == Path(spec["file"]).name
                        and isinstance(place.get("line"), int)):
                    case["failure_line"] = place["line"]
            yield case


def browser(name, *filters, record=None):
    flags, default = SUITES[name]
    with sandbox() as env:
        ports = set()
        for service in ("FRONTEND", "BACKEND", "SMTP", "PROVIDER"):
            port = free_port()
            while port in ports:
                port = free_port()
            ports.add(port)
            env["MS_QA_" + service] = port
        env["E2E_AUDIT"] = "1"
        if name == "admin_mfa":
            import base64
            import secrets
            folder = Path(env["MS_QA_DIR"]).parent / "mfa"
            folder.mkdir(mode=0o700)
            (folder / "factor.key").write_bytes(base64.b64encode(secrets.token_bytes(32)))
            env["MS_QA_MFA"] = str(folder)
        if name == "providers":
            env["MS_QA_SMOOTH_SCROLL"] = "1"
        for flag in filter(bool, flags.split(",")):
            env["E2E_LOCAL_" + flag] = "1"
            if flag in ("DIGEST", "TIMERS", "LIBRARY"):
                sp.run([shutil.which("mysql", path=env["PATH"]), "--no-defaults", "-h127.0.0.1",
                        "-P" + env["DB_PORT"], "-uroot", "-e",
                        "CREATE DATABASE ai_chinese_learning_e2e_" + flag.lower()],
                       env=env, check=True)
        result = sp.run(["node", "node_modules/@playwright/test/cli.js", "test",
                         *(filters or default)], cwd=UI, env=env)
        report = RESULTS / ("run-" + env["MS_QA_FRONTEND"] + ".json")
        if not report.exists():
            raise RuntimeError("Browser evidence missing")
        raw = json.loads(report.read_text(encoding="utf8"))
        stats = raw["stats"]
        if record is not None:
            record["cases"] = list(cases(raw))
            record["global_errors"] = len(raw.get("errors", []))
            record["counts"] = stats
            if not record["cases"] or any(case["outcome"] != "passed" for case in record["cases"]):
                return 1
        print(name, stats, report.name, flush=True)
        return int(bool(result.returncode or not stats["expected"] or stats["unexpected"]
                        or stats["skipped"] or stats["flaky"]))


if __name__ == "__main__":
    if sys.argv[1] == "prepare":
        prepare()
    else:
        sys.exit(browser(*sys.argv[1:]))
