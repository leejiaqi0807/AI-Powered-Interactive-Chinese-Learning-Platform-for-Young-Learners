"""Scan resolved Maven artifacts (including transitive/test libraries). No application coordinates sent."""
from lab import clean, MVN, ROOT
from pathlib import Path
import json
import subprocess as sp
import time
import urllib.request


def dependencies(tree):
    for dep in tree.get("children", []):
        yield dep["groupId"] + ":" + dep["artifactId"], dep["version"]
        yield from dependencies(dep)


def lookup(entries):
    data = json.dumps({"queries": [{"package": {"ecosystem": "Maven", "name": name}, "version": v}
                                  for name, v in entries]}).encode()
    request = urllib.request.Request("https://api.osv.dev/v1/querybatch", data,
                                     {"Content-Type": "application/json"})
    for n in range(3):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                results = json.load(response)["results"]
            if len(results) != len(entries):
                raise ValueError("Incomplete response")
            return results
        except OSError:
            if n == 2:
                raise
            time.sleep(2 ** n)


def audit():
    api = ROOT / "backend"
    sp.run([str(api / MVN), "-q", "dependency:tree", "-DoutputType=json",
            "-DoutputFile=target/resolved.json"], cwd=api, env=clean(), check=True)
    tree = json.loads((api / "target/resolved.json").read_text(encoding="utf8"))
    packages = sorted(set(dependencies(tree)))
    if len(packages) < 50:
        raise ValueError("Unexpected dependency tree")
    findings = []
    for n in range(0, len(packages), 60):
        batch = packages[n:n + 60]
        for (name, version), result in zip(batch, lookup(batch), strict=True):
            for vuln in result.get("vulns", []):
                findings.append({"coordinate": name, "version": version, "id": vuln["id"]})
            if result.get("next_page_token"):
                raise ValueError("OSV results truncated")
    evidence = ROOT / "qa/results"
    evidence.mkdir(parents=True, exist_ok=True)
    payload = {"count": len(packages), "findings": findings}
    (evidence / "maven-osv.json").write_text(json.dumps(payload, indent=2))
    print(payload)
    if findings:
        raise RuntimeError("Maven vulnerability review required")


if __name__ == "__main__":
    audit()
