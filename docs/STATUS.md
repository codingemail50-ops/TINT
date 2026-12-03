# TINT: what you need to know (short version)

Updated 2 Dec 2026 (night). Plain words. Ask for details only when you want them.

## Done
- Sign-in loop fixed. Profile can no longer be wiped.
- Leaderboard numbers fixed (the SQL is already run). Totals now agree.
- Shorter sign-up. Stopwatch inside the 7 Day Lock In.
- Lock In on the leaderboard (your decision, 28 Nov): no more free Lock In hours. Anyone in a running 7 Day Lock In shows only in the Hall of Fame, in a "7 Day Lock In" group: flame, name in a black rounded box, orange LOCKED IN where the hours go. Hidden from Today / This Week. Tested; needs the SQL above + a new build.
- Blocking fixes: restart watchdog, split screen, battery tip.
- Alerts: timer over, 7 Day Lock In over, daily progress, schedule heads-ups (10 min before Work, 5 min before a Break).
- Schedule brain built and tested: repeating blocks, days off, move/skip/copy, beginner/intermediate/advanced plans.
- Laptop version updated with all the app fixes.
- 4-second promo video made.

## Where things are
- GitHub build #31 finished OK (29 Nov, branch claude/tint-blocking-fix, commit f0ab183): APK + bundle on the run page under Artifacts. It has everything: Rounds 1 to 4, alerts, Lock In badge, schedule on the Today tab. (Build #30 had Rounds 1 to 4 only.)
- Newer work (schedule redesign Rounds 1 to 3 below) is only on my side until you say push.

