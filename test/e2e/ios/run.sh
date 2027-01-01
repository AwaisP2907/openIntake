#!/bin/bash
# The journey on a simulated iPhone. Needs a Mac with Xcode; GitHub runs it for
# you on every pull request (.github/workflows/test.yml), so nobody needs one.
set -euo pipefail
cd "$(dirname "$0")/../../.."
OUT="${1:-build/ios}"; APP="$OUT/OpenIntakeE2E.app"; ID=app.openintake.e2e
rm -rf "$OUT"; mkdir -p "$APP/repo/test"
cp -R src scriptable shortcuts "$APP/repo/"; cp -R test/e2e "$APP/repo/test/"
cat > "$APP/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string><key>CFBundleExecutable</key><string>e2e</string>
<key>CFBundleName</key><string>OpenIntakeE2E</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string>
<key>LSRequiresIPhoneOS</key><true/><key>UILaunchScreen</key><dict/>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
</dict></plist>
P
xcrun --sdk iphonesimulator swiftc -swift-version 5 -target "$(uname -m)-apple-ios17.0-simulator" \
  test/e2e/ios/main.swift -o "$APP/e2e"
codesign -s - --force "$APP"
PHONE=$(xcrun simctl list devices available | grep -E '^ +iPhone' | tail -1 | grep -oE '[0-9A-F-]{36}')
xcrun simctl boot "$PHONE" 2>/dev/null || true
xcrun simctl bootstatus "$PHONE" >/dev/null
xcrun simctl install "$PHONE" "$APP"
xcrun simctl launch --console-pty "$PHONE" "$ID" > "$OUT/log.txt" 2>&1 &
LAUNCH=$!
for _ in $(seq 180); do grep -q 'JOURNEY EXIT' "$OUT/log.txt" && break; sleep 1; done
kill $LAUNCH 2>/dev/null || true
cp -R "$(xcrun simctl get_app_container "$PHONE" "$ID" data)/Documents/shots" "$OUT/shots" || true
xcrun simctl shutdown "$PHONE" || true
cat "$OUT/log.txt"
grep -q 'JOURNEY EXIT 0' "$OUT/log.txt"
