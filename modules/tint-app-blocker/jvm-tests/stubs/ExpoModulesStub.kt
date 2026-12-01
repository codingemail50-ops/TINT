// Stand-in for expo-modules-core's Kotlin DSL, only to type-check TintAppBlockerModule.kt.
package expo.modules.kotlin.modules

import android.content.Context

class AppContext { val reactContext: Context? = null }

class ModuleDefinition {
  fun Name(n: String) {}
  fun Events(vararg e: String) {}
  fun OnCreate(body: () -> Unit) {}
  fun Function(name: String, body: () -> Any?) {}
  fun <A> Function(name: String, body: (A) -> Any?) {}
  fun <A, B> Function(name: String, body: (A, B) -> Any?) {}
  fun <A, B, C> Function(name: String, body: (A, B, C) -> Any?) {}
  fun <A, B, C, D> Function(name: String, body: (A, B, C, D) -> Any?) {}
  fun <A, B, C, D, E> Function(name: String, body: (A, B, C, D, E) -> Any?) {}
  fun <A, B, C, D, E, F> Function(name: String, body: (A, B, C, D, E, F) -> Any?) {}
}

abstract class Module {
  val appContext: AppContext = AppContext()
  fun sendEvent(name: String, body: Map<String, Any?>) {}
  abstract fun definition(): ModuleDefinition
}

fun ModuleDefinition(body: ModuleDefinition.() -> Unit): ModuleDefinition = ModuleDefinition().apply(body)
