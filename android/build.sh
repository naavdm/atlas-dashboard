#!/usr/bin/env bash
# Build an isolated, test-signed Android 14+ companion without network dependencies.
set -euo pipefail
out=${1:-atlas-health-test.apk}
out=$(realpath -m "$out")
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:-"$HOME/Android/Sdk"}
tools="$sdk/build-tools/36.0.0"
lib="$sdk/platforms/android-36/android.jar"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/classes"
"$tools/aapt2" link -I "$lib" --manifest AndroidManifest.xml -o "$work/base.apk"
javac --release 17 -classpath "$lib" -d "$work/classes" AtlasHealth.java HealthSync.java HealthSnapshot.java
"$tools/d8" --min-api 34 --lib "$lib" --output "$work" "$work"/classes/dev/atlas/dashboard/health/*.class
zip -qj "$work/base.apk" "$work/classes.dex"
"$tools/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
keytool -genkeypair -keystore "$work/test.jks" -storepass android -keypass android -alias test -keyalg RSA -keysize 2048 -validity 365 -dname "CN=Atlas local test"
"$tools/apksigner" sign --ks "$work/test.jks" --ks-pass pass:android --out "$out" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$out"
