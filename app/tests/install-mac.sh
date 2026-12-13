#!/bin/bash
# For a disposable GitHub-hosted runner only. Never modify a developer's Mac.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted ]]
pkg=(release/RSNote-Setup-*.pkg)
test "${#pkg[@]}" -eq 1
app=/Applications/RSNote.app
link="$HOME/Desktop/RSNote.app"
test ! -e "$app"
test ! -e "$link"
mkdir -p "$HOME/Desktop"
installer -showChoicesXML -pkg "$PWD/${pkg[0]}" -target / > "$RUNNER_TEMP/choices.plist"
grep -q desktop "$RUNNER_TEMP/choices.plist"
sudo installer -pkg "$PWD/${pkg[0]}" -target /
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
sudo installer -pkg "$PWD/${pkg[0]}" -target /
test "$(cat "$link")" == preserve
echo 'macOS installation, shortcut, CLI, app launch, project QA and upgrade OK'
