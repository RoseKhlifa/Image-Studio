package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class AppUpdateFetcherTest {
    private val signer = TestManifestSigner()
    private val server = TestUpdateServer()
    private val client = OkHttpClient()
    private val apk = ByteArray(1000) { it.toByte() }

    @After
    fun stop() = server.shutdown()

    private fun fetcher(keys: List<java.security.PublicKey> = listOf(signer.publicKey)) =
        ManifestFetcher(client, "ImageStudio/1.4.0", keys)

    private fun manifest(version: String, channel: String = UPDATE_CHANNEL_STABLE) =
        testManifestJson(version, server.url("/files/"), apk, channel = channel)

    @Test
    fun usesTheFirstSourceThatVerifies() {
        server.putManifest("/r2/manifest.json", manifest("1.4.1"), signer)
        server.putManifest("/gh/update-manifest.json", manifest("1.4.0"), signer)
        val result = fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), server.source("github", "/gh/update-manifest.json")))
        assertEquals("1.4.1", result.versionText)
        assertEquals(listOf("/r2/manifest.json", "/r2/manifest.json.sig"), server.requests.map { it.path })
        for (request in server.requests) {
            assertEquals("ImageStudio/1.4.0", request.getHeader("User-Agent"))
            assertEquals("no-cache", request.getHeader("Cache-Control"))
        }
    }

    @Test
    fun fallsBackWhenASourceIsMissingTamperedOrOnAnotherChannel() {
        server.putManifest("/gh/update-manifest.json", manifest("1.4.0"), signer)
        val github = server.source("github", "/gh/update-manifest.json")

        // Missing.
        assertEquals("1.4.0", fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), github)).versionText)

        // Signed by a key the app does not trust.
        server.putManifest("/r2/manifest.json", manifest("1.4.1"), TestManifestSigner())
        assertEquals("1.4.0", fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), github)).versionText)

        // Changed after signing.
        server.putManifest("/r2/manifest.json", manifest("1.4.1"), signer)
        server.put("/r2/manifest.json", manifest("1.4.2").toByteArray())
        assertEquals("1.4.0", fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), github)).versionText)

        // Validly signed, but for another channel.
        server.putManifest("/r2/manifest.json", manifest("1.5.0-beta.1", channel = "beta"), signer)
        assertEquals("1.4.0", fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), github)).versionText)
    }

    @Test
    fun reportsEverySourceWhenNoneWorks() {
        server.putManifest("/gh/update-manifest.json", manifest("1.4.0"), TestManifestSigner())
        try {
            fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json"), server.source("github", "/gh/update-manifest.json")))
            fail("fetched a manifest nobody trusts")
        } catch (error: IOException) {
            val message = error.message.orEmpty()
            assertTrue(message, message.startsWith("无法获取更新信息"))
            assertTrue(message, message.contains("r2: GET ") && message.contains("HTTP 404"))
            assertTrue(message, message.contains("github: manifest signature does not verify"))
        }
    }

    @Test
    fun rejectsOversizedResponses() {
        server.put("/r2/manifest.json", ByteArray(MAX_MANIFEST_BYTES + 1) { ' '.code.toByte() })
        server.put("/r2/manifest.json.sig", ByteArray(10))
        try {
            fetcher().fetch(listOf(server.source("r2", "/r2/manifest.json")))
            fail("accepted an oversized manifest")
        } catch (error: IOException) {
            assertTrue(error.message, error.message.orEmpty().contains("larger than $MAX_MANIFEST_BYTES bytes"))
        }
    }

    @Test
    fun defaultSourcesMatchTheDesktopUpdater() {
        assertEquals(
            listOf(
                ManifestSource(
                    "r2",
                    "https://update.imagestudio.ink/image-studio/stable/manifest.json",
                    "https://update.imagestudio.ink/image-studio/stable/manifest.json.sig",
                ),
                ManifestSource(
                    "github",
                    "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-manifest.json",
                    "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-manifest.json.sig",
                ),
            ),
            defaultManifestSources(),
        )
        assertEquals("ImageStudio/1.4.0", appUpdateUserAgent("1.4.0"))
    }
}
