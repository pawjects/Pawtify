package meow.pawtify.pawjects

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.MediaBrowserServiceCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media.session.MediaButtonReceiver

/**
 * Shared thread-safe state holder between [WebNotificationManager] (WebView bridge)
 * and [PawtifyMediaPlaybackService] (Android MediaBrowserServiceCompat + Foreground Service).
 */
object MediaPlaybackBridge {
    data class Snapshot(
        val title: String = "",
        val artist: String = "",
        val album: String = "",
        val artworkUrl: String = "",
        val artworkBitmap: Bitmap? = null,
        val artworkLoadFailed: Boolean = false,
        val playbackState: String = "none", // "playing", "paused", "none"
        val durationMs: Long = -1L,
        val positionMs: Long = 0L,
        val playbackRate: Float = 1.0f,
        val positionUpdatedRealtimeMs: Long = SystemClock.elapsedRealtime()
    )

    @Volatile
    var snapshot: Snapshot = Snapshot()

    @Volatile
    var activeService: PawtifyMediaPlaybackService? = null

    @Volatile
    var onMediaAction: ((action: String, seekTimeSeconds: Double?) -> Unit)? = null

    @Volatile
    var onNotificationDismissed: (() -> Unit)? = null
}

/**
 * Foreground [MediaBrowserServiceCompat] hosting Pawtify's active [MediaSessionCompat].
 *
 * Running the media session inside a `foregroundServiceType="mediaPlayback"` MediaBrowserService
 * with `CATEGORY_TRANSPORT`, `MediaStyle`, complete `MediaMetadataCompat`, and real-time
 * `PlaybackStateCompat` enables native Dynamic Island / Live Capsule support across:
 * - Samsung One UI Now Bar & Lock Screen live media pill
 * - Xiaomi HyperOS HyperIsland / Focus Notifications
 * - OnePlus OxygenOS & OPPO ColorOS Live Alerts / Aqua Dynamics
 * - Vivo OriginOS Origin Island & Honor MagicOS Magic Capsule
 * - Realme Mini Capsule, Pixel / Stock Android SystemUI, Wear OS, Android Auto
 * - Third-party Dynamic Island apps (e.g., dynamicSpot)
 */
class PawtifyMediaPlaybackService : MediaBrowserServiceCompat() {

    companion object {
        const val MEDIA_CHANNEL_ID = "pawtify_media_playback_v2"
        private const val LEGACY_MEDIA_CHANNEL_ID = "pawtify_media_playback"
        const val MEDIA_NOTIFICATION_ID = 3001

        const val ACTION_SYNC = "meow.pawtify.service.ACTION_SYNC"
        const val ACTION_PREVIOUS = "meow.pawtify.service.ACTION_PREVIOUS"
        const val ACTION_PLAY_PAUSE = "meow.pawtify.service.ACTION_PLAY_PAUSE"
        const val ACTION_NEXT = "meow.pawtify.service.ACTION_NEXT"
        const val ACTION_DISMISSED = "meow.pawtify.service.ACTION_DISMISSED"
        const val ACTION_STOP = "meow.pawtify.service.ACTION_STOP"

        private const val EXTRA_START_FOREGROUND = "meow.pawtify.service.EXTRA_START_FOREGROUND"
        private const val MEDIA_ROOT_ID = "pawtify_media_root"
        private const val SEEK_STEP_MS = 10_000L

        fun ensureMediaChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(NotificationManager::class.java) ?: return
                runCatching { nm.deleteNotificationChannel(LEGACY_MEDIA_CHANNEL_ID) }

                val channel = NotificationChannel(
                    MEDIA_CHANNEL_ID,
                    context.getString(R.string.media_channel_name),
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = context.getString(R.string.media_channel_description)
                    setShowBadge(false)
                    setSound(null, null)
                    enableVibration(false)
                    enableLights(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                }
                nm.createNotificationChannel(channel)
            }
        }

