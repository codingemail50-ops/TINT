# JVM tests for the native schedule engine

`ScheduleEngine.kt` (used by the blocking service with the app closed) and `src/schedule/engine.ts` (used by the app and the
web version) are the same rules written twice. Both are checked against `src/schedule/schedule-vectors.json`.

- TypeScript: `node scripts/test-schedule.mjs`
- Kotlin: `modules/tint-app-blocker/jvm-tests/run.sh /path/to/kotlinc`

Change a rule in one place and these fail until the other matches.

Other checks in this folder (each needs kotlinc; some need the org.json jar):
- `run-mode.sh`: Work / Break / free-time rules and the left-session reminder timing
- `run-plan.sh`: the saved schedule plan reader
- `run-session.sh`: leave, emergency unblock, counted time per block, restart detection
- `run-lines.sh`: the alert lines the phone posts itself (kept in step with src/schedule/alertCopy.ts)
- `typecheck-android.sh`: type-checks all the Android Kotlin against the real Android API (needs the android-all jar, see the script)
