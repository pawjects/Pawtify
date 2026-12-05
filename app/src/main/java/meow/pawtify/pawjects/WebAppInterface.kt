package meow.pawtify.pawjects

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.widget.Toast

/**
 * Lightweight JavaScript Bridge exposed as `window.AndroidBridge` to the hosted Pawtify web app.
 *
 * Does NOT force persistent media notifications or native notification control buttons.
 * Notifications and notification permissions are only triggered when explicitly prompted.
 */
class WebAppInterface(
    private val activity: MainActivity
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    /**
     * Kept as a safe no-op for backward compatibility with web clients.
     * The website inside the WebView manages its own controls natively without forced notifications.
     */
    @JavascriptInterface
    fun updateTrackInfo(title: String?, artist: String?, artworkUrl: String?) {
        // Intentionally no-op: do not force native notification or media controls.
    }

    /**
     * Kept as a safe no-op for backward compatibility with web clients.
     * Playback controls are handled directly by the hosted web app.
     */
    @JavascriptInterface
    fun updatePlaybackState(isPlaying: Boolean) {
        // Intentionally no-op: do not force foreground media notification or control buttons.
    }

    /**
     * Kept as a safe no-op for backward compatibility with web clients.
     */
    @JavascriptInterface
    fun stopPlayback() {
        // Intentionally no-op.
    }

    /**
     * Prompts for Android notification permission only when explicitly requested.
     */
    @JavascriptInterface
    fun requestNotificationPermission() {
        mainHandler.post {
            activity.requestNotificationPermissionOnPrompt()
        }
    }

    /**
     * Displays a standard, dismissible notification only when explicitly prompted.
     */
    @JavascriptInterface
    fun showNotification(title: String?, message: String?) {
        val cleanTitle = title?.trim().orEmpty()
        val cleanMessage = message?.trim().orEmpty()
        if (cleanTitle.isEmpty() && cleanMessage.isEmpty()) return

        mainHandler.post {
            activity.showPromptedNotification(
                cleanTitle.ifEmpty { activity.getString(R.string.app_name) },
                cleanMessage
            )
        }
    }

    /**
     * Check if currently running inside the Android wrapper.
     */
    @JavascriptInterface
    fun isAndroid(): Boolean = true

    /**
     * Returns the wrapper version.
     */
    @JavascriptInterface
    fun getVersion(): String = "1.0.0"

    /**
     * Optional toast helper for web app feedback.
     */
    @JavascriptInterface
    fun showToast(message: String?) {
        if (!message.isNullOrBlank()) {
            mainHandler.post {
                Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
            }
        }
    }
}
