# TINT: what you need to know (short version)

Updated 27 Nov 2026. Plain words. Ask for details only when you want them.

## Done
- Sign-in loop fixed. Profile can no longer be wiped.
- Leaderboard numbers fixed (the SQL is already run). Totals now agree.
- Shorter sign-up. Stopwatch inside the 7 Day Lock In.
- Blocking fixes: restart watchdog, split screen, battery tip.
- Alerts: timer over, 7 Day Lock In over, daily progress, schedule reminders (10 min before start, 5 min before end).
- Schedule brain built and tested: repeating blocks, days off, move/skip/copy, beginner/intermediate/advanced plans.
- Laptop version updated with all the app fixes.
- 4-second promo video made.

## Where things are
- GitHub build #30 finished OK (APK + bundle ready to download). It has Rounds 1 to 4.
- Newer work (alerts, schedule brain, laptop merge) is only on my side until you say push.

## Needs you
1. Install build #30 on a phone and test it (uninstall the Play version first).
2. Send your schedule designs.
3. Say if you want a new build with the alerts.
4. Play Console: declare "trader" (deadline 1 Feb 2027), real screenshots, back up the keystore, update the foreground-service text for scheduled blocks.
5. Decide: how Lock In credit should count (it is about 80% of your total).
6. Laptop version: pick where to host it.

## Next for me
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

