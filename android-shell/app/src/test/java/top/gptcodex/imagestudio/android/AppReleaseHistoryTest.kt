package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.security.PublicKey

class AppReleaseHistoryTest {
    private val signer = TestManifestSigner()
    private val server = TestUpdateServer()
    private val client = OkHttpClient()

    @After
    fun stop() = server.shutdown()

    private fun fetcher(keys: List<PublicKey> = listOf(signer.publicKey)) =
        ChangelogFetcher(client, "ImageStudio/1.9.1", keys)

    private fun parse(json: String) = parseUpdateChangelog(json.toByteArray())

    private fun assertRejects(json: String) {
        try {
            parse(json)
            fail("accepted $json")
        } catch (_: InvalidChangelogException) {
            // expected
        }
    }

    @Test
    fun keepsEveryUsableReleaseNewestFirst() {
        val changelog = parse(
            testChangelogJson(
                listOf(
                    testChangelogRelease("1.9.0"),
                    testChangelogRelease("1.10.0"),
                    testChangelogRelease("1.9.1"),
                ),
            ),
        )
        assertEquals(UPDATE_CHANNEL_STABLE, changelog.channel)
        assertEquals(listOf("1.10.0", "1.9.1", "1.9.0"), changelog.releases.map { it.versionText })
        val newest = changelog.releases.first()
        assertEquals("v1.10.0", newest.tag)
        assertEquals("v1.10.0 — 更新 / Update", newest.title)
        assertEquals("2026-12-03T08:00:00Z", newest.pubDate)
        assertEquals("## v1.10.0\n\n- notes", newest.notes)
        assertEquals("https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.10.0", newest.releasePage)
    }

    @Test
    fun skipsReleasesTheClientCannotTrust() {
        val changelog = parse(
            testChangelogJson(
                listOf(
                    testChangelogRelease("1.9.1"),
                    // Not a version this client can compare.
                    testChangelogRelease("1.9.1").put("version", "next").put("tag", "vnext"),
                    // The version itself must not carry the v.
                    testChangelogRelease("1.9.0").put("version", "v1.9.0"),
                    // The tag disagrees with the version.
                    testChangelogRelease("1.8.1").put("tag", "v1.8.2"),
                    // Release notes beyond the limit the manifest sets.
                    testChangelogRelease("1.8.0").put("notes", "a".repeat(MAX_NOTES_BYTES + 1)),
                    // Not an object.
                    "1.7.0",
                    testChangelogRelease("1.7.1"),
                    // An early release tagged without the v is still kept.
                    testChangelogRelease("1.1.6").put("tag", "1.1.6"),
                ),
            ),
        )
        assertEquals(listOf("1.9.1", "1.7.1", "1.1.6"), changelog.releases.map { it.versionText })
    }

    @Test
    fun fallsBackForUnreadableDatesAndPages() {
        val changelog = parse(
            testChangelogJson(
                listOf(
                    testChangelogRelease("1.9.1").put("pubDate", "昨天").put("releasePage", "http://example.com/releases"),
                    // Nothing but a version and its tag.
                    JSONObject().put("version", "1.9.0").put("tag", "v1.9.0"),
                ),
            ),
        )
        val newest = changelog.releases.first()
        assertEquals("", newest.pubDate)
        assertEquals(RELEASES_PAGE_URL, newest.releasePage)

        val oldest = changelog.releases.last()
        assertEquals("1.9.0", oldest.versionText)
        assertEquals("", oldest.title)
        assertEquals("", oldest.pubDate)
        assertEquals("", oldest.notes)
        assertEquals(RELEASES_PAGE_URL, oldest.releasePage)
    }

    @Test
    fun keepsTheFirstEntryOfARepeatedVersion() {
        val changelog = parse(
            testChangelogJson(
                listOf(
                    testChangelogRelease("1.9.1").put("notes", "first"),
                    testChangelogRelease("1.9.1").put("notes", "second"),
                ),
            ),
        )
        assertEquals(1, changelog.releases.size)
        assertEquals("first", changelog.releases.first().notes)
    }

    @Test
    fun comparesTheTagWithTheVersionAsWritten() {
        // The desktop client compares the tag with the version exactly as the
        // changelog writes it, so both clients keep the same releases.
        val padded = parse(
            testChangelogJson(listOf(testChangelogRelease("1.9.1").put("version", "1.09.1").put("tag", "v1.09.1"))),
        )
        assertEquals("1.09.1", padded.releases.single().versionText)
        assertRejects(testChangelogJson(listOf(testChangelogRelease("1.9.1").put("version", "1.09.1"))))
    }

