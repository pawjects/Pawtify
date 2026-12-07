package meow.pawtify.pawjects

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Coordinates Pawtify's Android notifications with universal Dynamic Island / Live Capsule support:
 *
 * 1. Registers both notification channels on startup so Android Settings -> Notifications
 *    always displays Pawtify's channels cleanly without posting any notification until needed.
 * 2. Web Notifications (`window.Notification` and `ServiceWorkerRegistration.showNotification`)
 *    use a public high-visibility channel with ticker text and Android 16+ Live Updates metadata.
 * 3. Media Playback Notifications (`navigator.mediaSession` + `AndroidBridge` hooks) delegate to
 *    [PawtifyMediaPlaybackService], a `foregroundServiceType="mediaPlayback"` MediaBrowserService
 *    recognized natively by Samsung Now Bar, HyperOS HyperIsland, OxygenOS/ColorOS Live Alerts,
 *    OriginOS Origin Island, MagicOS Magic Capsule, Android SystemUI, and dynamicSpot.
 */
class WebNotificationManager(
    private val context: Context,
    private val hasNotificationPermission: () -> Boolean,
    private val onRequestPermissionForMedia: () -> Unit,
    private val onRequestTrackMetadataFromWeb: () -> Unit,
    private val onMediaAction: (action: String, seekTimeSeconds: Double?) -> Unit
) {
    companion object {
        const val EXTRA_NOTIFICATION_TAG = "meow.pawtify.extra.NOTIFICATION_TAG"

        private const val WEB_CHANNEL_ID = "pawtify_web_notifications_v2"
        private const val LEGACY_WEB_CHANNEL_ID = "pawtify_web_notifications"
        private const val BASE_WEB_NOTIFICATION_ID = 4000

        private const val IMAGE_CONNECT_TIMEOUT_MS = 10_000
        private const val IMAGE_READ_TIMEOUT_MS = 12_000
        private const val MAX_IMAGE_REDIRECTS = 5
        private const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36"
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val imageExecutor = Executors.newFixedThreadPool(2)
    private val notificationManager = context.getSystemService(NotificationManager::class.java)
    private val nextWebNotificationId = AtomicInteger(BASE_WEB_NOTIFICATION_ID)
    private val artworkRequestSeq = AtomicInteger(0)
    private val artworkCache = object : LruCache<String, Bitmap>(24) {}

    private var isReleased = false

    // Web-driven media state
    private var currentTitle: String = ""
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    private var currentArtworkUrl: String = ""
    private var currentArtworkBitmap: Bitmap? = null
    private var currentArtworkLoadFailed: Boolean = false
    private var inFlightArtworkUrl: String = ""
    private var currentPlaybackState: String = "none" // "playing", "paused", "none"
    private var durationMs: Long = -1L
    private var positionMs: Long = 0L
    private var playbackRate: Float = 1.0f
    private var positionUpdatedRealtimeMs: Long = SystemClock.elapsedRealtime()

    private var isMediaNotificationVisible = false
    private var userDismissedWhilePaused = false
    private var pendingMediaNotificationAfterPermission = false
    private var promptedMediaPermissionThisSession = false

    init {
        MediaPlaybackBridge.onMediaAction = { action, seekTimeSeconds ->
            if (!isReleased) {
                mainHandler.post {
                    if (!isReleased) {
                        onMediaAction(action, seekTimeSeconds)
                    }
                }
            }
        }
        MediaPlaybackBridge.onNotificationDismissed = {
            mainHandler.post {
                isMediaNotificationVisible = false
                userDismissedWhilePaused = true
            }
        }
    }

    /**
     * Ensures both web and media notification channels exist immediately on app startup
     * so Android's Settings -> Notifications page shows Pawtify's channels cleanly.
     */
    fun ensureChannelsCreated() {
        ensureWebChannel()
        PawtifyMediaPlaybackService.ensureMediaChannel(context)
    }

    private fun ensureWebChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { notificationManager?.deleteNotificationChannel(LEGACY_WEB_CHANNEL_ID) }

            val channel = NotificationChannel(
                WEB_CHANNEL_ID,
                context.getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = context.getString(R.string.notification_channel_description)
                setShowBadge(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            notificationManager?.createNotificationChannel(channel)
        }
    }

    // =========================================================================
    // 1. Standard Web Notifications (`window.Notification` / SW `showNotification`)
    // =========================================================================

    fun postWebNotification(
        title: String,
        body: String,
        iconUrl: String? = null,
        tag: String? = null,
        ongoing: Boolean = false
    ) {
        if (isReleased || !hasNotificationPermission()) return
        ensureWebChannel()

        val cleanTitle = title.trim().ifEmpty { context.getString(R.string.app_name) }
        val cleanBody = body.trim()
        val cleanTag = tag?.trim().orEmpty()
        val notificationId = if (cleanTag.isNotEmpty()) {
            BASE_WEB_NOTIFICATION_ID + (cleanTag.hashCode() and 0x0FFF)
        } else {
            nextWebNotificationId.incrementAndGet()
        }

        val resolvedIconUrl = sanitizeArtworkUrl(iconUrl)
        if (resolvedIconUrl != null) {
            loadBitmapAsync(resolvedIconUrl, maxDimension = 256, cropSquare = false) { bitmap ->
                if (!isReleased && hasNotificationPermission()) {
                    notifyWebBuilder(notificationId, cleanTitle, cleanBody, cleanTag, bitmap, ongoing)
                }
            }
        } else {
            notifyWebBuilder(notificationId, cleanTitle, cleanBody, cleanTag, null, ongoing)
        }
    }

    fun closeWebNotification(tag: String?) {
        val cleanTag = tag?.trim().orEmpty()
        if (cleanTag.isEmpty()) return
        val notificationId = BASE_WEB_NOTIFICATION_ID + (cleanTag.hashCode() and 0x0FFF)
        notificationManager?.cancel(notificationId)
    }

    private fun notifyWebBuilder(
        notificationId: Int,
        title: String,
        body: String,
        tag: String,
        largeIcon: Bitmap?,
        ongoing: Boolean
    ) {
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (tag.isNotEmpty()) {
                putExtra(EXTRA_NOTIFICATION_TAG, tag)
            }
        }
        val contentPendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val tickerText = if (body.isNotEmpty()) "$title: $body" else title

        val builder = NotificationCompat.Builder(context, WEB_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(title)
            .setContentText(body)
            .setTicker(tickerText)
            .setContentIntent(contentPendingIntent)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(!ongoing)
            .setOngoing(ongoing)
            .setColor(ContextCompat.getColor(context, R.color.spotify_green))
            .setPriority(NotificationCompat.PRIORITY_HIGH)

        if (body.length > 48) {
            builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
        }
        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon)
        }

        // Android 16+ (API 36+) Live Updates & OEM capsule pill short label
        builder.extras.putString("android.shortCriticalText", title.take(18))
        if (ongoing) {
            builder.extras.putBoolean("android.requestPromotedOngoing", true)
        }

        notificationManager?.notify(notificationId, builder.build())
    }

    // =========================================================================
    // 2. Dynamic Island & MediaBrowserService Playback Notifications
    // =========================================================================

    fun updateMediaMetadata(
        title: String?,
        artist: String?,
        album: String?,
        artworkUrl: String?
    ) {
        if (isReleased) return

        val nextTitle = title?.trim().orEmpty()
        val nextArtist = artist?.trim().orEmpty()
        val nextAlbum = album?.trim().orEmpty()
        val sanitizedUrl = sanitizeArtworkUrl(artworkUrl).orEmpty()
        val isTrackChanged = nextTitle.isNotEmpty() && nextTitle != currentTitle

        if (nextTitle.isNotEmpty()) currentTitle = nextTitle
        if (nextArtist.isNotEmpty()) currentArtist = nextArtist
        if (nextAlbum.isNotEmpty()) currentAlbum = nextAlbum

        // Avoid replacing a real track thumbnail with the dummy Pawtify app logo URL
        val candidateUrl = when {
            sanitizedUrl.isNotEmpty() && !isDummyLogoUrl(sanitizedUrl) -> sanitizedUrl
            isTrackChanged -> ""
            else -> currentArtworkUrl
        }

        if (candidateUrl.isNotEmpty()) {
            val cached = artworkCache.get(candidateUrl)
            if (cached != null && !cached.isRecycled) {
                currentArtworkUrl = candidateUrl
                currentArtworkBitmap = cached
                currentArtworkLoadFailed = false
                inFlightArtworkUrl = ""
            } else {
                val needsFetch = candidateUrl != currentArtworkUrl ||
                    (currentArtworkBitmap == null && inFlightArtworkUrl != candidateUrl)
                if (needsFetch) {
                    currentArtworkUrl = candidateUrl
                    currentArtworkBitmap = null
                    currentArtworkLoadFailed = false
                    inFlightArtworkUrl = candidateUrl
                    val requestSeq = artworkRequestSeq.incrementAndGet()
                    loadBitmapAsync(candidateUrl, maxDimension = 512, cropSquare = true) { bitmap ->
                        if (isReleased || artworkRequestSeq.get() != requestSeq || currentArtworkUrl != candidateUrl) {
                            return@loadBitmapAsync
                        }
                        inFlightArtworkUrl = ""
                        if (bitmap != null) {
                            artworkCache.put(candidateUrl, bitmap)
                            currentArtworkBitmap = bitmap
                            currentArtworkLoadFailed = false
                        } else {
                            currentArtworkBitmap = null
                            currentArtworkLoadFailed = true
                        }
                        publishSnapshotToBridge()
                        if (isMediaNotificationVisible || currentPlaybackState == "playing") {
                            refreshMediaNotificationIfActive()
                        }
                    }
                }
            }
        } else if (isTrackChanged) {
            currentArtworkUrl = ""
            currentArtworkBitmap = null
            currentArtworkLoadFailed = true
            inFlightArtworkUrl = ""
        }

        publishSnapshotToBridge()

        // Only update/render if playback is already active or notification is already shown
        if (isMediaNotificationVisible || currentPlaybackState == "playing") {
            refreshMediaNotificationIfActive()
        }
    }

    fun updateMediaPlaybackState(state: String?) {
        if (isReleased) return
        val normalized = when (state?.trim()?.lowercase()) {
            "playing" -> "playing"
            "paused" -> "paused"
            else -> "none"
        }
        currentPlaybackState = normalized
        positionUpdatedRealtimeMs = SystemClock.elapsedRealtime()
        publishSnapshotToBridge()

        when (normalized) {
            "none" -> {
                pendingMediaNotificationAfterPermission = false
                clearMediaNotification()
            }
            "playing" -> {
                userDismissedWhilePaused = false
                if ((currentTitle.isEmpty() && currentArtist.isEmpty()) || currentArtworkUrl.isEmpty()) {
                    onRequestTrackMetadataFromWeb()
                }
                if (!hasNotificationPermission()) {
                    pendingMediaNotificationAfterPermission = true
                    if (!promptedMediaPermissionThisSession) {
                        promptedMediaPermissionThisSession = true
                        onRequestPermissionForMedia()
                    }
                    return
                }
                pendingMediaNotificationAfterPermission = false
                showOrUpdateMediaNotification()
            }
            "paused" -> {
                // Only update if a notification was already shown from active playback and not swiped away
                if (isMediaNotificationVisible && !userDismissedWhilePaused && hasNotificationPermission()) {
                    showOrUpdateMediaNotification()
                }
            }
        }
    }

    fun updateMediaPositionState(durationMs: Long, positionMs: Long, playbackRate: Float) {
        if (isReleased) return
        if (durationMs > 0L) {
            this.durationMs = durationMs
        }
        if (positionMs >= 0L) {
            this.positionMs = positionMs
        }
        this.playbackRate = if (playbackRate > 0f) playbackRate else 1.0f
        this.positionUpdatedRealtimeMs = SystemClock.elapsedRealtime()

        publishSnapshotToBridge()
        MediaPlaybackBridge.activeService?.updateSessionPositionOnly()
    }

    fun onNotificationPermissionResult(granted: Boolean) {
        if (isReleased) return
        if (granted) {
            pendingMediaNotificationAfterPermission = false
            if (currentPlaybackState == "playing") {
                showOrUpdateMediaNotification()
            }
        } else {
            pendingMediaNotificationAfterPermission = false
        }
    }

    /**
     * Called from [MainActivity.onResume] so if the user enabled notifications in Android Settings
     * and returned to Pawtify while audio is playing, the media notification & Dynamic Island
     * appear immediately.
     */
    fun onAppResumed(permissionGrantedNow: Boolean) {
        if (isReleased || !permissionGrantedNow) return
        if (currentPlaybackState == "playing") {
            pendingMediaNotificationAfterPermission = false
            if ((currentTitle.isEmpty() && currentArtist.isEmpty()) || currentArtworkUrl.isEmpty()) {
                onRequestTrackMetadataFromWeb()
            }
            showOrUpdateMediaNotification()
        }
    }

    fun clearMediaNotification() {
        isMediaNotificationVisible = false
        MediaPlaybackBridge.snapshot = MediaPlaybackBridge.Snapshot()
        PawtifyMediaPlaybackService.stopPlaybackService(context)
        notificationManager?.cancel(PawtifyMediaPlaybackService.MEDIA_NOTIFICATION_ID)
    }

    private fun refreshMediaNotificationIfActive() {
        if (currentPlaybackState == "playing" && hasNotificationPermission()) {
            showOrUpdateMediaNotification()
        } else if (currentPlaybackState == "paused" && isMediaNotificationVisible && !userDismissedWhilePaused && hasNotificationPermission()) {
            showOrUpdateMediaNotification()
        }
    }

    private fun showOrUpdateMediaNotification() {
        if (isReleased || !hasNotificationPermission()) return

        val isPlaying = currentPlaybackState == "playing"
        // Never drop an active "playing" notification just because metadata is still arriving;
        // request DOM metadata immediately and render with a clean fallback title until it arrives.
        if (currentTitle.isEmpty() && currentArtist.isEmpty()) {
            if (!isPlaying) return
            onRequestTrackMetadataFromWeb()
        }

        publishSnapshotToBridge()
        PawtifyMediaPlaybackService.syncPlayback(context, requireForeground = isPlaying)
        isMediaNotificationVisible = true
    }

    private fun publishSnapshotToBridge() {
        MediaPlaybackBridge.snapshot = MediaPlaybackBridge.Snapshot(
            title = currentTitle,
            artist = currentArtist,
            album = currentAlbum,
            artworkUrl = currentArtworkUrl,
            artworkBitmap = currentArtworkBitmap,
            artworkLoadFailed = currentArtworkLoadFailed,
            playbackState = currentPlaybackState,
            durationMs = durationMs,
            positionMs = positionMs,
            playbackRate = playbackRate,
            positionUpdatedRealtimeMs = positionUpdatedRealtimeMs
        )
    }

    private fun sanitizeArtworkUrl(rawUrl: String?): String? {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("data:image/", ignoreCase = true)) {
            return trimmed
        }
        val uri = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase()
        return if (scheme == "https" || scheme == "http") trimmed else null
    }

    private fun isDummyLogoUrl(url: String): Boolean {
        val lower = url.lowercase()
        return lower.contains("/assets/pawtify.png") ||
            lower.contains("/assets/icon-") ||
            lower.contains("apple-touch-icon") ||
            lower.contains("favicon.ico")
    }

    private fun buildArtworkCandidateUrls(primaryUrl: String): List<String> {
        val candidates = LinkedHashSet<String>()
        candidates.add(primaryUrl)

        val lower = primaryUrl.lowercase()
        if (lower.contains("googleusercontent.com") || lower.contains("ggpht.com")) {
            val base = primaryUrl.substringBefore('=')
            if (base.isNotEmpty() && base != primaryUrl) {
                candidates.add("$base=w512-h512-l90-rj")
                candidates.add("$base=s512")
                candidates.add(base)
            }
        } else if (lower.contains("ytimg.com/vi/")) {
            val match = Regex("(https?://[^/]+/vi/[a-zA-Z0-9_-]{6,32})/").find(primaryUrl)
            if (match != null) {
                val prefix = match.groupValues[1]
                candidates.add("$prefix/hqdefault.jpg")
                candidates.add("$prefix/mqdefault.jpg")
            }
        }

        return candidates.toList()
    }

    private fun loadBitmapAsync(
        urlString: String,
        maxDimension: Int,
        cropSquare: Boolean,
        onLoaded: (Bitmap?) -> Unit
    ) {
        imageExecutor.execute {
            val bitmap = runCatching {
                if (urlString.startsWith("data:image/", ignoreCase = true)) {
                    val commaIdx = urlString.indexOf(',')
                    if (commaIdx <= 0) return@runCatching null
                    val base64Part = urlString.substring(commaIdx + 1)
                    val decodedBytes = Base64.decode(base64Part, Base64.DEFAULT)
                    decodeSampledBitmap(decodedBytes, maxDimension, cropSquare, isYtHqDefault = false)
                } else {
                    val candidates = buildArtworkCandidateUrls(urlString)
                    var resolved: Bitmap? = null
                    for (candidate in candidates) {
                        val bytes = downloadImageBytesFollowingRedirects(candidate)
                        if (bytes != null && bytes.isNotEmpty()) {
                            val isYtHq = candidate.contains("ytimg.com/vi/", ignoreCase = true) &&
                                candidate.endsWith("/hqdefault.jpg", ignoreCase = true)
                            val decoded = decodeSampledBitmap(bytes, maxDimension, cropSquare, isYtHq)
                            if (decoded != null) {
                                resolved = decoded
                                break
                            }
                        }
                    }
                    resolved
                }
            }.getOrNull()

            mainHandler.post {
                onLoaded(bitmap)
            }
        }
    }

    private fun downloadImageBytesFollowingRedirects(initialUrl: String): ByteArray? {
        var currentUrl = initialUrl
        for (attempt in 0..MAX_IMAGE_REDIRECTS) {
            val connection = (URL(currentUrl).openConnection() as? HttpURLConnection) ?: return null
            connection.connectTimeout = IMAGE_CONNECT_TIMEOUT_MS
            connection.readTimeout = IMAGE_READ_TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.doInput = true
            connection.setRequestProperty("User-Agent", BROWSER_USER_AGENT)
            connection.setRequestProperty("Accept", "image/jpeg,image/png,image/webp,image/*;q=0.8")
            connection.setRequestProperty("Referer", MainActivity.TARGET_WEB_URL)
            runCatching {
                val cookie = CookieManager.getInstance().getCookie(currentUrl)
                if (!cookie.isNullOrBlank()) {
                    connection.setRequestProperty("Cookie", cookie)
                }
            }

            try {
                val code = connection.responseCode
                if (code in 300..399) {
                    val location = connection.getHeaderField("Location")
                    if (location.isNullOrBlank()) return null
                    currentUrl = URL(URL(currentUrl), location).toString()
                    continue
                }
                if (code !in 200..299) return null
                return connection.inputStream.use { it.readBytes() }
            } finally {
                connection.disconnect()
            }
        }
        return null
    }

    private fun decodeSampledBitmap(
        bytes: ByteArray,
        maxDimension: Int,
        cropSquare: Boolean,
        isYtHqDefault: Boolean
    ): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

        var sampleSize = 1
        while (bounds.outWidth / sampleSize > maxDimension * 2 ||
            bounds.outHeight / sampleSize > maxDimension * 2
        ) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts) ?: return null
        if (!cropSquare) return raw

        return cropToCleanSquare(raw, isYtHqDefault)
    }

    /**
     * Center-crops rectangular thumbnails (and strips YouTube `hqdefault.jpg` top/bottom black
     * letterbox bars) so notification cards and Dynamic Island capsules display crisp square art.
     */
    private fun cropToCleanSquare(source: Bitmap, isYtHqDefault: Boolean): Bitmap {
        val w = source.width
        val h = source.height
        if (w <= 0 || h <= 0) return source

        // YouTube hqdefault.jpg is 480x360 (4:3) containing a 16:9 image with 45px black bars top/bottom
        if (isYtHqDefault && w > h && (w * 3) / 4 == h) {
            val contentHeight = (w * 9) / 16
            val side = contentHeight.coerceAtMost(h).coerceAtMost(w)
            val left = (w - side) / 2
            val top = (h - side) / 2
            return runCatching { Bitmap.createBitmap(source, left, top, side, side) }
                .getOrDefault(source)
        }

        if (w == h) return source
        val side = minOf(w, h)
        val left = (w - side) / 2
        val top = (h - side) / 2
        return runCatching { Bitmap.createBitmap(source, left, top, side, side) }
            .getOrDefault(source)
    }

    fun release() {
        if (isReleased) return
        isReleased = true
        MediaPlaybackBridge.onMediaAction = null
        MediaPlaybackBridge.onNotificationDismissed = null
        clearMediaNotification()
        artworkCache.evictAll()
        imageExecutor.shutdownNow()
    }
}
