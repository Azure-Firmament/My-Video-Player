package expo.modules.allfilesaccess

import android.content.Intent
import android.content.ActivityNotFoundException
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.util.Rational
import android.provider.Settings
import android.provider.MediaStore
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.graphics.Bitmap
import android.Manifest
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

object LegacyPictureInPictureBridge {
  private data class State(val enabled: Boolean, val width: Int, val height: Int)
  @Volatile private var state = State(false, 16, 9)

  @JvmStatic
  fun configure(enabled: Boolean, width: Int, height: Int) {
    val supported = Build.VERSION.SDK_INT in Build.VERSION_CODES.O until Build.VERSION_CODES.S
    state = State(enabled && supported, width.takeIf { it > 0 } ?: 16, height.takeIf { it > 0 } ?: 9)
  }

  @JvmStatic
  fun onUserLeaveHint(activity: Activity) {
    val current = state
    if (!current.enabled || Build.VERSION.SDK_INT !in Build.VERSION_CODES.O until Build.VERSION_CODES.S || activity.isFinishing || activity.isInPictureInPictureMode) return
    val aspect = current.width.toDouble() / current.height.toDouble()
    val ratio = when {
      aspect > 2.39 -> Rational(239, 100)
      aspect < 100.0 / 239.0 -> Rational(100, 239)
      else -> Rational(current.width, current.height)
    }
    runCatching {
      activity.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(ratio).build())
    }
  }
}

class AllFilesAccessModule : Module() {
  private val screenshotSaveLock = Any()

  override fun definition() = ModuleDefinition {
    Name("AllFilesAccess")

    Function("isGranted") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
    }

    Function("configureLegacyPictureInPicture") { enabled: Boolean, width: Int, height: Int ->
      LegacyPictureInPictureBridge.configure(enabled, width, height)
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

    AsyncFunction("captureVideoFrame") { source: String, positionMs: Double, baseName: String ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
        val retriever = MediaMetadataRetriever()
        var bitmap: Bitmap? = null
        var savedUri: Uri? = null
        try {
          val sourceUri = Uri.parse(source)
          when (sourceUri.scheme) {
            "content" -> retriever.setDataSource(context, sourceUri)
            "file" -> retriever.setDataSource(sourceUri.path ?: throw IllegalArgumentException("The video file URI has no path."))
            null, "" -> retriever.setDataSource(source)
            else -> retriever.setDataSource(context, sourceUri)
          }
          val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
          val requestedMs = positionMs.toLong().coerceAtLeast(0L)
          val clampedMs = if (durationMs != null && durationMs >= 0L) requestedMs.coerceAtMost(durationMs) else requestedMs
          bitmap = retriever.getFrameAtTime(clampedMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST)
            ?: return@withContext mapOf("success" to false, "error" to "No video frame was available at that position.")
          val saved = synchronized(screenshotSaveLock) { saveScreenshot(context, bitmap!!, baseName, clampedMs) }
          savedUri = saved.first
          mapOf("success" to true, "uri" to saved.first.toString(), "fileName" to saved.second)
        } catch (error: Exception) {
          savedUri?.let { runCatching { context.contentResolver.delete(it, null, null) } }
          mapOf("success" to false, "error" to (error.message ?: "Could not save the video frame."))
        } finally {
          runCatching { bitmap?.recycle() }
          runCatching { retriever.release() }
        }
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

  private fun saveScreenshot(context: Context, bitmap: Bitmap, baseName: String, positionMs: Long): Pair<Uri, String> {
    val relativePath = "${Environment.DIRECTORY_PICTURES}/My Video Player/"
    val safeBase = baseName
      .replace(Regex("[<>:\"/\\\\|?*\\u0000-\\u001F]"), "_")
      .trim()
      .trimEnd('.', ' ')
      .ifBlank { "video" }
    val minutes = positionMs / 60_000L
    val seconds = (positionMs / 1_000L) % 60L
    val millis = positionMs % 1_000L
    val stem = "${safeBase}_${String.format(Locale.US, "%02d-%02d-%03d", minutes, seconds, millis)}"

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = context.contentResolver
      val fileName = uniqueMediaStoreName(context, stem, relativePath)
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
        put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
        put(MediaStore.Images.Media.RELATIVE_PATH, relativePath)
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        ?: throw IllegalStateException("Android could not create the gallery item.")
      try {
        val output = resolver.openOutputStream(uri, "w") ?: throw IllegalStateException("Android could not open the gallery item for writing.")
        output.use { if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it)) throw IllegalStateException("JPEG encoding failed.") }
        val published = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
        if (resolver.update(uri, published, null, null) <= 0) throw IllegalStateException("Android could not publish the gallery item.")
      } catch (error: Exception) {
        resolver.delete(uri, null, null)
        throw error
      }
      return uri to fileName
    }

    if (context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("Storage permission is not granted on this Android version.")
    }
    @Suppress("DEPRECATION")
    val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
    val folder = File(pictures, "My Video Player")
    if (!folder.isDirectory && !folder.mkdirs()) throw IllegalStateException("Could not create the Pictures/My Video Player folder.")
    var suffix = 0
    var fileName: String
    var file: File
    do {
      val suffixText = if (suffix == 0) "" else "_$suffix"
      fileName = "$stem$suffixText.jpg"
      file = File(folder, fileName)
      suffix += 1
    } while (file.exists())
    try {
      FileOutputStream(file).use { if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it)) throw IllegalStateException("JPEG encoding failed.") }
    } catch (error: Exception) {
      file.delete()
      throw error
    }
    runCatching { MediaScannerConnection.scanFile(context, arrayOf(file.absolutePath), arrayOf("image/jpeg"), null) }
    return Uri.fromFile(file) to fileName
  }

  private fun uniqueMediaStoreName(context: Context, stem: String, relativePath: String): String {
    val resolver = context.contentResolver
    var suffix = 0
    while (true) {
      val suffixText = if (suffix == 0) "" else "_$suffix"
      val candidate = "$stem$suffixText.jpg"
      val exists = resolver.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        arrayOf(MediaStore.Images.Media._ID),
        "${MediaStore.Images.Media.DISPLAY_NAME} = ? AND ${MediaStore.Images.Media.RELATIVE_PATH} = ?",
        arrayOf(candidate, relativePath),
        null,
      )?.use { it.moveToFirst() } ?: false
      if (!exists) return candidate
      suffix += 1
    }
  }
}
