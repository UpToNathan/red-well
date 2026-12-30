#!/usr/bin/env bash
# update-blood.sh [--check] [VERSION]: moves Red Well to the newest Blood, or to VERSION.
# The change stays only when Red Well builds with it and its tests pass; nothing is committed.
# --check only says whether there is a newer one.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
repo=https://github.com/anomalyco/blood
check=; [ "${1:-}" = --check ] && { check=1; shift; }
now=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' nix/blood.json)
new=${1:-$(curl -fsSLI -m 30 -o /dev/null -w '%{url_effective}' "$repo/releases/latest" | sed 's#.*/tag/v##')}
[[ $new =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Could not find Blood's newest release (got \"$new\")." >&2; exit 1; }
if [ "$new" = "$now" ]; then echo "Blood $now is the newest."; exit 0; fi
if [ "$check" ]; then echo "Blood $new is out; Red Well uses $now."; exit 0; fi
[ -z "$(git status --porcelain -- apps pkg nix package.lock workspace.blood)" ] || { echo "There are uncommitted changes; commit them first." >&2; exit 1; }

work=$(mktemp -d)
log=$work/log
undo() {
  git checkout -q -- apps pkg nix package.lock workspace.blood
  echo "Red Well stays on Blood $now: $1. The last of it:" >&2
  tail -n 25 "$log" >&2
  rm -rf "$work"
  exit 1
}
build() { nix-build --no-out-link nix/build.nix "$@"; }
pin() { # version, x86 hash, arm hash, packages hash
  printf '{\n  "version": "%s",\n  "x86_64-linux": "%s",\n  "aarch64-linux": "%s",\n  "packages": "%s"\n}\n' "$@" > nix/blood.json
}

echo "Moving from Blood $now to $new"
curl -fsSL -m 60 -o "$work/sums" "$repo/releases/download/v$new/SHA256SUMS.txt" 2> "$log" || undo "its checksums could not be fetched"
sum() { sed -n "s/^\([0-9a-f]\{64\}\)  blood-$new-linux-$1.tar.gz$/\1/p" "$work/sums"; }
x86=$(sum x86_64) arm=$(sum arm64)
[ "$x86" ] && [ "$arm" ] || undo "it has no Linux builds"
none=sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
pin "$new" "$x86" "$arm" "$none"

blood=$(build -A blood 2> "$log")/bin/blood || undo "it could not be unpacked"
export BLOOD_DB=$work/db
{ "$blood" pkg update && "$blood" rewrite --from "$now" --to "$new" --apply --allow-dirty && "$blood" pkg update; } > "$log" 2>&1 || undo "its own upgrade step failed"
# Nix says what the packages hash to when it is told a wrong hash.
build -A packages > "$log" 2>&1 || true
packages=$(sed -n 's/.*got: *\(sha256-[A-Za-z0-9+/=]*\).*/\1/p' "$log" | tail -1)
[ "$packages" ] || undo "its packages could not be fetched"
pin "$new" "$x86" "$arm" "$packages"
build > "$log" 2>&1 || undo "Red Well does not build or fails its tests with $new"
rm -rf "$work"
echo "Red Well builds with Blood $new and passes its tests. Look at the change and commit it:"
git --no-pager diff --stat
