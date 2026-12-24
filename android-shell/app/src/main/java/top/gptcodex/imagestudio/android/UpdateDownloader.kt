package top.gptcodex.imagestudio.android

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest

/** A complete download did not match its SHA-256 on any mirror. */
internal class ChecksumMismatchException(message: String) : IOException(message)

/** The download was cancelled; the partial file is kept for the next attempt. */
internal class DownloadCancelledException : IOException("下载已取消")

/**
 * Downloads a release file from its mirrors with resume, mirror failover and
 * size + SHA-256 verification, following shared/updater-go/download.go. The
 * data goes to `dest.part` first and is renamed to [dest] only once verified.
 */
internal class UpdateDownloader(
    private val client: OkHttpClient,
    private val userAgent: String,
    private val progressIntervalMs: Long = 250,
    private val onProgress: (received: Long, total: Long) -> Unit = { _, _ -> },
) {
    @Volatile private var cancelled = false
    @Volatile private var activeCall: Call? = null

    fun cancel() {
        cancelled = true
        activeCall?.cancel()
    }

    fun download(urls: List<String>, size: Long, sha256: String, dest: File) {
        require(urls.isNotEmpty()) { "no download URLs" }
        require(size > 0 && sha256HexPattern.matches(sha256)) { "a download needs a size and a lowercase sha256" }
        throwIfCancelled()
        if (fileMatches(dest, size, sha256)) {
            throwIfCancelled()
            onProgress(size, size)
            return
        }
        dest.delete()
        val part = File(dest.path + ".part")
        val errors = mutableListOf<String>()
        var checksumFailures = 0
        RandomAccessFile(part, "rw").use { file ->
            var offset = file.length()
            if (offset > size) {
                file.setLength(0)
                offset = 0
            }
            for (attempt in 0 until 2 * urls.size) {
                throwIfCancelled()
                if (attempt > 0) pause(minOf(500L * attempt, 3000L))
                val url = urls[attempt % urls.size]
                if (offset < size) {
                    try {
                        offset = fetchFrom(url, file, offset, size)
                    } catch (error: IOException) {
                        throwIfCancelled()
                        errors += "$url: ${error.message}"
                        // Keep what arrived so the next request resumes from there.
                        offset = minOf(file.length(), size)
                        continue
                    }
                }
                throwIfCancelled()
                if (offset < size) continue
                if (!fileMatches(part, size, sha256)) {
                    checksumFailures++
                    errors += "$url: 下载的文件校验失败"
                    file.setLength(0)
                    offset = 0
                    if (checksumFailures >= urls.size) {
                        // Nothing worth resuming is left.
                        file.close()
                        part.delete()
                        throw ChecksumMismatchException("下载的文件校验失败（${errors.joinToString("；")}）")
                    }
                    continue
                }
                file.close()
                throwIfCancelled()
                if (!part.renameTo(dest)) throw IOException("无法保存更新包")
                onProgress(size, size)
                return
            }
        }
        throw IOException("下载更新失败（${errors.joinToString("；")}）")
    }

    // Appends the bytes from url to file starting at offset and returns the
    // new offset.
    private fun fetchFrom(url: String, file: RandomAccessFile, offset: Long, size: Long): Long {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            // Raw bytes only; transparent gzip would break ranges and sizes.
            .header("Accept-Encoding", "identity")
            .apply { if (offset > 0) header("Range", "bytes=$offset-") }
            .build()
        val call = client.newCall(request)
        activeCall = call
        if (cancelled) call.cancel()
        try {
            call.execute().use { response ->
                var position = offset
                when (response.code) {
                    206 -> {
                        val (start, total) = parseContentRange(response.header("Content-Range"))
                            ?: throw IOException("invalid Content-Range")
                        if (start != offset) throw IOException("server resumed at byte $start, want $offset")
                        if (total >= 0 && total != size) throw IOException("server file size $total, want $size")
                    }
                    200 -> {
                        val length = response.body?.contentLength() ?: -1L
                        if (length >= 0 && length != size) throw IOException("server file size $length, want $size")
                        if (offset > 0) {
                            // The server ignored the Range header; start over.
                            file.setLength(0)
                            position = 0
                        }
                    }
                    else -> throw IOException("HTTP ${response.code}")
                }
                val body = response.body ?: throw IOException("empty response")
                file.seek(position)
                val buffer = ByteArray(64 * 1024)
                var lastReport = 0L
                body.byteStream().use { input ->
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        if (position + read > size) throw IOException("server sent more than $size bytes")
                        file.write(buffer, 0, read)
                        position += read
                        val now = System.currentTimeMillis()
                        if (now - lastReport >= progressIntervalMs) {
                            lastReport = now
                            onProgress(position, size)
                        }
                    }
                }
                return position
            }
        } finally {
            activeCall = null
        }
    }

    private fun throwIfCancelled() {
        if (cancelled) throw DownloadCancelledException()
    }

    private fun pause(millis: Long) {
        val end = System.currentTimeMillis() + millis
        while (true) {
            throwIfCancelled()
            val left = end - System.currentTimeMillis()
            if (left <= 0) return
            Thread.sleep(minOf(left, 100L))
        }
    }
}

private val sha256HexPattern = Regex("^[0-9a-f]{64}$")

/** Parses "bytes start-end/total"; total is -1 for "*". */
internal fun parseContentRange(value: String?): Pair<Long, Long>? {
    val match = Regex("^bytes (\\d+)-(\\d+)/(\\d+|\\*)$").find(value?.trim() ?: return null) ?: return null
    val start = match.groupValues[1].toLongOrNull() ?: return null
    val totalText = match.groupValues[3]
    val total = if (totalText == "*") -1L else totalText.toLongOrNull() ?: return null
    return start to total
}

internal fun fileMatches(file: File, size: Long, sha256: String): Boolean =
    file.isFile && file.length() == size && sha256Hex(file) == sha256

internal fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return toHex(digest.digest())
}

internal fun sha256Hex(data: ByteArray): String = toHex(MessageDigest.getInstance("SHA-256").digest(data))

internal fun toHex(bytes: ByteArray): String {
    val digits = "0123456789abcdef"
    val out = StringBuilder(bytes.size * 2)
    for (byte in bytes) {
        val value = byte.toInt() and 0xff
        out.append(digits[value shr 4]).append(digits[value and 0x0f])
    }
    return out.toString()
}
