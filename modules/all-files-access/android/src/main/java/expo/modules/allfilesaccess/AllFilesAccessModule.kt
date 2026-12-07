package expo.modules.allfilesaccess

import android.content.Intent
import android.content.ActivityNotFoundException
import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.os.Environment
import android.os.StatFs
import android.util.Rational
import android.provider.Settings
import android.provider.MediaStore
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.graphics.Bitmap
import android.Manifest
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val PIP_ACTION_PREVIOUS = "previous"
private const val PIP_ACTION_PLAY_PAUSE = "playPause"
private const val PIP_ACTION_NEXT = "next"
private const val PIP_ACTION_EXTRA = "pipAction"
private const val PIP_INTENT_ACTION_PREVIOUS = "expo.modules.allfilesaccess.action.PIP_PREVIOUS"
private const val PIP_INTENT_ACTION_PLAY_PAUSE = "expo.modules.allfilesaccess.action.PIP_PLAY_PAUSE"
private const val PIP_INTENT_ACTION_NEXT = "expo.modules.allfilesaccess.action.PIP_NEXT"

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
  private val transferLock = Any()
  private val pipActionReceiverLock = Any()
  private var pipActionReceiver: BroadcastReceiver? = null
  private var pipActionReceiverContext: Context? = null
  private var activeTransfer: TransferJob? = null

  private data class TransferJob(val operationId: String, val cancelled: AtomicBoolean = AtomicBoolean(false))
  private data class TransferPlan(
    val sourcePath: String,
    val source: File,
    val target: File,
    val mode: String,
    val conflictPolicy: String,
    val forceKeepBoth: Boolean,
  )
  private data class TransferTargetChoice(val target: File?, val skippedReason: String? = null, val error: String? = null)

  private class TransferCancelledException : Exception("Transfer cancelled")

  override fun definition() = ModuleDefinition {
    Name("AllFilesAccess")
    Events("onTransferProgress", "onPipAction")

    Function("isGranted") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
    }

    Function("configureLegacyPictureInPicture") { enabled: Boolean, width: Int, height: Int ->
      LegacyPictureInPictureBridge.configure(enabled, width, height)
    }

    Function("setPipActions") { isPlaying: Boolean, hasPrevious: Boolean, hasNext: Boolean ->
      updatePictureInPictureActions(isPlaying, hasPrevious, hasNext)
    }

    Function("clearPipActions") {
      clearPictureInPictureActions()
    }

    Function("getStorageRoots") {
      if (appContext.reactContext == null) throw IllegalStateException("Android context is unavailable")
      discoverStorageRootPaths().toTypedArray()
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
        val frame = retriever.getFrameAtTime(clampedMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST)
        bitmap = frame
        if (frame == null) {
          mapOf("success" to false, "error" to "No video frame was available at that position.")
        } else {
          val saved = synchronized(screenshotSaveLock) { saveScreenshot(context, frame, baseName, clampedMs) }
          savedUri = saved.first
          mapOf("success" to true, "uri" to saved.first.toString(), "fileName" to saved.second)
        }
      } catch (error: Exception) {
        savedUri?.let { runCatching { context.contentResolver.delete(it, null, null) } }
        mapOf("success" to false, "error" to (error.message ?: "Could not save the video frame."))
      } finally {
        runCatching { bitmap?.recycle() }
        runCatching { retriever.release() }
      }
    }

    AsyncFunction("getStorageVolumes") {
      try {
        val primaryPath = Environment.getExternalStorageDirectory().absolutePath
        val primaryCanonicalPath = File(primaryPath).canonicalPath
        discoverStorageRootPaths().mapNotNull { path ->
          try {
            val stat = StatFs(path)
            val totalBytes = stat.blockCountLong * stat.blockSizeLong
            val availableBytes = stat.availableBlocksLong * stat.blockSizeLong
            mapOf<String, Any>(
              "path" to path,
              "isPrimary" to (File(path).canonicalPath == primaryCanonicalPath),
              "totalBytes" to totalBytes,
              "usedBytes" to (totalBytes - availableBytes).coerceAtLeast(0L),
            )
          } catch (_: Exception) {
            null
          }
        }
      } catch (_: Exception) {
        emptyList<Map<String, Any>>()
      }
    }

    AsyncFunction("listFolders") { path: String ->
      try {
        val directory = File(path)
        if (!directory.isDirectory) return@AsyncFunction emptyList<Map<String, Any>>()
        val entries = directory.listFiles() ?: return@AsyncFunction emptyList<Map<String, Any>>()
        val roots = discoverStorageRootPaths().mapNotNull { root -> runCatching { File(root).canonicalPath }.getOrNull() }.toSet()
        val parentPath = runCatching { directory.canonicalFile.parent ?: "" }.getOrDefault("")
        val isStorageAndroidDirectory = directory.name.equals("Android", ignoreCase = true) && roots.contains(parentPath)
        val folders = mutableListOf<Map<String, Any>>()
        for (entry in entries) {
          try {
            if (!entry.isDirectory) continue
            if (isStorageAndroidDirectory && (entry.name.equals("data", ignoreCase = true) || entry.name.equals("obb", ignoreCase = true))) continue
            val childCount = try { entry.listFiles()?.count { it.isDirectory } ?: 0 } catch (_: Exception) { 0 }
            folders.add(mapOf("name" to entry.name, "path" to entry.canonicalPath, "folderCount" to childCount))
          } catch (_: Exception) {
            // Ignore a child that cannot be inspected.
          }
        }
        folders.sortWith { first, second ->
          val firstName = first["name"] as String
          val secondName = second["name"] as String
          val hiddenOrder = (if (firstName.startsWith(".")) 0 else 1).compareTo(if (secondName.startsWith(".")) 0 else 1)
          if (hiddenOrder != 0) hiddenOrder else firstName.compareTo(secondName, ignoreCase = true)
        }
        folders
      } catch (_: Exception) {
        emptyList<Map<String, Any>>()
      }
    }

    AsyncFunction("createFolder") { parentPath: String, name: String ->
      val cleanName = validatedEntryName(name)
      if (cleanName == null) {
        mapOf("success" to false, "path" to null, "error" to "invalid_name")
      } else {
        try {
          val parent = File(parentPath)
          val target = File(parent, cleanName)
          when {
            !parent.isDirectory -> mapOf("success" to false, "path" to null, "error" to "failed")
            target.exists() -> mapOf("success" to false, "path" to null, "error" to "exists")
            !parent.canWrite() -> mapOf("success" to false, "path" to null, "error" to "no_permission")
            target.mkdir() -> {
              val createdPath = target.absolutePath
              scanMediaPathsBestEffort(arrayOf(createdPath))
              mapOf("success" to true, "path" to createdPath, "error" to null)
            }
            !parent.canWrite() -> mapOf("success" to false, "path" to null, "error" to "no_permission")
            else -> mapOf("success" to false, "path" to null, "error" to "failed")
          }
        } catch (_: SecurityException) {
          mapOf("success" to false, "path" to null, "error" to "no_permission")
        } catch (_: Exception) {
          mapOf("success" to false, "path" to null, "error" to "failed")
        }
      }
    }

    AsyncFunction("renameEntry") { path: String, newName: String ->
      val cleanName = validatedEntryName(newName)
      if (cleanName == null) {
        mapOf("success" to false, "newPath" to null, "error" to "invalid_name")
      } else {
        try {
          val source = File(path)
          val parent = source.parentFile
          if (!source.exists() || parent == null || !parent.isDirectory) {
            mapOf("success" to false, "newPath" to null, "error" to "failed")
          } else {
            val target = File(parent, cleanName)
            when {
              target.exists() -> mapOf("success" to false, "newPath" to null, "error" to "exists")
              !parent.canWrite() -> mapOf("success" to false, "newPath" to null, "error" to "no_permission")
              source.renameTo(target) -> {
                val newPath = target.absolutePath
                scanMediaPathsBestEffort(arrayOf(source.absolutePath, newPath))
                mapOf("success" to true, "newPath" to newPath, "error" to null)
              }
              !parent.canWrite() -> mapOf("success" to false, "newPath" to null, "error" to "no_permission")
              else -> mapOf("success" to false, "newPath" to null, "error" to "failed")
            }
          }
        } catch (_: SecurityException) {
          mapOf("success" to false, "newPath" to null, "error" to "no_permission")
        } catch (_: Exception) {
          mapOf("success" to false, "newPath" to null, "error" to "failed")
        }
      }
    }

    AsyncFunction("deleteEntries") { paths: List<String> ->
      val deleted = mutableListOf<String>()
      val failed = mutableListOf<Map<String, String>>()
      for (path in paths) {
        try {
          val file = File(path)
          when {
            file.isDirectory -> failed.add(mapOf("path" to path, "error" to "is_directory"))
            !file.exists() -> failed.add(mapOf("path" to path, "error" to "not_found"))
            !file.isFile -> failed.add(mapOf("path" to path, "error" to "failed"))
            file.parentFile?.canWrite() == false -> failed.add(mapOf("path" to path, "error" to "no_permission"))
            file.delete() -> {
              deleted.add(path)
              scanMediaPathsBestEffort(arrayOf(path))
            }
            file.parentFile?.canWrite() == false -> failed.add(mapOf("path" to path, "error" to "no_permission"))
            else -> failed.add(mapOf("path" to path, "error" to "failed"))
          }
        } catch (_: SecurityException) {
          failed.add(mapOf("path" to path, "error" to "no_permission"))
        } catch (_: Exception) {
          failed.add(mapOf("path" to path, "error" to "failed"))
        }
      }
      mapOf("deleted" to deleted, "failed" to failed)
    }

    AsyncFunction("checkConflicts") { sourcePaths: List<String>, destinationDir: String ->
      try {
        val destination = File(destinationDir)
        sourcePaths.filter { sourcePath ->
          try { File(destination, File(sourcePath).name).exists() } catch (_: Exception) { false }
        }
      } catch (_: Exception) {
        emptyList<String>()
      }
    }

    AsyncFunction("transferEntries") { operationId: String, sourcePaths: List<String>, destinationDir: String, mode: String, conflictPolicy: String, promise: Promise ->
      val job = synchronized(transferLock) {
        if (activeTransfer != null) null else TransferJob(operationId).also { activeTransfer = it }
      }
      if (job == null) {
        promise.resolve(transferResult(error = "busy"))
      } else {
        try {
          Thread({
            val result = try {
              performTransfer(job, sourcePaths, destinationDir, mode, conflictPolicy)
            } catch (error: Exception) {
              transferResult(error = error.message ?: "transfer_failed")
            }
            synchronized(transferLock) {
              if (activeTransfer === job) {
                if (job.cancelled.get()) {
                  result["cancelled"] = true
                  result["success"] = false
                }
                activeTransfer = null
              }
            }
            runCatching { promise.resolve(result) }
          }, "AllFilesAccess-transfer-$operationId").start()
        } catch (error: Exception) {
          synchronized(transferLock) { if (activeTransfer === job) activeTransfer = null }
          promise.resolve(transferResult(error = error.message ?: "transfer_failed"))
        }
      }
    }

    Function("cancelTransfer") { operationId: String ->
      synchronized(transferLock) {
        val job = activeTransfer
        if (job != null && job.operationId == operationId) {
          job.cancelled.set(true)
          true
        } else {
          false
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

    OnDestroy {
      unregisterPipActionReceiver()
    }
  }

  private fun updatePictureInPictureActions(isPlaying: Boolean, hasPrevious: Boolean, hasNext: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      val context = appContext.reactContext?.applicationContext ?: return
      registerPipActionReceiver(context)
      val activity = appContext.currentActivity ?: return
      val actions = listOf(
        createPipRemoteAction(context, PIP_INTENT_ACTION_PREVIOUS, PIP_ACTION_PREVIOUS, "Previous", android.R.drawable.ic_media_previous, 1001, hasPrevious),
        createPipRemoteAction(context, PIP_INTENT_ACTION_PLAY_PAUSE, PIP_ACTION_PLAY_PAUSE, if (isPlaying) "Pause" else "Play", if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play, 1002, true),
        createPipRemoteAction(context, PIP_INTENT_ACTION_NEXT, PIP_ACTION_NEXT, "Next", android.R.drawable.ic_media_next, 1003, hasNext),
      )
      val maximumActions = activity.getMaxNumPictureInPictureActions().coerceAtLeast(0)
      val boundedActions = ArrayList(actions.take(maximumActions))
      activity.runOnUiThread {
        try {
          activity.setPictureInPictureParams(PictureInPictureParams.Builder().setActions(boundedActions).build())
        } catch (_: Exception) {
          // PiP action updates are best-effort and must not affect playback.
        }
      }
    } catch (_: Exception) {
      // PiP action updates are optional on unsupported devices.
    }
  }

  private fun clearPictureInPictureActions() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      val activity = appContext.currentActivity ?: return
      activity.runOnUiThread {
        try {
          activity.setPictureInPictureParams(PictureInPictureParams.Builder().setActions(emptyList()).build())
        } catch (_: Exception) {
          // Clearing optional PiP actions must not affect player shutdown.
        }
      }
    } catch (_: Exception) {
      // PiP action updates are optional on unsupported devices.
    }
  }

  private fun createPipRemoteAction(
    context: Context,
    intentAction: String,
    pipAction: String,
    label: String,
    iconResource: Int,
    requestCode: Int,
    enabled: Boolean,
  ): RemoteAction {
    val intent = Intent(intentAction)
      .setPackage(context.packageName)
      .putExtra(PIP_ACTION_EXTRA, pipAction)
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    return RemoteAction(Icon.createWithResource("android", iconResource), label, label, pendingIntent).apply {
      isEnabled = enabled
    }
  }

  private fun registerPipActionReceiver(context: Context) {
    synchronized(pipActionReceiverLock) {
      if (pipActionReceiver != null) return
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          try {
            val action = intent?.getStringExtra(PIP_ACTION_EXTRA) ?: return
            if (action == PIP_ACTION_PREVIOUS || action == PIP_ACTION_PLAY_PAUSE || action == PIP_ACTION_NEXT) {
              sendEvent("onPipAction", mapOf("action" to action))
            }
          } catch (_: Exception) {
            // Action delivery is best-effort and must not affect the PiP host activity.
          }
        }
      }
      val filter = IntentFilter().apply {
        addAction(PIP_INTENT_ACTION_PREVIOUS)
        addAction(PIP_INTENT_ACTION_PLAY_PAUSE)
        addAction(PIP_INTENT_ACTION_NEXT)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        context.registerReceiver(receiver, filter)
      }
      pipActionReceiver = receiver
      pipActionReceiverContext = context
    }
  }

  private fun unregisterPipActionReceiver() {
    synchronized(pipActionReceiverLock) {
      val receiver = pipActionReceiver
      val context = pipActionReceiverContext
      pipActionReceiver = null
      pipActionReceiverContext = null
      if (receiver != null && context != null) {
        try {
          context.unregisterReceiver(receiver)
        } catch (_: Exception) {
          // The receiver may already have been unregistered by Android during shutdown.
        }
      }
    }
  }

  private fun discoverStorageRootPaths(): LinkedHashSet<String> {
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
    return roots
  }

  private fun validatedEntryName(value: String): String? {
    val name = value.trim()
    if (name.isEmpty() || name == "." || name == ".." || name.contains('/') || name.contains('\u0000') || name.toByteArray(Charsets.UTF_8).size > 255) return null
    return name
  }

  private fun scanMediaPathsBestEffort(paths: Array<String>) {
    try {
      val context = appContext.reactContext ?: return
      MediaScannerConnection.scanFile(context, paths, null, null)
    } catch (_: Exception) {
      // Media database refresh is best-effort and must not affect the file operation.
    }
  }

  private fun performTransfer(
    job: TransferJob,
    sourcePaths: List<String>,
    destinationDir: String,
    mode: String,
    conflictPolicy: String,
  ): MutableMap<String, Any?> {
    val done = mutableListOf<Map<String, String>>()
    val skipped = mutableListOf<Map<String, String>>()
    val failed = mutableListOf<Map<String, String>>()
    val scanPaths = linkedSetOf<String>()
    if (mode != "copy" && mode != "move") return transferResult(error = "invalid_mode")
    if (conflictPolicy != "replace" && conflictPolicy != "keepBoth" && conflictPolicy != "skip") return transferResult(error = "invalid_conflict_policy")

    val destination = try {
      File(destinationDir).canonicalFile
    } catch (_: Exception) {
      return transferResult(error = "destination_unavailable")
    }
    if (!destination.isDirectory || !destination.canWrite()) return transferResult(error = "destination_not_writable")
    if (isAndroidDataOrObbPath(destination.path)) return transferResult(error = "destination_not_allowed")

    val plans = mutableListOf<TransferPlan>()
    val reservedTargets = mutableSetOf<String>()
    var bytesTotal = 0L
    for (sourcePath in sourcePaths) {
      if (job.cancelled.get()) break
      try {
        val source = File(sourcePath)
        when {
          !source.exists() -> failed.add(mapOf("source" to sourcePath, "error" to "source_not_found"))
          source.isDirectory -> failed.add(mapOf("source" to sourcePath, "error" to "is_directory"))
          !source.isFile -> failed.add(mapOf("source" to sourcePath, "error" to "not_regular_file"))
          mode == "move" && source.parentFile?.canonicalPath == destination.path -> skipped.add(mapOf("source" to sourcePath, "reason" to "same_folder"))
          else -> {
            val choice = chooseTransferTarget(source, destination, conflictPolicy, reservedTargets)
            if (choice.error != null) {
              failed.add(mapOf("source" to sourcePath, "error" to choice.error))
            } else if (choice.skippedReason != null) {
              skipped.add(mapOf("source" to sourcePath, "reason" to choice.skippedReason))
            } else {
              val target = choice.target ?: throw IllegalStateException("No transfer target was selected.")
              val forceKeepBoth = target.canonicalPath != File(destination, source.name).canonicalPath && File(destination, source.name).canonicalPath == source.canonicalPath
              plans.add(TransferPlan(sourcePath, source, target, mode, conflictPolicy, forceKeepBoth))
              val fileSize = source.length()
              bytesTotal = if (Long.MAX_VALUE - bytesTotal < fileSize) Long.MAX_VALUE else bytesTotal + fileSize
            }
          }
        }
      } catch (error: Exception) {
        failed.add(mapOf("source" to sourcePath, "error" to (error.message ?: "source_check_failed")))
      }
    }
    if (job.cancelled.get()) return transferResult(cancelled = true, done = done, skipped = skipped, failed = failed)

    if (mode == "copy") {
      val availableBytes = try { StatFs(destination.path).availableBytes } catch (_: Exception) {
        return transferResult(error = "destination_unavailable", done = done, skipped = skipped, failed = failed)
      }
      if (bytesTotal > availableBytes) return transferResult(error = "not_enough_space", done = done, skipped = skipped, failed = failed)
    }

    var bytesDone = 0L
    var lastProgressAt = 0L
    fun emitProgress(name: String, index: Int, force: Boolean, copyFallback: Boolean) {
      val now = SystemClock.elapsedRealtime()
      if (force || now - lastProgressAt >= 200L) {
        sendTransferProgress(job.operationId, name, index, plans.size, bytesDone, bytesTotal, copyFallback)
        lastProgressAt = now
      }
    }

    for ((zeroIndex, plan) in plans.withIndex()) {
      if (job.cancelled.get()) break
      val fileIndex = zeroIndex + 1
      emitProgress(plan.source.name, fileIndex, true, false)
      try {
        if (!plan.source.isFile) {
          failed.add(mapOf("source" to plan.sourcePath, "error" to "source_not_found"))
          continue
        }
        var target = plan.target
        if (target.exists()) {
          if (plan.forceKeepBoth || plan.conflictPolicy == "keepBoth") {
            target = findKeepBothTarget(plan.source, destination, reservedTargets)
          } else if (plan.conflictPolicy == "skip") {
            skipped.add(mapOf("source" to plan.sourcePath, "reason" to "exists"))
            continue
          } else if (target.isDirectory) {
            failed.add(mapOf("source" to plan.sourcePath, "error" to "target_is_directory"))
            continue
          }
        }

        val sourceModified = plan.source.lastModified()
        val sourceSize = plan.source.length()
        if (job.cancelled.get()) break
        val renamed = if (plan.mode == "move") {
          synchronized(transferLock) {
            if (job.cancelled.get()) throw TransferCancelledException()
            plan.source.renameTo(target)
          }
        } else {
          false
        }
        if (renamed) {
          bytesDone = if (Long.MAX_VALUE - bytesDone < sourceSize) Long.MAX_VALUE else bytesDone + sourceSize
          done.add(mapOf("source" to plan.sourcePath, "destination" to target.absolutePath))
          scanPaths.add(target.absolutePath)
          scanPaths.add(plan.source.absolutePath)
          continue
        }

        val temporary = createTransferTemporaryFile(destination)
        try {
          emitProgress(plan.source.name, fileIndex, true, plan.mode == "move")
          copyIntoTemporaryFile(plan.source, temporary, job) { copiedBytes ->
            bytesDone = if (Long.MAX_VALUE - bytesDone < copiedBytes) Long.MAX_VALUE else bytesDone + copiedBytes
            emitProgress(plan.source.name, fileIndex, false, plan.mode == "move")
          }
          if (temporary.length() != plan.source.length()) throw IllegalStateException("copy_size_mismatch")
          if (!temporary.setLastModified(sourceModified)) throw IllegalStateException("last_modified_failed")
          val commitStatus = synchronized(transferLock) {
            if (job.cancelled.get()) throw TransferCancelledException()
            if (target.exists()) {
              if (plan.forceKeepBoth || plan.conflictPolicy == "keepBoth") {
                target = findKeepBothTarget(plan.source, destination, reservedTargets)
              } else if (plan.conflictPolicy == "skip") {
                "skipped"
              } else if (target.isDirectory || !target.delete()) {
                throw IllegalStateException("target_replace_failed")
              } else {
                "ready"
              }
            } else {
              "ready"
            }
            if (target.exists() && plan.conflictPolicy == "skip" && !plan.forceKeepBoth) {
              "skipped"
            } else if (!temporary.renameTo(target)) {
              throw IllegalStateException("destination_commit_failed")
            } else {
              scanPaths.add(target.absolutePath)
              if (plan.mode == "move") {
                scanPaths.add(plan.source.absolutePath)
                if (target.length() != plan.source.length()) {
                  "copy_size_mismatch"
                } else if (!plan.source.delete()) {
                  "source_delete_failed"
                } else {
                  "done"
                }
              } else {
                "done"
              }
            }
          }
          when (commitStatus) {
            "skipped" -> skipped.add(mapOf("source" to plan.sourcePath, "reason" to "exists"))
            "source_delete_failed" -> failed.add(mapOf("source" to plan.sourcePath, "error" to "source_delete_failed"))
            "copy_size_mismatch" -> failed.add(mapOf("source" to plan.sourcePath, "error" to "copy_size_mismatch"))
            "done" -> done.add(mapOf("source" to plan.sourcePath, "destination" to target.absolutePath))
          }
        } catch (cancelled: TransferCancelledException) {
          if (job.cancelled.get()) break
          failed.add(mapOf("source" to plan.sourcePath, "error" to "transfer_cancelled"))
        } catch (error: Exception) {
          failed.add(mapOf("source" to plan.sourcePath, "error" to (error.message ?: "transfer_failed")))
        } finally {
          if (temporary.exists()) runCatching { temporary.delete() }
        }
      } catch (cancelled: TransferCancelledException) {
        if (job.cancelled.get()) break
        failed.add(mapOf("source" to plan.sourcePath, "error" to "transfer_cancelled"))
      } catch (error: Exception) {
        failed.add(mapOf("source" to plan.sourcePath, "error" to (error.message ?: "transfer_failed")))
      } finally {
        emitProgress(plan.source.name, fileIndex, true, false)
      }
    }

    if (scanPaths.isNotEmpty()) scanMediaPathsBestEffort(scanPaths.toTypedArray())
    return transferResult(cancelled = job.cancelled.get(), done = done, skipped = skipped, failed = failed)
  }

  private fun chooseTransferTarget(
    source: File,
    destination: File,
    conflictPolicy: String,
    reservedTargets: MutableSet<String>,
  ): TransferTargetChoice {
    val candidate = File(destination, source.name)
    val candidatePath = candidate.canonicalPath
    val sameFile = candidatePath == source.canonicalPath
    val conflict = candidate.exists() || candidatePath in reservedTargets
    if (sameFile || (conflict && conflictPolicy == "keepBoth")) {
      val alternate = findKeepBothTarget(source, destination, reservedTargets)
      return TransferTargetChoice(alternate)
    }
    if (conflict && conflictPolicy == "skip") return TransferTargetChoice(null, skippedReason = "exists")
    if (conflict && candidate.isDirectory) return TransferTargetChoice(null, error = "target_is_directory")
    reservedTargets.add(candidatePath)
    return TransferTargetChoice(candidate)
  }

  private fun findKeepBothTarget(source: File, destination: File, reservedTargets: MutableSet<String>): File {
    val name = source.name
    val dot = name.lastIndexOf('.').takeIf { it > 0 }
    val stem = if (dot == null) name else name.substring(0, dot)
    val extension = if (dot == null) "" else name.substring(dot)
    var suffix = 1
    while (true) {
      val candidate = File(destination, "$stem ($suffix)$extension")
      val candidatePath = candidate.canonicalPath
      if (!candidate.exists() && candidatePath !in reservedTargets) {
        reservedTargets.add(candidatePath)
        return candidate
      }
      suffix += 1
    }
  }

  private fun createTransferTemporaryFile(destination: File): File {
    while (true) {
      val temporary = File(destination, ".all-files-${UUID.randomUUID()}.part")
      try {
        if (temporary.createNewFile()) return temporary
      } catch (error: Exception) {
        throw IllegalStateException("temporary_file_create_failed", error)
      }
    }
  }

  private fun copyIntoTemporaryFile(source: File, temporary: File, job: TransferJob, onBytesCopied: (Long) -> Unit) {
    val buffer = ByteArray(1024 * 1024)
    try {
      FileInputStream(source).use { input ->
        FileOutputStream(temporary).use { output ->
          while (true) {
            if (job.cancelled.get()) throw TransferCancelledException()
            val count = input.read(buffer)
            if (count < 0) break
            if (job.cancelled.get()) throw TransferCancelledException()
            output.write(buffer, 0, count)
            onBytesCopied(count.toLong())
          }
          output.fd.sync()
        }
      }
      if (job.cancelled.get()) throw TransferCancelledException()
    } catch (error: TransferCancelledException) {
      runCatching { temporary.delete() }
      throw error
    } catch (error: Exception) {
      runCatching { temporary.delete() }
      throw error
    }
  }

  private fun isAndroidDataOrObbPath(path: String): Boolean {
    val segments = path.replace('\\', '/').split('/').filter { it.isNotEmpty() }
    return segments.zipWithNext().any { (parent, child) ->
      parent.equals("Android", ignoreCase = true) && (child.equals("data", ignoreCase = true) || child.equals("obb", ignoreCase = true))
    }
  }

  private fun sendTransferProgress(operationId: String, currentName: String, fileIndex: Int, fileCount: Int, bytesDone: Long, bytesTotal: Long, copyFallback: Boolean = false) {
    try {
      sendEvent(
        "onTransferProgress",
        mapOf(
          "operationId" to operationId,
          "currentName" to currentName,
          "fileIndex" to fileIndex,
          "fileCount" to fileCount,
          "bytesDone" to bytesDone,
          "bytesTotal" to bytesTotal,
          "copyFallback" to copyFallback,
        ),
      )
    } catch (_: Exception) {
      // Progress delivery is best-effort and must not fail the transfer.
    }
  }

  private fun transferResult(
    error: String? = null,
    cancelled: Boolean = false,
    done: List<Map<String, String>> = emptyList(),
    skipped: List<Map<String, String>> = emptyList(),
    failed: List<Map<String, String>> = emptyList(),
  ): MutableMap<String, Any?> {
    val result = linkedMapOf<String, Any?>(
      "success" to (error == null && !cancelled && failed.isEmpty()),
      "cancelled" to cancelled,
      "done" to done,
      "skipped" to skipped,
      "failed" to failed,
    )
    if (error != null) result["error"] = error
    return result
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
