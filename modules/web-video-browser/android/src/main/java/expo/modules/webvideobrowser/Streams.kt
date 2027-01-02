package expo.modules.webvideobrowser

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import org.w3c.dom.Element
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.math.ceil

class Segment(val url: String, val start: Long = -1, val length: Long = -1, val key: String? = null, val iv: ByteArray? = null)
class Plan(val video: List<Segment>, val audio: List<Segment>?, val size: Long, val extension: String, val seconds: Double)

private const val LIVE = "Live streams cannot be downloaded."
private const val PROTECTED = "This video is copy-protected and cannot be downloaded."
private const val UNSUPPORTED = "This kind of stream cannot be downloaded yet."

object Streams {
  fun open(url: String, headers: Map<String, String>, start: Long = -1, length: Long = -1): HttpURLConnection {
    val connection = URL(url).openConnection() as HttpURLConnection
    headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
    if (start >= 0) connection.setRequestProperty("Range", "bytes=$start-${start + length - 1}")
    connection.connectTimeout = 20000
    connection.readTimeout = 30000
    val code = connection.responseCode
    if (code != if (start >= 0) 206 else 200) {
      connection.disconnect()
      throw IllegalStateException("The server refused the download (HTTP $code).")
    }
    return connection
  }

  // A long stream is thousands of requests, so one dropped connection must not end the download.
  fun bytes(segment: Segment, headers: Map<String, String>): ByteArray {
    var attempt = 0
    while (true) {
      try {
        val connection = open(segment.url, headers, segment.start, segment.length)
        try {
          return connection.inputStream.use { it.readBytes() }
        } finally {
          connection.disconnect()
        }
      } catch (error: Exception) {
        if (++attempt >= 6) throw error
        Thread.sleep(2000L * attempt)
      }
    }
  }

  private fun resolve(base: String, relative: String) = URL(URL(base), relative).toString()

  private fun attributes(line: String): Map<String, String> =
    Regex("([A-Z0-9-]+)=(\"[^\"]*\"|[^,]*)").findAll(line.substringAfter(':'))
      .associate { it.groupValues[1] to it.groupValues[2].trim('"') }

  fun plan(url: String, headers: Map<String, String>): Plan {
    val text = String(bytes(Segment(url), headers))
    return if (text.trimStart().startsWith("#EXTM3U")) hls(url, text, headers) else dash(url, text)
  }

  private class Media(val segments: List<Segment>, val seconds: Double, val fragmented: Boolean)

