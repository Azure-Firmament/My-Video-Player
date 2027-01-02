package expo.modules.webvideobrowser

import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Environment
import android.media.MediaMetadataRetriever
import java.io.File
import java.util.UUID
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WebVideoBrowserModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WebVideoBrowser")

    // Saves one frame of an online video as a small picture. Returns "" if the server or format does not allow it.
    AsyncFunction("thumbnail") { url: String, headers: Map<String, String> ->
      val retriever = MediaMetadataRetriever()
      var result = ""
      try {
        if (url.startsWith("/")) retriever.setDataSource(url) else retriever.setDataSource(url, headers)
        val frame = retriever.getFrameAtTime(3_000_000L)
        val context = appContext.reactContext
        if (frame != null && context != null && frame.width > 0) {
          val scaled = Bitmap.createScaledBitmap(frame, 336, maxOf(1, 336 * frame.height / frame.width), true)
          val folder = File(context.filesDir, "online-thumbnails").apply { mkdirs() }
          val file = File(folder, "${UUID.randomUUID()}.jpg")
          file.outputStream().use { scaled.compress(Bitmap.CompressFormat.JPEG, 82, it) }
          result = "file://${file.absolutePath}"
        }
      } catch (error: Exception) {
        result = ""
      } finally {
        retriever.release()
      }
      result
    }

    Function("startDownload") { id: String, url: String, headers: Map<String, String>, path: String, stream: Boolean ->
      Downloads.start(id, url, headers, path, stream)
      val context = appContext.reactContext
      if (context != null) {
        val service = Intent(context, DownloadService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(service) else context.startService(service)
      }
      Unit
    }

    // Returns the estimated size and file type of a stream, or the reason it cannot be downloaded.
    AsyncFunction("planStream") { url: String, headers: Map<String, String> ->
      try {
        val plan = Streams.plan(url, headers)
        mapOf("size" to plan.size.toDouble(), "extension" to plan.extension, "error" to "")
      } catch (error: Exception) {
        val reason = if (error is IllegalStateException) error.message.orEmpty() else "The stream could not be read."
        mapOf("size" to 0.0, "extension" to "", "error" to reason)
      }
    }
    Function("downloadState") { id: String, path: String -> Downloads.state(id, path) }
    Function("pauseDownload") { id: String -> Downloads.pause(id) }
    // Differs between Android users, for example /storage/emulated/10 for a secondary user.
    Function("storageRoot") { Environment.getExternalStorageDirectory().absolutePath }
    Function("cancelDownload") { id: String, path: String -> Downloads.cancel(id, path) }

    View(WebVideoBrowserView::class) {
      Events("onVideoFound", "onPageState")

      Prop("url") { view: WebVideoBrowserView, url: String ->
        view.load(url)
      }

      Prop("desktop") { view: WebVideoBrowserView, desktop: Boolean ->
        view.setDesktop(desktop)
      }

      AsyncFunction("goBack") { view: WebVideoBrowserView ->
        view.goBack()
      }

      AsyncFunction("reload") { view: WebVideoBrowserView ->
        view.reload()
      }

      OnViewDestroys { view: WebVideoBrowserView ->
        view.release()
      }
    }
  }
}
