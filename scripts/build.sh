#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
need curl node git
[[ -d "$work/project/Assets" && -d "$work/project/.git" ]] || fail 'run scripts/recover.sh first'
find_unity
game="$(setting game '')"

ssl="$tools/ossl/usr/lib/x86_64-linux-gnu"
if [[ ! -e "$ssl/libssl.so.1.1" ]]; then
    need dpkg-deb
    fetch https://archive.debian.org/debian-security/pool/updates/main/o/openssl/libssl1.1_1.1.1w-0+deb11u8_amd64.deb \
        dcc68a543de6cb955a57077b66dcdb15f61d1e31e072f2c6cc4082c37da1b00d "$tools/dl/libssl1.1.deb"
    dpkg-deb -x "$tools/dl/libssl1.1.deb" "$tools/ossl"
fi

new="$work/web/new" out="$work/web/new/web" lite="$work/web/new/web-lite"
rm -rf "$new"
snapshot() { project_git add -A; project_git write-tree; project_git reset -q; }
before="$(snapshot)"
keep_unity_changes() {
    local after
    after="$(snapshot)"
    if project_git diff --binary "$before" "$after" | project_git apply --cached --allow-empty --whitespace=nowarn; then
        project_git commit -q --allow-empty -m 'changed by unity'
    fi
}
trap keep_unity_changes EXIT

echo "building, which takes 10 to 30 minutes the first time; progress is in $work/unity.log"
LD_LIBRARY_PATH="$ssl${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$unity" -batchmode -quit -buildTarget WebGL \
    -projectPath "$work/project" -executeMethod WebBuild.Build -webOutput "$out" -logFile "$work/unity.log" "$@" \
    || { grep -E 'error CS|Shader error|No valid Unity|Error building|BuildFailed' "$work/unity.log" | sort -u | head -30 >&2 || true
         fail "the build failed; see $work/unity.log"; }
cp "$(dirname "$unity")/Data/PlaybackEngines/WebGLSupport/BuildTools/UnityLoader/Brotli.js" "$out/brotli.js"
steam_art="$game/../../../appcache/librarycache/1708150"
mkdir -p "$out/loading"
for pair in library_hero.jpg:art.jpg logo.png:logo.png; do
    found="$(find "$steam_art" -name "${pair%:*}" -print -quit 2>/dev/null || true)"
    if [[ -n "$found" ]]; then cp "$found" "$out/loading/${pair#*:}"; else echo "note: Steam has no ${pair%:*} for the loading screen"; fi
done
node "$root/scripts/pack.mjs" "$game/Stuff" "$out" "$lite"

mkdir -p "$root/build"
rm -rf "$root/build/web" "$root/build/web-lite"
mv "$out" "$lite" "$root/build"
rmdir "$new"
node "$root/scripts/single-file.mjs" "$root/build/web" "$root/build/juice-galaxy.html"
node "$root/scripts/single-file.mjs" "$root/build/web-lite" "$root/build/juice-galaxy-lite.html"
du -sh "$root/build"/*
echo "try it: npx http-server -a 127.0.0.1 -p 8000 '$root/build/web'"
