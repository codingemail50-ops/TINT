#!/bin/bash
# Runs the Work/Break/Free rules (ScheduleMode.kt) on a plain JVM. Usage: run-mode.sh /path/to/kotlinc
set -e
KOTLINC="${1:-kotlinc}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../android/src/main/java/expo/modules/tintappblocker"
TMP="$(mktemp -d)"
"$KOTLINC" "$SRC/ScheduleEngine.kt" "$SRC/ScheduleMode.kt" "$HERE/ScheduleModeJvmTest.kt" -include-runtime -d "$TMP/mode.jar"
java -cp "$TMP/mode.jar" expo.modules.tintappblocker.ScheduleModeJvmTestKt
