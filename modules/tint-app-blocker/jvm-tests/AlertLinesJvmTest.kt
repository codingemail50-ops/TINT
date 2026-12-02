package expo.modules.tintappblocker

private var fails = 0
private var passes = 0
private fun check(name: String, ok: Boolean, detail: String = "") {
  if (ok) passes++ else { fails++; println("FAIL $name $detail") }
}

fun main() {
  // Same numbers as hashSeed() in src/schedule/alertCopy.ts (computed there), so the phone and the app pick the same line.
  val vectors = mapOf("a" to 177604L, "abc|1" to 169733704L, "work@1790000000000|2" to 3947792373L, "20261201" to 4087317537L, "Z" to 177663L)
  for ((seed, want) in vectors) check("hash $seed", AlertLines.hashSeed(seed) == want, "${AlertLines.hashSeed(seed)} want $want")
  check("pools", AlertLines.LEFT_2MIN.size == 6 && AlertLines.LEFT_10MIN.size == 6 && AlertLines.STOPPED.size == 6)
  val (t, b) = AlertLines.leftSession("k|1", 1, "42 min left")
  check("left title", t == "Out of session · 42 min left", t)
  check("left body from the 2 minute pool", AlertLines.LEFT_2MIN.contains(b), b)
  check("left 10 from the 10 minute pool", AlertLines.LEFT_10MIN.contains(AlertLines.leftSession("k|2", 2, "x").second))
  check("same seed, same line", AlertLines.leftSession("k|1", 1, "x").second == AlertLines.leftSession("k|1", 1, "y").second)
  val (st, sb) = AlertLines.stopped("20261201")
  check("stopped", st == "TINT stopped" && AlertLines.STOPPED.contains(sb))
  check("looks by name", AlertLook.of("orange") == AlertLook.ORANGE && AlertLook.of("WHITE") == AlertLook.WHITE && AlertLook.of("grey") == AlertLook.GREY && AlertLook.of("black") == AlertLook.BLACK)
  check("an unknown or missing look is black", AlertLook.of("pink") == AlertLook.BLACK && AlertLook.of(null) == AlertLook.BLACK && AlertLook.of("") == AlertLook.BLACK)
  check("white is for breaks: black text on white; orange has black text", AlertLook.WHITE.fg == 0xFF000000.toInt() && AlertLook.ORANGE.fg == 0xFF000000.toInt() && AlertLook.BLACK.fg == 0xFFFFFFFF.toInt())
  // Block screen words (BlockMessages.kt)
  val sl = BlockMessages.sleep("k|1", "7:00 AM")
  check("sleep line from the pool, with when it ends", BlockMessages.SLEEP_LINES.contains(sl.first) && sl.second == "Blocked while you sleep, until 7:00 AM.", "$sl")
  check("sleep: no end time", BlockMessages.sleep("k", "").second == "Blocked while you sleep.")
  val wk = BlockMessages.work("k|2", "Chemistry", "11:00 AM")
  check("work line names the block", wk != null && wk.first.contains("Chemistry") && !wk.first.contains("{") && wk.second == "This app is paused during Chemistry, until 11:00 AM.", "$wk")
  check("no useful name: no special line", BlockMessages.work("k", "", "x") == null && BlockMessages.work("k", "Work", "x") == null && BlockMessages.work("k", "work ", "x") == null && BlockMessages.work("k", "Back to work", "x") == null)
  check("a long name is shortened", BlockMessages.work("k", "A".repeat(60), "x")!!.first.length < 70)
  check("same seed, same line; different seeds spread over the pool", BlockMessages.sleep("a", "x") == BlockMessages.sleep("a", "x") && (0 until 100).map { BlockMessages.sleep("s$it", "x").first }.toSet().size == BlockMessages.SLEEP_LINES.size)
  val faces = Regex("(:\\)|:D|;\\)|:O|:P|:\\||:\\()$")
  check("about one line in three has a face", (BlockMessages.SLEEP_LINES + BlockMessages.WORK_LINES).count { faces.containsMatchIn(it) } in 3..7)

  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
