#!/bin/bash
# Runs the phone-side alert lines (AlertLines.kt) on a plain JVM. Usage: run-lines.sh /path/to/kotlinc
set -e
KOTLINC="${1:-kotlinc}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../android/src/main/java/expo/modules/tintappblocker"
TMP="$(mktemp -d)"
"$KOTLINC" "$SRC/AlertLines.kt" "$SRC/ScheduleMode.kt" "$SRC/ScheduleEngine.kt" "$SRC/BlockMessages.kt" "$HERE/AlertLinesJvmTest.kt" -include-runtime -d "$TMP/l.jar"
java -cp "$TMP/l.jar" expo.modules.tintappblocker.AlertLinesJvmTestKt
