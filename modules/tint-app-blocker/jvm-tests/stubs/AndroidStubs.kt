// Just enough of android.content for the JVM tests of the on-phone stores (never shipped).
package android.content

interface SharedPreferences {
  fun getString(key: String, def: String?): String?
  fun getLong(key: String, def: Long): Long
  fun getInt(key: String, def: Int): Int
  fun getBoolean(key: String, def: Boolean): Boolean
  val all: Map<String, Any?>
  fun edit(): Editor
  interface Editor {
    fun putString(key: String, v: String?): Editor
    fun putLong(key: String, v: Long): Editor
    fun putInt(key: String, v: Int): Editor
    fun remove(key: String): Editor
    fun apply()
  }
}

class MemoryPrefs : SharedPreferences {
  private val m = HashMap<String, Any?>()
  override fun getString(key: String, def: String?) = (m[key] as? String) ?: def
  override fun getLong(key: String, def: Long) = (m[key] as? Long) ?: def
  override fun getInt(key: String, def: Int) = (m[key] as? Int) ?: def
  override fun getBoolean(key: String, def: Boolean) = (m[key] as? Boolean) ?: def
  override val all: Map<String, Any?> get() = HashMap(m)
  override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
    val pending = ArrayList<() -> Unit>()
    override fun putString(key: String, v: String?) = also { pending.add { m[key] = v } }
    override fun putLong(key: String, v: Long) = also { pending.add { m[key] = v } }
    override fun putInt(key: String, v: Int) = also { pending.add { m[key] = v } }
    override fun remove(key: String) = also { pending.add { m.remove(key) } }
    override fun apply() { pending.forEach { it() } }
  }
}

open class Context {
  private val files = HashMap<String, MemoryPrefs>()
  open fun getSharedPreferences(name: String, mode: Int): SharedPreferences = files.getOrPut(name) { MemoryPrefs() }
  companion object { const val MODE_PRIVATE = 0 }
}
