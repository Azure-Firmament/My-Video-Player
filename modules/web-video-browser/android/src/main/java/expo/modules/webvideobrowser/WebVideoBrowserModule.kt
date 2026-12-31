package expo.modules.webvideobrowser

import android.graphics.Bitmap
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
        retriever.setDataSource(url, headers)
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

    Function("startDownload") { id: String, url: String, headers: Map<String, String>, path: String ->
      Downloads.start(id, url, headers, path)
    }
    Function("downloadState") { id: String -> Downloads.state(id) }
    Function("cancelDownload") { id: String -> Downloads.cancel(id) }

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
