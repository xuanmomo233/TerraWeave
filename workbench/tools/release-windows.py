"""Stage the Windows x64 release without copying local worlds or game files."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
node_version = "24.15.0"
node_digest = "cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62"
parser = argparse.ArgumentParser()
parser.add_argument("node_zip", type=Path, help=f"Official node-v{node_version}-win-x64.zip")
parser.add_argument("webview_bootstrapper", type=Path, help="Microsoft-signed Evergreen Bootstrapper")
parser.add_argument("--archive", action="store_true")
args = parser.parse_args()
if sha256(args.node_zip.read_bytes()).hexdigest() != node_digest:
    raise SystemExit("Node.js archive checksum mismatch.")

stage = root / "packages" / "windows-runtime"
(stage / "assets").mkdir(parents=True, exist_ok=True)
config = stage / "assets" / "render-settings.json"
config.write_text('{"pack_order":[],"shader":"off","roots":[]}', encoding="utf-8")
shutil.copyfile(root / "assets/block-states-1.20.1.json", stage / "assets/block-states-1.20.1.json")
(stage / "tools").mkdir(exist_ok=True)
block_registry = stage / "tools" / "block-states-26.3.json"
shutil.copyfile(root / "tools" / block_registry.name, block_registry)
conversion_catalog = stage / "tools" / "design-block-catalog.json"
shutil.copyfile(root / "tools" / conversion_catalog.name, conversion_catalog)
for source in (root / "tools").glob("*.mjs"):
    if source.name.endswith((".test.mjs", "-qa.mjs")) or source.name.startswith(("verify-", "test-", "generate-")):
        continue
    target = stage / "tools" / source.name
    target.parent.mkdir(exist_ok=True)
    shutil.copyfile(source, target)
for name in ("snapshot-delta.js", "minecraft-version.js", "world-particle-emitters.js", "mod-render-adapters.js", "package.json", "SDK.md"):
    shutil.copyfile(root / name, stage / name)
(stage / "runtime").mkdir(exist_ok=True)
shutil.copyfile(args.webview_bootstrapper, stage / "runtime/MicrosoftEdgeWebview2Setup.exe")
with ZipFile(args.node_zip) as node:
    for name in ("node.exe", "LICENSE"):
        dest = "NODE-LICENSE.txt" if name == "LICENSE" else name
        (stage / "runtime" / dest).write_bytes(node.read(f"node-v{node_version}-win-x64/{name}"))
payload = [config, stage / "assets/block-states-1.20.1.json", stage / "snapshot-delta.js", stage / "minecraft-version.js", stage / "world-particle-emitters.js", stage / "package.json",
           stage / "mod-render-adapters.js", stage / "SDK.md", stage / "runtime/node.exe", stage / "runtime/NODE-LICENSE.txt",
           stage / "runtime/MicrosoftEdgeWebview2Setup.exe", block_registry, conversion_catalog]
payload.extend(stage / "tools" / file.name for file in (root / "tools").glob("*.mjs")
               if not file.name.endswith((".test.mjs", "-qa.mjs")) and not file.name.startswith(("verify-", "test-", "generate-")))
legal_root = root if (root / "LICENSE").is_file() else root.parent
official_plugins = ("ai-chat", "codex-workbench", "build-design", "terrain-design", "building-templates", "model-library", "layout-example")
for name in official_plugins:
    target = stage / "plugins" / (name + ".twplugin.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(root / "plugins" / target.name, target)
    payload.append(target)
for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "licenses/DEPENDENCIES.txt",
             "licenses/NSIS-COPYING.txt", "licenses/WEBVIEW2-SDK-LICENSE.txt",
             "licenses/WEBVIEW2-SDK-NOTICE.txt"):
    target = stage / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(legal_root / name, target)
    payload.append(target)
resources = {Path(os.path.relpath(file, root / "src-tauri")).as_posix():file.relative_to(stage).as_posix()
             for file in payload}
installer_config = {
    "mainBinaryName": "织境工坊",
    "bundle": {
        "active": True,
        "targets": ["nsis"],
        "resources": resources,
        "windows": {"nsis": {
            "installMode": "currentUser",
            "languages": ["English", "SimpChinese"],
            "displayLanguageSelector": True,
            "installerIcon": "icons/icon.ico"
        }}
    }
}
(stage.parent / "installer.json").write_text(json.dumps(installer_config, ensure_ascii=False, indent=2), encoding="utf-8")
if args.archive:
    binary = root / "native-build/release/terraweave.exe"
    output = stage.parent / f"TerraWeave-{version}-windows-x64-portable.zip"
    pending = output.with_suffix(".partial")
    with ZipFile(pending, "w", ZIP_DEFLATED, compresslevel=5) as archive:
        archive.write(binary, "织境工坊.exe")
        for file in sorted(payload):
            archive.write(file, file.relative_to(stage).as_posix())
        archive.write(legal_root / "README.md", "README.md")
        notes = Path("docs/releases") / f"v{version}.md"
        if (legal_root / notes).is_file():
            archive.write(legal_root / notes, notes.as_posix())
        for name in ("package-lock.json", "index.html", "server-plugin/plugin.yml"):
            archive.write(root / name, name)
        for source in sorted((root / "server-plugin").glob("*.java")):
            archive.write(source, source.relative_to(root).as_posix())
        for pattern in ("*.css", "*.js", "plugins-src/*.mjs", "plugins-src/*.html", "plugins-src/*.twlayout",
                        "plugins-src/build-design/*.md", "plugins-src/mods/*.js", "plugins-src/mods/*.mjs",
                        "src-tauri/*.*", "src-tauri/src/*.rs", "src-tauri/icons/*",
                        "src-tauri/capabilities/*.json", "public/*", "tools/*"):
            for file in root.glob(pattern):
                if file.is_file():
                    name = file.relative_to(root).as_posix()
                    if name not in archive.NameToInfo:
                        archive.write(file, name)
    with ZipFile(pending) as archive:
        if archive.testzip():
            raise RuntimeError("Portable archive CRC check failed")
    pending.replace(output)
    print(output)

    plugin_bundle = stage.parent / f"TerraWeave-{version}-workbench-plugins.zip"
    pending = plugin_bundle.with_suffix(".partial")
    plugin_files = [root / "plugins" / (name + ".twplugin.json") for name in official_plugins]
    plugin_files.extend(sorted((root / "plugins/mods").glob("*.twplugin.json")))
    with ZipFile(pending, "w", ZIP_DEFLATED, compresslevel=5) as archive:
        for file in plugin_files:
            archive.write(file, file.relative_to(root / "plugins").as_posix())
        archive.write(legal_root / "LICENSE", "LICENSE")
        archive.write(legal_root / "THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md")
    with ZipFile(pending) as archive:
        if archive.testzip():
            raise RuntimeError("Plugin archive CRC check failed")
    pending.replace(plugin_bundle)
    print(plugin_bundle)

