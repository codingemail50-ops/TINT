#!/bin/bash
# Runs the on-phone session store (leave, emergency unblock, focus minutes) on a plain JVM, with a stand-in for android.content.
# Usage: run-session.sh /path/to/kotlinc /path/to/org.json.jar
set -e
KOTLINC="${1:-kotlinc}"; JSONJAR="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../android/src/main/java/expo/modules/tintappblocker"
TMP="$(mktemp -d)"
"$KOTLINC" -cp "$JSONJAR" "$HERE/stubs/AndroidStubs.kt" "$SRC/ScheduleEngine.kt" "$SRC/ScheduleMode.kt" "$SRC/SchedulePlan.kt" "$SRC/SchedulePlanPrefs.kt" \
  "$SRC/ScheduleSessionStore.kt" "$HERE/ScheduleSessionJvmTest.kt" -include-runtime -d "$TMP/s.jar"
java -cp "$TMP/s.jar:$JSONJAR" expo.modules.tintappblocker.ScheduleSessionJvmTestKt
