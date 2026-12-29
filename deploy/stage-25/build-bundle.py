#!/usr/bin/env python3
"""Build the stage 25 deploy bundle: the full second part course and its documents.

Usage: python3 -I deploy/stage-25/build-bundle.py <output-dir> <stage-24 bundle dir> <trainer.json>

Site files come from `git show <commit>:<path>`, never from the working tree.
The stage 24 bundle gives the server address, so it stays out of git, and the
checksum of the course data that is on the server now.
<trainer.json> comes from backend/scripts/build-trainer-data.js and holds right
answers, so <output-dir> must be inside a private-data folder, which git ignores.
The PDF files are taken from trainer-documents next to it.
"""
import gzip
import hashlib
import io
import json
import pathlib
import re
import subprocess
import sys
import tarfile

BASE = "30b51666f69d3e7d6f96c51b1409b67d5ece9fde"
HERE = pathlib.Path(__file__).resolve().parent

# Production equals BASE (stage 24, public file hashes compared on 2026-12-30).
LIVE_BASELINE = {}
LIVE_ABSENT = set()

# repo path -> bundle path. offer.html and privacy.html are deliberately absent.
WEB_FILES = [
    "index.html", "cabinet.css", "trainer.js", "telegram-connect.css",
    "admin/index.html", "admin/admin.css", "admin/admin.js",
]
BACKEND_FILES = ["trainer/router.js"]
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


def pack(files):
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for name in sorted(files):
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime = len(files[name]), 0o644, 0
            info.uname = info.gname = ""
            tar.addfile(info, io.BytesIO(files[name]))
    return gzip.compress(raw.getvalue(), mtime=0)


def main():
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    output = pathlib.Path(sys.argv[1]).resolve()
    if "private-data" not in output.parts:
        raise SystemExit("The bundle holds right answers: put it inside private-data")
    stage = pathlib.Path(sys.argv[2])
    trainer_file = pathlib.Path(sys.argv[3]).resolve()
    trainer = trainer_file.read_bytes()
    lessons = json.loads(trainer)
    if len(lessons["quizzes"]) != 56 or not all(task.get("questions") for task in lessons["course"]["tasks"]):
        raise SystemExit("trainer.json is incomplete")
    names = sorted(task["document"]["file"] for task in lessons["course"]["tasks"] if task.get("document"))
    folder = trainer_file.parent / "trainer-documents"
    if names != sorted(item.name for item in folder.iterdir() if not item.name.startswith(".")):
        raise SystemExit("The course and the trainer-documents folder name different files")
    documents = {f"data/trainer-documents/{name}": (folder / name).read_bytes() for name in names}
    if not all(re.fullmatch(r"[a-z0-9-]{1,60}\.pdf", name) for name in names) or not all(data.startswith(b"%PDF-") for data in documents.values()):
        raise SystemExit("Unexpected course document")
    launcher = (stage / "deploy-from-mac.sh").read_text(encoding="utf-8")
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

    # Private content travels in the bundle but never through git.
    installed = re.search(r"([0-9a-f]{64})  data/trainer\.json", (stage / "apply-release.sh").read_text(encoding="utf-8"))
    if not installed or installed.group(1) == sha(trainer):
        raise SystemExit("The stage 24 bundle does not name another trainer.json")
    baseline.append(f"{installed.group(1)}  data/trainer.json")
    for path, data in {"data/trainer.json": trainer, **documents}.items():
        payload[path] = data
        release_files.append(f"{sha(data)}  {path}")
    new_files.extend(documents)

    # Every frontend/backend file this release changes must be shipped, except
    # non-runtime files. telegram-connect.js stays on the server: no page loads it
    # now, but the pages from before stage 25 and 24 need it after a rollback.
    runtime_skip = re.compile(r"^(backend/test/|backend/\.env\.example$|backend/scripts/build-(trainer-data|plan-document)\.js$|deploy/|telegram-connect\.js$)")
    shipped = {repo for _, repo in entries}
    missing = sorted(p for p in changed if not runtime_skip.search(p) and p not in shipped)
    if missing:
        raise SystemExit("Changed but not shipped: " + ", ".join(missing))

    if not (set(LIVE_BASELINE) | LIVE_ABSENT) <= shipped:
        raise SystemExit("LIVE_BASELINE names a file that is not shipped")

    output.mkdir(parents=True, exist_ok=False)
    archive = pack({f"release/{path}": data for path, data in payload.items()})
    (output / "release.tar.gz").write_bytes(archive)

    script = (HERE / "apply-release.template.sh").read_text(encoding="utf-8")
    for key, value in {
        "BASE": BASE, "RELEASE": release, "ARCHIVE_SHA": sha(archive),
        "BASELINE": "\n".join(baseline), "RELEASE_FILES": "\n".join(release_files),
        "NEW_FILES": "\n".join(new_files),
        "USE_CHECK_DATABASE": (HERE / "use-check-database.js").read_text(encoding="utf-8").rstrip(),
        "REHEARSAL": (HERE / "rehearsal.js").read_text(encoding="utf-8").rstrip(),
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
