"""Build offline desktop installers on Linux with verified Electron archives."""
import argparse
import hashlib
import io
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from zipfile import ZipFile

from PIL import Image

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
import package as release

electron = "45.8.2"
checksums = {
    "linux": "fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3",
    "win32": "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
}
version = release.version
name = "Atlas Dashboard"


def windows_version(value):
    """Keep ordered numeric PE versions through beta, candidate and stable upgrades."""
    match = re.fullmatch(r"(\d+\.\d+\.\d+)(?:-(beta|rc)\.(\d+))?", value)
    if not match or any(int(part) > 65535 for part in match[1].split(".")):
        raise ValueError("Invalid Windows version")
    if not match[2]:
        return match[1] + ".65535"
    n = int(match[3])
    if not 1 <= n <= 32767:
        raise ValueError("Pre-release number out of range")
    return match[1] + "." + str(n + (32767 if match[2] == "rc" else 0))


def get_runtime(cache, platform):
    file = cache / f"electron-v{electron}-{platform}-x64.zip"
    if not file.exists():
        url = f"https://github.com/electron/electron/releases/download/v{electron}/{file.name}"
        with urllib.request.urlopen(url, timeout=120) as response, file.open("xb") as target:
            shutil.copyfileobj(response, target)
    if hashlib.sha256(file.read_bytes()).hexdigest() != checksums[platform]:
        raise ValueError(f"Unverified runtime: {file}")
    return file


def render(asset, width):
    png = subprocess.check_output(["rsvg-convert", "-w", str(width), str(root / "public/atlas" / asset)])
    return Image.open(io.BytesIO(png)).convert("RGBA")


def payload(folder, platform, cache):
    with ZipFile(get_runtime(cache, platform)) as runtime:
        for entry in runtime.infolist():
            if entry.filename == "resources/default_app.asar":
                continue
            item = Path(runtime.extract(entry, folder))
            if entry.external_attr >> 16 & 0o111:
                item.chmod(0o755)
    app = folder / "resources/app"
    app.mkdir(parents=True)
    bundled_docs = [file for file in release.common if file != "atlas"]
    for file in release.runtime + ["dist/web/" + asset for asset in release.assets] + bundled_docs:
        dest = app / file
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / file, dest)
    for file in ["main.cjs", "preload.cjs", "reminders.cjs", "modes.cjs", "network.cjs", "modes.html", "modes.css", "setup.js", "setup-preload.cjs", "connected-preload.cjs"]:
        shutil.copyfile(root / "desktop" / file, app / file)
    (app / "package.json").write_text(json.dumps({
        "name": "atlas-dashboard", "productName": name, "version": version, "main": "main.cjs",
    }))
    render("icon.svg", 512).save(app / "icon.png")


def linux(work, out, cache):
    folder = work / "opt/atlas-dashboard"
    payload(folder, "linux", cache)
    exe = (folder / "electron").rename(folder / "atlas-dashboard")
    exe.chmod(0o755)
    # dpkg installs the runtime sandbox helper with root ownership.
    (folder / "chrome-sandbox").chmod(0o4755)
    icon = work / "usr/share/icons/hicolor/512x512/apps/atlas-dashboard.png"
    icon.parent.mkdir(parents=True)
    shutil.copyfile(folder / "resources/app/icon.png", icon)
    entry = work / "usr/share/applications/atlas-dashboard.desktop"
    entry.parent.mkdir(parents=True)
    entry.write_text("""[Desktop Entry]
Type=Application
Name=Atlas Dashboard
Comment=Organize projects, tasks and focus time
Exec=/opt/atlas-dashboard/atlas-dashboard
Icon=atlas-dashboard
Terminal=false
Categories=Office;ProjectManagement;
StartupWMClass=atlas-dashboard
""")
    subprocess.run(["desktop-file-validate", entry], check=True)
    (work / "DEBIAN").mkdir()
    size = sum(f.stat().st_size for f in work.rglob("*") if f.is_file()) // 1024
    (work / "DEBIAN/control").write_text(f"""Package: atlas-dashboard
Version: {version.replace('-', '~')}
Section: utils
Priority: optional
Architecture: amd64
Installed-Size: {size}
Maintainer: Atlas Dashboard contributors <naavdm@users.noreply.github.com>
Homepage: https://github.com/naavdm/atlas-dashboard
Depends: libc6 (>= 2.35), libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libxtst6, libgbm1, libasound2 | libasound2t64, libx11-xcb1, libdrm2, libnotify4, libxkbcommon0, libatk-bridge2.0-0, libcurl4 | libcurl4t64, xdg-utils
Description: Atlas Dashboard
 A local dashboard for projects, tasks, routines, AI usage and agent activity.
""")
    subprocess.run(["dpkg-deb", "--root-owner-group", "-Zxz", "-z2", "--threads-max=2",
                    "--build", work, out / f"{release.name}-amd64.deb"], check=True)


def windows(work, out, cache):
    folder = work / "payload"
    payload(folder, "win32", cache)
    exe = (folder / "electron.exe").rename(folder / "Atlas Dashboard.exe")
    render("icon.svg", 256).save(work / "atlas.ico", bitmap_format="bmp")
    image = render("horizon.svg", 492)
    logo = render("brand/atlas-wordmark.svg", 284)
    mark = Image.new("RGB", logo.size, "#03121e")
    mark.paste(logo, mask=logo.getchannel("A"))
    mark.save(work / "atlas.bmp")
    image.alpha_composite(logo, (104, 76))
    image.convert("RGB").resize((492, 942)).save(work / "welcome.bmp")
    number = windows_version(version)
    subprocess.run(["node", root / "desktop/brand.mjs", exe, work / "atlas.ico", version, number], check=True)
    # Remove only files Atlas ships. Never recursively delete a user-selected path.
    items = sorted(folder.rglob("*"), reverse=True)
    with (work / "manifest.nsh").open("w") as script:
        for item in items:
            action = "RMDir" if item.is_dir() else "Delete"
            rel = str(item.relative_to(folder)).replace("/", "\\")
            print(f'{action} "$INSTDIR\\app\\{rel}"', file=script)
    cleanup = (work / "manifest.nsh").read_text().replace(r"$INSTDIR\app", "$4")
    (work / "clean.nsh").write_text(cleanup + 'RMDir "$4"\n')
    target = out / f"Atlas-Dashboard-{version}-Setup.exe"
    shutil.copyfile(root / "desktop/setup.nsi", work / "setup.nsi")
    subprocess.run(["makensis", f"-DNUMBER={number}", "-V2", f"-DVERSION={version}", f"-DOUTPUT={target}", "setup.nsi"],
                   cwd=work, check=True)


if __name__ == "__main__":
    os.umask(0o022)
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--cache", type=Path, default=root / "releases/cache")
    parser.add_argument("--target", choices=list(checksums))
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    args.cache.mkdir(exist_ok=True, parents=True)
    release.check_inputs()
    for platform, builder in [("linux", linux), ("win32", windows)]:
        if not args.target or platform == args.target:
            with tempfile.TemporaryDirectory() as work:
                builder(Path(work), args.out.resolve(), args.cache.resolve())
