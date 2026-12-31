#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
find_unity
helper="$(dirname "$unity")/Data/bee_backend"
if [[ "${1:-}" == --undo ]]; then
    [[ -f "$helper.real" ]] || fail 'nothing to undo'
    mv "$helper.real" "$helper"
    exit
fi
[[ ! -e "$helper.real" ]] || fail 'already done'
mv "$helper" "$helper.real"
cat > "$helper" <<'W'
#!/usr/bin/env bash
args=()
for arg in "$@"; do [[ "$arg" == --stdin-canary ]] || args+=("$arg"); done
exec "$(dirname "$(realpath "$0")")/bee_backend.real" "${args[@]}"
W
chmod +x "$helper"
