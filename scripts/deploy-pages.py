#!/usr/bin/env python3
"""Build or publish a committed revision for Cloudflare Pages."""
import argparse
from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parent.parent
SHARED_MODULES = {"media/heif.js", "media/live-container.js"}
PUBLIC_FILES = {
    "index.html", "404.html", "atlas.svg", "_routes.json", "robots.txt", "sitemap.xml",
    "styles.css", "globe.css", "detail.css", "importer.css", "journey.css", "journey.js", "spacetime.js", "journey-fallback.js",
    "app.js", "globe.js", "detail.js", "demo.js", "importer.js", "photo-store.js", "public-album.js",
    "heif-preview.js", "heif-worker.js", "live-media.js", "media/live-worker.js",
    "vendor/heif/libheif.js", "vendor/heif/libheif.wasm", "vendor/heif/NOTICE.md",
    "vendor/heif/LICENSE.txt", "vendor/heif/libde265-LICENSE.txt", "vendor/heif/emscripten-LICENSE.txt",
    "vendor/live/ffmpeg-core.js", "vendor/live/ffmpeg-core.wasm.gz",
    "vendor/live/NOTICE.md", "vendor/live/COPYING.GPLv2", "vendor/live/THIRD_PARTY.txt",
    "geo/earth-renderer.js", "geo/relief.webp", "geo/world-mask.webp", "geo/transport-mask.webp",
    "guide/index.html", "guide/guide.css",
    "promo/cover.jpg", "promo/travel-photo-atlas.mp4",
    "LICENSE", "promo/CREDITS.md", "photos/CREDITS.md", "fonts/OFL.txt", "fonts/OFL-Orbitron.txt",
    "geo/WORLD-ATLAS-LICENSE.txt", "geo/SOURCES.md", "geo/TRANSPORT.md",
} | SHARED_MODULES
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
        if str(path) in SHARED_MODULES:
            # Functions resolve their shared parsers relative to ./functions,
            # while the browser imports its copy from the public directory.
            (workdir / path.parent).mkdir(parents=True, exist_ok=True)
            shutil.copyfile(target, workdir / path)
    missing = PUBLIC_FILES - found
    if missing:
        raise SystemExit("Missing public files in this commit: " + ", ".join(sorted(missing)))
    return public


def build(commit):
    # Git builds run from the checkout, where Pages can discover functions/ and
    # its imports. Only the staged public files belong in the output directory.
    output = ROOT / ".pages-output"
    if output.is_symlink() or (output.exists() and not output.is_dir()):
        raise SystemExit(f"Expected a build output directory at {output}")
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".pages-stage-") as temp:
        workdir = Path(temp)
        public = stage(commit, workdir)
        previous = workdir / "previous"
        if output.exists():
            output.rename(previous)
        try:
            public.rename(output)
        except OSError:
            if previous.exists():
                previous.rename(output)
            raise
    print(f"Built {commit[:12]} in {output.name}", flush=True)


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
    mode.add_argument("--build", action="store_true", help="Build static assets into .pages-output for Pages Git deployments")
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
    if args.build:
        build(commit)
        return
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
