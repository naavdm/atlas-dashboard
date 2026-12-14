"""Create reproducible archives from an explicit list of distribution files."""
import gzip
import hashlib
import json
import re
import tarfile
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
version = json.loads((root / "package.json").read_text())["version"]
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-(?:rc|beta)\.[0-9]+)?", version):
    raise ValueError("Invalid release version")
name = "atlas-dashboard-" + version
out = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "releases" / name
common = ["claude-statusline.mjs", "docs/quota.md", "docs/widgets.md", "docs/full-dashboard.png", "docs/overview.png", "docs/setup.png", "LICENSE", "BRANDING.md", "README.md", "RELEASE_NOTES.md", "THIRD_PARTY.md", "atlas"]
assets = """
atlas/brand/atlas-wordmark.svg
atlas/icon.svg
atlas/horizon.svg
atlas/launch.css
atlas/launch.js
fonts/rajdhani/OFL.txt
fonts/rajdhani/Rajdhani-SemiBold.ttf
index.html
""".split()
source = """
.gitignore
build.mjs
desktop/brand.mjs
desktop/build.py
desktop/main.cjs
desktop/preload.cjs
desktop/setup.nsi
package.json
package-lock.json
package.py
tsconfig.json
tests/server.test.mjs
tests/desktop.test.mjs
tests/projects.test.mjs
src/shared/projects.ts
src/github.ts
src/components/home/HomeProjects.tsx
src/components/home/projects.css
src/shared/todos.ts
src/todos.ts
src/components/home/HomeTodos.tsx
src/components/home/todos.css
tests/quota.test.mjs
tests/claude.test.mjs
src/claude-quota.ts
src/components/home/CustomWidget.tsx
src/quota.ts
src/components/home/AiQuota.tsx
src/components/home/quota.css
src/api/workspace.ts
src/app.tsx
src/base.css
src/components/home/HomeDeadlines.tsx
src/components/home/HomeLayout.tsx
src/components/home/HomePreview.tsx
src/components/home/HomeScreens.tsx
src/components/home/HomeSyncPanel.tsx
src/components/home/HomeTemplates.tsx
src/components/home/LiveHome.tsx
src/components/home/UtilityWidgets.tsx
src/components/home/WidgetLibrary.tsx
src/components/home/WidgetSettings.tsx
src/components/home/device-drafts.ts
src/components/home/home-layout.css
src/components/home/home-layout.ts
src/components/home/home-merge.ts
src/components/home/home-preview.css
src/components/home/home-preview.ts
src/components/home/home-screens.css
src/components/home/home-screens.ts
src/components/home/home-sync.css
src/components/home/home-sync.ts
src/components/home/home-templates.css
src/components/home/home-templates.ts
src/components/home/live-home.css
src/components/home/live-layout.ts
src/components/home/local-home.ts
src/components/home/widget-library.css
src/components/home/widget-options.ts
src/components/home/widget-settings.css
src/deadlines.ts
src/layouts.ts
src/lib/atlas-home.ts
src/lib/atlas-launch.ts
src/lib/home-deadlines.ts
src/pages/AtlasSetupPage.tsx
src/pages/atlas-setup.css
src/server.ts
src/shared/atlas-home-preferences.ts
src/shared/atlas-home.ts
src/shared/atlas-setup.ts
""".split()
runtime = ["dist/NOTICES.txt", "dist/server.mjs", "dist/web/app.js", "dist/web/app.css"]


def archive(kind, files):
    dest = out / (name + "-" + kind + ".tar.gz")
    with dest.open("wb") as stream, gzip.GzipFile(filename="", fileobj=stream, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tar:
            for path in sorted(common + files):
                file = root / path
                if file.resolve() != file or not file.is_file():
                    raise ValueError(path)
                entry = tarfile.TarInfo("atlas-dashboard/" + path)
                entry.size = file.stat().st_size
                entry.mode = 0o755 if path == "atlas" else 0o644
                with file.open("rb") as data:
                    tar.addfile(entry, data)
    return hashlib.sha256(dest.read_bytes()).hexdigest() + "  " + dest.name + "\n"


def check_inputs():
    lock = json.loads((root / "package-lock.json").read_text())
    if lock["version"] != version or lock["packages"][""]["version"] != version:
        raise ValueError("Version differs from package-lock.json")
    package = json.loads((root / "package.json").read_text())
    if package.get("license") != "MIT" or lock["packages"][""].get("license") != "MIT":
        raise ValueError("Check license metadata in package.json and package-lock.json")
    license_text = (root / "LICENSE").read_text()
    for notice in ("MIT License", "2026 Atlas Dashboard contributors", "2025 Paperclip AI"):
        if notice not in license_text:
            raise ValueError(f"Missing license notice: {notice}")
    for doc in ["README.md", "RELEASE_NOTES.md"]:
        text = (root / doc).read_text()
        for kind in ["linux", "source"]:
            if f"{name}-{kind}.tar.gz" not in text:
                raise ValueError(f"Stale download name in {doc}")
    for asset in assets:
        if (root / "public" / asset).read_bytes() != (root / "dist/web" / asset).read_bytes():
            raise ValueError(f"Rebuild before packaging {asset}")
    for folder, include in [("desktop", source), ("src", source), ("tests", source), ("public", ["public/" + f for f in assets])]:
        for file in (root / folder).rglob("*"):
            if "__pycache__" not in file.parts and file.is_file() and str(file.relative_to(root)) not in include:
                raise ValueError(f"Review unlisted file: {file.relative_to(root)}")


if __name__ == "__main__":
    out.mkdir(parents=True, exist_ok=True)
    check_inputs()
    hashes = archive("linux", runtime + ["dist/web/" + asset for asset in assets])
    hashes += archive("source", source + ["public/" + asset for asset in assets])
    (out / "SHA256SUMS").write_text(hashes)
    print(out)
