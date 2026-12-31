package expo.modules.webvideobrowser

import java.io.File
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
          if (audio == null) {
            save(plan.video, part)
          } else {
            save(plan.video, pictures)
            save(audio, sound)
            if (!job.cancelled) Streams.combine(pictures, sound, part)
          }
          if (job.cancelled) throw IllegalStateException("Cancelled")
          job.received = part.length()
          job.total = job.received
        } else {
          val connection = Streams.open(url, headers)
          try {
            job.total = connection.contentLengthLong
            connection.inputStream.use { input ->
              part.outputStream().use { output ->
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
          if (job.cancelled || (job.total > 0 && job.received != job.total)) throw IllegalStateException("Incomplete")
        }
        // An existing file is never overwritten.
        job.status = if (!File(path).exists() && part.renameTo(File(path))) "done" else "failed"
      } catch (error: Throwable) {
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
    val job = jobs[id] ?: return mapOf("status" to "failed", "received" to 0.0, "total" to 0.0)
    return mapOf("status" to job.status, "received" to job.received.toDouble(), "total" to job.total.toDouble())
  }

  fun cancel(id: String) {
    jobs[id]?.cancelled = true
  }
}
