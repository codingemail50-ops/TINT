# JVM tests for the native schedule engine

`ScheduleEngine.kt` (used by the blocking service with the app closed) and `src/schedule/engine.ts` (used by the app and the
web version) are the same rules written twice. Both are checked against `src/schedule/schedule-vectors.json`.

- TypeScript: `node scripts/test-schedule.mjs`
- Kotlin: `modules/tint-app-blocker/jvm-tests/run.sh /path/to/kotlinc`

Change a rule in one place and these fail until the other matches.
