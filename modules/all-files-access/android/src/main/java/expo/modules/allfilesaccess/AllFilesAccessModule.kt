package expo.modules.allfilesaccess

import android.content.Intent
import android.content.ActivityNotFoundException
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.media.MediaMetadataRetriever
import android.graphics.Bitmap
import java.io.File
import java.security.MessageDigest
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AllFilesAccessModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AllFilesAccess")

    Function("isGranted") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
    }

    Function("getStorageRoots") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      val roots = linkedSetOf<String>()
      roots.add(Environment.getExternalStorageDirectory().absolutePath)
      java.io.File("/storage").listFiles()?.forEach { mount ->
        if (mount.isDirectory && mount.name != "emulated" && mount.name != "self") roots.add(mount.absolutePath)
      }
      context.getExternalFilesDirs(null).filterNotNull().forEach { appFiles ->
        val marker = "/Android/data/"
        val markerIndex = appFiles.absolutePath.indexOf(marker)
        if (markerIndex > 0) roots.add(appFiles.absolutePath.substring(0, markerIndex))
      }
      roots.toTypedArray()
    }

    AsyncFunction("listDirectory") { path: String, extensions: List<String> ->
      val directory = java.io.File(path)
      if (!directory.isDirectory) throw IllegalArgumentException("Not a readable directory: $path")
      val entries = directory.listFiles() ?: throw IllegalStateException("Could not list directory: $path")
      val allowed = extensions.map { it.trim().removePrefix(".").lowercase() }.toSet()
      entries.map { entry ->
        val isDirectory = entry.isDirectory
        val candidateVideo = allowed.contains(entry.name.substringAfterLast('.', "").lowercase())
        mapOf(
          "name" to entry.name,
          "path" to entry.canonicalPath,
          "isDirectory" to isDirectory,
          "size" to if (!isDirectory && candidateVideo) entry.length() else 0L,
          "modificationTime" to if (isDirectory || candidateVideo) (entry.lastModified() / 1000.0) else 0.0,
        )
      }
    }

    AsyncFunction("getMediaMetadata") { path: String, size: Double, modifiedTime: Double ->
      val file = File(path)
      if (!file.isFile || !file.canRead()) throw IllegalArgumentException("Video file is not readable: $path")
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      val key = "$path|${size.toLong()}|${modifiedTime.toLong()}"
      val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
      val thumbnail = File(context.cacheDir, "video-$hash.jpg")
      val retriever = MediaMetadataRetriever()
      try {
        retriever.setDataSource(file.absolutePath)
        val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.div(1000.0) ?: 0.0
        val encodedWidth = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
        val encodedHeight = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
        val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        val swapsDimensions = Math.abs(rotation % 180) == 90
        val width = if (swapsDimensions) encodedHeight else encodedWidth
        val height = if (swapsDimensions) encodedWidth else encodedHeight
        val frameRate = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE)?.toDoubleOrNull() else null
        if (!thumbnail.exists()) {
          val frame: Bitmap? = retriever.getFrameAtTime(700_000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
          frame?.let { bitmap ->
            thumbnail.outputStream().use { stream -> bitmap.compress(Bitmap.CompressFormat.JPEG, 82, stream) }
            bitmap.recycle()
          }
        }
        mapOf(
          "duration" to duration,
          "width" to width,
          "height" to height,
          "frameRate" to frameRate,
          "thumbnailUri" to if (thumbnail.exists()) "file://${thumbnail.absolutePath}" else null,
          "cacheKey" to key,
        )
      } finally {
        retriever.release()
      }
    }

    AsyncFunction("openSettings") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      val activity = appContext.currentActivity ?: throw IllegalStateException("No foreground activity")
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply { data = Uri.parse("package:${context.packageName}") }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply { data = Uri.parse("package:${context.packageName}") }
      }
      try {
        activity.startActivity(intent)
      } catch (error: ActivityNotFoundException) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) throw error
        activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
      }
    }
  }
}
