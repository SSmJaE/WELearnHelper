"""Check that release bullets point to commits reachable from this checkout."""
from pathlib import Path
import json
import re
import subprocess

root = Path(__file__).resolve().parents[1]
release = (root / "docs/RELEASE.md").read_text(encoding="utf-8").strip()
history = (root / "docs/CHANGELOG.md").read_text(encoding="utf-8").rstrip()
version = json.loads((root / "metadata.json").read_text(encoding="utf-8"))["projects"]["welearn"]["version"]
if not release.startswith(f"## {version} (") or not history.endswith("\n" + release):
    raise SystemExit("Check the version and append the exact release notes to docs/CHANGELOG.md")
items = [line for line in release.splitlines() if line.startswith(("* ", "- "))]
if not items:
    raise SystemExit("No changes listed")
for item in items:
    link = re.search(r"\(\[([a-f0-9]{7,12})\]\(https://github\.com/SSmJaE/WELearnHelper/commit/([a-f0-9]{40})\)\)$", item)
    if not link or not link[2].startswith(link[1]):
        raise SystemExit(f"Missing or inconsistent commit link in {item}")
    if subprocess.call(["git", "merge-base", "--is-ancestor", link[2], "HEAD"], cwd=root):
        raise SystemExit(f"Commit outside this checkout's history: {link[2]}. Check the link and fetch full history.")
print(f"Verified {len(items)} release links for {version}")
