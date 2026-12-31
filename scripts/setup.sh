#!/usr/bin/env bash
# Installs everything ts2blood needs, without admin rights and without
# changing the system's own packages:
#   ~/.blood                 the Blood toolchain (Blood's own installer, SHA-256 checked)
#   ~/ts2blood-work/noble    Clang and LLD 18 from Ubuntu 24.04's signed archive, unpacked privately
#   ~/ts2blood-work/clang    the bin folder to put on PATH
#   ~/ts2blood-work/blood-js the JavaScript engine this project builds on, at a pinned commit
#   ~/ts2blood-work/test262  the JavaScript conformance tests, at the commit blood-js uses
# Usage: setup.sh [blood|clang|sources]...   (no argument: all three, in parallel)
set -euo pipefail

BLOOD_VERSION=0.0.26
BLOODJS_REV=078102f80a1967cb728bc1150816132cf30a35d6
TEST262_REV=3bdf15a6e251c469fea90cc613486b84272785a7
WORK="${TS2BLOOD_WORK:-$HOME/ts2blood-work}"
mkdir -p "$WORK/logs"

setup_blood() {
  if [ "$("$HOME/.blood/bin/blood" --version 2>/dev/null | grep -o '0\.0\.[0-9]*' | head -1)" = "$BLOOD_VERSION" ]; then
    echo "blood $BLOOD_VERSION already installed"; return
  fi
  local dir; dir=$(mktemp -d)
  curl -fsSL --proto '=https' -o "$dir/install.sh" \
    "https://raw.githubusercontent.com/anomalyco/blood/v$BLOOD_VERSION/tools/install/install.sh"
  sh "$dir/install.sh" --version "$BLOOD_VERSION" --repo anomalyco/blood
  rm -r "$dir"
  "$HOME/.blood/bin/blood" --version
}

setup_clang() {
  local apt="$WORK/apt" root="$WORK/noble"
  if "$WORK/clang/bin/clang" --version >/dev/null 2>&1; then echo "clang already set up"; return; fi
  mkdir -p "$apt/state/lists/partial" "$apt/cache/archives/partial" "$root" "$WORK/clang/bin"
  : > "$apt/status"
  local key=/usr/share/keyrings/ubuntu-archive-keyring.gpg
  for suite in noble noble-updates noble-security; do
    echo "deb [arch=amd64 signed-by=$key] http://archive.ubuntu.com/ubuntu $suite main universe"
  done > "$apt/sources.list"
  local opts=(-q -o "Dir::Etc::sourcelist=$apt/sources.list" -o Dir::Etc::sourceparts=- -o Dir::Etc::parts=-
    -o Dir::Etc::preferencesparts=- -o "Dir::State=$apt/state" -o "Dir::State::status=$apt/status"
    -o "Dir::Cache=$apt/cache" -o APT::Architecture=amd64 -o APT::Architectures::=amd64
    -o Debug::NoLocking=1 -o APT::Sandbox::User=)
  apt-get "${opts[@]}" update
  apt-get "${opts[@]}" -y --no-install-recommends --download-only install clang-18 lld-18 llvm-18 patchelf
  local deb
  for deb in "$apt"/cache/archives/*.deb; do dpkg-deb -x "$deb" "$root"; done

  # These programs expect 24.04's C library, so point each at the private copy.
  local lib="$root/usr/lib/x86_64-linux-gnu" llvm="$root/usr/lib/llvm-18" ld
  ld=$(find "$root" -name 'ld-linux-x86-64.so.2' | head -1)
  local rpath="$llvm/lib:$lib:$root/lib/x86_64-linux-gnu"
  local patch=("$ld" --library-path "$rpath" "$root/usr/bin/patchelf")
  local so
  # A library with its own RUNPATH ignores the program's search path, so patch those too.
  while read -r so; do
    if readelf -d "$so" 2>/dev/null | grep -q RUNPATH; then "${patch[@]}" --force-rpath --set-rpath "$rpath" "$so"; fi
  done < <(find "$llvm/lib" "$lib" -maxdepth 1 -type f -name '*.so*')
  local tool real
  for tool in clang lld llvm-ar llvm-link llvm-profdata opt llc llvm-objdump llvm-nm; do
    real=$(readlink -f "$llvm/bin/$tool") || continue
    [ -f "$real" ] || continue
    "${patch[@]}" --set-interpreter "$ld" --force-rpath --set-rpath "$rpath" "$real"
  done
  local name
  for name in clang clang++ lld ld.lld wasm-ld llvm-ar llvm-link llvm-profdata opt llc llvm-objdump llvm-nm; do
    [ -e "$llvm/bin/$name" ] && ln -sfn "$llvm/bin/$name" "$WORK/clang/bin/$name"
  done
  ln -sfn "$llvm/bin/clang" "$WORK/clang/bin/clang-18"
  "$WORK/clang/bin/clang" --version | head -1
  "$WORK/clang/bin/ld.lld" --version
}

fetch_at() { # url rev dir
  if [ "$(git -C "$3" rev-parse HEAD 2>/dev/null)" = "$2" ]; then echo "$3 already at $2"; return; fi
  mkdir -p "$3"
  git -C "$3" init -q
  git -C "$3" config core.autocrlf false
  git -C "$3" fetch -q --depth 1 "$1" "$2"
  git -C "$3" checkout -q --detach "$2"
  echo "$3 at $(git -C "$3" rev-parse HEAD)"
}

setup_sources() {
  fetch_at https://github.com/adonm/blood-js.git "$BLOODJS_REV" "$WORK/blood-js" &
  local a=$!
  fetch_at https://github.com/tc39/test262.git "$TEST262_REV" "$WORK/test262" &
  local b=$!
  wait $a; wait $b
}

parts=("$@"); [ ${#parts[@]} -gt 0 ] || parts=(blood clang sources)
declare -A pid
for p in "${parts[@]}"; do ( set -euo pipefail; "setup_$p" ) > "$WORK/logs/setup-$p.log" 2>&1 & pid[$p]=$!; done
rc=0
for p in "${parts[@]}"; do
  if wait "${pid[$p]}"; then echo "== $p: ok"; else echo "== $p: FAILED"; rc=1; fi
  tail -n 6 "$WORK/logs/setup-$p.log"
done
exit $rc
