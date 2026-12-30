"""Check an existing release against the stable branch and both original script IDs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import quote, urlsplit
from release_channel import URL, release, decide, fetch

CHANNELS = {
    "Greasy Fork": "https://update.greasyfork.org/scripts/398601/",
    "ScriptCat": "https://scriptcat.org/scripts/code/174/",
}


def validate(name, response, reference, tag):
    head, marker, body = response.partition(b"// ==/UserScript==")
    versions = re.findall(rb"^//[ \t]+@version[ \t]+(\S+)", head, re.M)
    if not marker or versions != [tag[1:].encode()]:
        raise ValueError("Wrong version")
    if reference is None:
        return
    if name == "Greasy Fork":
        additions = re.findall(rb"^//[ \t]+@(downloadURL|updateURL)[ \t]+(\S+)[ \t]*\r?\n", head, re.M)
        if sorted(k for k, _ in additions) != [b"downloadURL", b"updateURL"]:
            raise ValueError("Unexpected update metadata")
        for key, url in additions:
            p = urlsplit(url.decode())
            if (p.scheme != "https" or p.netloc != "update.greasyfork.org" or
                    not p.path.startswith("/scripts/398601/") or
                    not p.path.endswith(".user.js" if key == b"downloadURL" else ".meta.js")):
                raise ValueError("Unexpected upgrade target")
        head = re.sub(rb"^//[ \t]+@(?:downloadURL|updateURL)[ \t]+\S+[ \t]*\r?\n", b"", head, flags=re.M)
    if head + marker + body != reference:
        raise ValueError("Installation differs from release")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("tag")
    parser.add_argument("--receipt", type=Path, help="New JSON file, created only on full success")
    args = parser.parse_args()
    asset = release(args.tag)
    original = fetch(asset["browser_download_url"])
    decide(args.tag, asset, original, None)
    checks = [("dist", URL, original)]
    for name, base in CHANNELS.items():
        for ext in (".meta.js", ".user.js"):
            checks.append((name, base + quote("WELearn网课助手") + ext, original if ext == ".user.js" else None))
    ok = True
    receipt = {"github": {"tag": args.tag, "digest": asset["digest"]}}
    with ThreadPoolExecutor(max_workers=3) as pool:
        work = [(name, ref, pool.submit(fetch, url)) for name, url, ref in checks]
        for name, ref, result in work:
            kind = "script" if ref else "metadata"
            try:
                response = result.result()
                validate(name, response, ref, args.tag)
                row = receipt.setdefault(name, {"versions": {}})
                row["versions"]["download" if ref else "metadata"] = args.tag[1:]
                if ref:
                    row.update(code_matches=True, sha256=hashlib.sha256(response).hexdigest())
                print(name, kind, args.tag, "OK", hashlib.sha256(response).hexdigest()[:12])
            except (OSError, ValueError) as exc:
                print(name, kind, "unverified", str(exc) if isinstance(exc, ValueError) else type(exc).__name__)
                ok = False
    if not ok:
        raise SystemExit(1)
    if args.receipt:
        if release(args.tag)["digest"] != asset["digest"]:
            raise ValueError("Latest release changed while checking")
        receipt["checked_at"] = datetime.now(timezone.utc).isoformat()
        with args.receipt.open("x", encoding="utf-8") as stream:
            json.dump(receipt, stream, indent=2)
            stream.write("\n")


if __name__ == "__main__":
    main()
