package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Collections
import java.util.concurrent.TimeUnit

class UpdateDownloaderTest {
    @get:Rule
    val temp = TemporaryFolder()

    private val payload = ByteArray(200_000) { (it * 31 % 251).toByte() }
    private val sum = sha256Hex(payload)
    private val servers = mutableListOf<MockWebServer>()
    private val client = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()

    @After
    fun stopServers() {
        servers.forEach { it.shutdown() }
    }

    private fun serve(respond: (RecordedRequest) -> MockResponse): String {
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = respond(request)
        }
        server.start()
        servers += server
        return server.url("/asset.apk").toString()
    }

    // Serves data, honouring "Range: bytes=N-".
    private fun serveFile(request: RecordedRequest, data: ByteArray): MockResponse {
        val range = request.getHeader("Range") ?: return MockResponse().setBody(Buffer().write(data))
        val start = range.removePrefix("bytes=").removeSuffix("-").toInt()
        return MockResponse()
            .setResponseCode(206)
            .addHeader("Content-Range", "bytes $start-${data.size - 1}/${data.size}")
            .setBody(Buffer().write(data, start, data.size - start))
    }

    private fun downloader() = UpdateDownloader(client, "ImageStudio/test")

    @Test
    fun downloadsAndVerifiesTheFile() {
        val url = serve { serveFile(it, payload) }
        val dest = File(temp.root, "asset.apk")
        val progress = mutableListOf<Long>()
        UpdateDownloader(client, "ImageStudio/test", progressIntervalMs = 0) { received, total ->
            assertEquals(payload.size.toLong(), total)
            progress += received
        }.download(listOf(url), payload.size.toLong(), sum, dest)
        assertArrayEquals(payload, dest.readBytes())
        assertFalse(File(dest.path + ".part").exists())
        assertEquals(payload.size.toLong(), progress.last())
    }

    @Test
    fun failsOverToTheNextMirror() {
        val broken = serve { MockResponse().setResponseCode(404) }
        val good = serve { serveFile(it, payload) }
        val dest = File(temp.root, "asset.apk")
        downloader().download(listOf(broken, good), payload.size.toLong(), sum, dest)
        assertArrayEquals(payload, dest.readBytes())
    }

    @Test
    fun rejectsCorruptDownloadsWithoutLeavingFilesBehind() {
        val corrupt = payload.copyOf().also { it[it.size / 2] = (it[it.size / 2] + 1).toByte() }
        val first = serve { serveFile(it, corrupt) }
        val second = serve { serveFile(it, corrupt) }
        val dest = File(temp.root, "asset.apk")
        try {
            downloader().download(listOf(first, second), payload.size.toLong(), sum, dest)
            fail("a corrupt download was accepted")
        } catch (_: ChecksumMismatchException) {
        }
        assertFalse(dest.exists())
        assertFalse(File(dest.path + ".part").exists())
    }

    @Test
    fun resumesTruncatedChunkedBodyWithoutPublishingIt() {
        val dest = File(temp.root, "asset.apk")
        val ranges = Collections.synchronizedList(mutableListOf<String?>())
        val url = serve {
            ranges += it.getHeader("Range")
            if (ranges.size == 1) MockResponse().setChunkedBody(Buffer().write(payload, 0, 4096), 1024)
            else {
                assertFalse(dest.exists())
                serveFile(it, payload)
            }
        }
        downloader().download(listOf(url), payload.size.toLong(), sum, dest)
        assertEquals(listOf(null, "bytes=4096-"), ranges)
        assertArrayEquals(payload, dest.readBytes())
    }

    @Test
    fun resumesFromAPartialDownload() {
        val ranges = Collections.synchronizedList(mutableListOf<String?>())
        val url = serve {
            ranges += it.getHeader("Range")
            serveFile(it, payload)
        }
        val dest = File(temp.root, "asset.apk")
        File(dest.path + ".part").writeBytes(payload.copyOfRange(0, 50_000))
        downloader().download(listOf(url), payload.size.toLong(), sum, dest)
        assertEquals(listOf<String?>("bytes=50000-"), ranges)
        assertArrayEquals(payload, dest.readBytes())
    }

    @Test
    fun reusesAnAlreadyVerifiedFile() {
        val dest = File(temp.root, "asset.apk").apply { writeBytes(payload) }
        var requests = 0
        val url = serve {
            requests++
            serveFile(it, payload)
        }
        downloader().download(listOf(url), payload.size.toLong(), sum, dest)
        assertEquals(0, requests)
        assertTrue(dest.isFile)
    }

    @Test
    fun parsesContentRange() {
        assertEquals(100L to 1000L, parseContentRange("bytes 100-999/1000"))
        assertEquals(0L to -1L, parseContentRange("bytes 0-9/*"))
        assertEquals(null, parseContentRange("items 0-9/10"))
        assertEquals(null, parseContentRange(null))
    }
}
