package expo.modules.smslistener

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Telephony

/**
 * Receives each new incoming SMS (never the inbox). When a message looks like
 * a bank or wallet alert, it posts a notification that opens the app's
 * transaction form at meropaisa://transaction?sms=<text>; the JS parser
 * (src/lib/sms-parse.ts) then fills the form and the user decides to save.
 * Nothing is stored or sent anywhere from here.
 */
class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    if (!SmsPrefs.isEnabled(context)) return
    val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return

    // A long SMS arrives in parts; join them per sender.
    messages
      .groupBy { it.displayOriginatingAddress.orEmpty() }
      .forEach { (sender, parts) ->
        val body = parts.joinToString("") { it.displayMessageBody.orEmpty() }
        if (looksLikeTransaction(body)) notify(context, sender, body)
      }
  }

  private fun notify(context: Context, sender: String, body: String) {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return

    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Bank SMS suggestions", NotificationManager.IMPORTANCE_DEFAULT)
      )
    }

    val uri = Uri.Builder()
      .scheme(SCHEME)
      .authority("transaction")
      .appendQueryParameter("sms", body)
      .build()
    val open = Intent(Intent.ACTION_VIEW, uri)
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val id = (System.currentTimeMillis() and 0x7fffffff).toInt()
    val pending = PendingIntent.getActivity(
      context,
      id,
      open,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(context, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
    }
    val notification = builder
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle("Save this transaction?")
      .setContentText(if (sender.isNotEmpty()) "$sender: $body" else body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setContentIntent(pending)
      .setAutoCancel(true)
      .build()
    manager.notify(id, notification)
  }

  companion object {
    private const val CHANNEL_ID = "sms-suggestions"

    // Must match "scheme" in app.json; it is a permanent release identifier.
    private const val SCHEME = "meropaisa"

    private val KEYWORDS = Regex(
      "\\b(debited|credited|withdrawn|deposited|received|spent|paid|purchase|refunded|transferred)\\b",
      RegexOption.IGNORE_CASE
    )
    private val NOT_A_TRANSACTION = Regex(
      // Keep in step with REJECT in src/lib/sms-parse.ts.
      "\\b(otp|one[- ]time password|verification code|failed|declined|unsuccessful|insufficient|payment request|money request|requested|will be (debited|credited|deducted))\\b",
      RegexOption.IGNORE_CASE
    )

    /**
     * Coarse filter so ordinary SMS never raise a notification. The JS parser
     * makes the real decision when the user opens the suggestion.
     */
    fun looksLikeTransaction(body: String): Boolean =
      body.any { it.isDigit() } && KEYWORDS.containsMatchIn(body) && !NOT_A_TRANSACTION.containsMatchIn(body)
  }
}