  private fun media(url: String, text: String): Media {
    if (!text.contains("#EXT-X-ENDLIST")) throw IllegalStateException(LIVE)
    val segments = mutableListOf<Segment>()
    var seconds = 0.0
    var fragmented = false
    var key: String? = null
    var iv: ByteArray? = null
    var sequence = 0L
    var length = -1L
    var offset = -1L
    var next = 0L
    for (raw in text.lines()) {
      val line = raw.trim()
      if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) sequence = line.substringAfter(':').toLong()
      else if (line.startsWith("#EXTINF:")) seconds += line.substringAfter(':').substringBefore(',').toDoubleOrNull() ?: 0.0
      else if (line.startsWith("#EXT-X-KEY:")) {
        val values = attributes(line)
        val method = values["METHOD"]
        if (method == "NONE") {
          key = null
        } else {
          if (method != "AES-128" || (values["KEYFORMAT"] ?: "identity") != "identity") throw IllegalStateException(PROTECTED)
          key = resolve(url, values.getValue("URI"))
          iv = values["IV"]?.substring(2)?.padStart(32, '0')?.chunked(2)?.map { it.toInt(16).toByte() }?.toByteArray()
        }
      } else if (line.startsWith("#EXT-X-MAP:")) {
        val values = attributes(line)
        val range = values["BYTERANGE"]?.split('@')
        fragmented = true
        segments.add(Segment(resolve(url, values.getValue("URI")), range?.getOrNull(1)?.toLong() ?: if (range == null) -1L else 0L, range?.get(0)?.toLong() ?: -1L))
      } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
        val range = line.substringAfter(':').split('@')
        length = range[0].toLong()
        offset = range.getOrNull(1)?.toLong() ?: next
      } else if (line.isNotEmpty() && !line.startsWith("#")) {
        val number = sequence++
        val vector = if (key == null) null else iv ?: ByteArray(16).also { ByteBuffer.wrap(it).putLong(8, number) }
        segments.add(Segment(resolve(url, line), offset, length, key, vector))
        if (length > 0) next = offset + length
        offset = -1
        length = -1
      }
    }
    return Media(segments, seconds, fragmented)
  }

  private fun hls(url: String, text: String, headers: Map<String, String>): Plan {
    val lines = text.lines().map { it.trim() }
    val variants = lines.indices.filter { lines[it].startsWith("#EXT-X-STREAM-INF:") }.mapNotNull { index ->
      val address = lines.drop(index + 1).firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
      address?.let { attributes(lines[index]) to resolve(url, it) }
    }
    var videoUrl = url
    var videoText = text
    var audioUrl: String? = null
    var bandwidth = 0L
    if (variants.isNotEmpty()) {
      val usable = variants.filter { val codecs = it.first["CODECS"]; codecs == null || codecs.contains("avc") }.ifEmpty { variants }
      val best = usable.maxByOrNull { it.first["BANDWIDTH"]?.toLongOrNull() ?: 0L }!!
      videoUrl = best.second
      videoText = String(bytes(Segment(videoUrl), headers))
      bandwidth = (best.first["AVERAGE-BANDWIDTH"] ?: best.first["BANDWIDTH"])?.toLongOrNull() ?: 0L
      val group = best.first["AUDIO"]
      if (group != null) {
        val renditions = lines.filter { it.startsWith("#EXT-X-MEDIA:") }.map { attributes(it) }
          .filter { it["TYPE"] == "AUDIO" && it["GROUP-ID"] == group && it["URI"] != null }
        val chosen = renditions.firstOrNull { it["DEFAULT"] == "YES" } ?: renditions.firstOrNull()
        audioUrl = chosen?.get("URI")?.let { resolve(url, it) }
      }
    }
    val video = media(videoUrl, videoText)
    val audio = audioUrl?.let { media(it, String(bytes(Segment(it), headers))).segments }
    return Plan(video.segments, audio, (bandwidth / 8.0 * video.seconds).toLong(), "mp4", video.seconds)
  }

  private fun Element.children(name: String): List<Element> =
    (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }.filter { it.tagName == name }

  private fun seconds(value: String): Double {
    val match = Regex("P(?:(\\d+)D)?T?(?:(\\d+)H)?(?:(\\d+)M)?(?:([\\d.]+)S)?").find(value) ?: return 0.0
    val (days, hours, minutes, rest) = match.destructured
    return (days.toDoubleOrNull() ?: 0.0) * 86400 + (hours.toDoubleOrNull() ?: 0.0) * 3600 + (minutes.toDoubleOrNull() ?: 0.0) * 60 + (rest.toDoubleOrNull() ?: 0.0)
  }

  private fun dash(url: String, text: String): Plan {
    if (text.contains("<ContentProtection")) throw IllegalStateException(PROTECTED)
    val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(ByteArrayInputStream(text.toByteArray())).documentElement
    if (root.getAttribute("type") == "dynamic") throw IllegalStateException(LIVE)
    val period = root.children("Period").singleOrNull() ?: throw IllegalStateException(UNSUPPORTED)
    val total = seconds(period.getAttribute("duration").ifEmpty { root.getAttribute("mediaPresentationDuration") })
    var size = 0L

    fun track(type: String, codec: String): List<Segment>? {
      val all = period.children("AdaptationSet").flatMap { set -> set.children("Representation").map { set to it } }
        .filter { (set, item) -> set.getAttribute("contentType") == type || item.getAttribute("mimeType").ifEmpty { set.getAttribute("mimeType") }.startsWith(type) }
      val preferred = all.filter { (set, item) -> item.getAttribute("codecs").ifEmpty { set.getAttribute("codecs") }.startsWith(codec) }.ifEmpty { all }
      val (set, item) = preferred.maxByOrNull { it.second.getAttribute("bandwidth").toLongOrNull() ?: 0L } ?: return null
      val bandwidth = item.getAttribute("bandwidth").toLongOrNull() ?: 0L
      size += (bandwidth / 8.0 * total).toLong()
      var base = url
      for (element in listOf(root, period, set, item)) element.children("BaseURL").firstOrNull()?.let { base = resolve(base, it.textContent.trim()) }
      if (listOf(set, item).any { it.children("SegmentList").isNotEmpty() }) throw IllegalStateException(UNSUPPORTED)
      val templates = listOf(period, set, item).mapNotNull { it.children("SegmentTemplate").firstOrNull() }
      if (templates.isEmpty()) {
        if (base == url) throw IllegalStateException(UNSUPPORTED)
        return listOf(Segment(base))
      }
      fun value(name: String) = templates.lastOrNull { it.hasAttribute(name) }?.getAttribute(name)
      fun fill(pattern: String, number: Long, time: Long): String {
        val filled = Regex("\\$(RepresentationID|Number|Time|Bandwidth)(%0(\\d+)d)?\\$").replace(pattern) { match ->
          val result = when (match.groupValues[1]) {
            "RepresentationID" -> item.getAttribute("id")
            "Number" -> number.toString()
            "Time" -> time.toString()
            else -> bandwidth.toString()
          }
          result.padStart(match.groupValues[3].toIntOrNull() ?: 0, '0')
        }
        return resolve(base, filled)
      }
      val media = value("media") ?: throw IllegalStateException(UNSUPPORTED)
      val scale = value("timescale")?.toDouble() ?: 1.0
      var number = value("startNumber")?.toLong() ?: 1L
      val list = mutableListOf<Segment>()
      value("initialization")?.let { list.add(Segment(fill(it, number, 0))) }
      val timeline = templates.lastOrNull { it.children("SegmentTimeline").isNotEmpty() }?.children("SegmentTimeline")?.first()
      if (timeline != null) {
        var time = 0L
        for (entry in timeline.children("S")) {
          time = entry.getAttribute("t").toLongOrNull() ?: time
          val length = entry.getAttribute("d").toLong()
          val repeats = entry.getAttribute("r").toLongOrNull() ?: 0L
          if (repeats < 0) throw IllegalStateException(UNSUPPORTED)
          for (index in 0..repeats) {
            list.add(Segment(fill(media, number++, time)))
            time += length
          }
        }
      } else {
        val length = value("duration")?.toDouble() ?: throw IllegalStateException(UNSUPPORTED)
        val count = ceil(total * scale / length).toInt()
        for (index in 0 until count) list.add(Segment(fill(media, number++, (index * length).toLong())))
      }
      return list
    }

    val video = track("video", "avc") ?: throw IllegalStateException(UNSUPPORTED)
    val audio = track("audio", "mp4a")
    return Plan(video, audio, size, "mp4", total)
  }

  // A converted file is only accepted if it is about as long and as large as what was downloaded.
  fun isWhole(output: File, inputBytes: Long, seconds: Double): Boolean {
    if (output.length() < inputBytes * 0.8) return false
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(output.path)
      val length = (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) / 1000.0
      length >= seconds * 0.97
    } catch (error: Exception) {
      false
    } finally {
      retriever.release()
    }
  }

  // Writes an MP4, which can be seeked properly, without re-encoding.
  fun combine(sources: List<Pair<File, String>>, output: File) {
    val muxer = MediaMuxer(output.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    val extractors = mutableListOf<MediaExtractor>()
    try {
      val tracks = sources.mapNotNull { (file, kind) ->
        val extractor = MediaExtractor()
        extractors.add(extractor)
        extractor.setDataSource(file.path)
        val index = (0 until extractor.trackCount).firstOrNull { extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)!!.startsWith(kind) }
        index?.let {
          extractor.selectTrack(it)
          extractor to muxer.addTrack(extractor.getTrackFormat(it))
        }
      }
      val origin = tracks.minOf { it.first.sampleTime }
      muxer.start()
      val buffer = ByteBuffer.allocate(8 * 1024 * 1024)
      val info = MediaCodec.BufferInfo()
      while (true) {
        val (extractor, track) = tracks.filter { it.first.sampleTime >= 0 }.minByOrNull { it.first.sampleTime } ?: break
        val count = extractor.readSampleData(buffer, 0)
        if (count < 0) break
        val flags = if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
        info.set(0, count, maxOf(0L, extractor.sampleTime - origin), flags)
        muxer.writeSampleData(track, buffer, info)
        extractor.advance()
      }
      muxer.stop()
    } finally {
      extractors.forEach { it.release() }
      muxer.release()
    }
  }
}
