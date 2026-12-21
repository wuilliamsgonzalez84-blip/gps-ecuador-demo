#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
command -v xcodegen >/dev/null
mkdir -p GPSEcuador/Assets.xcassets/AppIcon.appiconset
# Preserve the original artwork; adapt its pixel dimensions to the iOS asset catalog.
sips -z 1024 1024 GPSEcuador/Assets.xcassets/Logo.imageset/logo.png --out GPSEcuador/Assets.xcassets/AppIcon.appiconset/brand-icon.png >/dev/null
cat > GPSEcuador/Assets.xcassets/AppIcon.appiconset/Contents.json <<'JSON'
{"images":[{"filename":"brand-icon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}
JSON
xcodegen generate
