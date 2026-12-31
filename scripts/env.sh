# Source this first: puts Blood and the private Clang on PATH.
export WORK="${TS2BLOOD_WORK:-$HOME/ts2blood-work}"
export PATH="$HOME/.blood/bin:$WORK/clang/bin:$PATH"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Copies the translator to $1 with the folders named after it, and compiles it there: the Linux side is much quicker.
prepare() {
  local to="$1" d; shift; mkdir -p "$to" "$WORK/translator"
  for d in "$@"; do rm -rf "${to:?}/$d"; cp -r "$here/$d" "$to/"; done
  cp "$here/package.json" "$here/tsconfig.json" "$to/"
  if [ ! -d "$WORK/translator/node_modules/typescript" ]; then
    cp "$here/package.json" "$WORK/translator/"
    (cd "$WORK/translator"; npm install --no-audit --no-fund --ignore-scripts 2>&1 | tail -2)
  fi
  [ -e "$to/node_modules" ] || ln -s "$WORK/translator/node_modules" "$to/node_modules"
  (cd "$to"; node node_modules/typescript/bin/tsc -p .)
}
