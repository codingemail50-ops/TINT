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

## Decisions from the owner (1 Dec) and what was done
- Leaderboard honesty: a "Did you do it?" tick. It unlocks when the block ends; only a ticked block's blocked time counts (Today, flame, leaderboard). "No" drops it. Blocks older than 48 hours can no longer be ticked. Sleeping through a block and ticking it later cannot be stopped, same as with a timer. Counting only while the screen is on was NOT done: people work on a laptop with the phone off.
- Phone asleep: the "you left your session" reminder is now a banner on the home screen (a high-importance channel; where banners are off Android shows a normal notification). It is also checked by the 5-minute watchdog alarm that already existed, so a phone put down still gets it (a few minutes late at worst in deep sleep). No new alarm, no new permission.
- Alerts reach 14 days ahead: left as is (the phone can only hold a limited number of scheduled alerts, so they are topped up every time TINT opens).
- Phone force-stops TINT when swiped away: when TINT is opened again and the blocking service had to be started again after a long gap, and a Work block fell in that gap, TINT says once: "Blocking was off. Your phone stopped TINT at 8:30 AM, so your apps were not blocked during Physics. It is back on now." with a button to the battery settings. Nothing can run between the force-stop and the next time TINT is opened; that is how Android works.
- Two packages differ from Expo's list: small risk, left as is. Worth one check on the next build: sign-in / sign-up and the daily recap picture.
- versionCode is 2: a one-line change, done when uploading to Play.
- Kotlin: all the Android Kotlin now type-checks against the real Android API (jvm-tests/typecheck-android.sh). Only the GitHub build can still show problems that come from the real Expo / AndroidX libraries or the layout files' resource compile.

## Still open
- Alerts sent by TINT's own notification code open the app (the old tap-to-a-tab still works for the ones the app sends).
- The notification squares update when the screen is on (the countdown itself is exact).
- Needs a real phone: the bar, the Now screen, the tick bar, the notification card, the 3-day test.
