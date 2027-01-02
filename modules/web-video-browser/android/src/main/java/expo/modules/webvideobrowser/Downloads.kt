package expo.modules.webvideobrowser

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

// Downloads run on their own threads and are kept alive by DownloadService.
object Downloads {
  private class Job {
    @Volatile var received = 0L
    @Volatile var total = 0L
    @Volatile var status = "progress"
    @Volatile var error = ""
    @Volatile var cancelled = false
  }

  private val jobs = ConcurrentHashMap<String, Job>()

  fun start(id: String, url: String, headers: Map<String, String>, path: String, stream: Boolean) {
    val job = Job()
    jobs[id] = job
    Thread {
      val part = File("$path.$id.part")
      val pictures = File("$path.$id.video.part")
      val sound = File("$path.$id.audio.part")
      try {
        part.parentFile?.mkdirs()
        if (stream) {
          val plan = Streams.plan(url, headers)
          val count = plan.video.size + (plan.audio?.size ?: 0)
          var done = 0
          val keys = HashMap<String, ByteArray>()
          fun save(segments: List<Segment>, file: File) {
            file.outputStream().use { output ->
              for (segment in segments) {
                if (job.cancelled) break
                var data = Streams.bytes(segment, headers)
                val key = segment.key
                if (key != null) {
                  val secret = keys.getOrPut(key) { Streams.bytes(Segment(key), headers) }
                  val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
                  cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(secret, "AES"), IvParameterSpec(segment.iv!!))
                  data = cipher.doFinal(data)
                }
                output.write(data)
                job.received += data.size
                done += 1
                job.total = job.received / done * count
              }
            }
          }
          val audio = plan.audio
          save(plan.video, pictures)
          if (audio != null) save(audio, sound)
          if (!job.cancelled) {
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
          }
          if (job.cancelled) throw IllegalStateException("Cancelled")
          job.received = part.length()
          job.total = job.received
        } else {
          // A dropped connection carries on from the last byte received.
          var failures = 0
          while (!job.cancelled) {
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
                // Appending a part that starts anywhere else would damage the file.
                if (resumed && connection.getHeaderField("Content-Range")?.startsWith("bytes $before-") != true) throw IllegalStateException("The server could not resume the download.")
                if (!resumed) job.received = 0
                val length = connection.contentLengthLong
                if (length > 0) job.total = length + job.received
                connection.inputStream.use { input ->
                  FileOutputStream(part, resumed).use { output ->
                    val buffer = ByteArray(65536)
                    while (!job.cancelled) {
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
              if (job.total <= 0 || job.received >= job.total) break
              throw IOException("The connection closed early.")
            } catch (error: IOException) {
              failures = if (job.received > before) 1 else failures + 1
              if (failures >= 6) throw error
              Thread.sleep(2000L * failures)
            }
          }
          if (job.cancelled) throw IllegalStateException("Cancelled")
          // The file is kept exactly as the server sent it; converting it can lose data.
        }
        // An existing file is never overwritten.
        job.status = if (!File(path).exists() && part.renameTo(File(path))) "done" else "failed"
      } catch (error: Throwable) {
        job.error = if ((part.parentFile?.usableSpace ?: 0L) < 100_000_000L) "Not enough free space, or no access to this folder." else error.message ?: error.javaClass.simpleName
        job.status = "failed"
      } finally {
        part.delete()
        pictures.delete()
        sound.delete()
      }
    }.start()
  }

  fun activeCount(): Int = jobs.values.count { it.status == "progress" && !it.cancelled }

  fun percent(): Int {
    val active = jobs.values.filter { it.status == "progress" && !it.cancelled }
    val total = active.sumOf { maxOf(0L, it.total) }
    return if (total <= 0) 0 else (active.sumOf { it.received } * 100 / total).toInt().coerceIn(0, 100)
  }

  fun state(id: String): Map<String, Any> {
    val job = jobs[id] ?: return mapOf("status" to "failed", "error" to "The app was closed.", "received" to 0.0, "total" to 0.0)
    return mapOf("status" to job.status, "error" to job.error, "received" to job.received.toDouble(), "total" to job.total.toDouble())
  }

  fun cancel(id: String) {
    jobs[id]?.cancelled = true
  }
}