        fun syncPlayback(context: Context, requireForeground: Boolean) {
            val running = MediaPlaybackBridge.activeService
            if (running != null) {
                running.renderCurrentSnapshot()
                return
            }

            val intent = Intent(context, PawtifyMediaPlaybackService::class.java).apply {
                action = ACTION_SYNC
                putExtra(EXTRA_START_FOREGROUND, requireForeground)
            }

            if (requireForeground) {
                runCatching {
                    ContextCompat.startForegroundService(context, intent)
                }.onFailure {
                    // Android 12+ background foreground-service restriction fallback
                    MediaPlaybackBridge.activeService?.renderCurrentSnapshot()
                }
            } else {
                runCatching {
                    context.startService(intent)
                }.onFailure {
                    MediaPlaybackBridge.activeService?.renderCurrentSnapshot()
                }
            }
        }

        fun stopPlaybackService(context: Context) {
            val running = MediaPlaybackBridge.activeService
            if (running != null) {
                running.stopAndClearNotification()
                return
            }
            val intent = Intent(context, PawtifyMediaPlaybackService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching { context.stopService(intent) }
        }
    }

    private lateinit var notificationManager: NotificationManager
    private lateinit var mediaSession: MediaSessionCompat
    private var defaultArtworkBitmap: Bitmap? = null
    private var isInForeground = false

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(NotificationManager::class.java)
        ensureMediaChannel()
        defaultArtworkBitmap = decodeDefaultAppIcon()

