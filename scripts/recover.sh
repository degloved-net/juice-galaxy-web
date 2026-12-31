#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
need curl tar xz unzip node jq git
game="$(setting game "$HOME/.steam/steam/steamapps/common/Juice Galaxy" "${1:-}")"
data="$game/Juice Galaxy_Data"
[[ -f "$data/globalgamemanagers" ]] || fail "no Juice Galaxy in $game"
[[ -d "$game/Stuff" ]] || fail "$game has no Stuff folder"
[[ -f "$game/Juice Galaxy.x86_64" ]] || fail 'the Linux version of the game is needed'
grep -aq "$unity_version" "$data/globalgamemanagers" \
    || fail "this version of the game was not made with Unity $unity_version; change unity_version in scripts/tools.sh"
find_unity
remember game "$game"
if [[ -d "$work/project/.git" && -n "$(project_git status --porcelain)" ]]; then
    fail 'work/project has changes that would be lost; save them with scripts/add-patch.sh, or delete work/project/.git to drop them'
fi

fetch https://github.com/AssetRipper/AssetRipper/releases/download/2.1.0/AssetRipper_linux_x64.tar.xz \
    e16805bfc0161f5dd5387c2e8575c8ba3de871b7cb14c2410a9f74df3fa55e6f "$tools/dl/ar.tar.xz"
fetch https://github.com/StArraySharp/ShaderRipper/releases/download/v1.2.6/ShaderRipper-cli-1.2.6-linux-x64.zip \
    4501d785feccbe4daaff6b0c5efa4db6ef99e8ff3d0ebf1a5ec56b8fa8a9c123 "$tools/dl/sr.zip"
unpack "$tools/dl/ar.tar.xz" "$tools/assetripper"
unpack "$tools/dl/sr.zip" "$tools/shaderripper"
chmod +x "$tools/assetripper/AssetRipper.GUI.Free" "$tools/shaderripper/ShaderRipper.Application"

echo 'recovering the project'
rm -rf "$work/ripped" "$work/shaders" "$work/textures"
mkdir "$work/ripped"
port=$(node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
"$tools/assetripper/AssetRipper.GUI.Free" --headless --port "$port" --log-path "$work/assetripper.log" >/dev/null 2>&1 &
ripper=$!
trap 'kill $ripper 2>/dev/null || true' EXIT
curl -s --retry 30 --retry-delay 1 --retry-connrefused -o /dev/null "http://127.0.0.1:$port/"
curl -fs -o /dev/null --data-urlencode "path=$game" "http://127.0.0.1:$port/LoadFolder"
curl -fs -o /dev/null --data-urlencode "path=$work/ripped" "http://127.0.0.1:$port/Export/UnityProject"
kill $ripper
[[ -d "$work/ripped/ExportedProject/Assets/Scenes" ]] || fail "AssetRipper failed; see $work/assetripper.log"

echo 'recovering the shaders'
"$tools/shaderripper/ShaderRipper.Application" --game "$game" --shaderlab "$work/shaders" --orig-asm --lang en \
    > "$work/shaderripper.log" 2>&1 || fail "ShaderRipper failed; see $work/shaderripper.log"

echo 'recovering the textures'
node "$root/scripts/extract-textures.mjs" "$data" "$work/textures"

echo 'fetching the packages the game uses'
packages="$work/pkgs"
mkdir -p "$packages"
ln -sfn "$(dirname "$unity")/Data/Resources/PackageManager/BuiltInPackages/com.unity.ugui" "$packages/com.unity.ugui"
for name in com.unity.textmeshpro com.unity.inputsystem; do
    version="$(jq -r --arg name "$name" '.[$name]' "$root/scripts/packages.json")"
    [[ "$(jq -r .version "$packages/$name/package.json" 2>/dev/null)" == "$version" ]] && continue
    rm -rf "${packages:?}/$name"
    mkdir "$packages/$name"
    curl -fsSL "$(curl -fsSL "https://packages.unity.com/$name" | jq -r --arg v "$version" '.versions[$v].dist.tarball')" \
        | tar -xz -C "$packages/$name" --strip-components=1
done

echo 'converting for the web'
node "$root/scripts/prepare.mjs" "$work/ripped/ExportedProject" "$work/shaders" "$work/textures" \
    "$packages" "$root/overlay" "$work/project"

project_git init -q
printf '/Library/\n/Temp/\n/Logs/\n/obj/\n/UserSettings/\n' > "$work/project/.git/info/exclude"
shopt -s nullglob
for patch in "$root"/patches/*.patch; do
    echo "applying $(basename "$patch")"
    project_git apply "$patch" || fail "$(basename "$patch") does not fit this version of the game"
done
project_git add -A
project_git commit -qm 'recovered and converted'
echo 'ready: now run scripts/build.sh'
