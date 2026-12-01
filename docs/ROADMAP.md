# TINT roadmap and open problems

Written 14 Nov 2026 from the owner's own explanation, so it does not have to be explained again.
Nothing on this list is started unless it says so. Where a cause is guessed, it is marked GUESS.

## Where things stand

- Package `com.tint.focus`. Closed test live on Google Play (release `1.0.0 first closed test`, versionCode 1).
  14-day / 12-tester requirement is done; the "Apply for production" button is enabled. Not applied yet.
- Applying for production does NOT make the app public. Nothing is public until a production release is rolled out.
- Version 2 is prepared locally (versionCode 2 in app.json) but NOT pushed or built yet:
  Lock In credit for a left Lock In, paused time sent to the leaderboard, 1-minute duration slider,
  "Repeat daily" in Edit Task. Commits `3da9f62`, `6256db9`, `f385365` on `claude/tint-etg2vi`.
- Computer (web) version is on the local branch `tint-web` (desktop layout, installable app). Preview:
  https://claude.ai/artifact/Qr7JDJPoDVxAxnrnEaoTxx . Not hosted yet.
- The frozen build the testers have is commit `e3104f3` (branch `claude/tint-blocking-fix`, GitHub build #29).

## Decisions already made

- Priority order: (1) fundamental fixes, (2) schedule redesign and widgets, (3) monetization. Brand/marketing runs in
  parallel (owner does it).
- Monetization (LATER, not now): free download, freemium, in-app purchases only (Google Play Billing), no ads.
  Owner decides which features are paid. Trader status: this IS a commercial app, so do NOT declare "non-trader".
  Trader declaration deadline on Play: 1 Feb 2027. Not declared yet (Play Console > Developer account > Account details).
- Testing: use GitHub APK builds on the owner's phones (no Google review) for as long as needed, then ONE bundle to the
  closed test, then production. Expo Go cannot run TINT (native blocker, Google sign-in).
  Every Play update is reviewed by Google, but declarations are not redone unless something real changes.
- Web: Chrome only, normal focus sessions only (no Lock In on the computer), users pick blocked sites in the web app,
  a Chrome extension enforces them (not built).

## A. Fundamental fixes (FIRST)

1. **Lock In stops blocking after hours without opening the app.** A friend's phone: after roughly a day of not opening
   TINT, Instagram simply opens. Exact time unknown. Fix it in the code, then look for any other logic holes in blocking.
   GUESS: the blocking service is killed or not re-armed by Android battery saving / vendor task killers.
   Needs overnight tests on real phones. Check the service restart, boot receiver, re-arm timers.
2. **Split screen.** With Instagram dragged into split screen, closing TINT leaves Instagram usable; blocking misses it
   (the swipe-away and go-home cases were already fixed). Owner asks whether Accessibility is needed and whether applying
   for it is a problem (owner has a video of why). Advice so far: try without Accessibility first (look at all
   resumed apps in usage events, cover the screen), because an Accessibility declaration is a bigger Play review risk
   (NOT VERIFIED).
3. **Leaderboard does not sync.** Same time showed 61 h on the owner's phone and 58 h on someone else's, with good
   network. Check the database AND all leaderboard code for logic errors.
   GUESS (seen in the code): your own row is computed on the phone (local log plus Lock In credit) while everyone else
   sees the server copy, which is only updated on certain events (session end, pause, Lock In credit growth), so
   the two can differ. Needs the stats computed in one place (server).
4. **Total focus / Hall of Fame does not add up.** The 7 Day Lock In is probably not added to the total correctly. Find
   the reason.
5. **Sign-in loop.** A person signed in (Google or email) and was sent back to the avatar screen again, with good network.
   It happened before too. Fixed only after the owner deleted that person's account in Supabase and they signed up again.
   GUESS: an account that exists in sign-in but has no (or a broken) profile row, so the app thinks it is new. Check both
   Google and email paths.
6. **Dummy timer during a 7 Day Lock In.** Students want to study during a Lock In. Allow a plain stopwatch/timer that
   blocks nothing (everything is already blocked). Should not add fake blocking or break the Lock In.
7. **Shorter sign-up.** Too many screens before the app (avatar+exam, account, walkthrough, future goal, focus goal).
   Reduce friction. Keep the explanation screen before Android permissions (move it to first use, do not remove it).
8. **"Focus session over" alert.** When the timer ends, a notification/alarm so they can start another or stop.

## B. Schedule system (SECOND, biggest change)

The Today task screen is replaced by a schedule / calendar view. Goal: automate focus sessions.
- Example: wake at 8, set 9:00-11:00 study time every day. At that time the chosen apps are blocked automatically.
  Notification at 8:55 ("5 minutes to your study time"). Notification 5 minutes before the end ("good job, almost over").
  Automates the whole day: focus sprints and distraction/reel breaks.
- Current tasks are weak: there is a priority/no-priority only, priority cannot be arranged, and a task cannot be given a
  time of day.
- Calendar: colour-coded, easy drag and drop. This is SECONDARY / future, do not build first.
- The owner is still working out the UI. Needs from Claude: how possible the functionality is.
- Open: how existing tasks and the "Repeat daily" option move into the new format (nobody may lose their list).

## C. Home-screen widgets (SECOND)

Owner is still deciding which. Ideas to weigh: exam countdown, today's focus + streak, next scheduled session, Lock In
day, quick-start focus, tasks / schedule.

## D. Brand, motivation, mascot (owner works on the brand; Claude helps with the wiring)

- Create a mascot (or similar) with good animations and motivation.
- Today motivation is random quotes at random times. Wire motivation into the product on purpose: reacts to what the
  person does (streak at risk, finished session, coming back after missing days, exam countdown milestones, their own
  goal text).
- Marketing and traction before launch: owner does this in parallel; do not release without hype.

## E. Monetization (THIRD, later)

Premium features by in-app purchase, owner picks them. Needs Play Billing, Play payments profile and tax details, billing
products, declarations updated, trader status "trader". Play Console needs the account holder to be 18 or older.

## F. Long-term vision (not now)

First exams (school: 10th, 11th, 12th), then college life planning (fitness, family, study). With enough data about
people who put in sustained effort, build a community of high-effort people: a "Gen Z LinkedIn". Note for later: many
users are minors, so public profiles and data sharing need care (consent, India's data rules, Play policies).

## Release plan (suggested)

- R1 (version 2): everything in A, plus the version-2 changes already made. Test on GitHub APKs across several phones,
  then one bundle to the closed test.
- Apply for production when R1 is stable (the application review runs in the background; approval does not publish).
- R2 (version 3): schedule v1 (repeating automatic sessions and reminders, no drag-and-drop calendar), widgets, motivation
  engine v1. Test in the closed test, then production.
- Launch publicly only when blocking is reliable and the brand/marketing is ready. Staged rollout.

## Progress log (updated 26 Nov 2026)

All of this is committed LOCALLY on `claude/tint-etg2vi`. Nothing pushed or built yet (the owner decides the branch).

- Round 1 sign-in and data safety: DONE in code. Profile load answers found / none / error (never "error = new user"); boot no
  longer overwrites a saved profile; signed-in accounts with no profile finish setup instead of a second sign-up; names clamped.
- Round 2 leaderboard and totals: DONE. SQL `supabase/migrations/20261126_server_side_stats.sql` HAS BEEN RUN on TINT REMASTERED
  (Lock In credit and time zone computed on the server). App side: sync retry flag, tz sent, top 100 sorted per tab, totals include credit.
  Verified on live data (owner's 6916.6 = 5510.9 credit + 1405.7 real focus).
  Open product question: Lock In credit is ~80% of the owner's total (a full Lock In = 84 h). Keep, cap, or show separately?
- Round 3: DONE. "Focus session over" notification (scheduled at the end time), plain stopwatch on the active Lock In screen,
  shorter sign-up (opens on the goal screen; tour behind the back arrow, `SHOW_INTRO_SLIDES`; permissions asked at first Start).
- Round 4 blocking: DONE in code, NOT tested on a phone. Watchdog alarm restarts the blocking service while a Lock In runs
  (5 min check; if the phone refuses a background start it posts a "Lock In blocking is off, tap" notice); replay window 2 h;
  onDestroy/onTaskRemoved ask for a quick restart; split-screen fix (an app stays "open" until its own pause event; cleared at screen-off);
  a battery-settings tip on the Lock In screen. Needs overnight and split-screen tests on real phones.
- Still to do: the build + phone tests, production application, trader declaration, then schedule system, widgets, motivation, monetization.

## Final release scope (owner's decision, 26 Nov 2026)

The release after the test build has ONLY these, nothing more. Details: docs/SCHEDULE_AND_WIDGETS_DESIGN.md.
1. Schedule system, fully automatic (no tapping), blended with tasks, timer runs inside a block.
2. Laptop version (Windows + Mac); blocking there = Chrome/Edge extension for websites (a web page cannot block apps).
3. Visible alarms/notifications when a task/block is over, plus 5 minutes before start and end.
4. Widgets: exam countdown (most important), start focus session, timer, hours heat map.
Owner's own work: motivation system, design polish, mascot, calendar UI research, distribution/marketing.
Backend first, then the owner's UI on top.

## Launch plan (owner + Claude, 1 Dec 2026)
Why: 25 beta sign-ups, only 3 to 4 use it every day. The task list did not help; the schedule is the next bet. Not thinking about money yet: get it out, see what people really use.
Order and rough size (focused working days for Claude, not counting waiting for the owner's tests and Play review):
1. Schedule + blocking together (always-on service starts/stops blocking from blocks, breaks unblock, survives restart), block reminders with the owner's timings: 5 to 8 days (needs 2 to 3 rounds of real-phone tests)
2. "Did you do it?" at the end of a block, streak from blocks, stats folded into the month view: 2 to 3 days
3. Declutter: Progress folds into the month, Focus page becomes a "Start now" button, fewer tabs: 2 to 3 days
4. Emotion and motivation layer v1 (owner decides the feel; Claude wires it): 3 to 5 days
5. Light usage counting (which screens and features get used) + a feature-request / feedback link: 2 days (privacy policy needs a line, text is locked: owner)
6. Landing page + beta sign-up (email list the owner contacts by hand): 2 to 3 days
7. Website / laptop version (lower priority): schedule layout for wide screens, hosting: 3 to 5 days
8. Real screenshots (real app, one demo account, clean frames, short captions): 1 to 2 days, after items 1 to 3 look final
9. Play closed-testing release + store page: 2 to 3 days (+ Google's review time)
Total: about 4 weeks to a launch-ready beta, if the owner can test within a day each round.
iPhone: no iPhone web app (decision 1 Dec: a website cannot block apps on iPhone). Native App Store app later, once the Android brand is good and there is funding (needs an Apple account and Apple's approval for blocking).

