// Runs the schedule engine tests once for every time zone in the vectors file
// (the engine uses the machine's local time, so each zone needs its own process).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const vectors = JSON.parse(readFileSync(new URL('../src/schedule/schedule-vectors.json', import.meta.url), 'utf8'));
const zones = [...new Set(vectors.groups.map(g => g.tz))];
let failed = false;
for (const tz of zones) {
  console.log(`\n=== ${tz} ===`);
  const r = spawnSync(process.execPath, ['--test', 'src/schedule/engine.test.ts', 'src/schedule/plan.test.ts', 'src/schedule/alertPlan.test.ts', 'src/schedule/alertCopy.test.ts', 'src/schedule/blockingPlan.test.ts', 'src/schedule/nowSession.test.ts', 'src/schedule/focusImport.test.ts', 'src/schedule/ticks.test.ts', 'src/schedule/gap.test.ts'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, TZ: tz, SCHEDULE_TEST_TZ: tz },
  });
  if (r.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
