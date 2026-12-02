// How TINT talks. One friendly, slightly cheeky voice ("Come on, we've got this"), kept in ONE place so the words can be
// changed without touching the screens: focused, but not stiff. Lines with several versions are picked by a seed (so the
// same moment always gets the same line) with pickLine from src/schedule/alertCopy.ts.
//
// Edit freely. The screens read these, nothing else depends on the exact words.

export const VOICE = {
  // ── a Break is on ──
  breakLines: [
    'Break time. Stretch, sip some water, stare at something far away :)',
    'You earned this. Snack responsibly.',
    'Your brain is doing background updates. Let it.',
    'Go touch some grass. A little. Then come back :D',
    'Eyes off the screen for a minute. Look at something far away.',
    'Walk, stretch, hydrate. Future you says thanks.',
  ],
  getBackToWork: 'Get back to work',
  skipBreak: {
    title: 'Giving up your break?',
    body: 'Damn, you’re dedicated. Your break will be right here if you change your mind ;)',
    yes: 'Yes, back to work',
    no: 'Nah, keep the break',
  },

  // ── a Work block is on ──
  workLines: [
    'Your chosen apps are asleep. You’re awake. Nice :)',
    'Phone’s on lockdown. Go do the thing.',
    'Just you and the work. We’ve got the distractions.',
    'Locked in. The scrolling can wait.',
    'You and the task. Everything else is on mute.',
  ],

  // ── leaving a session (three steps: Leave, are you sure, hold) ──
  leave: {
    button: 'Leave session',
    title: 'Leave early?',
    body: 'Your session will miss you. Don’t give up, there’s a reason you started :(',
    hold: 'Hold to leave',
    held: 'See you soon :)',
    keepGoing: 'Tap anywhere to keep focusing',
  },
  outLines: [
    'Your timer is waiting. Come back! :(',
    'Psst. Your session is still here.',
    'The timer’s paused. So is your progress.',
    'Still there? Your session saved your spot.',
  ],
  resume: 'Resume session',

  // ── after a Work block ──
};
