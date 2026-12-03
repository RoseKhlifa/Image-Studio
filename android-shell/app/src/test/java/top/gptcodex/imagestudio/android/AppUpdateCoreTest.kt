package top.gptcodex.imagestudio.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

class AppUpdateCoreTest {
    // A throwaway key; the manifest below was signed with its private half
    // (openssl dgst -sha256 -sign), which is what update-manifest sign does.
    private val testKeyPem = """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/ECJT/lTeN9PfEmt2/aAyO6bc7tQ
14CaXW5IkyyNO53QX66wsNncXQtR4IsZW6dX1x/wRqDUXMVuLIhBVB65lQ==
-----END PUBLIC KEY-----"""
    private val signedManifest = """{"schema":1,"product":"image-studio","channel":"stable","version":"1.4.0","tag":"v1.4.0","pubDate":"2026-12-03T08:00:00Z","notes":"## Notes\n\n- one","releasePage":"https://github.com/RoseKhlifa/Image-Studio/releases","mirrors":["https://update.imagestudio.ink/image-studio/releases/v1.4.0/"],"files":{"android":{"name":"image-studio-1.4.0-android-release.apk","size":123456,"sha256":"0000000000000000000000000000000000000000000000000000000000000001","certSha256":"d89cc157892f21d2710964f94af73f64452db81bdb7624949eef3ebdb8706af7"}}}"""
    private val signature = "MEUCIQCH5RHm7DIfSmE38FVEuMPzmrt7rTqZ5zUVzwCIENIgwAIgXU8fo10CbVuzence6Q/dG1s6cmpHNzBzwO7UNdCH9DQ=\n"

    private fun v(text: String): SemVer = SemVer.parse(text) ?: error("unparsable version $text")

    @Test
    fun versionsCompareLikeTheDesktopUpdater() {
        assertTrue(v("1.4.0") > v("1.3.9"))
        assertTrue(v("1.10.0") > v("1.9.9"))
        assertTrue(v("1.4.0") > v("1.4.0-beta.1"))
        assertTrue(v("1.4.0-beta.2") > v("1.4.0-beta.1"))
        assertTrue(v("1.4.0-beta.11") > v("1.4.0-beta.2"))
        assertTrue(v("1.4.0-beta") > v("1.4.0-1"))
        assertTrue(v("1.4.0-alpha.1") < v("1.4.0-alpha.1.1"))
        assertEquals(0, v("1.4.0+abc").compareTo(v("v1.4.0")))
        assertEquals("1.4.0-ci.30.1+0f9cea0", v("1.4.0-ci.30.1+0f9cea0").toString())
        for (invalid in listOf("", "1.4", "1.4.0.1", "1.4.x", "1.4.0-", "1.4.0+", "1.4.0-a..b", "1234567890.0.0")) {
            assertNull("accepted \"$invalid\"", SemVer.parse(invalid))
        }
    }

    @Test
    fun parsesAndVerifiesASignedManifest() {
        val data = signedManifest.toByteArray()
        assertTrue(verifyManifestSignature(data, signature.toByteArray(), listOf(parsePublicKeyPem(testKeyPem))))
        val manifest = parseUpdateManifest(data)
        assertEquals("1.4.0", manifest.versionText)
        assertEquals("## Notes\n\n- one", manifest.notes)
        assertEquals(
            listOf("https://update.imagestudio.ink/image-studio/releases/v1.4.0/image-studio-1.4.0-android-release.apk"),
            manifest.downloadUrls(UPDATE_FILE_ANDROID),
        )
        assertEquals("d89cc157892f21d2710964f94af73f64452db81bdb7624949eef3ebdb8706af7", manifest.files.getValue(UPDATE_FILE_ANDROID).certSha256)
    }

    @Test
    fun rejectsTamperedManifestsBadSignaturesAndUntrustedKeys() {
        val key = parsePublicKeyPem(testKeyPem)
        val data = signedManifest.toByteArray()
        assertFalse(verifyManifestSignature(signedManifest.replace("123456", "123457").toByteArray(), signature.toByteArray(), listOf(key)))
        assertFalse(verifyManifestSignature(data, "not base64!".toByteArray(), listOf(key)))
        assertFalse(verifyManifestSignature(data, ByteArray(0), listOf(key)))
        assertFalse(verifyManifestSignature(data, signature.toByteArray(), emptyList()))
        assertFalse("only the built-in keys are trusted in the app", verifyManifestSignature(data, signature.toByteArray(), trustedUpdateKeys))
    }

