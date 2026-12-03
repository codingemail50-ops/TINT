package expo.modules.tintappblocker

private var fails = 0
private var passes = 0
private fun check(name: String, ok: Boolean, detail: String = "") {
  if (ok) passes++ else { fails++; println("FAIL $name $detail") }
}

fun main() {
  val good = """{"apps":["com.instagram.android","com.whatsapp"],"holidays":[{"id":"h","title":"Diwali","startDate":"2026-11-08","endDate":"2026-11-10"}],
    "blocks":[
      {"id":"a","title":"Physics","days":[1,2,3],"startMin":540,"endMin":720,"kind":"work","enabled":true,"skipDates":["2026-11-11"]},
      {"id":"b","title":"Lunch","days":[],"date":"2026-11-26","startMin":720,"endMin":780,"kind":"break","enabled":true},
      {"id":"c","title":"","days":[1],"startMin":0,"endMin":1440,"enabled":false}]}"""
  val p = SchedulePlanStore.parse(good)!!
  check("apps", p.apps == setOf("com.instagram.android", "com.whatsapp"), "${p.apps}")
  check("three blocks kept", p.blocks.size == 3, "${p.blocks.size}")
  check("work block", p.blocks[0].id == "a" && !p.blocks[0].isBreak && p.blocks[0].days == setOf(1, 2, 3) && p.blocks[0].skipDates == setOf("2026-11-11") && p.blocks[0].title == "Physics")
  check("break block", p.blocks[1].isBreak && p.blocks[1].date == "2026-11-26" && p.blocks[1].days.isEmpty())
  check("missing kind is work, disabled kept", !p.blocks[2].isBreak && !p.blocks[2].enabled && p.blocks[2].endMin == 1440)
  check("holiday", p.holidays.size == 1 && p.holidays[0].startDate == "2026-11-08" && p.holidays[0].endDate == "2026-11-10")

  check("nothing enabled is no plan", SchedulePlanStore.parse("""{"apps":["x"],"blocks":[{"id":"a","days":[1],"startMin":1,"endMin":2,"enabled":false}]}""") == null)
  check("empty blocks is no plan", SchedulePlanStore.parse("""{"apps":["x"],"blocks":[]}""") == null)
  check("blank", SchedulePlanStore.parse("") == null && SchedulePlanStore.parse(null) == null && SchedulePlanStore.parse("   ") == null)
  check("garbage", SchedulePlanStore.parse("not json") == null && SchedulePlanStore.parse("[1,2]") == null)
  val bad = SchedulePlanStore.parse("""{"blocks":[{"id":"x","days":[1],"startMin":-5,"endMin":10},{"id":"y","days":[1],"startMin":10,"endMin":0},{"days":[1],"startMin":1,"endMin":2},{"id":"ok","days":[9,2],"date":"junk","startMin":1,"endMin":2}]}""")
  check("bad blocks dropped, bad days and date cleaned", bad != null && bad.blocks.size == 1 && bad.blocks[0].days == setOf(2) && bad.blocks[0].date == null, "$bad")
  check("no apps is fine (notification only)", bad != null && bad.apps.isEmpty())

  val col = SchedulePlanStore.parse("""{"blocks":[{"id":"o","days":[1],"startMin":1,"endMin":2,"color":"#FF6A00"},{"id":"n","days":[1],"startMin":1,"endMin":2,"color":"red"}]}""")
  check("block colour read (orange), bad colour ignored", col != null && col.colors["o"] == 0xFFFF6A00.toInt() && !col.colors.containsKey("n"), "${col?.colors}")

  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
