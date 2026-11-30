package expo.modules.smslistener

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The opt-in switch for SMS suggestions. It lives in SharedPreferences, not
 * the app database, because SmsReceiver runs without the JS runtime.
 */
class SmsListenerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SmsListener")

    Function("isEnabled") { SmsPrefs.isEnabled(context) }

    Function("setEnabled") { enabled: Boolean -> SmsPrefs.setEnabled(context, enabled) }
  }

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is not available" }
}

internal object SmsPrefs {
  private const val FILE = "meropaisa_sms_suggestions"
  private const val KEY_ENABLED = "enabled"

  fun isEnabled(context: Context): Boolean =
    context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

  fun setEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, enabled).apply()
  }
}
