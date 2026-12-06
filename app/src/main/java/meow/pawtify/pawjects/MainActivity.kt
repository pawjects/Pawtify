package meow.pawtify.pawjects

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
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
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

/**
 * Main Activity hosting the Pawtify web application inside an edge-to-edge Android WebView.
 *
 * Launches directly into the AMOLED web view without a splash screen and bridges the web app's
 * own Web Notifications and `navigator.mediaSession` playback notifications so they appear
 * naturally just like in Chrome — without forcing notifications on startup.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        const val TARGET_WEB_URL = "https://pawtify-meow.vercel.app/"
        private const val TRUSTED_HOST = "pawtify-meow.vercel.app"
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
            notificationPermissionDeniedThisSession = !isGranted
            val permissionResult = if (isGranted) "granted" else "denied"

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
            if (isGranted && pending != null) {
                webNotificationManager.postWebNotification(
                    pending.title,
                    pending.body,
                    pending.iconUrl,
                    pending.tag,
                    pending.ongoing
                )
            }

            // Deliver any queued active media playback notification
            webNotificationManager.onNotificationPermissionResult(isGranted)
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
            onMediaAction = { action, seekTimeSeconds ->
                dispatchMediaActionToWebApp(action, seekTimeSeconds)
            }
        )

        setupEdgeToEdgeInsets()
        setupWebView()
        setupBackNavigation()

        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val clickedTag = intent?.getStringExtra(WebNotificationManager.EXTRA_NOTIFICATION_TAG)
        if (!clickedTag.isNullOrEmpty() && ::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.__pawtifyOnNotificationClick && window.__pawtifyOnNotificationClick(${JSONObject.quote(clickedTag)});",
                null
            )
        }

        val appLinkData = intent?.data
        if (appLinkData != null && "https".equals(appLinkData.scheme, ignoreCase = true)
            && TRUSTED_HOST.equals(appLinkData.host, ignoreCase = true)
        ) {
            webView.loadUrl(appLinkData.toString())
        } else {
            val defaultUrl = runCatching { getString(R.string.target_web_url) }.getOrDefault(TARGET_WEB_URL)
            if (webView.url.isNullOrEmpty()) {
                webView.loadUrl(defaultUrl)
            }
        }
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

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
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

    /**
     * Injects idempotent Chrome-parity polyfills inside WebView for:
     * 1. `window.Notification` and `ServiceWorkerRegistration.prototype.showNotification`
     * 2. `navigator.mediaSession` observer & action dispatcher
     */
    private fun injectWebAppBridges(view: WebView?) {
        view?.evaluateJavascript(
            """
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
                        window.AndroidBridge.showWebNotification(this.title, this.body, this.icon, this.tag);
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
                // 2. Chrome-Parity navigator.mediaSession Observer & Dispatcher
                // -----------------------------------------------------------------
                var mediaHandlers = Object.create(null);

                window.__pawtifyDispatchMediaAction = function(action, seekTime) {
                    try {
                        var handler = mediaHandlers[action];
                        if (typeof handler === 'function') {
                            if (action === 'seekto' && typeof seekTime === 'number') {
                                handler({ action: 'seekto', seekTime: seekTime, fastSeek: false });
                            } else if ((action === 'seekbackward' || action === 'seekforward')) {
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
                        } else if (action === 'pause' && typeof window.onAndroidPause === 'function') {
                            window.onAndroidPause();
                        } else if (action === 'nexttrack' && typeof window.onAndroidNext === 'function') {
                            window.onAndroidNext();
                        } else if (action === 'previoustrack' && typeof window.onAndroidPrevious === 'function') {
                            window.onAndroidPrevious();
                        } else if (action === 'stop' && typeof window.onAndroidPause === 'function') {
                            window.onAndroidPause();
                        }
                    } catch (e) {}
                };

                function pickBestArtwork(artworkList) {
                    if (!Array.isArray(artworkList) || artworkList.length === 0) return '';
                    var best = artworkList[artworkList.length - 1];
                    return best && best.src ? resolveAbsoluteUrl(best.src) : '';
                }

                if (navigator && 'mediaSession' in navigator && typeof MediaSession !== 'undefined' && MediaSession.prototype) {
                    var proto = MediaSession.prototype;

                    var metaDesc = Object.getOwnPropertyDescriptor(proto, 'metadata');
                    if (metaDesc && metaDesc.set && metaDesc.configurable) {
                        Object.defineProperty(proto, 'metadata', {
                            get: metaDesc.get,
                            set: function(value) {
                                metaDesc.set.call(this, value);
                                try {
                                    if (value) {
                                        window.AndroidBridge.onMediaSessionMetadata(
                                            String(value.title || ''),
                                            String(value.artist || ''),
                                            String(value.album || ''),
                                            pickBestArtwork(value.artwork)
                                        );
                                    }
                                } catch (e) {}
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
                        proto.setPositionState = function(stateObj) {
                            try {
                                if (stateObj && typeof stateObj === 'object') {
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
                }
            })();
            """.trimIndent(),
            null
        )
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

    private fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun getWebNotificationPermissionState(): String {
        if (hasNotificationPermission()) return "granted"
        return if (notificationPermissionDeniedThisSession) "denied" else "default"
    }

    /**
     * Prompts for Android 13+ notification permission ONLY when requested by the web app
     * or when the web app first pushes an active notification.
     */
    fun requestNotificationPermissionOnPrompt() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val permission = Manifest.permission.POST_NOTIFICATIONS
            if (!hasNotificationPermission()) {
                requestNotificationPermissionLauncher.launch(permission)
                return
            }
        }
        if (::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.__pawtifyResolveNotificationPermission && window.__pawtifyResolveNotificationPermission('granted');",
                null
            )
        }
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
                data = android.net.Uri.fromParts("package", packageName, null)
            }
        }
        runCatching { startActivity(intent) }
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