## Schedule redesign (29 Nov): Rounds 1, 2, 3 built, not pushed
- Round 1 gestures: hold 1 s on empty time = small square, drag diagonally to size it, lift = edit mode. Tap, short press and scroll never create.
- Edit mode: dim background, block in the middle above the keyboard, time top left, colour dots top right, swipe the block to change colour, Repeat daily switch, Delete (left) / Done (orange, right), "Block deleted · Undo".
- Hold a block 1 s and lift = edit mode. Hold and move = it follows the finger (new time in orange), drops without edit mode. Short tap = nothing.
- Two fingers: one smooth zoom Day ↔ Week ↔ Month (no steps). A clear pinch finishes the step. Month fits above the tab bar.
- Round 2 sleep: asked once ("When do you sleep?", 11 PM–7 AM to start). Shown every night as a locked block. Hold it to change it. Shorter sleep asks "Reduce your sleep to X h?"; under 6 h asks again ("unhealthy, keep it?"). A block drawn or moved into sleep asks the same; "Keep sleep" shortens the block (or cancels the move).
- Round 3 colours: the ⋯ button (top right of the Day view) opens Schedule settings: sleep, and what each colour is for (orange = Fitness ...). Edit mode shows it; a block with no name takes it.
- Tested in a real browser: 67 checks pass (real mouse + two-finger touch). Unit tests pass. Android bundle builds. NOT tested on a real phone yet (needs a build).
- Changes round 2 (30 Nov, not pushed): blank edit card fixed (card rebuilt so colour changes can't blank it; NOT confirmed on a phone), keyboard opens by itself, hold is 0.75 s, edit card and sleep picker grow out of the block, Work / Break switch (a break shows dashed).
- Day view: 112 px per hour, smallest block 15 min, short blocks show title and time on one line (never cut). Week: no hour labels, swipe the date strip to change week. Month: exam days marked (JEE start/end, UCEED 17 Jan, your own exam). First-time guide (5 steps, animated, moves on by itself, replay under ⋯).
- Browser tests: 87 (schedule) + 16 (guide) pass. NOT tested on a real phone.
- Schedule now belongs to the ACCOUNT (1 Dec, not pushed): it used to be saved only on the phone under one shared name, never cleared at log out, never saved to your account (so it showed under the next login and was missing on a second device). Now: each account has its own copy on the phone, removed at log out once saved online; saved online in a new table (user_schedules); a new phone or laptop gets it on sign-in; two devices merge (nothing lost, deleted blocks stay deleted). Works offline, sends when back online. Tested: 14 + 10 unit tests, Postgres security checks (other accounts can't read/change it), real browser with two devices and two accounts (21 checks).
- NEEDS YOU: run supabase/migrations/20261201_user_schedules.sql once in the Supabase SQL Editor (safe to run before or after the app update; until then the schedule stays on the phone and syncs later). The privacy policy text is locked: it may need a line saying the schedule is stored online (your call).
- First account to open the app after this update takes the old on-phone schedule (once); other accounts on that phone start empty.
- Changes round 3 (1 Dec, not pushed): month view now shows the tasks inside each day (tags, break dashed, "+N more", exam tags kept) so nothing looks like it vanished when you zoom out; swipe left/right changes month (and week) and the arrows are gone; edit mode, sleep picker and settings are now drawn over the whole app (no pop-up window), so the zoom out of the held block starts on the first frame (about half a second); settings card sits above the keyboard and scrolls; a new "Online backup" row in settings says whether the schedule is saved to the account; blocks are really 15 minutes (hold without dragging = 15 min; each step you drag adds 15); holding near the bottom edge no longer scrolls the day by itself.
- Tests: browser 87 + 16 + 21 + 22, unit tests all pass, Android bundle builds. NOT tested on a real phone: the keyboard behaviour in settings and the transition on Android.
- Blocking from the schedule BUILT (1 Dec, not pushed, not yet built or tested on a phone):
  - Work block = the apps you picked (same list as a focus session and the 7 Day Lock In) are blocked. Break block = nothing blocked (a Break wins if it overlaps a Work block). Between blocks = nothing blocked.
  - Works with TINT closed and after a phone restart (saved on the phone, same service and watchdog as the Lock In, no new permissions). A focus session or a 7 Day Lock In still blocks its apps on top, and ending them no longer switches the schedule off.
  - One quiet notification all day: "Work · 42 min left" (black card), "Break · 12 min left" (white card), "Free time" (white). You can still design it later.
  - Heads-ups: 5 min before a Work block and 5 min before a Break (your words, see below). The old "5 min left" and "is over" alerts are gone.
  - Checked: the Work/Break rules and the saved-plan reader pass on a plain Java machine (19 + 12 checks, old engine checks 122 still pass), JS tests pass, Android bundle builds. NOT checked: the Kotlin service compiles (the GitHub build does that) and nothing on a real phone.
  - Needs your OK on a phone: apps picked in the Focus screen are the ones blocked in Work blocks (no separate list yet); the usage-access and overlay permissions must be on, as for a focus session.
- Now screen and Leave / Unblock (1 Dec, built, not pushed, not seen on a phone):
  - While a Work or Break block is on, a bar sits above the tab bar (black for Work, white for Break) with the block's name and the time left. Tap it: full-screen timer named after the block, progress line, no pause or play.
  - Work block: "Emergency unblock" (5 minutes, 2 a day, then blocking comes back by itself) and "Leave session" (unlimited, with an "are you sure"). Out of the session: "Resume session". Break: just the timer and what is next.
  - Two minutes after leaving, one notification: "You left your session. You're losing focus time. Tap to go back." One more after 10 minutes, then quiet. Opening TINT while out of a session goes straight to the Now screen.
  - Only time the apps are really blocked counts. The blocking service adds it up per day on the phone (not counted: emergency minutes, time after leaving, Work blocks with no apps picked). NOT yet connected to the leaderboard or the streak: next step, needs your OK on how it shows.
  - Keeping it running (you asked for this): the repeating-rule schedule cannot expire; the service restarts after a reboot, an app update and by a 5-minute watchdog; Settings has a "Blocking" row ("Running. Checked 2 min ago") and a "Keep TINT running" button that opens the phone's battery list; every time TINT opens it re-sends the plan, which also restarts the service if the phone stopped it. The heads-up alerts now reach 14 days ahead (was 3). If the phone force-stops TINT (some brands do this when you swipe it away), only that one battery step helps. NOT proven: needs the phone left alone for 3 days.
  - Notification (your design, 1 Dec): just the task name on the left, the time left on the right, and a row of small squares under it that go out as time runs down (12 collapsed, 16 opened). No buttons. Black = Work, white = Break, light = free time (no squares), orange = you left the session or have an emergency unblock running. The flame and "TINT" strip on top is Android's own; the whole notification is coloured so it matches the card. The time shows as 1:42:36 (no leading zero). Colours are in one place (CardLook in BlockingForegroundService.kt) if you want to change them. Not seen on a phone yet.
  - Tests: 21 + 12 + 18 + 122 Kotlin checks on a plain Java machine, 11 new JS checks, type check, Android bundle build all pass. Not checked: the Kotlin service compiling (the GitHub build does it) and any of this on a real phone.
- Alerts in your words (1 Dec, built, not pushed, not seen on a phone): all 9 kinds you wrote are in, every line as you wrote it. Plain Android notifications like your Spotify picture: a bold title with the facts, your line under it, no timer, no colours. Titles: "Deep work starts at 9:00 AM", "Break at 12:00 PM", "Out of session · 42 min left", "Focus session over", "7 Day Lock In complete", "Good morning · 3 blocks today", "Nothing planned for tomorrow", "Today's progress", "TINT stopped". A line is picked per alert and stays the same for that alert (it does not change when the schedule is saved again). The progress lines fill in the real numbers.
  - My choices, tell me to change: good morning comes at your wake-up time only on days that have a Work block (7 AM if no sleep plan); the night one comes 45 minutes before bedtime only when tomorrow has no Work block; the progress check-in stays at 8 PM; "Work starts in 5" is 5 minutes (was 10).
  - The 2-minute and 10-minute "left session" alerts and "TINT stopped" are sent by the phone's own blocking service, so they carry copies of your lines (kept in step by a test).
  - Tapping these alerts opens TINT (the tap-to-a-tab part is the same as before for the ones the app sends).
- Hours on the leaderboard (1 Dec, built, not pushed): the time a Work block really blocked your apps is added to your focus log, one session per block, so it counts on Today, the flame, Insights and the leaderboard (the log is what gets sent there). Only time with the apps really blocked counts (not emergency minutes, not after leaving, not without the two permissions).
- "Did you do it?" tick, banner reminders, "blocking was off" message (1 Dec, built, not pushed): after a Work block ends a white bar asks "Did you do it? Physics · 1h 42m blocked" with Yes / No; only Yes counts the time as focus time. The left-session reminder is a home-screen banner and the watchdog also sends it, so a phone put down still gets it. If your phone stopped TINT and a Work block fell in the gap, TINT tells you once when you open it. All Android Kotlin now type-checks against the real Android API.
- Fix list from your build #33 test, done in 5 rounds (2 Dec, built in code, NOT pushed, NOT built, NOT seen on a phone):
  - Round 1, schedule bugs: it always opens on today (when opened, coming back to the Today tab or the app, at midnight); the date strip follows your finger and the new week slides in; the number is always drawn over the orange circle (rebuilt layer); the orange time line is now in front of blocks; edit-card outline follows the rounded corners and the Work/Break outline is drawn over its buttons; colour swipe scrubs one colour per 48 px and no longer needs a straight line; the sleep picker opens at the hold (0.7 s) without lifting; hold time is 0.7 s everywhere on the schedule; "Show tutorial again" no longer stops after step one (step 1 had a blank screen when you pressed Next).
  - Round 2, first-time flow: the closed schedule is a taller ORANGE bar ("TODAY'S SCHEDULE" in orange, a grey "Swipe up ⌃", orange handle and top edge); the tutorial now has 6 steps and step 1 is "swipe the orange bar up" (shown over the home screen, with a swiping finger); "show tutorial again" closes the schedule and starts from step 1; NOTHING runs from the schedule until the tutorial is finished or skipped (no blocking, no timer bar, no alerts); sign-up/login form lifted above the phone's navigation buttons.
  - Round 3, sessions: leaving a Work session is now 3 steps like the timer (Leave session, "Leave early?", HOLD 3 seconds); when you are out of the session the big timer STOPS where you left it (also the notification card), an "Away 04:12" counter runs, and the screen and reminders urge you to resume; Break screen has an orange "Get back to work" -> "Giving up your break? Damn, you're dedicated." -> the rest of the break becomes a Work session called "Back to work" (blocked, counted, tickable); all new wording lives in src/constants/voice.ts so you can change the tone in one place.
  - Round 4, notifications: the focus timer ("Timer" + countdown + squares), the 7 Day Lock In, the schedule and ALL pop-up alerts are now the same card (flat colour block, bold heading, line under it; black / white for breaks / orange / dark grey). Pop-up alerts are scheduled and shown by TINT itself (alarm clock service) so they can have this look; they survive a restart. The timer card has no pause / end buttons any more (pause stays in the app). Tapping an alert opens the app (not a specific tab).
  - Round 5, light mode: Profile -> Appearance -> Switch. The choice is saved and TINT restarts for a second. Greys turn over (black <-> white, dark grey <-> light grey), orange / green / red stay. Edit mode, the Now screen and the "Did you do it?" bar keep their own colours on purpose. Needs checking screen by screen on a phone: any grey written in an unusual way may stay dark.
- Crash after Google login (2 Dec, my mistake): "Rendered more hooks than during the previous render" in the schedule panel. One line of code sat after an early exit, so React lost count when the panel first got its size. Moved above the exit. Fixed on my side, NOT built yet. New check: scripts/check-hooks.sh scans every screen for this mistake (clean now).
- Leaderboard delay after a long session (2 Dec): two real bugs fixed (a stale user id silently skipped the send; no send right after a session). Fixed on my side, NOT built yet.
- Work blocks count while they run (owner's call, 2 Dec): no more "Did you do it?". Time in a Work block goes to Today, the flame and the leaderboard every 2 minutes while you are in the session. Counts even with no apps picked or no permissions (the Now screen says nothing is blocked). Not counted: after Leave session, during a 5 minute unblock, or while a focus timer is running (so nothing is counted twice). Why you never saw the tick: time only counted when apps were picked AND both permissions were on.
- Full check (2 Dec): no lost minutes when two saves happen at once (one queue for the focus log); leaderboard sends go one at a time with the newest numbers. A paused timer no longer stops a Work block from counting.
- Crash checks before every build: scripts/check-hooks.sh (the mistake behind the login crash) and scripts/e2e/monkey.js (opens the app in a browser and taps at random; it catches the login crash on the old code). NOT the same as a phone: phone-only parts (blocking, notifications) are not covered.
- Tutorial text moved (2 Dec, friends' test): each step's words are now in a small bubble right next to its animation (with Next and Skip inside), not in a card at the bottom under the thumb. It goes away as soon as you do the step. Checked in a browser, NOT built yet.
- Light mode, Focus tab (2 Dec, from your photo): the 7 Day Lock In button's heading was invisible (dark on dark) and the running timer's shape was near-white on near-white. Fixed: in light mode they are dark grey with light text. The setup dial stays the same dark grey as in dark mode, with light text. Dark mode unchanged. Checked in a browser, NOT on a phone, NOT built yet.
- Declutter round 1 (2 Dec, built in code, NOT pushed, NOT built, NOT seen on a phone): Home = no line under the header, bigger title and avatar, lighter exam cards, "Focused with TINT" total block instead of Focused / Distracted. Schedule = Mon..Sun names, "Today" tag, title below the status bar, sleep switch "Block apps while I sleep" (on by default, never counts as focus), Undo when sleep is turned off, colours on their own page. Rank = Friends / Everyone, one Today / This week / All-time bar, exam chip (2+ exams, starts on your exam, falls back to everyone under 10 people), one "Add a friend" block (open with no friends, below the list with friends). Plan for the rest: docs/FEATURES.md.
- Declutter round 2 (2 Dec, in code, NOT pushed, NOT built, NOT seen on a phone): four tabs now = Today, Settings, Accessories, Rank; Profile opens from the avatar.
  - Settings: orange Blocked apps (own screen), black Allow blocking (Usage access, Display over other apps, Keep TINT running), grey Show the tutorial, white Backup and sync, Appearance, Privacy policy. The schedule's ⋯ card now only has Sleep (with the "Block apps while I sleep" switch) and Colours.
  - Accessories: Stopwatch and Timer squares, the 7 Day Lock In block, then the old Progress screen (summary, bars, days you focused, all your exam countdowns). The Timer is the old timer (dial, Start); its apps and permissions moved to Settings.
  - Stopwatch: simple Android style (Start / Stop / Reset / Lap), keeps counting in the background. It counts no focus time.
  - Profile: big avatar and name, goal, exam, light/dark, log out, privacy, delete. No streak numbers, no tasks, no friends.
  - Streak is not shown anywhere any more; the flame uses "days in a row with 30+ minutes of focus".
  - Removed completely: the Distracted tracking, the category donut, the task list in the recap, the old self-reported permission toggles, 4 unused files.
  - Not done: real Android home-screen widgets (the cards are inside Accessories for now), naming a stopwatch result, a Notifications row in Settings, the old hidden task code (it still feeds the leaderboard's streak column), the daily motivation card is still there.
- Pop-up alert look (2 Dec, from your photos): Android folded several alerts into one grey "TINT" bundle and could not round or colour their frame (only the timer / schedule cards can, because they belong to the running service). Fix: each alert is its own notification (never bundled) and draws the whole card itself, edge to edge, with the same small header (flame, TINT, time) and indented text as the timer / schedule cards. NOT seen on a phone yet; if the phone clips the opened version, tell me what you see.
- Feedback round after the 2 Dec build (in code, NOT pushed, NOT built): little faces (:) :D ;) :O :P :| :( ) are now in the alert lines, the phone-side alert lines and the in-app lines (break, work, leave, away), one per message at the very end, on about 2 of 3 lines; none on permissions, delete account, privacy or errors. The home total block is the same size as the exam card (a bit smaller number). Accessories heading is "Widgets". Lock In start times are three equal boxes. Stopwatch uses TINT colours, pixel numbers and the app's rounded rectangle buttons. The "Today" tag on the schedule is one word. Pages that scroll no longer show through the clock.
- Home total (2 Dec, later): one centred rounded box, "FOCUSED WITH TINT" with the hours beside it, nothing else. It is refreshed every 20 seconds while Today is on view (Work block time is added to the log), so it keeps going up as you focus. The stopwatch has no laps.
- Faces calmed down (2 Dec, later; in code, NOT pushed, NOT built): only about 1 line in 3 has a face now, and every alert pool has a few extra lines in the same voice (slight variations) so it does not get boring. The same voice is used for the Lock In day messages (a few faces), the line under "Session Complete!" (4 versions), the break / work / away lines, and the "no user found" line. Every pop-up alert now draws its own rounded rectangle in its colour (4 shapes), so it is rounded even if the phone's own notification frame is square.
- Last round before the build (2 Dec, in code, NOT pushed, NOT built, NOT seen on a phone):
  - Block screen messages: while a Work block you named is on, the block screen says that task's name and when it ends. While you sleep it says a funny "nini time, go back to sleep" line. Other blocks keep the normal lines. (src: BlockMessages.kt, 21 checks pass.)
  - Sleep row in schedule settings: the label sits on top and the times under it on one line, so nothing is cut (checked at 412 and 340 px wide).
  - Exam countdowns fix: the home screen only showed ONE card (my own limit, wrong). It now shows every exam you picked, nearest first, then the ones with no date. The block screen now shows one card per picked exam (before, one exam's sessions could fill all four cards and push another exam out). Test: src/data/examDates.test.ts runs every combination of the 8 exams.
- Debug report (1 Dec): docs/DEBUG-REPORT.md. 10 problems found and fixed, 8 left for your decision or a phone test.
- Decision (1 Dec): no iPhone / web app for blocking (iPhone does not let a website block apps). Android first; App Store app later once there is a brand and funding. The laptop version and the Chrome/Edge extension stay as lower priority.
- Next (owner's list): go page by page: finish one page, declutter, next page.
- Not done yet: streak counting from blocks ("Did you do it?"), desktop layout design.

## Fix memo: waiting for your go (3 Dec, NOTHING started, no build)
Say "start" (or name the numbers) and I begin. More items will be added as you send them.
1. Home layout (owner's hand-drawn sketch, 3 Dec; a rough guide, not exact numbers). Top to bottom:
   - Title bar ("There is no tomorrow" + avatar), unchanged.
   - Flame: same size, pushed DOWN a bit, so there is clear space under the title bar.
   - More space under the flame.
   - "Focused with TINT" box: same height and look as now, but as long as the exam cards (full width, same left and right edges).
   - Exam countdown cards: same size as now, start lower down. The first exam card is fully visible.
   - Schedule sheet (collapsed bar at the bottom): pushed a little lower, so a second exam card shows partly in the gap between the first exam card and the sheet.
   - More exams: the person scrolls the home screen to see them. (Scrolling already works, last card clears the sheet.)
2. Notification colour = the block's colour (asked 3 Dec; NOT approved yet, say "fix colours"): the running-block card and the "block starting soon" alerts use the colour picked for that block in the schedule, text black or white for contrast. Today they are fixed (Work black, Break white). Needs a new build; card look can only be confirmed on a phone.
3. Accessories screen (photo 3 Dec): the heading "Widgets" should read "Widgets loading" instead. (Waiting for the owner to confirm the exact words and whether it should animate, see the question in chat.)
4. Tab order (owner, 3 Dec): left to right = Today (schedule), Accessories, Rank, Settings. Today it is Today, Settings, Accessories, Rank (TAB_CONFIG in src/navigation/AppNavigator.tsx). When doing it: swipe left/right between tabs must follow the new order, and the tutorial / first-visit tips / any "go to Settings" shortcuts must still land on the right tab.
5. "Widgets loading" (asked TWICE, 2 Dec and 3 Dec; I only renamed Progress to Widgets): heading text on Accessories.
6. First-visit tips for the other tabs (Accessories, Rank, Settings): asked 2 Dec ("a tutorial for each of them"), only the schedule has one. Not built.
7. Name a stopwatch result after Stop (asked 2 Dec): not built.
8. NOTIFICATION PERMISSION NEVER ASKED (owner 3 Dec; this was why the Break card did not show; FIX BEFORE THE PLAY UPLOAD, same code in the Play build). Android 13+ hides ALL TINT notifications (the running Work/Break card too) until the person says yes. Today only a focus-session timer or a Lock In asks (ensureAlertPermission, src/utils/alerts.ts); sign-up asks nothing since "Shorten sign-up" (26 Nov, eb9de62), so a schedule user is never asked. Owner's spec (3 Dec): do exactly what the 7 Day Lock In does (ChallengeSetupScreen 'permissions' step: three rows, the consent pop-up usePermissionConsentGate, re-check when the person comes back from Android Settings, cannot go on until all are on):
   a) New user: in sign-up, right after the daily focus goal (the same page the Play Store version had; its permission rows are still in FocusGoalScreen), "Lock This In" stays off until all 3 are on: Display over other apps, Usage access, Notifications (Android 13+ only; older phones skip it).
   b) Signed in on a new device, or any of the 3 switched off later: a full-screen gate comes first, before Today, the moment the app opens ("allow these to go on"), and goes away by itself when all are on. The app checks every time it opens and when it comes back from Android Settings.
   c) Nothing to grant on web / Expo Go: no gate there.
   d) Refused notifications twice = the button opens Android's settings page for TINT.
   e) Also add a "Notifications" row (On / Off) in Settings (askForNotifications in src/utils/notificationAccess.ts). Share one component between a), b) and the Lock In step so they cannot drift.
   Workaround on the current APK: Android Settings > Apps > TINT > Notifications > allow. Play Console: add "Allow all 3 permissions on the first screen" to App access.
