# TINT: every feature, what it does, and what to do with it (2 Dec 2026)

Plain words. Written from the code as it is today. KEEP = stays as is. MERGE = same job as something else, so it lives in one place only. CUT = no longer useful. Nothing here has been changed yet.

## A. Same job in more than one place (the main finding)

| The job | Where it is today | Keep it in |
|---|---|---|
| Block for a set time | Focus timer (45 min) AND a Work block on the schedule | Schedule. "Start now" button replaces the timer |
| Pick which apps get blocked | Focus tab list AND Schedule settings list (same saved list) | Schedule settings |
| Ask for the two blocking permissions | Sign-up goal screen, Focus tab, Schedule settings, Lock In permissions page | One shared "Allow blocking" card used everywhere, reached from Schedule settings |
| Count focus hours | Timer sessions AND Work blocks (both write the focus log) | Work blocks (timer gone) |
| Friends / "Squad" | Profile screen AND Rank screen (same panel in two places) | Rank only (Me just links to it) |
| The word "Squad" | Friends on Rank AND the group inside a 7 Day Lock In | Call friends "Friends". "Squad" stays for the Lock In group |
| Day stats | Progress tab AND Profile (streak, best, tasks) | Me (one screen) |
| Daily nudge pop-up | Motivation card AND "yesterday" recap card | Recap only |
| Leaderboard views | Today / Week / Hall of Fame x Squad / Global x 3 exam filters (about 9) | Today and This Week x Friends / Everyone (4, default Today) |
| Show a flame / streak | Home flame, FlameBadge, Bonfire stage, heatmap | Keep, but they must all read the same streak (see C1) |

## B. Screen by screen

### 1. Today (home)  KEEP
- Title "There is no tomorrow", avatar button that opens Profile. KEEP.
- Flame that grows with today's focus (Bonfire, FlameBadge). KEEP.
- Focused / Distracted numbers. Distracted only came from the timer (time the app was in the background during a session). With the timer gone it is always 0. CUT Distracted, show "Focused today" and the daily goal bar instead.
- Exam countdown cards (days, hours, seconds per exam, "Not announced" until the date is out). KEEP.
- Schedule sheet (below). KEEP, it is the core.
- Hidden task list, "Past tasks", "Day Complete!" confetti, add/edit task, repeat daily, high priority. Hidden since the schedule replaced it. CUT (after the streak no longer needs it, see C1).
- Daily motivation card on opening. CUT (keep the recap).
- Yesterday recap card (white, made for sharing). KEEP, drop the tasks list inside it, "focus accuracy" stays.
- Avatar prompt after leaving Lock In (once). KEEP.

