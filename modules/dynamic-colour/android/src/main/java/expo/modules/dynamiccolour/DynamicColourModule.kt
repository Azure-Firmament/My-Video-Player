package expo.modules.dynamiccolour

import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DynamicColourModule : Module() {
  private fun preferences() = appContext.reactContext?.getSharedPreferences("dynamic-colour", Context.MODE_PRIVATE)

  override fun definition() = ModuleDefinition {
    Name("DynamicColour")

    Function("read") {
      val context = appContext.reactContext
      var supported = false
      var accent = ""
      var accentSoft = ""
      var secondary = ""
      if (context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        supported = true
        accent = String.format("#%06X", 0xFFFFFF and context.getColor(android.R.color.system_accent1_400))
        accentSoft = String.format("#%06X", 0xFFFFFF and context.getColor(android.R.color.system_accent1_800))
        secondary = String.format("#%06X", 0xFFFFFF and context.getColor(android.R.color.system_accent2_500))
      }
      mapOf(
        "supported" to supported,
        "enabled" to (preferences()?.getBoolean("enabled", false) ?: false),
        "accent" to accent,
        "accentSoft" to accentSoft,
        "secondary" to secondary
      )
    }

    Function("setEnabled") { enabled: Boolean ->
      preferences()?.edit()?.putBoolean("enabled", enabled)?.commit()
      Unit
    }

    Function("restart") {
      val context = appContext.reactContext
      val component = context?.packageManager?.getLaunchIntentForPackage(context.packageName)?.component
      if (context != null && component != null) {
        context.startActivity(Intent.makeRestartActivityTask(component))
        Runtime.getRuntime().exit(0)
      }
    }
  }
}