    @Test
    fun rejectsAChangelogForSomethingElse() {
        assertRejects(testChangelogJson(listOf(testChangelogRelease("1.9.1")), schema = 2))
        assertRejects(testChangelogJson(listOf(testChangelogRelease("1.9.1")), product = "other-product"))
        assertRejects(testChangelogJson(listOf(testChangelogRelease("1.9.1")), channel = "beta"))
        assertRejects("[]")
        assertRejects("not json")
        // Nothing left to show.
        assertRejects(testChangelogJson(emptyList()))
        assertRejects(testChangelogJson(listOf(testChangelogRelease("1.9.1").put("tag", "v1.9.2"))))
    }

    @Test
    fun rejectsAnOversizedChangelog() {
        try {
            parseUpdateChangelog(ByteArray(MAX_CHANGELOG_BYTES + 1) { ' '.code.toByte() })
            fail("accepted an oversized changelog")
        } catch (error: InvalidChangelogException) {
            assertTrue(error.message, error.message.orEmpty().contains("larger than $MAX_CHANGELOG_BYTES bytes"))
        }
    }

    @Test
    fun usesTheFirstSourceThatVerifies() {
        server.putChangelog("/r2/changelog.json", testChangelogJson("1.9.1", "1.9.0"), signer)
        server.putChangelog("/gh/update-changelog.json", testChangelogJson("1.9.0"), signer)
        val changelog = fetcher().fetch(
            listOf(server.source("r2", "/r2/changelog.json"), server.source("github", "/gh/update-changelog.json")),
        )
        assertEquals(listOf("1.9.1", "1.9.0"), changelog.releases.map { it.versionText })
        assertEquals(listOf("/r2/changelog.json", "/r2/changelog.json.sig"), server.requests.map { it.path })
        for (request in server.requests) {
            assertEquals("ImageStudio/1.9.1", request.getHeader("User-Agent"))
            assertEquals("no-cache", request.getHeader("Cache-Control"))
        }
    }

    @Test
    fun fallsBackWhenASourceIsMissingTamperedOrUnusable() {
        server.putChangelog("/gh/update-changelog.json", testChangelogJson("1.9.0"), signer)
        val github = server.source("github", "/gh/update-changelog.json")
        val r2 = server.source("r2", "/r2/changelog.json")
        fun versions() = fetcher().fetch(listOf(r2, github)).releases.map { it.versionText }

        // Missing.
        assertEquals(listOf("1.9.0"), versions())

        // Signed by a key the app does not trust.
        server.putChangelog("/r2/changelog.json", testChangelogJson("1.9.1"), TestManifestSigner())
        assertEquals(listOf("1.9.0"), versions())

        // Changed after signing.
        server.putChangelog("/r2/changelog.json", testChangelogJson("1.9.1"), signer)
        server.put("/r2/changelog.json", testChangelogJson("1.9.2").toByteArray())
        assertEquals(listOf("1.9.0"), versions())

        // Validly signed, but for another channel.
        server.putChangelog("/r2/changelog.json", testChangelogJson(listOf(testChangelogRelease("1.9.1")), channel = "beta"), signer)
        assertEquals(listOf("1.9.0"), versions())
    }

    @Test
    fun reportsEverySourceWhenNoneWorks() {
        server.putChangelog("/gh/update-changelog.json", testChangelogJson("1.9.0"), TestManifestSigner())
        try {
            fetcher().fetch(
                listOf(server.source("r2", "/r2/changelog.json"), server.source("github", "/gh/update-changelog.json")),
            )
            fail("fetched a changelog nobody trusts")
        } catch (error: IOException) {
            val message = error.message.orEmpty()
            assertTrue(message, message.startsWith(APP_RELEASE_HISTORY_FAILURE))
            assertTrue(message, message.contains("r2: GET ") && message.contains("HTTP 404"))
            assertTrue(message, message.contains("github: changelog signature does not verify"))
        }
    }

    @Test
    fun rejectsOversizedResponses() {
        server.put("/r2/changelog.json", ByteArray(MAX_CHANGELOG_BYTES + 1) { ' '.code.toByte() })
        server.put("/r2/changelog.json.sig", ByteArray(10))
        try {
            fetcher().fetch(listOf(server.source("r2", "/r2/changelog.json")))
            fail("accepted an oversized changelog")
        } catch (error: IOException) {
            assertTrue(error.message, error.message.orEmpty().contains("larger than $MAX_CHANGELOG_BYTES bytes"))
        }
    }

    @Test
    fun defaultSourcesSitNextToTheManifest() {
        assertEquals(
            listOf(
                ManifestSource(
                    "r2",
                    "https://update.imagestudio.ink/image-studio/stable/changelog.json",
                    "https://update.imagestudio.ink/image-studio/stable/changelog.json.sig",
                ),
                ManifestSource(
                    "github",
                    "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-changelog.json",
                    "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/update-changelog.json.sig",
                ),
            ),
            defaultChangelogSources(),
        )
    }
}