9. Check with owner: colour meanings are a small separate page inside Schedule settings (owner said pop-up). Sign-up walkthrough still draws a task-style screen (owner said keep as is). Hidden old task code still in the app (feeds the flame / leaderboard streak).
10. Open question for you: highest versionCode already uploaded to Play (app.json says 2)? (Unused permissions: already blocked in app.json, microphone, storage, advertising ID are NOT in the app.)

## Needs you
1. Install build #31 on a phone and test it (uninstall the Play version first). Run the Lock In SQL in Supabase first.
2. Try the new schedule (needs push + build: say the branch) and send changes.
3. Say if you want a new build with the alerts.
4. Play Console: declare "trader" (deadline 1 Feb 2027), real screenshots, back up the keystore, update the foreground-service text for scheduled blocks.
5. Run the new SQL once in Supabase: supabase/migrations/20261128_lockin_badge.sql (needed for the Lock In badge; safe before the app update).
6. Laptop version: pick where to host it.

## Next for me
- See docs/TODO.md (1 Dec): the launch to-do list, phase by phase. Next for me: blocking started and stopped by the schedule, block reminders, "Did you do it?" + streak, then the declutter once you send the list.
- Always-on service that starts/stops blocking by itself (after build #30 is tested).
- Widgets: exam countdown first.
- Save the schedule online, then the Chrome/Edge extension for blocking websites.

## Web page (laptop) to-do
Done: desktop layout, installable, all app fixes merged in.
1. Pick where to host it (free: Netlify or Vercel). You choose, I set it up.
2. Add the web address to Supabase sign-in settings (you click, I tell you where).
3. Google sign-in on the web (needs one Google Cloud setting from you).
4. Save the schedule and chosen sites online (short SQL for you to run).
5. DONE (on the web branch): TINT Blocker extension for Chrome/Edge. Blocks sites and look-alikes, timer, schedule, incognito option. Install steps in extension/README.md. Not on the Chrome Web Store yet.
6. Incognito: a how-to inside the extension (you switch on "Allow in Incognito" once).
7. Schedule screens on the web (after your designs).
8. Today screen laptop layout (after the schedule design).
9. Test on Windows and Mac.
Not now: Safari, Firefox, blocking desktop apps.

## Web + blocker: how they connect (decided 27 Nov)
- The blocker is a separate browser extension. A website cannot block other sites by itself, and cannot install or embed an extension.
- Two-step for the person: (1) install the extension once, from a button on the website (the browser shows its own "Add TINT Blocker" permission box);
  (2) after that the website controls it: start a focus session or schedule on the site and the extension blocks by itself, no extra clicks.
- To get a link to try: host the web page (needs the owner's hosting pick), put the zip on it for now; later publish the extension as UNLISTED on the Chrome Web Store (US$5 once) for a clean install link.
- I build next: the connection between the website and the extension (needs the final web address).

## Blocker in all browsers (27 Nov)
- Built for Chrome, Brave, Opera (one package) and Firefox (second package). Edge dropped from the plan.
- Where to publish: Chrome Web Store US$5 once (covers Chrome + Brave); Opera Add-ons free; Firefox (addons.mozilla.org) free.
- Tested: real Chromium (37 checks) and Mozilla's add-on checker (0 errors). NOT tested in a real Firefox, Brave or Opera.
- Owner's part: open the store accounts (Chrome US$5, Firefox free, Opera free). Hosting pick still needed for the website link.

## Blocker page for users (27 Nov)
- Built (web branch): one HTML page = one-time setup (add extension, optional private windows) + blocking controls. File: dist/website/blocker.html (built by scripts/build-extension.mjs).
- It finds the extension by itself and shows "Setup complete" when done. Without the extension it works as a preview.
- To go live: host the page, then rebuild with --site=<your address> and the store links. Needs the owner's hosting pick.
- To try it now: load the extension (Developer mode), click the flame, "Open the full page".


## Chrome file to try now (27 Nov)
- One zip: TINT-Blocker-for-Chrome.zip = START-HERE.html (5 steps) + the TINT-Blocker folder. Built on the web branch (build: node scripts/build-extension.mjs --zip --user).
- After you load it in Chrome, its setup page opens by itself. Step "allow private windows" has an "Open the setting for me" button.
- Tested in real Chromium (28 checks). NOT tested in real Firefox, Brave, Opera or on a Mac.
- Chrome on Windows/Mac only allows hand-installs through Developer mode; a one-click install needs the Chrome Web Store (US$5 once).

## Landing page idea (owner, 27 Nov), not built yet
- A simple landing page: "Install" then pick Desktop or Mobile. Desktop = guided steps, not automatic.
- A website cannot install an extension by itself (browsers forbid it). It can open the store page, wait, notice the install, then lead to the next step.
- Free shortcut: "Install as app" button (browser's own install) puts an icon on the Windows desktop/Start menu or Mac Dock.
- Mobile = Google Play link (website blocking is laptop-only; the phone app blocks apps).

## Whole website with the blocker inside (27 Nov)
- The web app now has a "Block sites" item in its side menu (computer version only). It sets up and controls the TINT Blocker extension: download + 4 steps, sites, timers, schedule, days off, private windows.
- One command builds the whole site: node scripts/build-website.mjs --site=https://YOUR-ADDRESS  (output: dist-web/, drop it on Netlify). Without --site it only connects on localhost.
- Needs the final web address so the site and the extension can talk. Until then the screen works as a preview and the downloaded extension opens its own full page.
- Tested in real Chromium: app + downloaded extension (29 checks). NOT tested: signing in on a hosted copy, Mac, Firefox/Brave/Opera.
- File given to owner: tint-website-full.zip (unzip, drag the folder onto app.netlify.com/drop).
- Fix (27 Nov): the site folder showed a black page when index.html was double-clicked (file paths started from the root of a web address). Paths are now relative; opens from a folder and from a web address. Verified in Chromium only, NOT in Firefox. From a folder, Block sites is preview-only and Google sign-in needs a web address.
