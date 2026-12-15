#!/usr/bin/env python3
"""Build the stage 17 deploy bundle: browser (Web Push) notifications,
migration 021, the app manifest and icons, the unpublished stage 14 design and
the stage 16 relay support.

Usage: python3 -I deploy/stage-17/build-bundle.py <output-dir> <previous-launcher>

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

BASE = "ea1cf200d054428177d97a89bfb37be2f31e8df9"
HERE = pathlib.Path(__file__).resolve().parent

LIVE_BASELINE = {}

# Stage 14 (design) was never published: these live files still equal 04e94a5.
# Checked on the server on 2026-12-16.
LIVE_BASELINE = {
    "index.html": "b416ad15a42294f86c0e483914b4821e85ff96d73ed431768a39b957bea6a0c2",
    "admin/index.html": "961307354c944f685359dffcfd53ea8726768990e7e89f60788664295f4b3076",
    "telegram-connect.js": "81f45c638e2657ea7278451f5b1b792299e23036ffed97269e7edf5c323b0af1",
    "cabinet.css": "55c3bcaef48015f30918acadeb4ace2d6e5882ef65330bae7b61d063d4e3707c",
    "admin/admin.css": "88bed24cfb96df006d37d95dc6e336819df637869fa01c3ed845d345ff390d14",
}
# In git at BASE but not on the server (stage 14 was not published).
LIVE_ABSENT = {"telegram-connect.css"}

# repo path -> bundle path. offer.html and privacy.html are deliberately absent.
WEB_FILES = [
    "index.html", "cabinet.css", "telegram-connect.js", "telegram-connect.css",
    "admin/index.html", "admin/admin.css", "admin/admin.js",
    "push-connect.js", "push-connect.css", "sw.js",
    "manifest.webmanifest", "admin/manifest.webmanifest",
    "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png",
    "icons/apple-touch-icon.png", "icons/badge-96.png",
]
BACKEND_FILES = [
    "server.js", "scripts/schema-status.js", "migrations/021_web_push.sql",
    "notifications/config.js", "notifications/outbox.js",
    "notifications/telegram-api.js", "notifications/telegram-worker.js",
    "notifications/delivery.js", "notifications/web-push.js",
    "notifications/push-store.js", "notifications/push-router.js",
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
        if repo_path not in changed and repo_path not in LIVE_BASELINE and repo_path not in LIVE_ABSENT:
            raise SystemExit(f"{repo_path} did not change since {BASE[:7]}; drop it from the list")
        data = blob(release, repo_path)
        if data is None:
            raise SystemExit(f"{repo_path} is missing in {release[:7]}")
        payload[bundle_path] = data
        release_files.append(f"{sha(data)}  {bundle_path}")
        before = blob(BASE, repo_path)
        if before is None or repo_path in LIVE_ABSENT:
            new_files.append(bundle_path)
        else:
            baseline.append(f"{LIVE_BASELINE.get(repo_path) or sha(before)}  {bundle_path}")

    # Every frontend/backend file this release changes must be shipped, except
    # the documents the owner publishes herself and non-runtime files.
    runtime_skip = re.compile(r"^(backend/test/|backend/\.env\.example$|deploy/)")
    shipped = {repo for _, repo in entries}
    missing = sorted(p for p in changed if not runtime_skip.search(p) and p not in shipped)
    if missing:
        raise SystemExit("Changed but not shipped: " + ", ".join(missing))

    if not (set(LIVE_BASELINE) | LIVE_ABSENT) <= shipped:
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
