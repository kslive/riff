#!/usr/bin/env bash
# Produces a locally signed arm64 development APK without downloading a Gradle distribution.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}"
source scripts/channel.sh
sdk="$ANDROID_HOME"
bt="$sdk/build-tools/${BUILD_TOOLS:-36.0.0}"
jar="$sdk/platforms/android-36/android.jar"
ndk="${ANDROID_NDK_HOME:-$sdk/ndk/27.1.12297006}"
os="$(uname -s | tr '[:upper:]' '[:lower:]')"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$ndk/toolchains/llvm/prebuilt/$os-x86_64/bin/aarch64-linux-android28-clang"
host_flags="$RUSTFLAGS"
export RUSTFLAGS="$RUSTFLAGS -Clink-arg=-Wl,-z,max-page-size=16384 -Clink-arg=-Wl,-z,common-page-size=16384"
build="$PWD/out/android"
# Keep the development signing identity between builds, never stale dex or resources.
rm -rf "$build/assets" "$build/lib" "$build/classes"
rm -f "$build"/classes*.dex "$build"/{preview.apk,aligned.apk,resources.zip}
mkdir -p "$build/assets" "$build/lib/arm64-v8a" "$build/classes"
npm run build
cargo build --locked --lib --release --target aarch64-linux-android
python3 scripts/tinyasr.py --android "$build"
export RUSTFLAGS="$host_flags"
cp target/aarch64-linux-android/release/libcove_core.so "$build/lib/arm64-v8a/"
cp out/native.html "$build/assets/cove.html"
node scripts/notices.mjs aarch64-linux-android
cp out/aarch64-linux-android-NOTICE.txt "$build/assets/NOTICE.txt"
cp vendor/zxing/LICENSE "$build/assets/ZXing-3.5.3-LICENSE.txt"
zxing="$PWD/out/zxing.jar"
if [ ! -f "$zxing" ]; then
  curl -fsSL "https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar" -o "$zxing"
fi
echo "8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82  $zxing" | shasum -a 256 -c -
"$bt/aapt2" compile --dir android/res -o "$build/resources.zip"
sed -E "s/android:versionCode=\"[0-9]+\"/android:versionCode=\"$COVE_BUILD\"/; s/android:versionName=\"[^\"]+\"/android:versionName=\"$COVE_VERSION\"/" android/AndroidManifest.xml >"$build/AndroidManifest.xml"
"$bt/aapt2" link --java "$build/classes" -I "$jar" --manifest "$build/AndroidManifest.xml" -A "$build/assets" -o "$build/preview.apk" "$build/resources.zip"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$bt/core-lambda-stubs.jar:$jar" -classpath "$zxing" -d "$build/classes" android/*.java "$build/classes/app/cove/workspace/R.java"
"$bt/d8" --min-api 28 --lib "$jar" --output "$build" "$build"/classes/app/cove/workspace/*.class "$zxing"
(cd "$build" && zip -q -0 preview.apk classes.dex lib/arm64-v8a/libcove_core.so lib/arm64-v8a/libtinyasr.so)
"$bt/zipalign" -f -P 16 4 "$build/preview.apk" "$build/aligned.apk"
rm -f out/Cove-arm64.apk.json
if [ -n "${COVE_PUBLISHER:-}" ]; then
  "$bt/apksigner" sign --ks "$COVE_PUBLISHER/$COVE_CHANNEL.jks" --ks-pass "file:$COVE_PUBLISHER/apk.pass" --out out/Cove-arm64.apk "$build/aligned.apk"
else
# Never use this preview identity for public releases.
if [ ! -f "$build/preview.jks" ]; then
  (umask 077; keytool -genkeypair -dname "CN=Riff Local Preview" -alias local -keystore "$build/preview.jks" -storepass android -keypass android -keyalg RSA -keysize 3072 -validity 3650 -noprompt)
fi
"$bt/apksigner" sign --ks "$build/preview.jks" --ks-pass pass:android --out out/Cove-arm64.apk "$build/aligned.apk"
fi
"$bt/zipalign" -c -P 16 4 out/Cove-arm64.apk
"$bt/apksigner" verify --verbose out/Cove-arm64.apk
python3 scripts/check-package.py out/Cove-arm64.apk
sign_feed_asset android-arm64
# Installed Mac and phone versions still use the original internal feed filename.
cp out/Cove-arm64.apk out/Riff-arm64.apk
