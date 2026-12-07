package meow.pawtify.pawjects

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * Main Activity hosting the Pawtify web application inside an edge-to-edge Android WebView.
 *
 * Injects full document-start Web Notifications and `navigator.mediaSession` / `MediaMetadata`
 * polyfills so Pawtify (including the live hosted site) always pushes track metadata, artwork,
 * playback state, and live progress to [PawtifyMediaPlaybackService] for system notifications
 * and Dynamic Island / Live Capsule display.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        const val TARGET_WEB_URL = "https://pawtify-meow.vercel.app/"
        private const val TRUSTED_HOST = "pawtify-meow.vercel.app"
        private const val PREFS_NAME = "pawtify_android_prefs"
        private const val KEY_PROMPTED_NOTIFICATIONS = "prompted_notifications_once"
    }

    private data class PendingWebNotification(
        val title: String,
        val body: String,
        val iconUrl: String?,
        val tag: String?,
        val ongoing: Boolean = false
    )

    private lateinit var webView: BackgroundWebView
    private lateinit var webNotificationManager: WebNotificationManager

    private var pendingWebNotification: PendingWebNotification? = null
    private var notificationPermissionDeniedThisSession = false

    private val requestNotificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { isGranted ->
            val effectiveGranted = isGranted || hasNotificationPermission()
            notificationPermissionDeniedThisSession = !effectiveGranted
            val permissionResult = if (effectiveGranted) "granted" else "denied"

            // Resolve any pending JS Notification.requestPermission() promises
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.__pawtifyResolveNotificationPermission && window.__pawtifyResolveNotificationPermission(${JSONObject.quote(permissionResult)});",
                    null
                )
            }

            // Deliver any queued web notification
            val pending = pendingWebNotification
            pendingWebNotification = null
            if (effectiveGranted && pending != null) {
                webNotificationManager.postWebNotification(
                    pending.title,
                    pending.body,
                    pending.iconUrl,
                    pending.tag,
                    pending.ongoing
                )
            }

            // Deliver any queued active media playback notification
            webNotificationManager.onNotificationPermissionResult(effectiveGranted)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        // True edge-to-edge rendering BEFORE setContentView()
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        super.onCreate(savedInstanceState)

        // Soft input mode: default hidden upon launch and resume
        window.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
        )

        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        webNotificationManager = WebNotificationManager(
            context = this,
            hasNotificationPermission = { hasNotificationPermission() },
            onRequestPermissionForMedia = { requestNotificationPermissionOnPrompt() },
            onRequestTrackMetadataFromWeb = { requestTrackMetadataSyncFromWebApp() },
            onMediaAction = { action, seekTimeSeconds ->
                dispatchMediaActionToWebApp(action, seekTimeSeconds)
            }
        )

        // Register notification channels immediately so Android Settings -> Notifications
        // always shows Pawtify's Media Playback & Web Notification channels cleanly.
        webNotificationManager.ensureChannelsCreated()

        setupEdgeToEdgeInsets()
        setupWebView()
        setupBackNavigation()

        // Ensure Android 13+ runtime POST_NOTIFICATIONS permission is requested cleanly once
        // if not yet granted so both App Info -> Permissions and Notifications stay in sync.
        ensureNotificationPermissionOnFirstLaunch()

        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val grantedNow = hasNotificationPermission()
        if (grantedNow) {
            notificationPermissionDeniedThisSession = false
        }
        if (::webNotificationManager.isInitialized) {
            webNotificationManager.onAppResumed(grantedNow)
        }
        if (::webView.isInitialized && grantedNow) {
            webView.evaluateJavascript(
                "window.__pawtifyResolveNotificationPermission && window.__pawtifyResolveNotificationPermission('granted');",
                null
            )
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun ensureNotificationPermissionOnFirstLaunch() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val runtimeGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (runtimeGranted) return

        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_PROMPTED_NOTIFICATIONS, false)) {
            prefs.edit().putBoolean(KEY_PROMPTED_NOTIFICATIONS, true).apply()
            requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val clickedTag = intent?.getStringExtra(WebNotificationManager.EXTRA_NOTIFICATION_TAG)
        if (!clickedTag.isNullOrEmpty() && ::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.__pawtifyOnNotificationClick && window.__pawtifyOnNotificationClick(${JSONObject.quote(clickedTag)});",
                null
            )
        }

        val hotlinkUrl = resolveHotlinkUrl(intent)
        if (hotlinkUrl != null) {
            webView.loadUrl(hotlinkUrl)
            return
        }

        val defaultUrl = runCatching { getString(R.string.target_web_url) }.getOrDefault(TARGET_WEB_URL)
        if (webView.url.isNullOrEmpty()) {
            webView.loadUrl(defaultUrl)
        }
    }

    /**
     * Resolves incoming hotlinks (`https://pawtify-meow.vercel.app/...`, `http://pawtify-meow.vercel.app/...`,
     * or `pawtify://...`) into a safe canonical HTTPS URL for the WebView.
     */
    private fun resolveHotlinkUrl(intent: Intent?): String? {
        val uri = intent?.data ?: return null
        return normalizePawtifyHotlink(uri)
    }

    private fun normalizePawtifyHotlink(uri: Uri): String? {
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase().orEmpty()

        if ((scheme == "https" || scheme == "http") && host == TRUSTED_HOST) {
            return uri.buildUpon().scheme("https").build().toString()
        }

        if (scheme == "pawtify") {
            val builder = Uri.Builder()
                .scheme("https")
                .authority(TRUSTED_HOST)
            val combinedPath = buildString {
                if (host.isNotEmpty() && host != TRUSTED_HOST) {
                    append('/').append(host)
                }
                val rawPath = uri.encodedPath.orEmpty()
                if (rawPath.isNotEmpty()) {
                    if (!rawPath.startsWith("/")) append('/')
                    append(rawPath)
                }
            }.ifEmpty { "/" }
            builder.encodedPath(combinedPath)
            uri.encodedQuery?.let { builder.encodedQuery(it) }
            uri.encodedFragment?.let { builder.encodedFragment(it) }
            return builder.build().toString()
        }

        return null
    }

    /**
     * Sets insets for system bars, strictly setting bottom padding to 0
     * so the webapp extends completely behind the transparent navigation bar.
     */
    private fun setupEdgeToEdgeInsets() {
        val rootContainer = findViewById<View>(R.id.rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            // Bottom padding is 0 so the web app controls sit flush above the transparent nav bar
            view.setPadding(insets.left, insets.top, insets.right, 0)
            windowInsets
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.black))
        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false

        webView.addJavascriptInterface(WebAppInterface(this), "AndroidBridge")

        // Install document-start script BEFORE any web page script runs so
        // window.Notification, window.MediaMetadata, and navigator.mediaSession exist
        // immediately when Pawtify's ES modules initialize.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            runCatching {
                WebViewCompat.addDocumentStartJavaScript(
                    webView,
                    buildBridgeBootstrapScript(),
                    setOf("*")
                )
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()

                // Normalize http://pawtify-meow.vercel.app or pawtify:// hotlinks inside this WebView
                if ((scheme == "http" && TRUSTED_HOST.equals(uri.host, ignoreCase = true)) || scheme == "pawtify") {
                    val normalized = normalizePawtifyHotlink(uri)
                    if (normalized != null) {
                        view?.loadUrl(normalized)
                        return true
                    }
                }

                // Handle Android intent:// URIs safely without ERR_UNKNOWN_URL_SCHEME
                if (scheme == "intent") {
                    runCatching {
                        val parsed = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                        val targetUri = parsed.data
                        val hotlink = targetUri?.let { normalizePawtifyHotlink(it) }
                        if (hotlink != null) {
                            view?.loadUrl(hotlink)
                            return true
                        }
                        val fallbackUrl = parsed.getStringExtra("browser_fallback_url")
                        if (!fallbackUrl.isNullOrBlank()) {
                            val fallbackHotlink = normalizePawtifyHotlink(Uri.parse(fallbackUrl))
                            view?.loadUrl(fallbackHotlink ?: fallbackUrl)
                            return true
                        }
                        startActivity(parsed)
                    }
                    return true
                }

                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                injectWebAppBridges(view)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                injectWebAppBridges(view)
                view?.evaluateJavascript(
                    """
                    (function() {
                        window.isAndroidContainer = true;
                        if (typeof window.onAndroidReady === 'function') {
                            try { window.onAndroidReady(); } catch (e) {}
                        }
                    })();
                    """.trimIndent(),
                    null
                )
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                super.onReceivedError(view, request, error)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host
                if (TRUSTED_HOST.equals(originHost, ignoreCase = true)) {
                    val allowedResources = request.resources.filter { resource ->
                        resource == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID ||
                            resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                    }.toTypedArray()
                    if (allowedResources.isNotEmpty()) {
                        request.grant(allowedResources)
                        return
                    }
                }
                request.deny()
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                return super.onConsoleMessage(consoleMessage)
            }
        }
    }

    private fun injectWebAppBridges(view: WebView?) {
        view?.evaluateJavascript(buildBridgeBootstrapScript(), null)
    }

    /**
     * Builds the idempotent Chrome-parity polyfill script for Android WebView:
     * 1. `window.Notification` & `ServiceWorkerRegistration.prototype.showNotification`
     * 2. Complete `window.MediaMetadata` & `navigator.mediaSession` polyfill (Android WebView
     *    does not implement `navigator.mediaSession` natively, so polyfilling it ensures both
     *    the live hosted web app and local assets push track metadata, artwork, playback state,
     *    position state, and transport action handlers to Android!).
     * 3. DOM metadata fallback (`window.__pawtifySyncTrackFromDom`) so even resumed tracks
     *    always supply title, artist, and cover art to the Dynamic Island notification.
     */
    private fun buildBridgeBootstrapScript(): String {
        return """
            (function() {
                if (window.__pawtifyBridgeInstalled || !window.AndroidBridge) return;
                window.__pawtifyBridgeInstalled = true;
                window.isAndroidContainer = true;

                // -----------------------------------------------------------------
                // 1. Web Notifications API & ServiceWorker showNotification Bridge
                // -----------------------------------------------------------------
                var pendingPermissionResolvers = [];
                var activeNotificationsByTag = Object.create(null);

                window.__pawtifyResolveNotificationPermission = function(status) {
                    var resolvers = pendingPermissionResolvers.splice(0, pendingPermissionResolvers.length);
                    for (var i = 0; i < resolvers.length; i++) {
                        try { resolvers[i](status); } catch (e) {}
                    }
                };

                window.__pawtifyOnNotificationClick = function(tag) {
                    var n = activeNotificationsByTag[tag];
                    if (n && typeof n.onclick === 'function') {
                        try { n.onclick({ target: n }); } catch (e) {}
                    }
                };

                function resolveAbsoluteUrl(url) {
                    if (!url || typeof url !== 'string') return '';
                    try {
                        return new URL(url, window.location.href).href;
                    } catch (e) {
                        return url;
                    }
                }

                function PawtifyNotification(title, options) {
                    options = options || {};
                    this.title = String(title || '');
                    this.body = options.body ? String(options.body) : '';
                    this.icon = options.icon ? resolveAbsoluteUrl(options.icon) : '';
                    this.tag = options.tag ? String(options.tag) : ('pawtify_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
                    this.data = options.data || null;
                    this.onclick = null;
                    this.onclose = null;
                    this.onshow = null;
                    this.onerror = null;

                    activeNotificationsByTag[this.tag] = this;

                    try {
                        if (options.ongoing && typeof window.AndroidBridge.showLiveNotification === 'function') {
                            window.AndroidBridge.showLiveNotification(this.title, this.body, this.icon, this.tag);
                        } else {
                            window.AndroidBridge.showWebNotification(this.title, this.body, this.icon, this.tag);
                        }
                        var self = this;
                        setTimeout(function() {
                            if (typeof self.onshow === 'function') {
                                try { self.onshow({ target: self }); } catch (e) {}
                            }
                        }, 0);
                    } catch (e) {
                        if (typeof this.onerror === 'function') {
                            try { this.onerror(e); } catch (err) {}
                        }
                    }
                }

                PawtifyNotification.prototype.close = function() {
                    try {
                        window.AndroidBridge.closeWebNotification(this.tag);
                        delete activeNotificationsByTag[this.tag];
                        if (typeof this.onclose === 'function') {
                            this.onclose({ target: this });
                        }
                    } catch (e) {}
                };

                Object.defineProperty(PawtifyNotification, 'permission', {
                    get: function() {
                        try {
                            return String(window.AndroidBridge.getNotificationPermission() || 'default');
                        } catch (e) {
                            return 'default';
                        }
                    },
                    configurable: true
                });

                PawtifyNotification.requestPermission = function(callback) {
                    return new Promise(function(resolve) {
                        var finish = function(result) {
                            if (typeof callback === 'function') {
                                try { callback(result); } catch (e) {}
                            }
                            resolve(result);
                        };
                        var current = PawtifyNotification.permission;
                        if (current === 'granted') {
                            finish('granted');
                            return;
                        }
                        pendingPermissionResolvers.push(finish);
                        try {
                            window.AndroidBridge.requestNotificationPermission();
                        } catch (e) {
                            finish('denied');
                        }
                    });
                };

                try {
                    window.Notification = PawtifyNotification;
                } catch (e) {}

                if (typeof ServiceWorkerRegistration !== 'undefined' && ServiceWorkerRegistration.prototype) {
                    var origShowNotification = ServiceWorkerRegistration.prototype.showNotification;
                    ServiceWorkerRegistration.prototype.showNotification = function(title, options) {
                        options = options || {};
                        try {
                            var icon = options.icon ? resolveAbsoluteUrl(options.icon) : '';
                            var tag = options.tag ? String(options.tag) : '';
                            window.AndroidBridge.showWebNotification(
                                String(title || ''),
                                options.body ? String(options.body) : '',
                                icon,
                                tag
                            );
                            return Promise.resolve();
                        } catch (e) {
                            if (typeof origShowNotification === 'function') {
                                return origShowNotification.call(this, title, options);
                            }
                            return Promise.reject(e);
                        }
                    };
                }

                // -----------------------------------------------------------------
                // 2. Native Android ShareSheet Polyfill (`navigator.share` / `canShare`)
                // -----------------------------------------------------------------
                if (typeof navigator !== 'undefined' && typeof window.AndroidBridge.shareContent === 'function') {
                    var androidNativeShare = function(shareData) {
                        return new Promise(function(resolve, reject) {
                            if (!shareData || typeof shareData !== 'object') {
                                reject(new TypeError('Share data must be an object'));
                                return;
                            }
                            var title = shareData.title != null ? String(shareData.title) : '';
                            var text = shareData.text != null ? String(shareData.text) : '';
                            var url = shareData.url != null ? resolveAbsoluteUrl(String(shareData.url)) : '';
                            if (!title && !text && !url) {
                                reject(new TypeError('No shareable content provided'));
                                return;
                            }
                            try {
                                var launched = window.AndroidBridge.shareContent(title, text, url);
                                if (launched) {
                                    resolve();
                                } else {
                                    reject(new Error('Android ShareSheet unavailable'));
                                }
                            } catch (err) {
                                reject(err);
                            }
                        });
                    };

                    var androidNativeCanShare = function(shareData) {
                        if (!shareData) return true;
                        if (typeof shareData !== 'object') return false;
                        return !!(shareData.title || shareData.text || shareData.url);
                    };

                    try {
                        Object.defineProperty(navigator, 'share', {
                            value: androidNativeShare,
                            configurable: true,
                            writable: true
                        });
                        Object.defineProperty(navigator, 'canShare', {
                            value: androidNativeCanShare,
                            configurable: true,
                            writable: true
                        });
                    } catch (e) {
                        try {
                            navigator.share = androidNativeShare;
                            navigator.canShare = androidNativeCanShare;
                        } catch (err) {}
                    }
                }

                // -----------------------------------------------------------------
                // 3. Full MediaMetadata & navigator.mediaSession Polyfill / Bridge
                // -----------------------------------------------------------------
                var mediaHandlers = Object.create(null);

                function isDummyLogoUrl(url) {
                    if (!url || typeof url !== 'string') return true;
                    var lower = url.toLowerCase();
                    return (
                        lower.indexOf('/assets/pawtify.png') !== -1 ||
                        lower.indexOf('/assets/icon-') !== -1 ||
                        lower.indexOf('apple-touch-icon') !== -1 ||
                        lower.indexOf('favicon.ico') !== -1
                    );
                }

                function buildYouTubeFallbackThumb(songId) {
                    if (!songId || typeof songId !== 'string') return '';
                    var clean = songId.trim();
                    if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) {
                        return 'https://i.ytimg.com/vi/' + clean + '/hqdefault.jpg';
                    }
                    return '';
                }

                function findTrackArtworkFromStateOrDom() {
                    try {
                        var song = window.pawtifyState && window.pawtifyState.currentSong;
                        if (song) {
                            var candidate = song.coverUrl || song.thumbnail || '';
                            if (candidate) {
                                var abs = resolveAbsoluteUrl(candidate);
                                if (abs && !isDummyLogoUrl(abs)) return abs;
                            }
                            var ytFallback = buildYouTubeFallbackThumb(song.id);
                            if (ytFallback) return ytFallback;
                        }
                    } catch (e) {}

                    try {
                        var imgs = document.querySelectorAll('.fs-cover, .mini-player-cover, .player-bar-cover');
                        for (var i = 0; i < imgs.length; i++) {
                            var src = imgs[i] && (imgs[i].currentSrc || imgs[i].src);
                            if (src) {
                                var absImg = resolveAbsoluteUrl(src);
                                if (absImg && !isDummyLogoUrl(absImg)) return absImg;
                            }
                        }
                    } catch (e) {}

                    return '';
                }

                function pickBestArtwork(artworkList) {
                    var bestReal = '';
                    var fallbackAny = '';
                    if (Array.isArray(artworkList) && artworkList.length > 0) {
                        for (var i = artworkList.length - 1; i >= 0; i--) {
                            var entry = artworkList[i];
                            if (entry && entry.src) {
                                var resolved = resolveAbsoluteUrl(entry.src);
                                if (!fallbackAny) fallbackAny = resolved;
                                if (resolved && !isDummyLogoUrl(resolved)) {
                                    bestReal = resolved;
                                    break;
                                }
                            }
                        }
                    }
                    if (bestReal) return bestReal;
                    var stateOrDomArt = findTrackArtworkFromStateOrDom();
                    return stateOrDomArt || fallbackAny || '';
                }

                function pushMetadataToAndroid(value) {
                    if (!value) return;
                    try {
                        var artUrl = pickBestArtwork(value.artwork);
                        window.AndroidBridge.onMediaSessionMetadata(
                            String(value.title || ''),
                            String(value.artist || ''),
                            String(value.album || ''),
                            artUrl
                        );
                    } catch (e) {}
                }

                // Read currently playing track metadata & real thumbnail from Pawtify state or DOM
                window.__pawtifySyncTrackFromDom = function() {
                    try {
                        var song = window.pawtifyState && window.pawtifyState.currentSong;
                        if (song && song.title) {
                            var art = findTrackArtworkFromStateOrDom();
                            window.AndroidBridge.onMediaSessionMetadata(
                                String(song.title || ''),
                                String(song.artist || 'Pawtify'),
                                String(song.album || ''),
                                art
                            );
                            return true;
                        }
                    } catch (e) {}

                    try {
                        var titleEl = document.querySelector('.fs-title, .mini-player-title, .player-bar-title');
                        var artistEl = document.querySelector('.fs-artist, .mini-player-artist, .player-bar-artist');
                        var title = titleEl ? (titleEl.textContent || '').trim() : '';
                        var artist = artistEl ? (artistEl.textContent || '').trim() : '';
                        var cover = findTrackArtworkFromStateOrDom();
                        if (title && title !== 'Not Playing') {
                            window.AndroidBridge.onMediaSessionMetadata(title, artist || 'Pawtify', '', cover);
                            return true;
                        }
                    } catch (e) {}
                    return false;
                };

                window.__pawtifyDispatchMediaAction = function(action, seekTime) {
                    try {
                        var handler = mediaHandlers[action];
                        if (typeof handler === 'function') {
                            if (action === 'seekto' && typeof seekTime === 'number') {
                                handler({ action: 'seekto', seekTime: seekTime, fastSeek: false });
                            } else if (action === 'seekbackward' || action === 'seekforward') {
                                handler({ action: action, seekOffset: 10 });
                            } else {
                                handler({ action: action });
                            }
                            return;
                        }
                        if ((action === 'seekbackward' || action === 'seekforward') && typeof seekTime === 'number' && typeof mediaHandlers['seekto'] === 'function') {
                            mediaHandlers['seekto']({ action: 'seekto', seekTime: seekTime, fastSeek: false });
                            return;
                        }
                        if (action === 'play' && typeof window.onAndroidPlay === 'function') {
                            window.onAndroidPlay();
                            return;
                        } else if (action === 'pause' && typeof window.onAndroidPause === 'function') {
                            window.onAndroidPause();
                            return;
                        } else if (action === 'nexttrack' && typeof window.onAndroidNext === 'function') {
                            window.onAndroidNext();
                            return;
                        } else if (action === 'previoustrack' && typeof window.onAndroidPrevious === 'function') {
                            window.onAndroidPrevious();
                            return;
                        } else if (action === 'stop' && typeof window.onAndroidPause === 'function') {
                            window.onAndroidPause();
                            return;
                        }

                        // Final DOM fallback if page handlers weren't registered yet
                        var selector = null;
                        if (action === 'play' || action === 'pause' || action === 'stop') {
                            selector = '[data-action="toggle-play"]';
                        } else if (action === 'nexttrack') {
                            selector = '[data-action="next-track"]';
                        } else if (action === 'previoustrack') {
                            selector = '[data-action="prev-track"]';
                        }
                        if (selector) {
                            var btn = document.querySelector(selector);
                            if (btn && typeof btn.click === 'function') btn.click();
                        }
                    } catch (e) {}
                };

                if (typeof window.MediaMetadata !== 'function') {
                    window.MediaMetadata = function MediaMetadata(init) {
                        init = init || {};
                        this.title = init.title ? String(init.title) : '';
                        this.artist = init.artist ? String(init.artist) : '';
                        this.album = init.album ? String(init.album) : '';
                        this.artwork = Array.isArray(init.artwork) ? init.artwork : [];
                    };
                }

                var hasNativeMediaSession = false;
                try {
                    hasNativeMediaSession = !!(navigator && 'mediaSession' in navigator && navigator.mediaSession && typeof MediaSession !== 'undefined' && MediaSession.prototype);
                } catch (e) {
                    hasNativeMediaSession = false;
                }

                if (hasNativeMediaSession) {
                    var proto = MediaSession.prototype;
                    var metaDesc = Object.getOwnPropertyDescriptor(proto, 'metadata');
                    if (metaDesc && metaDesc.set && metaDesc.configurable) {
                        Object.defineProperty(proto, 'metadata', {
                            get: metaDesc.get,
                            set: function(value) {
                                metaDesc.set.call(this, value);
                                pushMetadataToAndroid(value);
                            },
                            configurable: true
                        });
                    }

                    var stateDesc = Object.getOwnPropertyDescriptor(proto, 'playbackState');
                    if (stateDesc && stateDesc.set && stateDesc.configurable) {
                        Object.defineProperty(proto, 'playbackState', {
                            get: stateDesc.get,
                            set: function(value) {
                                stateDesc.set.call(this, value);
                                try {
                                    window.AndroidBridge.onMediaSessionPlaybackState(String(value || 'none'));
                                } catch (e) {}
                            },
                            configurable: true
                        });
                    }

                    if (typeof proto.setActionHandler === 'function') {
                        var origSetActionHandler = proto.setActionHandler;
                        proto.setActionHandler = function(action, handler) {
                            if (typeof handler === 'function') {
                                mediaHandlers[action] = handler;
                            } else {
                                delete mediaHandlers[action];
                            }
                            return origSetActionHandler.call(this, action, handler);
                        };
                    }

                    if (typeof proto.setPositionState === 'function') {
                        var origSetPositionState = proto.setPositionState;
                        var lastPosSentAt = 0;
                        proto.setPositionState = function(stateObj) {
                            try {
                                var now = Date.now();
                                if (stateObj && typeof stateObj === 'object' && (now - lastPosSentAt >= 900)) {
                                    lastPosSentAt = now;
                                    var durMs = (typeof stateObj.duration === 'number' && isFinite(stateObj.duration))
                                        ? Math.round(stateObj.duration * 1000) : -1;
                                    var posMs = (typeof stateObj.position === 'number' && isFinite(stateObj.position))
                                        ? Math.round(stateObj.position * 1000) : 0;
                                    var rate = (typeof stateObj.playbackRate === 'number' && isFinite(stateObj.playbackRate))
                                        ? stateObj.playbackRate : 1.0;
                                    window.AndroidBridge.onMediaSessionPositionState(durMs, posMs, rate);
                                }
                            } catch (e) {}
                            return origSetPositionState.call(this, stateObj);
                        };
                    }
                } else if (typeof navigator !== 'undefined') {
                    // Android WebView does not expose navigator.mediaSession natively:
                    // install a standards-compliant polyfill backed directly by AndroidBridge!
                    var _metadata = null;
                    var _playbackState = 'none';
                    var _lastPolyPosAt = 0;

                    var polyfillSession = {
                        setActionHandler: function(action, handler) {
                            if (typeof handler === 'function') {
                                mediaHandlers[action] = handler;
                            } else {
                                delete mediaHandlers[action];
                            }
                        },
                        setPositionState: function(stateObj) {
                            try {
                                var now = Date.now();
                                if (stateObj && typeof stateObj === 'object' && (now - _lastPolyPosAt >= 900)) {
                                    _lastPolyPosAt = now;
                                    var durMs = (typeof stateObj.duration === 'number' && isFinite(stateObj.duration))
                                        ? Math.round(stateObj.duration * 1000) : -1;
                                    var posMs = (typeof stateObj.position === 'number' && isFinite(stateObj.position))
                                        ? Math.round(stateObj.position * 1000) : 0;
                                    var rate = (typeof stateObj.playbackRate === 'number' && isFinite(stateObj.playbackRate))
                                        ? stateObj.playbackRate : 1.0;
                                    window.AndroidBridge.onMediaSessionPositionState(durMs, posMs, rate);
                                }
                            } catch (e) {}
                        }
                    };

                    Object.defineProperty(polyfillSession, 'metadata', {
                        get: function() { return _metadata; },
                        set: function(value) {
                            _metadata = value || null;
                            pushMetadataToAndroid(_metadata);
                        },
                        configurable: true
                    });

                    Object.defineProperty(polyfillSession, 'playbackState', {
                        get: function() { return _playbackState; },
                        set: function(value) {
                            _playbackState = String(value || 'none');
                            if (_playbackState === 'playing' && !_metadata) {
                                window.__pawtifySyncTrackFromDom();
                            }
                            try {
                                window.AndroidBridge.onMediaSessionPlaybackState(_playbackState);
                            } catch (e) {}
                        },
                        configurable: true
                    });

                    try {
                        Object.defineProperty(navigator, 'mediaSession', {
                            value: polyfillSession,
                            configurable: true,
                            enumerable: true
                        });
                    } catch (e) {
                        try {
                            navigator.mediaSession = polyfillSession;
                        } catch (err) {}
                    }
                }
            })();
        """.trimIndent()
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.onAndroidBackPressed ? window.onAndroidBackPressed() : null") { result ->
                    val handledByWebApp = result == "true" || result == "\"true\""
                    if (!handledByWebApp) {
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            finish()
                        }
                    }
                }
            }
        })
    }

    /**
     * Checks both Android's runtime POST_NOTIFICATIONS permission AND
     * [NotificationManagerCompat.areNotificationsEnabled] so users who enabled
     * notifications directly in System Settings -> Notifications are recognized immediately.
     */
    private fun hasNotificationPermission(): Boolean {
        val systemEnabled = NotificationManagerCompat.from(this).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return systemEnabled
        }
        val runtimeGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        return runtimeGranted || systemEnabled
    }

    fun getWebNotificationPermissionState(): String {
        if (hasNotificationPermission()) return "granted"
        return if (notificationPermissionDeniedThisSession) "denied" else "default"
    }

    /**
     * Prompts for Android 13+ notification permission when requested by the web app
     * or when active playback starts without notification permission.
     */
    fun requestNotificationPermissionOnPrompt() {
        if (hasNotificationPermission()) {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.__pawtifyResolveNotificationPermission && window.__pawtifyResolveNotificationPermission('granted');",
                    null
                )
            }
            webNotificationManager.onNotificationPermissionResult(true)
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }

        // On API < 33 when notifications are disabled in system settings, open app notification settings
        openAppNotificationSettings()
    }

    fun showWebNotificationFromPage(
        title: String,
        body: String,
        iconUrl: String?,
        tag: String?,
        ongoing: Boolean = false
    ) {
        if (!hasNotificationPermission()) {
            if (!notificationPermissionDeniedThisSession && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pendingWebNotification = PendingWebNotification(title, body, iconUrl, tag, ongoing)
                requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            return
        }
        webNotificationManager.postWebNotification(title, body, iconUrl, tag, ongoing)
    }

    fun closeWebNotificationFromPage(tag: String) {
        webNotificationManager.closeWebNotification(tag)
    }

    fun openAppNotificationSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
        }
        runCatching { startActivity(intent) }
    }

    /**
     * Launches the native Android ShareSheet (`Intent.ACTION_SEND` chooser) when requested
     * by the WebView (`navigator.share` polyfill or `AndroidBridge.shareContent`).
     */
    fun openAndroidShareSheet(title: String, text: String, url: String) {
        val shareBody = when {
            text.isNotEmpty() && url.isNotEmpty() -> {
                if (text.contains(url)) text else "$text\n$url"
            }
            url.isNotEmpty() -> url
            text.isNotEmpty() -> text
            else -> title
        }
        if (shareBody.isEmpty()) return

        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, shareBody)
            if (title.isNotEmpty()) {
                putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TITLE, title)
            }
        }
        val chooserTitle = title.ifEmpty { getString(R.string.app_name) }
        val chooser = Intent.createChooser(sendIntent, chooserTitle)
        runCatching { startActivity(chooser) }
    }

    fun onWebMediaMetadata(
        title: String?,
        artist: String?,
        album: String?,
        artworkUrl: String?
    ) {
        webNotificationManager.updateMediaMetadata(title, artist, album, artworkUrl)
    }

    fun onWebMediaPlaybackState(playbackState: String?) {
        webNotificationManager.updateMediaPlaybackState(playbackState)
    }

    fun onWebMediaPositionState(durationMs: Long, positionMs: Long, playbackRate: Float) {
        webNotificationManager.updateMediaPositionState(durationMs, positionMs, playbackRate)
    }

    private fun requestTrackMetadataSyncFromWebApp() {
        if (!::webView.isInitialized) return
        webView.evaluateJavascript(
            "window.__pawtifySyncTrackFromDom && window.__pawtifySyncTrackFromDom();",
            null
        )
    }

    private fun dispatchMediaActionToWebApp(action: String, seekTimeSeconds: Double?) {
        if (!::webView.isInitialized) return
        val seekArg = seekTimeSeconds?.toString() ?: "null"
        webView.evaluateJavascript(
            "window.__pawtifyDispatchMediaAction && window.__pawtifyDispatchMediaAction(${JSONObject.quote(action)}, $seekArg);",
            null
        )
    }

    override fun onDestroy() {
        if (::webNotificationManager.isInitialized) {
            webNotificationManager.release()
        }
        super.onDestroy()
        webView.destroy()
    }
}
