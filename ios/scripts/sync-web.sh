#!/bin/sh
set -eu

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
: "${TARGET_BUILD_DIR:?Run this script from an Xcode build phase}"
: "${UNLOCALIZED_RESOURCES_FOLDER_PATH:?Missing Xcode app resource directory}"

destination="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/WebApp"
mkdir -p "$destination"

# The destination is a dedicated build directory. Remove stale assets on rebuild.
rsync -rt --delete --delete-excluded \
    --include='/index.html' \
    --include='/styles.css' \
    --include='/app.js' \
    --include='/map-svg.js' \
    --include='/sns-ai.js' \
    --include='/native-bridge.js' \
    --include='/manifest.webmanifest' \
    --include='/icon.svg' \
    --include='/apple-touch-icon.png' \
    --include='/icon-512.png' \
    --include='/sw.js' \
    --exclude='.DS_Store' \
    --include='/data/' \
    --include='/data/**' \
    --include='/assets/' \
    --include='/assets/**' \
    --exclude='*' \
    "$repo_root/" "$destination/"

# Copy optional gitignored local Navi preset to app bundle root (outside WebApp/).
preset_src="$repo_root/ios/navi-preset.local.json"
preset_dst="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/navi-preset.local.json"
if [ -f "$preset_src" ]; then
    if [ "${CONFIGURATION:-}" = "Release" ]; then
        echo "warning: bundling gitignored navi-preset.local.json into Release build" >&2
    fi
    cp -f "$preset_src" "$preset_dst"
    chmod 600 "$preset_dst"
else
    rm -f "$preset_dst"
fi
