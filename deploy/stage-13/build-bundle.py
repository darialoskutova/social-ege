#!/usr/bin/env python3
"""Build the stage 13 deploy bundle from two git commits.

Usage: python3 -I deploy/stage-13/build-bundle.py <output-dir> <previous-launcher>

Files come from `git show <commit>:<path>`, never from the working tree, so
untracked private files (generated/, answer keys, .env) cannot get in.
<previous-launcher> is the deploy-from-mac.sh of the release now in production;
only its `remote=` line is reused, so the server address stays out of git.
"""
import gzip
import hashlib
import io
import pathlib
import re
import subprocess
import sys
import tarfile

BASE = "6c775ab4a174103d17f3ac4e3fbd8448fd680386"
HERE = pathlib.Path(__file__).resolve().parent

# Files patched on the server after 6c775ab without a git commit. The value is
# the SHA-256 of the live file (fetched from https://daria-ege.ru on
# 2026-12-15). Both patches are contained in this release: index.html had the
# three-format prices and the inline matching-columns check, the transcription
# data equals this release's copy.
LIVE_BASELINE = {
    "index.html": "9179679d265636bc20736fa3fa219f55387d41d49bfd954bcce9a66e6b584c5f",
    "data/test-image-transcriptions.js": "32b95e10c6d6dcdf6979a14053981af4fdfb0165b0b52a4943c09359c01da320",
}

# repo path -> bundle path. offer.html and privacy.html are deliberately absent.
WEB_FILES = [
    "index.html", "landing.css", "cabinet.css", "telegram-connect.js",
    "data/test-image-transcriptions.js",
    "admin/index.html", "admin/admin.css", "admin/admin.js",
    "assets/landing/dasha-main.png",
    "assets/landing/reviews/anna.jpg", "assets/landing/reviews/evgeniya.jpg",
    "assets/landing/reviews/nelli.jpg", "assets/landing/reviews/olga.jpg",
]
BACKEND_FILES = [
    "server.js", "admin/router.js", "learning/router.js", "conversations/service.js",
    "scripts/schema-status.js", "migrations/020_telegram_notifications.sql",
    "notifications/config.js", "notifications/outbox.js", "notifications/router.js",
    "notifications/telegram-api.js", "notifications/telegram-links.js",
    "notifications/telegram-worker.js",
]
FORBIDDEN = re.compile(r"(^|/)(generated|\.env|node_modules)(/|$)|offer\.html|privacy\.html")


def git(*args, binary=False):
    out = subprocess.run(["git", *args], cwd=HERE, check=True, capture_output=True).stdout
    return out if binary else out.decode()


def blob(commit, path):
    try:
        return git("show", f"{commit}:{path}", binary=True)
    except subprocess.CalledProcessError:
        return None


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    output = pathlib.Path(sys.argv[1]).resolve()
    launcher = pathlib.Path(sys.argv[2]).read_text(encoding="utf-8")
    remote = re.search(r"^readonly remote='(daria@[0-9.]+)'$", launcher, re.M)
    if not remote:
        raise SystemExit("remote= line not found in the previous launcher")
    if git("status", "--porcelain", "--untracked-files=no").strip():
        raise SystemExit("Commit tracked changes first: the bundle is built from HEAD")
    release = git("rev-parse", "HEAD").strip()
    if subprocess.run(["git", "merge-base", "--is-ancestor", BASE, release], cwd=HERE).returncode:
        raise SystemExit(f"HEAD does not contain the production release {BASE}")
    changed = set(git("diff", "--name-only", BASE, release).split())

    entries = [(f"web/{p}", p) for p in WEB_FILES] + [(f"backend/{p}", f"backend/{p}") for p in BACKEND_FILES]
    baseline, release_files, new_files, payload = [], [], [], {}
    for bundle_path, repo_path in entries:
        if FORBIDDEN.search(repo_path):
            raise SystemExit(f"Refusing private or protected path: {repo_path}")
        if repo_path not in changed:
            raise SystemExit(f"{repo_path} did not change since {BASE[:7]}; drop it from the list")
        data = blob(release, repo_path)
        if data is None:
            raise SystemExit(f"{repo_path} is missing in {release[:7]}")
        payload[bundle_path] = data
        release_files.append(f"{sha(data)}  {bundle_path}")
        before = blob(BASE, repo_path)
        if before is None:
            new_files.append(bundle_path)
        else:
            baseline.append(f"{LIVE_BASELINE.get(repo_path) or sha(before)}  {bundle_path}")

    # Every frontend/backend file this release changes must be shipped, except
    # the documents the owner publishes herself and non-runtime files.
    runtime_skip = re.compile(r"^(backend/test/|backend/README\.md$|backend/\.env\.example$|deploy/|offer\.html$|privacy\.html$)")
    shipped = {repo for _, repo in entries}
    missing = sorted(p for p in changed if not runtime_skip.search(p) and p not in shipped)
    if missing:
        raise SystemExit("Changed but not shipped: " + ", ".join(missing))

    if not set(LIVE_BASELINE) <= shipped:
        raise SystemExit("LIVE_BASELINE names a file that is not shipped")

    output.mkdir(parents=True, exist_ok=False)
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for bundle_path in sorted(payload):
            info = tarfile.TarInfo(f"release/{bundle_path}")
            info.size, info.mode, info.mtime = len(payload[bundle_path]), 0o644, 0
            info.uname = info.gname = ""
            tar.addfile(info, io.BytesIO(payload[bundle_path]))
    archive = gzip.compress(raw.getvalue(), mtime=0)
    (output / "release.tar.gz").write_bytes(archive)

    script = (HERE / "apply-release.template.sh").read_text(encoding="utf-8")
    for key, value in {
        "BASE": BASE, "RELEASE": release, "ARCHIVE_SHA": sha(archive),
        "BASELINE": "\n".join(baseline), "RELEASE_FILES": "\n".join(release_files),
        "NEW_FILES": "\n".join(new_files),
    }.items():
        script = script.replace(f"@@{key}@@", value)
    if "@@" in script:
        raise SystemExit("Unfilled placeholder in apply-release.sh")
    (output / "apply-release.sh").write_text(script, encoding="utf-8")

    launch = (HERE / "deploy-from-mac.template.sh").read_text(encoding="utf-8")
    for key, value in {"REMOTE": remote.group(1), "ARCHIVE_SHA": sha(archive),
                       "SCRIPT_SHA": sha(script.encode())}.items():
        launch = launch.replace(f"@@{key}@@", value)
    if "@@" in launch:
        raise SystemExit("Unfilled placeholder in deploy-from-mac.sh")
    (output / "deploy-from-mac.sh").write_text(launch, encoding="utf-8")
    (output / "deploy-from-mac.sh").chmod(0o755)
    print(f"release {release}\nbase    {BASE}\n{len(release_files)} files, {len(new_files)} new\n{output}")


if __name__ == "__main__":
    main()
