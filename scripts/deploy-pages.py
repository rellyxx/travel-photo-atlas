#!/usr/bin/env python3
"""Publish a committed revision to an existing Cloudflare Pages production project."""
import argparse
from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parent.parent
PUBLIC_FILES = {
    "index.html", "404.html", "atlas.svg", "_routes.json", "robots.txt", "sitemap.xml",
    "styles.css", "globe.css", "detail.css", "importer.css",
    "app.js", "globe.js", "detail.js", "demo.js", "importer.js", "photo-store.js", "public-album.js",
    "geo/earth-renderer.js", "geo/world-mask.webp", "geo/transport-mask.webp",
    "guide/index.html", "guide/guide.css",
    "promo/cover.jpg", "promo/travel-photo-atlas.mp4",
    "LICENSE", "promo/CREDITS.md", "photos/CREDITS.md", "fonts/OFL.txt",
    "geo/WORLD-ATLAS-LICENSE.txt", "geo/SOURCES.md", "geo/TRANSPORT.md",
}
PUBLIC_MEDIA = {
    "fonts": "*.woff2",
    "photos": "*.jpg",
    "photos/previews": "*.webp",
}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def stage(commit, workdir):
    # Read Git objects directly so local databases, photos and working edits stay local.
    found = set()
    public = workdir / "public"
    public.mkdir()
    for record in git("ls-tree", "-rz", "--full-tree", commit).split(b"\0"):
        if not record:
            continue
        metadata, name = record.split(b"\t", 1)
        mode, kind, oid = metadata.split()
        if kind != b"blob" or mode not in (b"100644", b"100755"):
            continue
        path = Path(os.fsdecode(name))
        pattern = PUBLIC_MEDIA.get(str(path.parent))
        if str(path) in PUBLIC_FILES or (pattern and fnmatchcase(path.name, pattern)):
            target = public / path
            found.add(str(path))
        elif path.parts[0] == "functions" and path.suffix in (".js", ".mjs"):
            # Wrangler reads ./functions beside the upload directory and bundles it separately.
            target = workdir / path
        else:
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("wb") as output:
            subprocess.run(["git", "cat-file", "blob", oid.decode()], cwd=ROOT,
                           stdout=output, check=True)
    missing = PUBLIC_FILES - found
    if missing:
        raise SystemExit("Missing public files in this commit: " + ", ".join(sorted(missing)))
    return public


def develop(cli):
    # Use the same local namespace for migrations and the simulator. This ID
    # never identifies a production database; both tools use on-disk storage.
    config = ROOT / "scripts" / "d1-local.json"
    namespace = json.loads(config.read_text())["d1_databases"][0]["database_id"]
    state = ROOT / ".wrangler" / "atlas-local"
    subprocess.run([*cli, "d1", "migrations", "apply", "ALBUM", "--local", "--config",
                    str(config), "--persist-to", str(state), "-y"], cwd=ROOT, check=True)
    subprocess.run([*cli, "pages", "dev", ".", "--ip", "127.0.0.1", "--d1",
                    "ALBUM=" + namespace, "--r2", "PHOTOS", "--persist-to", str(state),
                    "--compatibility-date", "2026-12-03"], cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--project", help="Cloudflare Pages project with main as its production branch")
    mode.add_argument("--local", action="store_true", help="Migrate local D1 and run Pages with local R2")
    args = parser.parse_args()
    # Prefer the installed Pages CLI. Fallback uses the same pinned, tested version.
    wrangler = shutil.which("wrangler")
    cli = [wrangler] if wrangler else ["npx", "--yes", "wrangler@4.171.1"]
    if args.local:
        develop(cli)
        return
    commit = git("rev-parse", "--verify", "HEAD^{commit}").decode().strip()
    subject = git("show", "-s", "--format=%s", commit).decode().strip()
    with tempfile.TemporaryDirectory(prefix="photo-atlas-pages-") as temp:
        workdir = Path(temp)
        public = stage(commit, workdir)
        print("Deploying " + commit[:12] + " to " + args.project, flush=True)
        subprocess.run([*cli, "pages", "deploy", str(public), "--project-name", args.project,
                        "--branch", "main", "--commit-hash", commit, "--commit-message", subject,
                        "--commit-dirty=false"], cwd=workdir, check=True)


if __name__ == "__main__":
    main()
