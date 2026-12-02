// Crash hunt in a real browser: opens the web build of TINT and taps buttons at random, checking after every tap that the
// "Something crashed" screen did not appear and no React error was logged. Catches crashes like the 2 Dec one
// ("Rendered more hooks") before a phone build is spent on them. No network login: it starts as a saved local profile
// (or as a brand-new person with "fresh"). Network errors (no Supabase here) are ignored.
//
// Usage (Playwright must be installed; it is in the cloud sessions):
//   npx expo export --platform web --output-dir /tmp/tint-web
//   node scripts/e2e/monkey.js /tmp/tint-web [dark|light|fresh] [seed] [taps]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const [ROOT, MODE = 'dark', SEED = '1', TAPS = '120'] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || '';
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png', '.json': 'application/json' };
let seed = Number(SEED) || 1;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
// Taps that only lead away from the app or wipe it: skipped so the hunt stays in the app.
const AVOID = /delete account|sign out|log out|privacy|terms|open settings|battery settings|grant|google|continue with/i;

const server = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 412, height: 860 } });
  const problems = [];
  const log = [];
  page.on('close', () => console.log(`PAGE CLOSED after [${log.slice(-5).join(' > ')}]`));
  page.on('crash', () => problems.push(`BROWSER TAB CRASHED after [${log.slice(-5).join(' > ')}]`));
  page.on('popup', p => { log.push('(opened a new window)'); p.close().catch(() => {}); });
  page.on('pageerror', e => problems.push(`page error after [${log.slice(-3).join(' > ')}]: ${e.message.slice(0, 300)}`));
  page.on('console', m => {
    const t = m.text();
    if (m.type() !== 'error' || /ERR_TUNNEL|ERR_PROXY|Failed to load resource|fetch|network|supabase|AuthRetryableFetchError|TypeError: Failed to fetch/i.test(t)) return;
    if (/React error|ErrorBoundary|Rendered (more|fewer) hooks|Maximum update depth|Cannot read prop|is not a function|undefined is not/i.test(t))
      problems.push(`error after [${log.slice(-3).join(' > ')}]: ${t.slice(0, 300)}`);
  });
  await page.addInitScript(([mode]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    if (mode === 'light') localStorage.setItem('tint_theme', 'light');
    if (mode === 'fresh') return;
    const user = { name: 'Test', email: 'test@example.com', examTypes: ['JEE'], avatar: 'a1', createdAt: new Date().toISOString(), dailyFocusGoalMins: 120 };
    localStorage.setItem('tint_user', JSON.stringify(user));
    localStorage.setItem('tint_app_state', JSON.stringify({ user, streak: 3, longestStreak: 5, lastActiveDate: null, history: [], totalTasksCompleted: 4 }));
    localStorage.setItem('tint_focus_log', JSON.stringify([{ date: new Date().toDateString(), mins: 42, timestamp: new Date(Date.now() - 3600e3).toISOString(), sessionId: 's1' }]));
  }, [MODE]);
  await page.goto(`http://localhost:${port}/`);
  await page.waitForTimeout(5000);

  for (let i = 0; i < Number(TAPS); i++) {
    if (await page.locator('text=Something crashed').count()) { problems.push(`CRASH SCREEN after [${log.slice(-4).join(' > ')}]`); break; }
    const r = rand();
    if (r < 0.05) { await page.keyboard.press('Escape').catch(() => {}); log.push('Esc'); }
    else if (r < 0.1) {      // a drag up or down (opens/closes the schedule sheet, scrolls)
      const y1 = 300 + rand() * 450, y2 = y1 + (rand() < 0.5 ? -350 : 350);
      await page.mouse.move(206, y1); await page.mouse.down(); await page.mouse.move(206, y2, { steps: 8 }); await page.mouse.up();
      log.push('drag');
    } else {
      // every tappable thing on screen, read in one go (fast), then one of them is tapped where it is
      const visible = await page.evaluate((avoid) => {
        const re = new RegExp(avoid, 'i');
        const out = [];
        for (const n of document.querySelectorAll('[tabindex="0"], [role="button"], button, input, textarea')) {
          const r = n.getBoundingClientRect();
          if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
          const label = ((n.getAttribute('aria-label') || n.innerText || n.value || '') + '').trim().replace(/\s+/g, ' ').slice(0, 40);
          if (re.test(label)) continue;
          const x = Math.min(innerWidth - 1, Math.max(1, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(1, r.top + r.height / 2));
          out.push({ x, y, label: label || '(no label)', input: n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' });
        }
        return out;
      }, AVOID.source);
      if (!visible.length) { await page.keyboard.press('Escape').catch(() => {}); continue; }
      const pick = visible[Math.floor(rand() * visible.length)];
      log.push(pick.label);
      await page.mouse.click(pick.x, pick.y).catch(() => {});
      if (pick.input) await page.keyboard.type('Maths revision', { delay: 5 }).catch(() => {});
    }
    await page.waitForTimeout(350);
  }
  if (await page.locator('text=Something crashed').count() && !problems.some(p => p.startsWith('CRASH'))) problems.push(`CRASH SCREEN after [${log.slice(-4).join(' > ')}]`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `end-${MODE}-${SEED}.png`) });
  console.log(`${MODE} seed ${SEED}: ${log.length} taps. ${problems.length ? 'PROBLEMS:\n  ' + [...new Set(problems)].join('\n  ') : 'no crash'}`);
  await browser.close(); server.close();
  process.exit(problems.length ? 1 : 0);
})().catch(e => { console.log('SCRIPT FAIL', e); process.exit(2); });
