#!/usr/bin/env bash
# Screenshot dei widget Tempo reale 4x1 (LiveCompact) e Rete mobile (NetLayout) senza telefono: layout vero di Android (Robolectric, grafica nativa).
# Requisiti: Java 17, Maven, aapt2 e android.jar 23 (Ubuntu/Debian: apt-get install aapt android-sdk-platform-23).
# Uscita: widget-shots/shots/*.png e le dimensioni scelte per ogni misura.
set -euo pipefail
H="$(cd "$(dirname "$0")" && pwd)"; A="$H/../android/app/src/main"; B="$H/build"
rm -rf "$B" && mkdir -p "$B/res/layout" "$B/res/drawable" "$B/flat" "$B/gen" "$B/src/test/java/it/skyguardian/app" "$B/src/test/resources/com/android/tools"
cp "$A"/res/layout/w_*.xml "$A"/res/layout/widget_root.xml "$B/res/layout/"
sed -i '/autoSize/d' "$B/res/layout/w_text_big.xml"   # attributi oltre l'API 23 (non usati nel 4x1)
cp "$A"/res/drawable/widget_*.xml "$A"/res/drawable/ic_widget_*.xml "$B/res/drawable/"
echo '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="it.skyguardian.app"><application/></manifest>' > "$B/AndroidManifest.xml"
aapt2 compile --dir "$B/res" -o "$B/flat/"
aapt2 link -I /usr/lib/android-sdk/platforms/android-23/android.jar --manifest "$B/AndroidManifest.xml" --java "$B/gen" -o "$B/res.apk" "$B"/flat/*.flat
cp "$B/gen/it/skyguardian/app/R.java" "$H/ShotTest.java" "$B/src/test/java/it/skyguardian/app/"
for f in WidgetKit LiveCompact NetLayout SunCalc; do cp "$A/java/it/skyguardian/app/$f.java" "$B/src/test/java/it/skyguardian/app/"; done
cp -r "$H/stubs/." "$B/src/test/java/"
printf 'android_resource_apk=%s\nandroid_merged_manifest=%s\nandroid_custom_package=it.skyguardian.app\n' "$B/res.apk" "$B/AndroidManifest.xml" > "$B/src/test/resources/com/android/tools/test_config.properties"
cp "$H/pom.xml" "$B/"
rm -rf "$H/shots"
(cd "$B" && mvn -q -B test -Dshots="$H/shots") | grep -E "x[0-9]+:" || true
ls "$H/shots"
