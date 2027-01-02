package expo.modules.webvideobrowser

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

// Downloads are kept alive by DownloadService. Part files stay on disk while paused, so they can carry on later.
object Downloads {
  private class Job {
    @Volatile var received = 0L
    @Volatile var total = 0L
    @Volatile var status = "progress"
    @Volatile var error = ""
    @Volatile var cancelled = false
    @Volatile var paused = false
    val stopped get() = cancelled || paused
  }

  private class Halt : Exception()

  private val jobs = ConcurrentHashMap<String, Job>()

  private fun partFiles(id: String, path: String) =
    listOf("part", "video.part", "audio.part", "state").map { File("$path.$id.$it") }

  fun start(id: String, url: String, headers: Map<String, String>, path: String, stream: Boolean) {
    // A download that is still winding down is not started a second time.
    if (jobs[id]?.status == "progress") return
    val job = Job()
    jobs[id] = job
    Thread {
      val (part, pictures, sound, state) = partFiles(id, path)
      try {
        part.parentFile?.mkdirs()
        if (stream) fromStream(job, url, headers, part, pictures, sound, state) else fromFile(job, url, headers, part)
        // An existing file is never overwritten.
        job.status = if (!File(path).exists() && part.renameTo(File(path))) "done" else "failed"
      } catch (error: Halt) {
        job.status = if (job.cancelled) "failed" else "paused"
      } catch (error: Throwable) {
        job.error = if ((part.parentFile?.usableSpace ?: 0L) < 100_000_000L) "Not enough free space, or no access to this folder." else error.message ?: error.javaClass.simpleName
        job.status = "failed"
      } finally {
        if (job.status != "paused") partFiles(id, path).forEach { it.delete() }
      }
    }.start()
  }

  private fun fromStream(job: Job, url: String, headers: Map<String, String>, part: File, pictures: File, sound: File, state: File) {
    val plan = Streams.plan(url, headers)
    val audio = plan.audio
    val count = plan.video.size + (audio?.size ?: 0)
    // Pieces finished and bytes written, for picture then sound.
    val saved = LongArray(4)
    if (state.exists()) state.readText().split(" ").forEachIndexed { index, value -> saved[index] = value.toLong() }
    val keys = HashMap<String, ByteArray>()
    job.received = saved[1] + saved[3]

    fun save(segments: List<Segment>, file: File, slot: Int) {
      if (saved[slot] >= segments.size) return
      // Anything after the last whole piece is discarded.
      RandomAccessFile(file, "rw").use { it.setLength(saved[slot + 1]) }
      FileOutputStream(file, true).use { output ->
        for (segment in segments.drop(saved[slot].toInt())) {
          if (job.stopped) throw Halt()
          var data = Streams.bytes(segment, headers)
          val key = segment.key
          if (key != null) {
            val secret = keys.getOrPut(key) { Streams.bytes(Segment(key), headers) }
            val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(secret, "AES"), IvParameterSpec(segment.iv!!))
            data = cipher.doFinal(data)
          }
          output.write(data)
          saved[slot] += 1L
          saved[slot + 1] += data.size.toLong()
          state.writeText(saved.joinToString(" "))
          job.received = saved[1] + saved[3]
          job.total = job.received / (saved[0] + saved[2]) * count
        }
      }
    }

    save(plan.video, pictures, 0)
    if (audio != null) save(audio, sound, 2)
    if (job.cancelled) throw Halt()
    val inputBytes = pictures.length() + (if (audio != null) sound.length() else 0L)
    val converted = try {
      Streams.combine(listOf(pictures to "video/", (if (audio != null) sound else pictures) to "audio/"), part)
      Streams.isWhole(part, inputBytes, plan.seconds)
    } catch (error: Exception) {
      false
    }
    if (!converted) {
      if (audio != null) throw IllegalStateException("Joining picture and sound would have cut the video short.")
      // The downloaded data is complete and playable, so it is kept unchanged.
      part.delete()
      if (!pictures.renameTo(part)) throw IllegalStateException("The download could not be saved.")
    }
    job.received = part.length()
    job.total = job.received
  }

  // The file is kept exactly as the server sent it. A dropped connection carries on from the last byte.
  private fun fromFile(job: Job, url: String, headers: Map<String, String>, part: File) {
    job.received = part.length()
    var failures = 0
    while (true) {
      if (job.stopped) throw Halt()
      val before = job.received
      try {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
          headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
          if (before > 0) connection.setRequestProperty("Range", "bytes=$before-")
          connection.connectTimeout = 20000
          connection.readTimeout = 30000
          val code = connection.responseCode
          if (code != 200 && code != 206) throw IOException("The server refused the download (HTTP $code).")
          val resumed = code == 206
          if (resumed && connection.getHeaderField("Content-Range")?.startsWith("bytes $before-") != true) throw IllegalStateException("The server could not resume the download.")
          if (!resumed) job.received = 0
          val length = connection.contentLengthLong
          if (length > 0) job.total = length + job.received
          connection.inputStream.use { input ->
            FileOutputStream(part, resumed).use { output ->
              val buffer = ByteArray(65536)
              while (!job.stopped) {
                val read = input.read(buffer)
                if (read < 0) break
                output.write(buffer, 0, read)
                job.received += read
              }
            }
          }
        } finally {
          connection.disconnect()
        }
        if (job.stopped) throw Halt()
        if (job.total <= 0 || job.received >= job.total) return
        throw IOException("The connection closed early.")
      } catch (error: IOException) {
        failures = if (job.received > before) 1 else failures + 1
        if (failures >= 6) throw error
        Thread.sleep(2000L * failures)
      }
    }
  }

  fun activeCount(): Int = jobs.values.count { it.status == "progress" && !it.stopped }

  fun percent(): Int {
    val active = jobs.values.filter { it.status == "progress" && !it.stopped }
    val total = active.sumOf { maxOf(0L, it.total) }
    return if (total <= 0) 0 else (active.sumOf { it.received } * 100 / total).toInt().coerceIn(0, 100)
  }

  fun state(id: String, path: String): Map<String, Any> {
    val job = jobs[id]
    if (job != null) return mapOf("status" to job.status, "error" to job.error, "received" to job.received.toDouble(), "total" to job.total.toDouble())
    // The app was closed part-way: what is on disk can be resumed.
    val bytes = partFiles(id, path).take(3).sumOf { it.length() }
    val status = if (bytes > 0) "paused" else "failed"
    return mapOf("status" to status, "error" to if (bytes > 0) "" else "The app was closed.", "received" to bytes.toDouble(), "total" to 0.0)
  }

  fun pause(id: String) {
    jobs[id]?.paused = true
  }

  fun cancel(id: String, path: String) {
    val job = jobs[id]
    job?.cancelled = true
    // A running download removes its own files.
    if (job == null || job.status != "progress") partFiles(id, path).forEach { it.delete() }
  }
}
