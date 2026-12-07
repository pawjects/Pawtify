package meow.pawtify.pawjects

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.widget.Toast

/**
 * JavaScript Bridge exposed as `window.AndroidBridge` to the hosted Pawtify web app.
 *
 * Mirrors Chrome's web notification and Media Session notification support inside Android WebView
 * without forcing persistent notifications or permission dialogs on launch.
 */
class WebAppInterface(
    private val activity: MainActivity
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    /**
     * Returns the current notification permission state ("granted", "denied", or "default")
     * for the Web Notifications API polyfill.
     */
    @JavascriptInterface
    fun getNotificationPermission(): String {
        return activity.getWebNotificationPermissionState()
    }

    /**
     * Prompts for Android notification permission when requested by the web app.
     */
    @JavascriptInterface
    fun requestNotificationPermission() {
        mainHandler.post {
            activity.requestNotificationPermissionOnPrompt()
        }
    }

    /**
     * Displays a standard web notification (called by `new Notification(...)`,
     * `ServiceWorkerRegistration.showNotification(...)`, or direct bridge calls).
     */
    @JavascriptInterface
    fun showWebNotification(title: String?, body: String?, iconUrl: String?, tag: String?) {
        val cleanTitle = title?.trim().orEmpty()
        val cleanBody = body?.trim().orEmpty()
        if (cleanTitle.isEmpty() && cleanBody.isEmpty()) return

        mainHandler.post {
            activity.showWebNotificationFromPage(
                cleanTitle.ifEmpty { activity.getString(R.string.app_name) },
                cleanBody,
                iconUrl,
                tag
            )
        }
    }

    /**
     * Dismisses a previously shown tagged web notification.
     */
    @JavascriptInterface
    fun closeWebNotification(tag: String?) {
        if (tag.isNullOrBlank()) return
        mainHandler.post {
            activity.closeWebNotificationFromPage(tag)
        }
    }

    /**
     * Convenience alias for displaying a web notification.
     */
    @JavascriptInterface
    fun showNotification(title: String?, message: String?) {
        showWebNotification(title, message, null, null)
    }

    /**
     * Displays an ongoing Live Update / Dynamic Island compatible web notification.
     */
    @JavascriptInterface
    fun showLiveNotification(title: String?, body: String?, iconUrl: String?, tag: String?) {
        val cleanTitle = title?.trim().orEmpty()
        val cleanBody = body?.trim().orEmpty()
        if (cleanTitle.isEmpty() && cleanBody.isEmpty()) return

        mainHandler.post {
            activity.showWebNotificationFromPage(
                cleanTitle.ifEmpty { activity.getString(R.string.app_name) },
                cleanBody,
                iconUrl,
                tag,
                ongoing = true
            )
        }
    }

    /**
     * Opens the device's app notification settings (useful on HyperOS / ColorOS to toggle
     * Focus Notifications or Live Alerts for Pawtify).
     */
    @JavascriptInterface
    fun openNotificationSettings() {
        mainHandler.post {
            activity.openAppNotificationSettings()
        }
    }

    /**
     * Receives metadata from the web app's `navigator.mediaSession.metadata` observer.
     */
    @JavascriptInterface
    fun onMediaSessionMetadata(
        title: String?,
        artist: String?,
        album: String?,
        artworkUrl: String?
    ) {
        mainHandler.post {
            activity.onWebMediaMetadata(title, artist, album, artworkUrl)
        }
    }

    /**
     * Receives playback state ("playing", "paused", "none") from `navigator.mediaSession`.
     */
    @JavascriptInterface
    fun onMediaSessionPlaybackState(playbackState: String?) {
        mainHandler.post {
            activity.onWebMediaPlaybackState(playbackState)
        }
    }

    /**
     * Receives duration/position updates from `navigator.mediaSession.setPositionState`.
     */
    @JavascriptInterface
    fun onMediaSessionPositionState(durationMs: Long, positionMs: Long, playbackRate: Float) {
        mainHandler.post {
            activity.onWebMediaPositionState(durationMs, positionMs, playbackRate)
        }
    }

    /**
     * Backward-compatible hook called by Pawtify web app when active track metadata changes.
     */
    @JavascriptInterface
    fun updateTrackInfo(title: String?, artist: String?, artworkUrl: String?) {
        onMediaSessionMetadata(title, artist, null, artworkUrl)
    }

    /**
     * Backward-compatible hook called by Pawtify web app when playback starts or pauses.
     */
    @JavascriptInterface
    fun updatePlaybackState(isPlaying: Boolean) {
        onMediaSessionPlaybackState(if (isPlaying) "playing" else "paused")
    }

    /**
     * Backward-compatible hook called when playback stops completely.
     */
    @JavascriptInterface
    fun stopPlayback() {
        onMediaSessionPlaybackState("none")
    }

    /**
     * Opens the native Android ShareSheet with the provided title, text, and/or URL.
     * Backed by the WebView's `navigator.share(...)` polyfill and direct JS calls.
     */
    @JavascriptInterface
    fun shareContent(title: String?, text: String?, url: String?): Boolean {
        val cleanTitle = title?.trim().orEmpty()
        val cleanText = text?.trim().orEmpty()
        val cleanUrl = url?.trim().orEmpty()
        if (cleanTitle.isEmpty() && cleanText.isEmpty() && cleanUrl.isEmpty()) {
            return false
        }
        mainHandler.post {
            activity.openAndroidShareSheet(cleanTitle, cleanText, cleanUrl)
        }
        return true
    }

    /**
     * Convenience alias for invoking the native Android ShareSheet.
     */
    @JavascriptInterface
    fun share(title: String?, text: String?, url: String?): Boolean {
        return shareContent(title, text, url)
    }

    /**
     * Indicates that native Android ShareSheet sharing is supported by this container.
     */
    @JavascriptInterface
    fun canShare(): Boolean = true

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
