#!/usr/bin/env python3
"""Build the command that brings back the pages from before stage 24.

Usage: python3 -I deploy/stage-24-rollback/build-bundle.py <output-dir> <stage-24 bundle dir>

The list of replaced pages comes from the stage 24 bundle itself, the old pages
from git, the server address from the stage 24 launcher.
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

HERE = pathlib.Path(__file__).resolve().parent
sha = lambda data: hashlib.sha256(data).hexdigest()


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    output, stage = (pathlib.Path(item).resolve() for item in sys.argv[1:])
    script = (stage / "apply-release.sh").read_text(encoding="utf-8")
    value = lambda name: re.search(rf"^readonly {name}='([^']+)'$", script, re.M | re.S).group(1)
    listing = lambda name: {path: digest for digest, path in (line.split(None, 1) for line in value(name).splitlines())}
    base, release = value("BASE"), value("RELEASE")
    before, after = listing("BASELINE_LIST"), listing("RELEASE_LIST")
    pages, files = {}, {}
    for path, digest in before.items():
        if not path.startswith("web/"):
            continue
        name = path.removeprefix("web/")
        pages[name] = subprocess.run(["git", "show", f"{base}:{name}"], cwd=HERE, check=True, capture_output=True).stdout
        if sha(pages[name]) != digest:
            raise SystemExit(f"{name}: git and the stage 24 bundle disagree about the old page")
        files[name] = [digest, after[path]]
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for name in sorted(pages):
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(pages[name]), 0o644
            tar.addfile(info, io.BytesIO(pages[name]))
    archive = gzip.compress(raw.getvalue(), mtime=0)

    def fill(template, values):
        text = (HERE / template).read_text(encoding="utf-8")
        for key, item in values.items():
            text = text.replace(f"@@{key}@@", item)
        if "@@" in text:
            raise SystemExit(f"Unfilled placeholder in {template}")
        return text

    rollback = fill("rollback.template.py", {"RELEASE": release, "BASE": base, "ARCHIVE_SHA": sha(archive),
                                             "FILES": json.dumps(files, indent=1)})
    remote = re.search(r"^readonly remote='(daria@[0-9.]+)'$", (stage / "deploy-from-mac.sh").read_text(encoding="utf-8"), re.M).group(1)
    launcher = fill("launcher.template.sh", {"REMOTE": remote, "ARCHIVE_SHA": sha(archive), "SCRIPT_SHA": sha(rollback.encode())})
    output.mkdir(parents=True, exist_ok=False)
    (output / "old-pages.tar.gz").write_bytes(archive)
    (output / "rollback.py").write_text(rollback, encoding="utf-8")
    (output / "вернуть-старую-версию.sh").write_text(launcher, encoding="utf-8")
    (output / "вернуть-старую-версию.sh").chmod(0o755)
    print(f"{len(files)} old pages from {base[:7]} instead of {release[:7]}\n{output}")


if __name__ == "__main__":
    main()
