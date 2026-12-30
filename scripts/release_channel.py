"""Publish one verified public release asset to an isolated userscript branch."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
REPO = "SSmJaE/WELearnHelper"
WEB = "https://github.com/" + REPO
GIT = WEB + ".git"
BRANCH = "refs/heads/dist"
FILE = "WELearnHelper.user.js"
URL = "https://raw.githubusercontent.com/" + REPO + "/dist/" + FILE
LIMIT = 8 * 1024**2


def fetch(url, limit=LIMIT):
    request = urllib.request.Request(url, headers={"User-Agent": "WELearnHelper-channel/1"})
    with urllib.request.urlopen(request, timeout=45) as response:
        data = response.read(limit + 1)
        if response.status != 200 or not response.url.startswith("https://") or len(data) > limit:
            raise ValueError("Unexpected download response")
        return data


def release(tag):
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError("Expected an explicit stable vX.Y.Z tag")
    info = json.loads(fetch("https://api.github.com/repos/" + REPO + "/releases/latest", 1048576))
    if info["tag_name"] != tag or info["draft"] or info["prerelease"]:
        raise ValueError("Selected release is not the latest stable release")
    name = "WELearnHelper" + tag[1:] + ".user.js"
    url = f"{WEB}/releases/download/{tag}/{name}"
    assets = [a for a in info["assets"] if a["name"].endswith(".user.js")]
    if (len(assets) != 1 or assets[0]["name"] != name or assets[0]["browser_download_url"] != url
            or assets[0]["state"] != "uploaded" or not 0 < assets[0]["size"] <= LIMIT):
        raise ValueError("Expected exactly one versioned release userscript")
    return assets[0]


def version(data):
    head, end, _ = data.partition(b"// ==/UserScript==")
    if not end or len(head) > 65536 or not head.startswith(b"// ==UserScript=="):
        raise ValueError("Missing userscript header")
    fields = {}
    for k, v in re.findall(r"^//\s+@(\S+)[ \t]+(.+)$", head.decode("utf-8"), re.M):
        fields.setdefault(k, []).append(v.strip())
    if (fields.get("namespace") != [WEB] or fields.get("name") != ["WELearn网课助手"]
            or len(fields.get("version", [])) != 1 or {"updateURL", "downloadURL"} & fields.keys()
            or not re.fullmatch(r"\d+\.\d+\.\d+", fields["version"][0])):
        raise ValueError("Unexpected metadata or update source")
    return tuple(map(int, fields["version"][0].split(".")))


def decide(tag, asset, data, previous):
    if (len(data) != asset["size"] or "sha256:" + hashlib.sha256(data).hexdigest() != asset["digest"]
            or version(data) != tuple(map(int, tag[1:].split(".")))):
        raise ValueError("Version, size or release SHA-256 mismatch")
    if previous == data:
        return "unchanged"
    if previous is not None and version(previous) >= version(data):
        raise ValueError("Refusing rollback or replacement of an existing version")
    return "advance" if previous is not None else "initialize"


def git(*args, data=None, env=None):
    return subprocess.run(["git", "-C", str(ROOT), *args], input=data, env=env,
                          check=True, stdout=subprocess.PIPE, timeout=90).stdout


def head():
    refs = git("ls-remote", "--refs", GIT, BRANCH).decode().splitlines()
    if not refs:
        return None
    if len(refs) != 1 or not re.fullmatch("[0-9a-f]{40}\t" + BRANCH, refs[0]):
        raise ValueError("Unexpected distribution ref")
    return refs[0].split()[0]


def read(sha):
    git("fetch", "--no-tags", "--no-write-fetch-head", GIT, sha)
    if git("ls-tree", "--name-only", sha).decode().splitlines() != [FILE]:
        raise ValueError("Refusing to overwrite a non-channel branch")
    return git("show", sha + ":" + FILE)


def publish(parent, data, tag):
    with tempfile.TemporaryDirectory() as temp:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(temp) / "index")}
        blob = git("hash-object", "-w", "--stdin", data=data).strip().decode()
        git("update-index", "--add", "--cacheinfo", "100644", blob, FILE, env=env)
        tree = git("write-tree", env=env).strip().decode()
        parents = ["-p", parent] if parent else []
        bot = os.environ.get("GITHUB_ACTIONS") == "true"
        author = "github-actions[bot]" if bot else "SSmJaE"
        login = "41898282+github-actions[bot]" if bot else "SSmJaE"
        commit = git("-c", "user.name=" + author, "-c",
                     "user.email=" + login + "@users.noreply.github.com",
                     "commit-tree", tree, *parents, "-m", "Distribute " + tag).strip().decode()
    if git("show", commit + ":" + FILE) != data:
        raise ValueError("Staged file differs from release")
    return commit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expect-sha256", help="Require a separately verified artifact digest")
    args = parser.parse_args()
    asset = release(args.tag)
    data = fetch(asset["browser_download_url"])
    if args.expect_sha256 and asset["digest"] != "sha256:" + args.expect_sha256:
        raise ValueError("Not the approved build")
    parent = head()
    action = decide(args.tag, asset, data, read(parent) if parent else None)
    print(args.tag, asset["digest"], action, URL, flush=True)
    if not args.apply or action == "unchanged":
        return
    commit = publish(parent, data, args.tag)
    if head() != parent or release(args.tag)["digest"] != asset["digest"]:
        raise ValueError("Release or branch changed during verification")
    # A concurrent push must fail cleanly. Never use force or retry an uncertain write.
    git("push", GIT, commit + ":" + BRANCH)
    if head() != commit or read(commit) != data:
        raise ValueError("Could not verify the remote branch")
    print("Verified commit", commit)


if __name__ == "__main__":
    main()
