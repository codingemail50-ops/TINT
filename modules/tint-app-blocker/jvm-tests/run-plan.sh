#!/bin/bash
# Runs the schedule-plan reader (SchedulePlan.kt) on a plain JVM.
# Usage: run-plan.sh /path/to/kotlinc /path/to/org.json.jar
set -e
KOTLINC="${1:-kotlinc}"; JSONJAR="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../android/src/main/java/expo/modules/tintappblocker"
TMP="$(mktemp -d)"
"$KOTLINC" -cp "$JSONJAR" "$SRC/ScheduleEngine.kt" "$SRC/SchedulePlan.kt" "$HERE/SchedulePlanJvmTest.kt" -include-runtime -d "$TMP/plan.jar"
java -cp "$TMP/plan.jar:$JSONJAR" expo.modules.tintappblocker.SchedulePlanJvmTestKt
