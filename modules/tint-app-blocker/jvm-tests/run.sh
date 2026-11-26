#!/bin/bash
# Runs the Kotlin schedule engine against src/schedule/schedule-vectors.json on a plain JVM.
# Needs: node, java, and kotlinc (https://github.com/JetBrains/kotlin/releases). Usage: run.sh /path/to/kotlinc
set -e
KOTLINC="${1:-kotlinc}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/../../.."
TMP="$(mktemp -d)"
node "$ROOT/scripts/gen-schedule-vectors-kotlin.mjs" "$TMP/Vectors.kt"
"$KOTLINC" "$ROOT/modules/tint-app-blocker/android/src/main/java/expo/modules/tintappblocker/ScheduleEngine.kt" \
  "$TMP/Vectors.kt" "$HERE/ScheduleEngineJvmTest.kt" -include-runtime -d "$TMP/test.jar"
java -cp "$TMP/test.jar" expo.modules.tintappblocker.ScheduleEngineJvmTestKt
