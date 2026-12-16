#!/bin/bash
# For a disposable GitHub-hosted runner only. Never modify a developer's Mac.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted ]]
pkg=(release/RSNote-Setup-*.pkg)
test "${#pkg[@]}" -eq 1
package="$PWD/${pkg[0]}"
app=/Applications/RSNote.app
link="$HOME/Desktop/RSNote.app"
test ! -e "$app"
test ! -e "$link"
mkdir -p "$HOME/Desktop"
scratch=$(mktemp -d "${RUNNER_TEMP:?}/rsnote-install.XXXXXX")
# Keep the runner's unpackaged build out of bundle discovery during both installs.
test -d release/RSNote.app
test ! -L release/RSNote.app
mv release/RSNote.app "$scratch/uninstalled-RSNote"
installer -showChoicesXML -pkg "$package" -target / > "$scratch/choices.plist"
grep -q desktop "$scratch/choices.plist"
install_pkg() {
  local status
  sudo installer -dumplog -pkg "$package" -target / 2> "$scratch/installer.log" && return 0
  status=$?
  tail -n 40 "$scratch/installer.log" >&2 || true
  sudo tail -n 200 /var/log/install.log |
    grep -Ei 'RSNote|PackageKit.*(script|relocat|error|fail)' | tail -n 40 >&2 || true
  return "$status"
}
install_pkg
codesign --verify --strict --deep --verbose=2 "$app"
test "$(readlink /usr/local/bin/rsnote)" == "$app/Contents/Resources/bin/rsnote"
test "$(readlink "$link")" == "$app"
test "$(rsnote --version)" == "$(node -p "require('./package.json').version")"
rsnote doctor --json
RSNOTE_DIST="$app" node tests/public.js
RSNOTE_DIST="$app" node tests/sync.js
# Repeat installation over a user-owned item of the same name.
unlink "$link"
printf 'preserve' > "$link"
install_pkg
test "$(cat "$link")" == preserve
echo 'macOS installation, shortcut, CLI, app launch, project QA and upgrade OK'