    @Test
    fun trustedKeysMatchTheDesktopUpdater() {
        val keysGo = File("../../shared/updater-go/keys.go")
        assertTrue("expected to run from android-shell/app, missing ${keysGo.absolutePath}", keysGo.isFile)
        val normalize = { pem: String -> pem.replace("\r\n", "\n").trim() }
        val desktopKeys = Regex("-----BEGIN PUBLIC KEY-----[^-]+-----END PUBLIC KEY-----")
            .findAll(keysGo.readText())
            .map { normalize(it.value) }
            .toList()
        assertEquals(desktopKeys, listOf(TRUSTED_MAIN_KEY_PEM, TRUSTED_BACKUP_KEY_PEM).map(normalize))
        assertEquals(2, trustedUpdateKeys.size)
    }

    @Test
    fun rejectsInvalidManifests() {
        val cases = mapOf<String, (JSONObject) -> Unit>(
            "schema" to { it.put("schema", 2) },
            "product" to { it.put("product", "other") },
            "v prefix" to { it.put("version", "v1.4.0") },
            "tag" to { it.put("tag", "v1.4.1") },
            "pubDate" to { it.put("pubDate", "yesterday") },
            "http release page" to { it.put("releasePage", "http://example.com/") },
            "mirror without slash" to { it.put("mirrors", JSONArray(listOf("https://example.com/a"))) },
            "no mirrors" to { it.put("mirrors", JSONArray()) },
            "rollout" to { it.put("rollout", 101) },
            "path in name" to { it.getJSONObject("files").getJSONObject("android").put("name", "../evil.apk") },
            "sha256" to { it.getJSONObject("files").getJSONObject("android").put("sha256", "ABC") },
            "certSha256" to { it.getJSONObject("files").getJSONObject("android").put("certSha256", "D8:9C") },
            "no files" to { it.put("files", JSONObject()) },
        )
        for ((name, change) in cases) {
            val json = JSONObject(signedManifest).also(change)
            try {
                parseUpdateManifest(json.toString().toByteArray())
                fail("accepted an invalid manifest: $name")
            } catch (_: InvalidManifestException) {
            }
        }
    }

    @Test
    fun evaluatesUpdatesLikeTheDesktopPolicy() {
        val manifest = parseUpdateManifest(signedManifest.toByteArray())
        val android = UpdateTarget(UPDATE_KIND_ANDROID, UPDATE_FILE_ANDROID)

        val offer = evaluateUpdate(manifest, v("1.3.9"), android, rolloutBucket = 50, manual = false)
        assertTrue(offer.available)
        assertTrue(offer.autoInstall)
        assertEquals("1.4.0", offer.version)
        assertEquals(123456L, offer.file?.size)

        assertFalse(evaluateUpdate(manifest, v("1.4.0"), android, 50, false).available)
        assertFalse(evaluateUpdate(manifest, v("1.4.1"), android, 50, false).available)
        assertFalse("CI build of the same release", evaluateUpdate(manifest, v("1.4.0-ci.30.1+abc"), android, 50, false).available)
        assertTrue("CI build of an older release", evaluateUpdate(manifest, v("1.3.9-ci.2.1"), android, 50, false).available)

        val staged = manifest.copy(rollout = 20)
        assertTrue(evaluateUpdate(staged, v("1.3.9"), android, 50, manual = false).heldByRollout)
        assertTrue("manual checks skip rollout holds", evaluateUpdate(staged, v("1.3.9"), android, 50, manual = true).available)
        assertTrue(evaluateUpdate(staged, v("1.3.9"), android, 10, manual = false).available)

        val required = evaluateUpdate(manifest.copy(rollout = 0, minimumVersion = v("1.3.5")), v("1.3.0"), android, 99, false)
        assertTrue(required.available)
        assertTrue(required.required)

        val disabled = evaluateUpdate(manifest.copy(disabledKinds = listOf("android")), v("1.3.9"), android, 50, false)
        assertTrue(disabled.available)
        assertFalse(disabled.autoInstall)
        assertEquals("应用内更新已暂时关闭，请前往下载页更新", disabled.manualReason)

        val noApk = evaluateUpdate(manifest.copy(files = emptyMap()), v("1.3.9"), android, 50, false)
        assertFalse(noApk.autoInstall)
        assertEquals("这个版本没有提供当前平台的更新包", noApk.manualReason)
    }

    @Test
    fun rolloutBucketsMatchTheDesktopUpdater() {
        // Expected values come from updater.RolloutBucket in shared/updater-go.
        assertEquals(61, rolloutBucket("0123456789abcdef0123456789abcdef", "1.4.0"))
        assertEquals(48, rolloutBucket("0123456789abcdef0123456789abcdef", "1.4.1"))
        assertEquals(58, rolloutBucket("ffffffffffffffffffffffffffffffff", "2.0.0-beta.1"))
        assertEquals(93, rolloutBucket("", "1.0.0"))
    }
}
