package expo.modules.tintappblocker

// Which apps are on screen, rebuilt from the phone's app-usage events. No
// Android classes in here on purpose: it can be unit-tested on a plain JVM, and
// BlockingForegroundService just feeds it events and asks it.
//
// An activity counts as open from its "resumed" event until its "paused" or
// "stopped" event, and nothing else ends it.
//
// The bug this exists for (split screen): a "real app came to the front" used to
// forget every OTHER app, to cover for pause events Android sometimes never
// logs. But in split screen two apps are resumed at the same time, and the one
// that did not just come to the front is still on screen. So Instagram dragged
// into split screen next to TINT was forgotten the moment TINT resumed, and when
// TINT was then closed Instagram stayed in front without logging a new event:
// blocking never saw it. Now an app stays open until its own pause/stop arrives.
// The stuck-entry safety net the old rule gave is replaced by clear(), which the
// service calls whenever the screen turns off (every open app pauses then, and
// the visible ones log a fresh "resumed" when the screen comes back).
internal class ForegroundTracker {
  // package/activity -> package
  private val resumed = HashMap<String, String>()

  /** The package of the most recent "resumed" event, including launcher/system UI. */
  var lastResumedPackage: String? = null
    private set

  fun onResumed(pkg: String, className: String) {
    resumed[pkg + "/" + className] = pkg
    lastResumedPackage = pkg
  }

  fun onGone(pkg: String, className: String) {
    resumed.remove(pkg + "/" + className)
  }

  /** Forget everything (screen turned off, or the service restarted). */
  fun clear() {
    resumed.clear()
  }

  /** The first open app that is in [blocked], or null. */
  fun firstOpenIn(blocked: Set<String>): String? = resumed.values.firstOrNull { blocked.contains(it) }

  /** Every package currently open (for tests). */
  fun openPackages(): Set<String> = resumed.values.toSet()
}
