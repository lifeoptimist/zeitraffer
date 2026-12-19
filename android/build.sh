#!/usr/bin/env bash
# Baut die Dresden-Live-APK ohne Gradle, nur mit den Android-Kommandozeilenwerkzeugen.
#
# Voraussetzungen (Debian/Ubuntu):
#   apt install android-sdk-platform-23 aapt apksigner zipalign dalvik-exchange zip default-jdk
# Andere Pfade lassen sich über ANDROID_JAR und BUILD_TOOLS setzen.
#
# Der Signaturschlüssel wird beim ersten Lauf in android/keystore/ erzeugt und
# NICHT ins Repository übernommen. Für Updates denselben Schlüssel weiterverwenden,
# sonst muss die App vor der Installation einer neuen Version deinstalliert werden.
set -euo pipefail
cd "$(dirname "$0")"

VERSION_CODE=${VERSION_CODE:-3}
VERSION_NAME=${VERSION_NAME:-2.1}
SDK=${ANDROID_SDK:-/usr/lib/android-sdk}
ANDROID_JAR=${ANDROID_JAR:-$SDK/platforms/android-23/android.jar}
BUILD_TOOLS=${BUILD_TOOLS:-$SDK/build-tools/debian}
AAPT2=${AAPT2:-$BUILD_TOOLS/aapt2}
DX=${DX:-$(command -v dalvik-exchange || echo "$BUILD_TOOLS/dx")}
KEYSTORE=${KEYSTORE:-keystore/dresden-live.jks}
OUT=${OUT:-../dist/dresden-live.apk}

rm -rf build
mkdir -p build/gen build/classes "$(dirname "$OUT")"

echo "› Ressourcen"
"$AAPT2" compile --dir res -o build/res.zip
"$AAPT2" link -o build/app.unsigned.apk \
  -I "$ANDROID_JAR" --manifest AndroidManifest.xml -A assets \
  --java build/gen \
  --min-sdk-version 23 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  build/res.zip

echo "› Java"
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 \
  -bootclasspath "$ANDROID_JAR" -d build/classes \
  $(find src build/gen -name '*.java')

echo "› Dex"
"$DX" --dex --min-sdk-version=23 --output=build/classes.dex build/classes
(cd build && zip -q app.unsigned.apk classes.dex)

echo "› Ausrichten"
zipalign -f -p 4 build/app.unsigned.apk build/app.aligned.apk

if [ ! -f "$KEYSTORE" ]; then
  echo "› Erzeuge Signaturschlüssel ($KEYSTORE)"
  mkdir -p "$(dirname "$KEYSTORE")"
  head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$KEYSTORE.pass"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass:file "$KEYSTORE.pass" \
    -alias dresdenlive -keyalg RSA -keysize 3072 -validity 10000 \
    -dname "CN=Dresden Live (privat)" >/dev/null 2>&1
fi

echo "› Signieren"
apksigner sign --ks "$KEYSTORE" --ks-pass "file:$KEYSTORE.pass" --ks-key-alias dresdenlive \
  --min-sdk-version 23 --out "$OUT" build/app.aligned.apk
apksigner verify --min-sdk-version 23 "$OUT"
rm -f "$OUT.idsig"
echo "✓ $(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT") ($(du -h "$OUT" | cut -f1))"