### 2. Schedule (inside Today)  KEEP
- Blocks: hold and drag to add, name, colour, Work or Break, repeat daily, move, copy, skip one day, delete with undo. KEEP.
- Views: Day, Week, Month by pinching. Date strip. Exam days marked on the month. Past days show real focus. KEEP.
- Sleep block (bedtime, wake, "under 6 hours is unhealthy" warnings). KEEP.
- Days off (holidays). KEEP.
- Colour meanings (a nameless block takes its colour's name). KEEP.
- Online backup / sync across phone and laptop. KEEP.
- First-time tutorial (6 steps, text bubble next to the animation) and "Show the tutorial again". KEEP.
- Work block blocks the picked apps; Break blocks nothing. KEEP.
- Now bar and Now screen (time left, Leave session in 3 steps, Emergency unblock 5 min x 2 a day, "Get back to work" on a break). KEEP.
- Focus time counts while a Work block runs. KEEP (done 2 Dec).
- ADD: "Start now" (15 / 30 / 45 / 60 min) = a block starting now. This is what the timer was for.
- Alerts: 5 min before Work, before a Break, good morning, plan tomorrow, you stepped away (2 and 10 min), TINT stopped. KEEP.

### 3. Focus tab (timer)  MERGE into Schedule, then CUT the tab
- Dial to pick minutes, Start Focus Session. CUT (replaced by Start now).
- Blocked apps list. MERGE (already in Schedule settings).
- Permissions card. MERGE (one shared card).
- Today / This Week / All-Time numbers. MOVE to Me.
- "Try the 7 Day Lock In" button. MOVE to Me.
- Running timer screen, pause, 3-step leave, "Session complete", mini timer bar, timer notification card, timer-over alert, "Timer" shown in the Now area. CUT.
- Restoring a timer that was running when the app was killed. CUT.
- Risk: old timer hours stay in totals. Only new timer sessions stop.

### 4. Progress tab  MERGE into Me
- Summary (time focused, sessions, average per day). KEEP.
- Bars for Day / Week / Overall (focused vs distracted). KEEP, drop the distracted half.
- Streak heatmap. KEEP.
- "Today by Category" donut. CUT (needs tasks).
- Current streak. KEEP but fix (C1).

### 5. Profile  MERGE into Me
- Streak, Best, Tasks Done. Change Tasks Done to Total hours.
- Daily focus goal (the dial), Studying for (exam, stream, custom exam), Edit profile (name, avatar). KEEP.
- Appearance (light / dark). KEEP.
- Log out, Privacy policy, Delete account. KEEP (privacy text is locked).
- Friends panel (find by email, requests, remove). MERGE into Rank.

### 6. Rank tab  SIMPLIFY
- Podium and list with avatar, name, time. KEEP.
- Today / This Week. KEEP. Hall of Fame tab. CUT. All-time moves to Me.
- Squad / Global becomes Friends / Everyone. KEEP.
- Exam filters (All + each exam). CUT.
- People in a Lock In shown as "LOCKED IN" in their own group. MERGE: a flame badge by their name in the normal list, no hours shown.
- Add-friend and requests panel. KEEP here.

### 7. 7 Day Lock In  KEEP (own mode, entry moves to Me)
- Intro, setup (pick apps, solo or squad, start later), squad code, home with days left, stopwatch, urges counter, emergency unblock, Hold to leave, finish report, notifications morning and evening. KEEP.
- It has its own app list and its own permissions page. MERGE the permissions page into the shared card. Keep its own app list (it blocks different things).
- Hours credit on the leaderboard while running. KEEP.

### 8. Sign-up and first launch  KEEP, trim
- Walkthrough (Today, Focus, Squad, Your future self pages). Change: Today page shows the schedule, Focus page goes (no timer), Squad page says Friends.
- Avatar + exam, daily goal dial (with permission ask), create account (email or Google). KEEP.

### 9. Phone engine  KEEP
- Blocking service (watches the foreground app, overlay), restart safeguards (watchdog, boot, "TINT stopped" notice), keep-running help, leave and emergency memory, time counting. KEEP.
- Notification bars: Work, Break, free, out of session, unblocked, 7 Day Lock In, plus 9 pop-up kinds. CUT only the "Timer" and "Timer paused" bars with the timer. Everything else KEEP.

### 10. Outside the phone app  KEEP, parked
- Laptop website, Chrome / Edge blocker extension, promo video, Play Store pages.

## C. Things that are broken or stuck right now

1. Streak, "Best" and "Tasks Done" still count finished tasks. The task list is hidden, so they are frozen. Fix: a day counts when focus is 30 minutes or more (or the daily goal). The leaderboard streak tie-break and the Bonfire stage use this too.
2. Distracted always 0 once the timer is gone (see Today).
3. "Today by Category" is always empty.
4. Recap card lists tasks that do not exist.
5. Walkthrough still shows the old task screen.

## D. The result

Three tabs: Today, Rank, Me. Everything else lives inside them.
- Today: flame, exam countdown, schedule, Start now.
- Rank: Today / This Week, Friends / Everyone, add friends.
- Me: streak and charts, daily goal, exam, light mode, Lock In entry, friends link, log out.

## E. Order of work (each step checked on its own before the next)
1. Streak from focus, and the cuts in C (and the cuts marked CUT above that need nothing else).
2. One shared "Allow blocking" card. Start now on the schedule.
3. Remove the Focus tab and timer (and the Timer notification bars, mini bar, timer alert).
4. Combine Progress and Profile into Me.
5. Simplify Rank.
6. First-visit tips for Rank and Me, update the walkthrough.
