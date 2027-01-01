"""Build or verify the exact two public assets. Never contacts the publisher."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
API = "https://47.100.166.53/api"
EXT_ID = "nmijdabckiddhgeabcaenhbopnnbpbpe"
FILES = ("background.js", "content.js", "icon.png", "index.js", "inject.js",
         "manifest.json", "backend-options.css", "backend-options.html", "backend-options.js")
BAD = re.compile(rb"(?i)http://(?:47\.100\.166\.53|127\.0\.0\.1|localhost)[/:]|wh_[A-Za-z0-9_-]{43}"
                 rb"|-----BEGIN [A-Z ]*PRIVATE KEY|github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_\w{30,}"
                 rb"|WELEARN_DEV_TOKEN|usageSeedV1|sourceMappingURL=data:")


def check(ok, why):
    if not ok:
        raise ValueError(why)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def supports_metrics(version):
    # Old builds must still exclude the collector. The server has its own independent admission gate.
    return tuple(int(x) for x in version.split(".")) >= (1, 3, 1)


def build(dest, key):
    dest.mkdir(parents=True, exist_ok=False)
    env = dict(os.environ, COMPILE_PLATFORM="welearn", WELEARN_API_SERVER=API,
               WELEARN_EXTENSION_PUBLIC_KEY=key, WELEARN_DEV_TOKEN="", WELEARN_UNIFIED="1",
               WELEARN_TELEMETRY=str(int(supports_metrics(read_json(ROOT / "package.json")["version"]))),
               WELEARN_TELEMETRY_MODULE="0", NODE_ENV="production")
    def run(*args):
        subprocess.run(["node", *args], cwd=ROOT, check=True, env=env)
    run("node_modules/typescript/bin/tsc")
    env["WELEARN_OUT_DIR"] = str(dest / "userscript")
    run("node_modules/vite/bin/vite.js", "build", "--config", "build/vite.userscript.ts")
    env["WELEARN_OUT_DIR"] = str(dest / "extension")
    for part in ("index", "inject", "content", "background"):
        run("node_modules/vite/bin/vite.js", "build", "--config", f"build/vite.extension.{part}.ts")
    run("scripts/manifest.cjs")


def validate(dest, project, key):
    version = project["version"]
    ext, js = dest / "extension", dest / "userscript"
    name = f"WELearnHelper{version}.user.js"
    for folder, files in [(ext, FILES), (js, [name])]:
        check(folder.is_dir() and not folder.is_symlink(), "invalid release directory")
        check(sorted(p.name for p in folder.iterdir()) == sorted(files), f"unexpected files in {folder.name}")
        for item in folder.iterdir():
            check(item.is_file() and not item.is_symlink() and item.stat().st_size, item.name)
            if item.suffix != ".png":
                check(not BAD.search(item.read_bytes()), f"unsafe release content in {item.name}")
    script = js / name
    source = script.read_text(encoding="utf-8")
    for delivery in (script, ext / "background.js", ext / "index.js", ext / "content.js", ext / "inject.js"):
        payload = delivery.read_bytes()
        expected = supports_metrics(version) and delivery in (script, ext / "background.js")
        for marker in (b"welearn.module.v1:", b"/telemetry/module?revision=", b"ed25519:"):
            check(marker not in payload, f"unexpected executable module in {delivery.name}")
        if expected and delivery == script:
            check(b"function queueEvents(" in payload and not re.search(rb"\bimport\s*\(", payload),
                  "userscript must contain the event queue and no dynamic imports")
            check(b"extends Function" not in payload and b"new Function(" not in payload,
                  "unexpected string compilation in userscript")
        for marker in (b"/welearn/v2/telemetry", b"telemetryInstallationV1", b"X-WELearn-Policy", b"welearn.public.v1:"):
            check((marker in payload) == expected, f"unexpected reporting configuration in {delivery.name}")
    notice = (ROOT / "src/views/V9/THIRD-PARTY.txt").read_text(encoding="utf-8").rstrip()
    for text in (source, (ext / "index.js").read_text(encoding="utf-8")):
        check(text.count(notice) == 1, "missing or duplicated notices")
        check("字体与图标许可" not in text, "retired license UI")
    header, delim, body = source.partition("// ==/UserScript==")
    check(delim and header.startswith("// ==UserScript==") and len(body.splitlines()) > 1000,
          "use a readable userscript build")
    check(script.stat().st_size < 2_000_000, "userscript too large")
    for label, expected in {"name": [project["name"]], "namespace": [project["namespace"]],
                            "version": [version], "connect": ["47.100.166.53"],
                            # Local script metadata identifies the distribution site for update notices.
                            "match": project["matches"], "grant": ["GM_getValue", "GM_info", "GM_setValue",
                            "GM_xmlhttpRequest", "unsafeWindow"]}.items():
        found = re.findall(r"^//\s+@" + label + r"\s+(.+?)\s*$", header, re.M)
        check(sorted(found) == sorted(expected), f"wrong @{label}")
    check(not re.search(r"^//\s+@(downloadURL|updateURL|include|resource)\s", header, re.M),
          "update URLs belong to the distribution channel")
    notices = re.findall(r"^//\s+@antifeature[ \t]+(.+?)\s*$", header, re.M)
    check(len(notices) == int(supports_metrics(version)) and
          all(item.startswith("tracking ") and "统计" in item for item in notices), "tracking notice")
    required = re.findall(r"^//\s+@require\s+(.+?)\s*$", header, re.M)
    check(required == [f"https://cdn.jsdelivr.net/npm/{lib}@18.2.0/umd/{lib}.production.min.js"
                       for lib in ("react", "react-dom")], "unexpected dependencies")
    manifest = read_json(ext / "manifest.json")
    check(manifest["manifest_version"] == 3 and manifest["version_name"] == version and
          manifest["version"] == project.get("extensionVersion", version), "manifest version")
    numeric = manifest["version"].split(".")
    check(1 <= len(numeric) <= 4 and all(re.fullmatch(r"0|[1-9][0-9]{0,4}", n)
          and int(n) <= 65535 for n in numeric) and tuple(map(int, numeric)) > (1, 2, 0, 5),
          "Chrome would not upgrade the last beta")
    check(manifest["key"] == key and manifest["permissions"] == ["storage"], "extension key or permissions")
    check(manifest["host_permissions"] == ["https://47.100.166.53/*", *project["matches"]]
          and manifest["content_scripts"][0]["matches"] == project["matches"], "hosts do not match")
    check(manifest["content_security_policy"]["extension_pages"] ==
          "default-src 'self'; script-src 'self'; connect-src https://47.100.166.53;", "CSP")
    for text in (source, (ext / "background.js").read_text(encoding="utf-8")):
        check(API in text and "X-WELearn-Install" in text, "missing HTTPS API or anonymous quota header")
    return script


def main():
    import base64
    args = argparse.ArgumentParser()
    args.add_argument("out", nargs="?", type=Path, default=ROOT / "release")
    args.add_argument("--verify", action="store_true", help="do not rebuild or write anything")
    opt = args.parse_args()
    dest = opt.out.resolve()
    meta = read_json(ROOT / "metadata.json")
    project = meta["projects"]["welearn"]
    version = project["version"]
    check(re.fullmatch(r"\d+\.\d+\.\d+", version) and version == read_json(ROOT / "package.json")["version"],
          "expected one stable release version")
    check(meta["apiServer"] == API and not os.getenv("WELEARN_DEV_TOKEN"), "check API or development token")
    key = (ROOT / "scripts/web-beta-public-key.txt").read_text(encoding="ascii").strip()
    key_hex = hashlib.sha256(base64.b64decode(key, validate=True)).hexdigest()[:32]
    check("".join(chr(97 + int(c, 16)) for c in key_hex) == EXT_ID, "extension ID mismatch")
    if not opt.verify:
        build(dest, key)
    script = validate(dest, project, key)
    zipped = dest / f"WELearnHelper{version}.crx.zip"
    if not opt.verify:
        with ZipFile(zipped, "x") as z:
            for file in sorted(FILES):
                entry = ZipInfo(file, date_time=(2024, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                z.writestr(entry, (dest / "extension" / file).read_bytes(), compress_type=ZIP_DEFLATED)
    check(not zipped.is_symlink(), "invalid zip")
    with ZipFile(zipped) as z:
        check(sorted(z.namelist()) == sorted(FILES) and not z.testzip(), "invalid zip contents")
        for file in FILES:
            check(z.read(file) == (dest / "extension" / file).read_bytes(), "zip does not match extension")
    sums = dest / "SHA256SUMS"
    value = "".join(f"{digest(p)}  {p.relative_to(dest).as_posix()}\n" for p in (script, zipped))
    if not opt.verify:
        sums.write_bytes(value.encode("ascii"))
    check(sums.read_bytes() == value.encode("ascii"), "checksums changed")
    check(set(p.name for p in dest.iterdir()) == {"userscript", "extension", zipped.name, "SHA256SUMS"},
          "release folder has unexpected entries")
    print("Verified", version, EXT_ID, API)
    sys.stdout.write(value)


if __name__ == "__main__":
    main()