        val mediaButtonReceiver = ComponentName(this, MediaButtonReceiver::class.java)
        val mediaButtonIntent = Intent(Intent.ACTION_MEDIA_BUTTON).apply {
            component = mediaButtonReceiver
        }
        val mediaButtonPendingIntent = PendingIntent.getBroadcast(
            this,
            200,
            mediaButtonIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSessionCompat(
            this,
            "PawtifyMediaSession",
            mediaButtonReceiver,
            mediaButtonPendingIntent
        ).apply {
            setSessionActivity(createOpenAppPendingIntent())
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    MediaPlaybackBridge.onMediaAction?.invoke("play", null)
                }

                override fun onPause() {
                    MediaPlaybackBridge.onMediaAction?.invoke("pause", null)
                }

                override fun onSkipToNext() {
                    MediaPlaybackBridge.onMediaAction?.invoke("nexttrack", null)
                }

                override fun onSkipToPrevious() {
                    MediaPlaybackBridge.onMediaAction?.invoke("previoustrack", null)
                }

                override fun onStop() {
                    MediaPlaybackBridge.onMediaAction?.invoke("stop", null)
                    stopAndClearNotification()
                }

                override fun onSeekTo(pos: Long) {
                    val targetMs = pos.coerceAtLeast(0L)
                    val current = MediaPlaybackBridge.snapshot
                    MediaPlaybackBridge.snapshot = current.copy(
                        positionMs = targetMs,
                        positionUpdatedRealtimeMs = SystemClock.elapsedRealtime()
                    )
                    updateSessionPlaybackState(MediaPlaybackBridge.snapshot)
                    MediaPlaybackBridge.onMediaAction?.invoke("seekto", targetMs / 1000.0)
                }

                override fun onRewind() {
                    val current = MediaPlaybackBridge.snapshot
                    val estimatedPos = estimateCurrentPositionMs(current)
                    val targetMs = (estimatedPos - SEEK_STEP_MS).coerceAtLeast(0L)
                    MediaPlaybackBridge.snapshot = current.copy(
                        positionMs = targetMs,
                        positionUpdatedRealtimeMs = SystemClock.elapsedRealtime()
                    )
                    updateSessionPlaybackState(MediaPlaybackBridge.snapshot)
                    MediaPlaybackBridge.onMediaAction?.invoke("seekbackward", targetMs / 1000.0)
                }

                override fun onFastForward() {
                    val current = MediaPlaybackBridge.snapshot
                    val estimatedPos = estimateCurrentPositionMs(current)
                    val maxPos = if (current.durationMs > 0L) current.durationMs else Long.MAX_VALUE
                    val targetMs = (estimatedPos + SEEK_STEP_MS).coerceAtMost(maxPos)
                    MediaPlaybackBridge.snapshot = current.copy(
                        positionMs = targetMs,
                        positionUpdatedRealtimeMs = SystemClock.elapsedRealtime()
                    )
                    updateSessionPlaybackState(MediaPlaybackBridge.snapshot)
                    MediaPlaybackBridge.onMediaAction?.invoke("seekforward", targetMs / 1000.0)
                }
            })
        }

        sessionToken = mediaSession.sessionToken
        MediaPlaybackBridge.activeService = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent != null) {
            MediaButtonReceiver.handleIntent(mediaSession, intent)
        }

        val mustStartForeground = intent?.getBooleanExtra(EXTRA_START_FOREGROUND, false) == true
        if (mustStartForeground && !isInForeground) {
            // Satisfy Android's strict 5-second startForeground() contract immediately
            val snapshot = MediaPlaybackBridge.snapshot
            promoteToForeground(buildMediaNotification(snapshot, forceOngoing = true))
        }

        when (intent?.action) {
            ACTION_PREVIOUS -> MediaPlaybackBridge.onMediaAction?.invoke("previoustrack", null)
            ACTION_PLAY_PAUSE -> {
                val isPlaying = MediaPlaybackBridge.snapshot.playbackState == "playing"
                MediaPlaybackBridge.onMediaAction?.invoke(if (isPlaying) "pause" else "play", null)
            }
            ACTION_NEXT -> MediaPlaybackBridge.onMediaAction?.invoke("nexttrack", null)
            ACTION_DISMISSED -> {
                MediaPlaybackBridge.onNotificationDismissed?.invoke()
                stopAndClearNotification()
            }
            ACTION_STOP -> {
                stopAndClearNotification()
            }
            else -> {
                renderCurrentSnapshot()
            }
        }

        return START_NOT_STICKY
    }

    override fun onGetRoot(
        clientPackageName: String,
        clientUid: Int,
        rootHints: Bundle?
    ): BrowserRoot {
        return BrowserRoot(MEDIA_ROOT_ID, null)
    }

    override fun onLoadChildren(
        parentId: String,
        result: Result<MutableList<MediaBrowserCompat.MediaItem>>
    ) {
        val items = mutableListOf<MediaBrowserCompat.MediaItem>()
        val snap = MediaPlaybackBridge.snapshot
        if (parentId == MEDIA_ROOT_ID && (snap.title.isNotEmpty() || snap.artist.isNotEmpty())) {
            val description = MediaDescriptionCompat.Builder()
                .setMediaId("pawtify_current_track")
                .setTitle(snap.title.ifEmpty { getString(R.string.app_name) })
                .setSubtitle(snap.artist)
                .setIconBitmap(snap.artworkBitmap ?: defaultArtworkBitmap)
                .build()
            items.add(
                MediaBrowserCompat.MediaItem(
                    description,
                    MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
                )
            )
        }
        result.sendResult(items)
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // WebView audio stops when the task is swiped from Recents; clear the island pill cleanly
        stopAndClearNotification()
    }

    override fun onDestroy() {
        if (MediaPlaybackBridge.activeService === this) {
            MediaPlaybackBridge.activeService = null
        }
        isInForeground = false
        mediaSession.isActive = false
        mediaSession.release()
        super.onDestroy()
    }

    fun renderCurrentSnapshot() {
        val snap = MediaPlaybackBridge.snapshot
        if (snap.playbackState == "none") {
            stopAndClearNotification()
            return
        }
        if (snap.playbackState != "playing" && snap.title.isEmpty() && snap.artist.isEmpty()) {
            stopAndClearNotification()
            return
        }

        ensureMediaChannel(this)
        if (!mediaSession.isActive) {
            mediaSession.isActive = true
        }

        updateSessionMetadata(snap)
        updateSessionPlaybackState(snap)

        val isPlaying = snap.playbackState == "playing"
        val notification = buildMediaNotification(snap, forceOngoing = isPlaying)

        if (isPlaying) {
            if (!isInForeground) {
                promoteToForeground(notification)
            } else {
                // Explicitly notify so Android SystemUI & Dynamic Island immediately redraw
                // updated track thumbnails and metadata without holding onto stale artwork.
                notificationManager.notify(MEDIA_NOTIFICATION_ID, notification)
            }
        } else {
            // Detach foreground so the paused card can be swiped away naturally
            if (isInForeground) {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
                isInForeground = false
            }
            notificationManager.notify(MEDIA_NOTIFICATION_ID, notification)
        }
    }

    fun updateSessionPositionOnly() {
        val snap = MediaPlaybackBridge.snapshot
        if (!mediaSession.isActive) return
        updateSessionMetadata(snap)
        updateSessionPlaybackState(snap)
    }

    fun stopAndClearNotification() {
        mediaSession.isActive = false
        if (isInForeground) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            isInForeground = false
        }
        notificationManager.cancel(MEDIA_NOTIFICATION_ID)
        stopSelf()
    }

    private fun promoteToForeground(notification: Notification) {
        val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        } else {
            0
        }
        runCatching {
            ServiceCompat.startForeground(
                this,
                MEDIA_NOTIFICATION_ID,
                notification,
                serviceType
            )
            isInForeground = true
        }.onFailure {
            // Fallback if system rejects foreground promotion in background
            notificationManager.notify(MEDIA_NOTIFICATION_ID, notification)
        }
    }

    private fun ensureMediaChannel() {
        ensureMediaChannel(this)
    }

    private fun resolveNotificationArtwork(snap: MediaPlaybackBridge.Snapshot): Bitmap? {
        val loaded = snap.artworkBitmap
        if (loaded != null && !loaded.isRecycled) return loaded
        // Only fall back to the Pawtify logo when there is no real track thumbnail URL or loading failed.
        // While a real track thumbnail is in flight, avoid locking SystemUI onto the dummy logo.
        if (snap.artworkUrl.isEmpty() || snap.artworkLoadFailed) {
            return defaultArtworkBitmap
        }
        return null
    }

    private fun updateSessionMetadata(snap: MediaPlaybackBridge.Snapshot) {
        val displayTitle = snap.title.ifEmpty { getString(R.string.app_name) }
        val displayArtist = snap.artist.ifEmpty { getString(R.string.media_now_playing) }
        val artwork = resolveNotificationArtwork(snap)
        val hasRealArtwork = snap.artworkBitmap != null && !snap.artworkBitmap.isRecycled
        val dynamicMediaId =
            "pawtify_${displayTitle.hashCode()}_${displayArtist.hashCode()}_${snap.artworkUrl.hashCode()}_${if (hasRealArtwork) 1 else 0}"

        val metadataBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, dynamicMediaId)
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, displayTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, displayTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, displayArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, displayArtist)

        if (snap.album.isNotEmpty()) {
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_ALBUM, snap.album)
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_DESCRIPTION, snap.album)
        }
        if (snap.durationMs > 0L) {
            metadataBuilder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, snap.durationMs)
        }
        if (snap.artworkUrl.isNotEmpty()) {
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ART_URI, snap.artworkUrl)
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_ART_URI, snap.artworkUrl)
            metadataBuilder.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON_URI, snap.artworkUrl)
        }
        if (artwork != null) {
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artwork)
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, artwork)
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, artwork)
        }

        mediaSession.setMetadata(metadataBuilder.build())
    }

    private fun updateSessionPlaybackState(snap: MediaPlaybackBridge.Snapshot) {
        val stateCode = when (snap.playbackState) {
            "playing" -> PlaybackStateCompat.STATE_PLAYING
            "paused" -> PlaybackStateCompat.STATE_PAUSED
            else -> PlaybackStateCompat.STATE_NONE
        }
        val speed = if (snap.playbackState == "playing") snap.playbackRate else 0f
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SEEK_TO or
            PlaybackStateCompat.ACTION_REWIND or
            PlaybackStateCompat.ACTION_FAST_FORWARD or
            PlaybackStateCompat.ACTION_STOP

        val playbackState = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(stateCode, snap.positionMs, speed, snap.positionUpdatedRealtimeMs)
            .build()

        mediaSession.setPlaybackState(playbackState)
    }

    private fun buildMediaNotification(
        snap: MediaPlaybackBridge.Snapshot,
        forceOngoing: Boolean
    ): Notification {
        val isPlaying = snap.playbackState == "playing"
        val displayTitle = snap.title.ifEmpty { getString(R.string.app_name) }
        val displayArtist = snap.artist.ifEmpty { getString(R.string.media_now_playing) }
        val artwork = resolveNotificationArtwork(snap)

        val tickerText = if (displayArtist.isNotEmpty()) {
            "$displayTitle - $displayArtist"
        } else {
            displayTitle
        }

        val subText = snap.album.ifEmpty {
            if (isPlaying) getString(R.string.media_now_playing) else null
        }

        val playPauseIcon = if (isPlaying) {
            R.drawable.ic_media_pause_vec
        } else {
            R.drawable.ic_media_play_vec
        }
        val playPauseLabel = getString(
            if (isPlaying) R.string.media_action_pause else R.string.media_action_play
        )

        val dismissPendingIntent = createServiceActionPendingIntent(ACTION_DISMISSED, 104)
        val prevPendingIntent = createServiceActionPendingIntent(ACTION_PREVIOUS, 101)
        val playPausePendingIntent = createServiceActionPendingIntent(ACTION_PLAY_PAUSE, 102)
        val nextPendingIntent = createServiceActionPendingIntent(ACTION_NEXT, 103)

        val builder = NotificationCompat.Builder(this, MEDIA_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(displayTitle)
            .setContentText(displayArtist)
            .setSubText(subText)
            .setTicker(tickerText)
            .setContentIntent(createOpenAppPendingIntent())
            .setDeleteIntent(dismissPendingIntent)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(forceOngoing)
            .setColor(ContextCompat.getColor(this, R.color.spotify_green))
            .setColorized(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(
                R.drawable.ic_media_previous_vec,
                getString(R.string.media_action_previous),
                prevPendingIntent
            )
            .addAction(
                playPauseIcon,
                playPauseLabel,
                playPausePendingIntent
            )
            .addAction(
                R.drawable.ic_media_next_vec,
                getString(R.string.media_action_next),
                nextPendingIntent
            )
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
                    .setShowCancelButton(true)
                    .setCancelButtonIntent(dismissPendingIntent)
            )

        if (artwork != null) {
            builder.setLargeIcon(artwork)
        }

        // Compact status-bar pill label for Android 16+ / OEM island parsers that read shortCriticalText
        val shortLabel = displayTitle.take(18)
        builder.extras.putString("android.shortCriticalText", shortLabel)

        return builder.build()
    }

    private fun createOpenAppPendingIntent(): PendingIntent {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            MEDIA_NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createServiceActionPendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, PawtifyMediaPlaybackService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun estimateCurrentPositionMs(snap: MediaPlaybackBridge.Snapshot): Long {
        if (snap.playbackState != "playing") return snap.positionMs
        val elapsed = (SystemClock.elapsedRealtime() - snap.positionUpdatedRealtimeMs).coerceAtLeast(0L)
        val estimated = snap.positionMs + (elapsed * snap.playbackRate).toLong()
        return if (snap.durationMs > 0L) estimated.coerceIn(0L, snap.durationMs) else estimated
    }

    private fun decodeDefaultAppIcon(): Bitmap? {
        return runCatching {
            BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
                ?: ContextCompat.getDrawable(this, R.mipmap.ic_launcher)?.let { drawable ->
                    val width = drawable.intrinsicWidth.coerceAtLeast(192)
                    val height = drawable.intrinsicHeight.coerceAtLeast(192)
                    Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { bmp ->
                        val canvas = Canvas(bmp)
                        drawable.setBounds(0, 0, canvas.width, canvas.height)
                        drawable.draw(canvas)
                    }
                }
        }.getOrNull()
    }
}
