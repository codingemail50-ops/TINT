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
  check("pools", AlertLines.LEFT_2MIN.size == 4 && AlertLines.LEFT_10MIN.size == 4 && AlertLines.STOPPED.size == 4)
  val (t, b) = AlertLines.leftSession("k|1", 1, "42 min left")
  check("left title", t == "Out of session · 42 min left", t)
  check("left body from the 2 minute pool", AlertLines.LEFT_2MIN.contains(b), b)
  check("left 10 from the 10 minute pool", AlertLines.LEFT_10MIN.contains(AlertLines.leftSession("k|2", 2, "x").second))
  check("same seed, same line", AlertLines.leftSession("k|1", 1, "x").second == AlertLines.leftSession("k|1", 1, "y").second)
  val (st, sb) = AlertLines.stopped("20261201")
  check("stopped", st == "TINT stopped" && AlertLines.STOPPED.contains(sb))
  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
