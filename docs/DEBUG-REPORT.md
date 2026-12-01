# Debug report, 1 Dec 2026 (schedule blocking, alerts, hours on the leaderboard)

Plain words. "Fixed" = changed in code and covered by a test where a test is possible. Nothing here has run on a real phone yet.

## Working (checked by tests)
- Work / Break / free-time rules, overlapping blocks (a Break wins), blocks past midnight, days off, skipped days: Kotlin 21 checks, old engine 122 checks, JS in three time zones.
- Saved plan reader (bad blocks dropped, no enabled block = no plan): 12 checks.
- Leave session, emergency unblock (5 min, 2 a day, per block), counted time per block and per day, forgetting it at sign-out: 26 checks.
- Words of all 9 alerts, same line every time for the same alert, phone-side copies match the app's: tested.
- Morning / night nudges, heads-ups 5 min before Work and Break: tested in three time zones.
- Blocked time becomes one focus session per Work block (never doubled, only goes up): 4 checks.
- Schedule saving, account merge, offline: 13 store tests (now stable; one flaky merge case fixed).
- Type check clean, Android bundle builds.

## Found and fixed
1. Alerts could be left behind: several quick edits each re-sent every alert at the same time, so an older, slower send could finish last and put old alerts back. Now one send at a time, latest wins (test added).
2. A screen could wipe the running plan: choosing apps on the Focus screen before the schedule had loaded sent an empty plan to the phone. Now ignored until loaded.
3. Blocked apps could flash for a moment: every time the app re-sent the plan (any edit or sync) the block screen was removed and put back. The block screen is now left alone, the next 0.1 s check decides.
4. Hours without blocking: time counted as focus even when Usage access or "display over other apps" was off. Now counts only when both are on.
5. An emergency unblock carried into the next block (unblock at 10:57 in a 9-11 block also unblocked 11:00-11:02 in the next one). Now ends with its block (test added).
6. Schedule-only users were never asked for notification permission, so alerts and the always-on card could be hidden. Asked when the first block is made.
7. No way to choose the blocked apps or allow the permissions from the schedule. Added to Schedule settings (app chips, Allow buttons, and the Now screen says when permission is missing).
8. Changing the sleep time did not move good-morning / good-night. It does now.
9. Same-millisecond delete vs edit in the merge kept the block. The delete wins.
10. Counted time of one account could land in the next account's log after sign-out. Cleared at sign-out.

## Not fixed: needs your decision or a phone
- Leaderboard honesty: any Work block with apps picked and permissions on counts as focus, even if the person is asleep. You said only blocked time counts, so I kept it. A "Did you do it?" tick, or counting only while the screen is on, would close it.
- "Left your session" reminders and the notification squares only update while the phone is awake (the service's timer sleeps with the phone). They catch up the moment the screen turns on. The countdown itself is drawn by Android and is exact.
- Heads-ups reach 14 days ahead. After 14 days without opening TINT they stop (blocking carries on).
- Some phones force-stop apps swiped from recents. Only the "Keep TINT running" battery step helps. Needs the 3-day phone test.
- Alerts sent by TINT's own notification code open the app (the old tap-to-a-tab still works for the ones the app sends).
- Two packages differ from Expo's list: react-native-get-random-values 2.0.0 (Expo wants ~1.11) and react-native-view-shot 5.1.1 (Expo wants 4.0.3). Earlier builds worked with them. I did not change them; changing them is a risk of its own.
- versionCode is 2 in app.json. Play Console needs a higher number for each upload.
- Kotlin service compiles only in the GitHub build. First build may show small errors.
