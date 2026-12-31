package expo.modules.webvideobrowser

import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

// Downloads run on their own threads and continue only while the app process is alive.
object Downloads {
  private class Job {
    @Volatile var received = 0L
    @Volatile var total = 0L
    @Volatile var status = "progress"
    @Volatile var cancelled = false
  }

  private val jobs = ConcurrentHashMap<String, Job>()

  fun start(id: String, url: String, headers: Map<String, String>, path: String) {
    val job = Job()
    jobs[id] = job
    Thread {
      val part = File("$path.$id.part")
      var connection: HttpURLConnection? = null
      try {
        part.parentFile?.mkdirs()
        val open = URL(url).openConnection() as HttpURLConnection
        connection = open
        headers.forEach { (name, value) -> open.setRequestProperty(name, value) }
        open.connectTimeout = 20000
        open.readTimeout = 30000
        if (open.responseCode != 200) throw IllegalStateException("HTTP ${open.responseCode}")
        job.total = open.contentLengthLong
        open.inputStream.use { input ->
          part.outputStream().use { output ->
            val buffer = ByteArray(65536)
            while (!job.cancelled) {
              val count = input.read(buffer)
              if (count < 0) break
              output.write(buffer, 0, count)
              job.received += count
            }
          }
        }
        val complete = !job.cancelled && (job.total <= 0 || job.received == job.total)
        // An existing file is never overwritten.
        job.status = if (complete && !File(path).exists() && part.renameTo(File(path))) "done" else "failed"
      } catch (error: Exception) {
        job.status = "failed"
      } finally {
        if (job.status != "done") part.delete()
        connection?.disconnect()
      }
    }.start()
  }

  fun state(id: String): Map<String, Any> {
    val job = jobs[id] ?: return mapOf("status" to "failed", "received" to 0.0, "total" to 0.0)
    return mapOf("status" to job.status, "received" to job.received.toDouble(), "total" to job.total.toDouble())
  }

  fun cancel(id: String) {
    jobs[id]?.cancelled = true
  }
}
