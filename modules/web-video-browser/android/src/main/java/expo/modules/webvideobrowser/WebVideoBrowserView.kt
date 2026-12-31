package expo.modules.webvideobrowser

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// Reports a video when it starts playing after a tap. Runs in every frame.
private const val PLAY_WATCHER = """
(function () {
  if (window.__azureWatcher) return;
  window.__azureWatcher = true;
  document.addEventListener('play', function (event) {
    var video = event.target;
    if (!video || video.tagName !== 'VIDEO') return;
    if (video.muted && video.loop) return;
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    var tries = 0;
    var attempt = function () {
      var source = video.currentSrc || video.src || '';
      if (window.AzureVideo && window.AzureVideo.played(source, window.location.href)) {
        video.pause();
        return;
      }
      tries += 1;
      if (tries < 16) setTimeout(attempt, 500);
    };
    attempt();
  }, true);
})();
"""

private const val MOBILE_VIEWPORT = """
(function () {
  var meta = document.querySelector('meta[name="viewport"]');
  if (meta && /device-width/.test(meta.content)) return;
  if (!meta) { meta = document.createElement('meta'); meta.name = 'viewport'; (document.head || document.documentElement).appendChild(meta); }
  meta.content = 'width=device-width, initial-scale=1';
})();
"""

private const val DESKTOP_VIEWPORT = """
(function () {
  var meta = document.querySelector('meta[name="viewport"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'viewport'; (document.head || document.documentElement).appendChild(meta); }
  meta.content = 'width=1280';
})();
"""

private val AD_MARKERS = listOf("doubleclick.", "googlesyndication", "imasdk.", "adservice", "/vast", "exoclick", "adsystem", "/ads/", "/preroll")

@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
class WebVideoBrowserView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onVideoFound by EventDispatcher()
  private val onPageState by EventDispatcher()

  private val lock = Any()
  private val manifests = LinkedHashSet<String>()
  private val files = LinkedHashSet<String>()
  private val referers = HashMap<String, String>()
  private var requestedUrl: String? = null
  private var released = false

  @Volatile private var lastTouchAt = 0L
  @Volatile private var lastFoundAt = 0L

  private val webView = WebView(context)
  private val defaultUserAgent: String = webView.settings.userAgentString
  // Drop the WebView markers so that sites treat this as an ordinary phone browser.
  private val mobileUserAgent = defaultUserAgent.replace("; wv", "").replace("Version/4.0 ", "")
  private val chromeVersion = Regex("Chrome/([0-9.]+)").find(defaultUserAgent)?.groupValues?.get(1) ?: "130.0.0.0"
  private val desktopUserAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$chromeVersion Safari/537.36"
  private var desktopMode = false
  @Volatile private var userAgent = mobileUserAgent
  private val watchesAllFrames = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

  private inner class Bridge {
    @JavascriptInterface
    fun played(source: String?, page: String?): Boolean = handlePlay(source.orEmpty(), page.orEmpty())
  }

  init {
    webView.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.settings.allowFileAccess = false
    webView.settings.allowContentAccess = false
    webView.settings.loadWithOverviewMode = true
    webView.settings.useWideViewPort = true
    webView.settings.userAgentString = mobileUserAgent
    webView.settings.setSupportZoom(true)
    webView.settings.builtInZoomControls = true
    webView.settings.displayZoomControls = false
    // New windows are refused, which blocks pop-ups.
    webView.settings.setSupportMultipleWindows(true)
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
    webView.addJavascriptInterface(Bridge(), "AzureVideo")
    if (watchesAllFrames) WebViewCompat.addDocumentStartJavaScript(webView, PLAY_WATCHER, setOf("*"))
    webView.setOnTouchListener { _, _ ->
      lastTouchAt = SystemClock.elapsedRealtime()
      false
    }
    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val scheme = request.url.scheme?.lowercase()
        return scheme != "http" && scheme != "https"
      }

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        remember(request)
        return null
      }

      override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
        synchronized(lock) {
          manifests.clear()
          files.clear()
          referers.clear()
        }
        report(url, true)
      }

      override fun onPageFinished(view: WebView, url: String?) {
        if (!watchesAllFrames) view.evaluateJavascript(PLAY_WATCHER, null)
        view.evaluateJavascript(if (desktopMode) DESKTOP_VIEWPORT else MOBILE_VIEWPORT, null)
        report(url, false)
      }

      override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
        report(url, false)
      }
    }
    addView(webView)
  }

  fun load(url: String) {
    if (released || url == requestedUrl) return
    requestedUrl = url
    webView.loadUrl(url)
  }

  fun setDesktop(desktop: Boolean) {
    if (released || desktop == desktopMode) return
    desktopMode = desktop
    userAgent = if (desktop) desktopUserAgent else mobileUserAgent
    webView.settings.userAgentString = userAgent
    if (requestedUrl != null) webView.reload()
  }

  fun goBack() {
    if (!released && webView.canGoBack()) webView.goBack()
  }

  fun reload() {
    if (!released) webView.reload()
  }

  fun release() {
    if (released) return
    released = true
    webView.stopLoading()
    removeView(webView)
    webView.destroy()
  }

  private fun report(url: String?, loading: Boolean) {
    onPageState(mapOf("url" to url.orEmpty(), "canGoBack" to webView.canGoBack(), "loading" to loading))
  }

  private fun isWebAddress(url: String) = url.startsWith("https://") || url.startsWith("http://")

  private fun isAd(url: String): Boolean {
    val lower = url.lowercase()
    return AD_MARKERS.any { lower.contains(it) }
  }

  private fun remember(request: WebResourceRequest) {
    val url = request.url.toString()
    if (!isWebAddress(url) || isAd(url)) return
    val path = request.url.path?.lowercase() ?: return
    val isManifest = path.endsWith(".m3u8") || path.endsWith(".mpd")
    val isFile = path.endsWith(".mp4") || path.endsWith(".webm") || path.endsWith(".mkv") || path.endsWith(".mov") || path.endsWith(".m4v")
    if (!isManifest && !isFile) return
    synchronized(lock) {
      if (isManifest) manifests.add(url) else files.add(url)
      request.requestHeaders["Referer"]?.let { referers[url] = it }
    }
  }

  private fun handlePlay(source: String, page: String): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (now - lastTouchAt > 15000) return false
    if (now - lastFoundAt < 2000) return true
    val host = Uri.parse(page).host?.lowercase().orEmpty()
    if (host == "youtu.be" || host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) return false
    if (isAd(source)) return false

    var referer: String? = null
    val url = synchronized(lock) {
      val chosen = if (isWebAddress(source)) {
        source
      } else {
        manifests.firstOrNull { it.lowercase().contains("master") } ?: manifests.firstOrNull() ?: files.lastOrNull()
      }
      if (chosen != null) referer = referers[chosen]
      chosen
    } ?: return false

    lastFoundAt = now
    val pageUri = Uri.parse(page)
    val fallbackReferer = if (isWebAddress(page)) "${pageUri.scheme}://${pageUri.authority}/" else ""
    val cookie = CookieManager.getInstance().getCookie(url).orEmpty()
    val found = mapOf("url" to url, "referer" to (referer ?: fallbackReferer), "userAgent" to userAgent, "cookie" to cookie)
    post { onVideoFound(found + ("title" to webView.title.orEmpty()) + ("page" to webView.url.orEmpty())) }
    return true
  }
}
