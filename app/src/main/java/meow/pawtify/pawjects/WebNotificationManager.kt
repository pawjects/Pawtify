package meow.pawtify.pawjects

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media.app.NotificationCompat.MediaStyle
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Mirrors Chrome's notification behavior inside Android WebView without forcing
 * notifications or permission prompts on app launch:
 *
 * 1. Web Notifications (`window.Notification` and `ServiceWorkerRegistration.showNotification`)
 *    are displayed cleanly when triggered by the web app.
 * 2. Media Session Notifications (`navigator.mediaSession` + `AndroidBridge` playback hooks)
 *    are created lazily ONLY while the web app is actively playing media, swipe-dismissible
 *    when paused, and canceled when stopped or closed.
 */
class WebNotificationManager(
    private val context: Context,
    private val hasNotificationPermission: () -> Boolean,
    private val onRequestPermissionForMedia: () -> Unit,
    private val onMediaAction: (action: String, seekTimeSeconds: Double?) -> Unit
) {
    companion object {
        const val EXTRA_NOTIFICATION_TAG = "meow.pawtify.extra.NOTIFICATION_TAG"

        private const val WEB_CHANNEL_ID = "pawtify_web_notifications"
        private const val MEDIA_CHANNEL_ID = "pawtify_media_playback"
        private const val MEDIA_NOTIFICATION_ID = 3001
        private const val BASE_WEB_NOTIFICATION_ID = 4000

        private const val ACTION_PREVIOUS = "meow.pawtify.action.MEDIA_PREVIOUS"
        private const val ACTION_PLAY_PAUSE = "meow.pawtify.action.MEDIA_PLAY_PAUSE"
        private const val ACTION_NEXT = "meow.pawtify.action.MEDIA_NEXT"
        private const val ACTION_MEDIA_DISMISSED = "meow.pawtify.action.MEDIA_DISMISSED"

        private const val IMAGE_CONNECT_TIMEOUT_MS = 5000
        private const val IMAGE_READ_TIMEOUT_MS = 5000
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val imageExecutor = Executors.newSingleThreadExecutor()
    private val notificationManager = context.getSystemService(NotificationManager::class.java)
    private val nextWebNotificationId = AtomicInteger(BASE_WEB_NOTIFICATION_ID)

    private var mediaSession: MediaSessionCompat? = null
    private var isReceiverRegistered = false
    private var isReleased = false

    // Web-driven media state
    private var currentTitle: String = ""
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    private var currentArtworkUrl: String = ""
    private var currentArtworkBitmap: Bitmap? = null
    private var currentPlaybackState: String = "none" // "playing", "paused", "none"
    private var durationMs: Long = -1L
    private var positionMs: Long = 0L
    private var playbackRate: Float = 1.0f

    private var isMediaNotificationVisible = false
    private var userDismissedWhilePaused = false
    private var pendingMediaNotificationAfterPermission = false
    private var promptedMediaPermissionThisSession = false

    private val mediaActionReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (isReleased || intent == null) return
            when (intent.action) {
                ACTION_PREVIOUS -> onMediaAction("previoustrack", null)
                ACTION_PLAY_PAUSE -> {
                    val action = if (currentPlaybackState == "playing") "pause" else "play"
                    onMediaAction(action, null)
                }
                ACTION_NEXT -> onMediaAction("nexttrack", null)
                ACTION_MEDIA_DISMISSED -> {
                    isMediaNotificationVisible = false
                    userDismissedWhilePaused = true
                    mediaSession?.isActive = false
                }
            }
        }
    }

    init {
        registerMediaActionReceiver()
    }

    private fun registerMediaActionReceiver() {
        if (isReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(ACTION_PREVIOUS)
            addAction(ACTION_PLAY_PAUSE)
            addAction(ACTION_NEXT)
            addAction(ACTION_MEDIA_DISMISSED)
        }
        ContextCompat.registerReceiver(
            context,
            mediaActionReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        isReceiverRegistered = true
    }

    private fun ensureWebChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                WEB_CHANNEL_ID,
                context.getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = context.getString(R.string.notification_channel_description)
                setShowBadge(true)
            }
            notificationManager?.createNotificationChannel(channel)
        }
    }

    private fun ensureMediaChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                MEDIA_CHANNEL_ID,
                context.getString(R.string.media_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = context.getString(R.string.media_channel_description)
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            notificationManager?.createNotificationChannel(channel)
        }
    }

    private fun getOrCreateMediaSession(): MediaSessionCompat {
        mediaSession?.let { return it }

        val session = MediaSessionCompat(context, "PawtifyWebMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    onMediaAction("play", null)
                }

                override fun onPause() {
                    onMediaAction("pause", null)
                }

                override fun onSkipToNext() {
                    onMediaAction("nexttrack", null)
                }

                override fun onSkipToPrevious() {
                    onMediaAction("previoustrack", null)
                }

                override fun onStop() {
                    onMediaAction("stop", null)
                    clearMediaNotification()
                }

                override fun onSeekTo(pos: Long) {
                    positionMs = pos.coerceAtLeast(0L)
                    updateMediaSessionState()
                    onMediaAction("seekto", positionMs / 1000.0)
                }
            })
        }
        mediaSession = session
        return session
    }

    // =========================================================================
    // 1. Standard Web Notifications (`window.Notification` / SW `showNotification`)
    // =========================================================================

    fun postWebNotification(
        title: String,
        body: String,
        iconUrl: String? = null,
        tag: String? = null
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

        val resolvedIconUrl = sanitizeHttpUrl(iconUrl)
        if (resolvedIconUrl != null) {
            loadBitmapAsync(resolvedIconUrl, maxDimension = 256) { bitmap ->
                if (!isReleased && hasNotificationPermission()) {
                    notifyWebBuilder(notificationId, cleanTitle, cleanBody, cleanTag, bitmap)
                }
            }
        } else {
            notifyWebBuilder(notificationId, cleanTitle, cleanBody, cleanTag, null)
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
        largeIcon: Bitmap?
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

        val builder = NotificationCompat.Builder(context, WEB_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(contentPendingIntent)
            .setAutoCancel(true)
            .setOngoing(false)
            .setColor(ContextCompat.getColor(context, R.color.spotify_green))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)

        if (body.length > 48) {
            builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
        }
        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon)
        }

        notificationManager?.notify(notificationId, builder.build())
    }

    // =========================================================================
    // 2. Chrome-Parity MediaSession Notifications (Web-Driven, Never Forced)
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
        val nextArtworkUrl = sanitizeHttpUrl(artworkUrl).orEmpty()

        if (nextTitle.isNotEmpty()) currentTitle = nextTitle
        if (nextArtist.isNotEmpty()) currentArtist = nextArtist
        currentAlbum = nextAlbum

        val artworkChanged = nextArtworkUrl.isNotEmpty() && nextArtworkUrl != currentArtworkUrl
        if (artworkChanged) {
            currentArtworkUrl = nextArtworkUrl
            currentArtworkBitmap = null
            loadBitmapAsync(nextArtworkUrl, maxDimension = 512) { bitmap ->
                if (!isReleased && currentArtworkUrl == nextArtworkUrl) {
                    currentArtworkBitmap = bitmap
                    if (isMediaNotificationVisible || currentPlaybackState == "playing") {
                        refreshMediaNotificationIfActive()
                    }
                }
            }
        }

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

        when (normalized) {
            "none" -> {
                pendingMediaNotificationAfterPermission = false
                clearMediaNotification()
            }
            "playing" -> {
                userDismissedWhilePaused = false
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

        if (mediaSession?.isActive == true) {
            updateMediaSessionMetadata()
            updateMediaSessionState()
        }
    }

    fun onNotificationPermissionResult(granted: Boolean) {
        if (isReleased) return
        if (granted && pendingMediaNotificationAfterPermission && currentPlaybackState == "playing") {
            pendingMediaNotificationAfterPermission = false
            showOrUpdateMediaNotification()
        } else {
            pendingMediaNotificationAfterPermission = false
        }
    }

    fun clearMediaNotification() {
        isMediaNotificationVisible = false
        mediaSession?.isActive = false
        notificationManager?.cancel(MEDIA_NOTIFICATION_ID)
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
        if (currentTitle.isEmpty() && currentArtist.isEmpty()) return

        ensureMediaChannel()
        val session = getOrCreateMediaSession()
        if (!session.isActive) {
            session.isActive = true
        }
        updateMediaSessionMetadata()
        updateMediaSessionState()

        val isPlaying = currentPlaybackState == "playing"

        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            context,
            MEDIA_NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val deletePendingIntent = createActionPendingIntent(ACTION_MEDIA_DISMISSED, 104)
        val prevPendingIntent = createActionPendingIntent(ACTION_PREVIOUS, 101)
        val playPausePendingIntent = createActionPendingIntent(ACTION_PLAY_PAUSE, 102)
        val nextPendingIntent = createActionPendingIntent(ACTION_NEXT, 103)

        val playPauseIcon = if (isPlaying) {
            android.R.drawable.ic_media_pause
        } else {
            android.R.drawable.ic_media_play
        }
        val playPauseLabel = if (isPlaying) "Pause" else "Play"

        val builder = NotificationCompat.Builder(context, MEDIA_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(currentTitle.ifEmpty { context.getString(R.string.app_name) })
            .setContentText(currentArtist)
            .setSubText(currentAlbum.takeIf { it.isNotEmpty() })
            .setContentIntent(contentPendingIntent)
            .setDeleteIntent(deletePendingIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(isPlaying)
            .setColor(ContextCompat.getColor(context, R.color.spotify_green))
            .addAction(android.R.drawable.ic_media_previous, "Previous", prevPendingIntent)
            .addAction(playPauseIcon, playPauseLabel, playPausePendingIntent)
            .addAction(android.R.drawable.ic_media_next, "Next", nextPendingIntent)
            .setStyle(
                MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        currentArtworkBitmap?.let { builder.setLargeIcon(it) }

        notificationManager?.notify(MEDIA_NOTIFICATION_ID, builder.build())
        isMediaNotificationVisible = true
    }

    private fun updateMediaSessionMetadata() {
        val session = mediaSession ?: return
        val metadataBuilder = MediaMetadataCompat.Builder()
            .putString(
                MediaMetadataCompat.METADATA_KEY_TITLE,
                currentTitle.ifEmpty { context.getString(R.string.app_name) }
            )
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)

        if (currentAlbum.isNotEmpty()) {
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
        }
        if (durationMs > 0L) {
            metadataBuilder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
        }
        currentArtworkBitmap?.let { bitmap ->
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, bitmap)
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, bitmap)
        }

        session.setMetadata(metadataBuilder.build())
    }

    private fun updateMediaSessionState() {
        val session = mediaSession ?: return
        val stateCode = when (currentPlaybackState) {
            "playing" -> PlaybackStateCompat.STATE_PLAYING
            "paused" -> PlaybackStateCompat.STATE_PAUSED
            else -> PlaybackStateCompat.STATE_NONE
        }
        val speed = if (currentPlaybackState == "playing") playbackRate else 0f
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SEEK_TO or
            PlaybackStateCompat.ACTION_STOP

        val playbackState = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(stateCode, positionMs, speed)
            .build()

        session.setPlaybackState(playbackState)
    }

    private fun createActionPendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(action).setPackage(context.packageName)
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun sanitizeHttpUrl(rawUrl: String?): String? {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        val uri = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase()
        return if (scheme == "https" || scheme == "http") trimmed else null
    }

    private fun loadBitmapAsync(
        urlString: String,
        maxDimension: Int,
        onLoaded: (Bitmap?) -> Unit
    ) {
        imageExecutor.execute {
            val bitmap = runCatching {
                val connection = (URL(urlString).openConnection() as HttpURLConnection).apply {
                    connectTimeout = IMAGE_CONNECT_TIMEOUT_MS
                    readTimeout = IMAGE_READ_TIMEOUT_MS
                    instanceFollowRedirects = true
                    doInput = true
                }
                try {
                    if (connection.responseCode !in 200..299) return@runCatching null
                    val bytes = connection.inputStream.use { it.readBytes() }
                    decodeSampledBitmap(bytes, maxDimension)
                } finally {
                    connection.disconnect()
                }
            }.getOrNull()

            mainHandler.post {
                onLoaded(bitmap)
            }
        }
    }

    private fun decodeSampledBitmap(bytes: ByteArray, maxDimension: Int): Bitmap? {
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
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
    }

    fun release() {
        if (isReleased) return
        isReleased = true
        if (isReceiverRegistered) {
            runCatching { context.unregisterReceiver(mediaActionReceiver) }
            isReceiverRegistered = false
        }
        clearMediaNotification()
        mediaSession?.release()
        mediaSession = null
        imageExecutor.shutdownNow()
    }
}
