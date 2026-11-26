# Release scope and backend design: automatic schedule, tasks, web, alarms, widgets

Written 26 Nov 2026 from the owner's brief. NOTHING HERE IS BUILT YET. Where something is a guess or unchecked on a real
phone it says so (GUESS / NOT VERIFIED).

## Scope of the final release (owner's decision)

This is the last feature set before public release. Nothing beyond it.
1. Schedule system, fully AUTOMATIC (no tapping to start or stop), blended with tasks. A timer can still be run inside a block.
2. Laptop version (Windows and Mac) that works, including blocking where that is possible.
3. Alarms/notifications that are actually visible (small ones, when a task or block is over, and 5 min before start/end).
4. Widgets: exam countdown (most important), start a focus session, timer, progress heat map of hours.
Owner does by themselves: motivation system, design/UI polish, mascot, calendar UI research, marketing, store listing.
Order of work: backend first (this file), UI later (owner researches it).

## 1. How a schedule can start blocking with no taps (the core problem)

Newer Android versions (12+) stop an app from starting a foreground service from the background, so an alarm that
"starts blocking at 9:00" can be refused (see the watchdog notes). Designing around the restriction, not through it:

**Always-on schedule mode.** The blocking service that already runs for a 7 Day Lock In stays running while the person has
any enabled block. It is already alive at 9:00, so it does not need to be started: every poll it asks the schedule engine
"is a block active right now?" and covers that block's apps exactly as a Lock In does. The watchdog (alarm + restart) from
round 4 keeps it alive, and now watches "a Lock In OR a schedule is saved".
- Cost: one quiet notification all day ("Next: Study 9:00") and a slower poll outside blocks (1 s instead of 100 ms).
- Honest limit: on phones that kill background services (some Xiaomi/Oppo/Vivo/Samsung settings) this can still fail; the
  Battery = Unrestricted tip, the watchdog and the "blocking is off, tap" notice reduce but do not remove that. NOT VERIFIED on phones.
- Play: the foreground-service declaration text must mention scheduled study blocks the user sets up. This is a real change
  to what the service does, so update the declaration (and re-check the video if Play asks) before the production release.

## 2. Native schedule engine (Kotlin, in modules/tint-app-blocker)

- Stored natively (SharedPreferences, like the Lock In config) so it works with the app closed and after a reboot.
- Block = { id, title, days (Mon..Sun mask), startMinute, endMinute (can cross midnight), apps[], enabled } plus one-off
  blocks (a date) and "skip this date" exceptions. Recurrence is deliberately simple (weekly + one-off) so the same rules
  can be written twice (Kotlin and TypeScript) and checked against one shared set of test cases.
- Pure class `ScheduleEngine` (no Android imports, tested on the JVM): activeBlock(now), nextBoundary(now), nextBlock(now).
- `ChallengeGuard.effectiveBlocked` gets the active block's apps added (a Lock In and a manual session still win/add as today).
- Timer: while a block is active the service notification counts down to the block's end. A manual focus session started
  inside a block just runs; it counts as the block's time (no double counting).
- Times use the phone's local clock and zone (DST safe because blocks are minutes-of-day, not fixed timestamps).

## 3. Alarms and notifications

- Native, from the engine, not from JS: 5 min before start, "starting", 5 min before end, "block over". Posted on one
  explicit high-importance channel "Study alerts" (sound + vibration), also while the app is open.
- Timing: while the service is awake (screen on) these are exact. While the screen is off they use an ordinary inexact
  alarm (can slip a few minutes in deep sleep). Exact alarms need SCHEDULE_EXACT_ALARM, a user-granted permission with
  Play rules; OPEN DECISION, default is not to ask for it.
- Task/session end: the existing "Focus session over" notification moves to the same channel.
- Notification bug reported by owner ("not visible"): checked the code. Expo's fallback channel is already high importance,
  so the channel is not the obvious cause. The old build only notified when the app was NOT on screen, and the new build
  hides the scheduled one while the app is open. Still need the owner's exact scenario (see questions).

## 4. Tasks blended with the schedule

- A task can be (a) unscheduled ("to fit in"), (b) assigned to a block, or (c) given its own time of day.
- A task running inside a block: its timer is the block's timer; finishing the task does not end the block.
- Migration: every existing task and "Repeat daily" becomes an unscheduled task, nothing lost.
- Tasks stay on the phone/cloud as today; the schedule gets its own storage.

## 5. Does automatic time count toward focus time, streak and the leaderboard?

Needs the owner's decision (default proposed): yes, a block counts when blocking was on for its whole length and the
person did not leave it early; capped (one block max 4 h, a day max 12 h, same ceiling as the Lock In credit) so a 24-hour
block cannot top the leaderboard. Native keeps a ledger of finished blocks; JS adds them to the focus log when the app
opens (idempotent id `sched-<blockId>-<yyyymmdd>`), the same pull pattern the Lock In stats use.

## 6. Cloud sync

The schedule is stored in Supabase (new table or a jsonb column on user_data; SQL written for the owner to run) so the
phone, the laptop web app and the Chrome extension all read the same blocks. The phone keeps its local copy for offline use.

## 7. Widgets (Android, native, in the same module)

All read a small snapshot the app writes to SharedPreferences (the exam countdown already does this).
- Exam countdown (priority 1): days left to each saved exam; refreshed at midnight and when the app opens.
- Timer: native Chronometer counting down to the running session/block end. Ticks by itself, no app needed.
- Start focus session: a tap starts a default-length session natively (apps + timer + notification) through the same native
  session path the schedule uses, with no app screen. A widget tap is a user action, so Android allows the service start.
  The session goes in the native ledger and joins the focus log when the app next opens.
- Heat map: a bitmap drawn natively from daily focus minutes (last ~16 weeks), written by the app after each session.
  Keep the bitmap small (RemoteViews size limit).
- Widgets cannot update more often than the system allows by themselves; push updates from the app/service when data changes.
- NOT VERIFIED on a phone; launcher behaviour differs between makers.

## 8. Laptop (web) version, and blocking on it

- Works on Windows and Mac in Chrome, Edge and Safari and installs as an app. Already built (branch `tint-web`): desktop
  layout, installable. Still to do: host it, set the sign-in redirect for that address, add the schedule once built.
- A web page CANNOT block other apps or other sites. What is possible:
  - Chrome extension (Chrome, Edge, Brave: one extension): blocks chosen websites while a block/session is active. Reads
    the cloud schedule so it can start and stop by itself with no tab open. This is the plan for release.
  - Safari: needs a separate Safari extension and an Apple developer account (US$99/year). Not in this release unless
    the owner wants it.
  - Blocking desktop APPS (games, Discord...) needs a real desktop program (Electron or native) with OS permissions. A
    separate large project. Not in this release.
- No Lock In on the laptop (decided earlier).

## 9. Build order (backend first)

1. Schedule data model + engine (Kotlin and TypeScript) + shared test cases.
2. Native service integration: always-on schedule mode, blocking, notification countdown, watchdog extension, persistence.
3. Alerts: "Study alerts" channel, -5/start/-5/end notifications; fix the reported visibility bug.
4. JS bridge, focus-log ledger reconciliation, task blending and migration.
5. Cloud sync SQL + code.
6. Widgets: exam countdown, timer, start session, heat map.
7. Web: host it, schedule on desktop, Chrome extension.
8. The owner's UI for the schedule/calendar goes on top of 1-5.
