package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.Collections

private const val RELEASE_CERT = "d89cc157892f21d2710964f94af73f64452db81bdb7624949eef3ebdb8706af7"
private const val OTHER_CERT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val PACKAGE_NAME = "top.gptcodex.imagestudio.android"

private class FakePlatform(root: File) : AppUpdatePlatform {
    override var currentVersion = "1.4.0"
    override val packageName = PACKAGE_NAME
    override var isDebugBuild = false
    override val downloadsRoot = File(root, "app-updates")
    var certs: Set<String> = setOf(RELEASE_CERT)
    var apkIdentity: ApkIdentity? = ApkIdentity(PACKAGE_NAME, setOf(RELEASE_CERT))
    var canInstall = true
    var pending: PendingInstall? = null
    var clock = 1_000_000L

    override fun installId() = "0123456789abcdef0123456789abcdef"
    override fun installedCertDigests() = certs
    override fun readApk(file: File) = apkIdentity
    override fun canInstallPackages() = canInstall
    override fun loadPending() = pending
    override fun savePending(pending: PendingInstall?) {
        this.pending = pending
    }
    override fun now() = clock
}

private class FakeInstallUi(private val failInstaller: Boolean = false) : AppUpdateInstallUi {
    var permissionRequests = 0
    val installed = mutableListOf<File>()

    override fun openInstallPermissionSettings() {
        permissionRequests++
    }

    override fun openPackageInstaller(apk: File) {
        if (failInstaller) throw IllegalStateException("no installer")
        installed += apk
    }
}

class AppUpdateManagerTest {
    @get:Rule
    val temp = TemporaryFolder()

    private val signer = TestManifestSigner()
    private val server = TestUpdateServer()
    private val apk = ByteArray(300_000) { (it * 7 % 251).toByte() }
    private val statuses: MutableList<AppUpdateStatus> = Collections.synchronizedList(mutableListOf())
    private lateinit var platform: FakePlatform
    private lateinit var manager: AppUpdateManager

    @Before
    fun setUp() {
        platform = FakePlatform(temp.root)
        manager = newManager()
    }

    @After
    fun stop() = server.shutdown()

    private fun newManager() = AppUpdateManager(
        platform,
        OkHttpClient(),
        listOf(server.source("r2", "/stable/manifest.json")),
        listOf(signer.publicKey),
        listOf(server.source("r2", "/stable/changelog.json")),
    ).also { it.statusListener = { status -> statuses += status } }

    private fun apkPath(version: String) = "/releases/v$version/image-studio-$version-android-release.apk"

    private fun packageFile(version: String) = File(platform.downloadsRoot, "$version/image-studio-$version-android-release.apk")

    private fun publish(version: String, cert: String = RELEASE_CERT, rollout: Int? = null, body: ByteArray = apk) {
        val manifest = testManifestJson(version, server.url("/releases/v$version/"), apk, certSha256 = cert, rollout = rollout)
        server.putManifest("/stable/manifest.json", manifest, signer)
        server.put(apkPath(version), body)
    }

    private fun publishChangelog(json: String) = server.putChangelog("/stable/changelog.json", json, signer)

    private fun waitFor(description: String, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 10_000
        while (!condition()) {
            if (System.currentTimeMillis() > deadline) fail("timed out waiting for $description; status ${manager.status()}")
            Thread.sleep(10)
        }
    }

    private fun awaitPhase(phase: String): AppUpdateStatus {
        waitFor(phase) { manager.status().phase == phase }
        return manager.status()
    }

    private fun downloadReady(version: String = "1.4.1") {
        publish(version)
        assertTrue(manager.check(manual = false).canInstall)
        manager.start()
        awaitPhase(AppUpdatePhase.READY)
    }

    private fun assertFailsWith(message: String, block: () -> Unit) {
        try {
            block()
            fail("expected \"$message\"")
        } catch (error: IllegalStateException) {
            assertEquals(message, error.message)
        }
    }

    @Test
    fun checkOffersAnInstallableUpdate() {
        publish("1.4.1")
        val info = manager.check(manual = false)
        assertTrue(info.hasUpdate)
        assertTrue(info.canInstall)
        assertEquals("1.4.0", info.currentVersion)
        assertEquals("1.4.1", info.latestVersion)
        assertEquals(apk.size.toLong(), info.downloadSize)
        val json = info.toJson()
        assertEquals("v1.4.1", json.getString("releaseTag"))
        assertEquals("https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.4.1", json.getString("releaseURL"))
        assertEquals("2026-12-03T08:00:00Z", json.getString("publishedAt"))
        assertEquals("## v1.4.1\n\n- notes", json.getString("body"))
        assertEquals("manifest", json.getString("source"))
        assertEquals("android", json.getString("installKind"))
        assertTrue(json.getBoolean("canInstall"))
        assertFalse(json.has("manualReason"))
        assertFalse(json.has("required"))
    }

    @Test
    fun startNeedsAnOffer() {
        publish("1.4.0")
        val info = manager.check(manual = false)
        assertFalse(info.hasUpdate)
        assertFalse(info.canInstall)
        assertFailsWith(APP_UPDATE_NO_OFFER_MESSAGE) { manager.start() }
        assertFailsWith(APP_UPDATE_NOT_READY_MESSAGE) { manager.install(FakeInstallUi()) }
    }

    @Test
    fun differentSignaturesAndDebugBuildsNeedAManualDownload() {
        publish("1.4.1", cert = OTHER_CERT)
        val mismatch = manager.check(manual = false)
        assertTrue(mismatch.hasUpdate)
        assertFalse(mismatch.canInstall)
        assertEquals(APP_UPDATE_SIGNATURE_MISMATCH_REASON, mismatch.manualReason)

        // When the running app's certificate cannot be read, the system installer decides.
        platform.certs = emptySet()
        assertTrue(manager.check(manual = false).canInstall)

        publish("1.4.1")
        platform.isDebugBuild = true
        val debug = manager.check(manual = false)
        assertTrue(debug.hasUpdate)
        assertFalse(debug.canInstall)
        assertEquals(APP_UPDATE_DEBUG_BUILD_REASON, debug.manualReason)
    }

    @Test
    fun stagedRolloutsHoldBackAutomaticChecksOnly() {
        // This install lands in bucket 48 for 1.4.1.
        publish("1.4.1", rollout = 40)
        assertFalse(manager.check(manual = false).hasUpdate)
        assertTrue(manager.check(manual = true).canInstall)
        publish("1.4.1", rollout = 50)
        assertTrue(manager.check(manual = false).canInstall)
    }

    @Test
    fun downloadsInstallsAndReportsTheOutcome() {
        publish("1.4.1")
        manager.check(manual = false)
        val started = manager.start()
        assertEquals(AppUpdatePhase.DOWNLOADING, started.phase)
        assertEquals(apk.size.toLong(), started.total)
        val ready = awaitPhase(AppUpdatePhase.READY)
        assertEquals(AppUpdateStatus(AppUpdatePhase.READY, "1.4.1", apk.size.toLong(), apk.size.toLong()), ready)
        assertArrayEquals(apk, packageFile("1.4.1").readBytes())
        assertTrue(statuses.any { it.phase == AppUpdatePhase.DOWNLOADING && it.received > 0 })
        assertEquals(ready, statuses.last())
        assertEquals("starting again just reports the state", ready, manager.start())

        val ui = FakeInstallUi()
        manager.install(ui)
        assertEquals(listOf(packageFile("1.4.1")), ui.installed)
        assertEquals(AppUpdatePhase.INSTALLING, manager.status().phase)
        assertEquals(PendingInstall("1.4.0", "1.4.1", platform.clock), platform.pending)
        assertEquals("the record is kept while the installer is open", AppUpdateOutcome(), manager.consumeOutcome())
        assertNotNull(platform.pending)

        // The user backs out of the system installer.
        manager.onInstallerClosed()
        assertEquals(ready, manager.status())
        assertNull(platform.pending)

        // This time the update replaces the app and the new version starts.
        manager.install(ui)
        platform.currentVersion = "1.4.1"
        val restarted = newManager()
        assertEquals(
            AppUpdateOutcome(APP_UPDATE_OUTCOME_UPDATED, "1.4.0", "1.4.1", "1.4.1"),
            restarted.consumeOutcome(),
        )
        assertNull(platform.pending)
        assertFalse("the installed package is removed", packageFile("1.4.1").parentFile!!.exists())
        assertEquals(AppUpdateOutcome(), restarted.consumeOutcome())
    }

    @Test
    fun rejectsChangesWhileGrantingPermission() {
        downloadReady()
        platform.canInstall = false
        val ui = FakeInstallUi()
        manager.install(ui)
        packageFile("1.4.1").appendText("changed")
        platform.canInstall = true
        manager.onInstallPermissionResult(ui)
        assertTrue(ui.installed.isEmpty())
        assertEquals(APP_UPDATE_PACKAGE_CHANGED_MESSAGE, manager.status().error)
        assertNull(platform.pending)
    }

    @Test
    fun installerFailureSurvivesRestartOnce() {
        downloadReady()
        manager.install(FakeInstallUi())
        manager.onInstallerClosed(failed = true)
        assertEquals(APP_UPDATE_OUTCOME_FAILED, newManager().consumeOutcome().result)
        assertNull(platform.pending)
    }

    @Test
    fun asksToAllowInstallsFromTheAppFirst() {
        downloadReady()
        platform.canInstall = false
        val ui = FakeInstallUi()
        manager.install(ui)
        assertEquals(1, ui.permissionRequests)
        assertTrue(ui.installed.isEmpty())
        assertNull(platform.pending)
        assertEquals(AppUpdatePhase.INSTALLING, manager.status().phase)
        manager.onInstallerClosed()
        assertEquals("waiting for the permission, not the installer", AppUpdatePhase.INSTALLING, manager.status().phase)

        // The user came back without allowing it.
        manager.onInstallPermissionResult(ui)
        assertEquals(AppUpdatePhase.READY, manager.status().phase)
        assertEquals(APP_UPDATE_PERMISSION_MESSAGE, manager.status().error)

        // Allowed on the second try; the install carries on by itself.
        manager.install(ui)
        platform.canInstall = true
        manager.onInstallPermissionResult(ui)
        assertEquals(1, ui.installed.size)
        assertEquals(AppUpdatePhase.INSTALLING, manager.status().phase)
        assertNotNull(platform.pending)

        manager.onInstallPermissionResult(ui)
        assertEquals("a stray result does nothing", 1, ui.installed.size)
    }

    @Test
    fun reportsWhenTheInstallerCannotOpen() {
        downloadReady()
        assertFailsWith(APP_UPDATE_INSTALLER_MESSAGE) { manager.install(FakeInstallUi(failInstaller = true)) }
        val status = manager.status()
        assertEquals(AppUpdatePhase.READY, status.phase)
        assertEquals(APP_UPDATE_INSTALLER_MESSAGE, status.error)
        assertEquals("no installer", status.detail)
        assertNull(platform.pending)
    }

    @Test
    fun rejectsPackagesThatChangedOrBelongToAnotherApp() {
        downloadReady()
        packageFile("1.4.1").appendBytes(byteArrayOf(1))
        assertFailsWith(APP_UPDATE_PACKAGE_CHANGED_MESSAGE) { manager.install(FakeInstallUi()) }
        assertEquals(AppUpdatePhase.ERROR, manager.status().phase)
        assertFalse(packageFile("1.4.1").exists())

        manager.start()
        awaitPhase(AppUpdatePhase.READY)
        platform.apkIdentity = ApkIdentity("com.example.other", setOf(RELEASE_CERT))
        assertFailsWith(APP_UPDATE_PACKAGE_MISMATCH_MESSAGE) { manager.install(FakeInstallUi()) }

        manager.start()
        awaitPhase(AppUpdatePhase.READY)
        platform.apkIdentity = ApkIdentity(PACKAGE_NAME, setOf(OTHER_CERT))
        assertFailsWith(APP_UPDATE_PACKAGE_MISMATCH_MESSAGE) { manager.install(FakeInstallUi()) }
        assertNull(platform.pending)

        // An APK the system cannot parse here is left to the installer.
        manager.start()
        awaitPhase(AppUpdatePhase.READY)
        platform.apkIdentity = null
        manager.install(FakeInstallUi())
        assertEquals(AppUpdatePhase.INSTALLING, manager.status().phase)
    }

    @Test
    fun reportsChecksumAndNetworkFailures() {
        val corrupt = apk.copyOf().also { it[1000] = (it[1000] + 1).toByte() }
        publish("1.4.1", body = corrupt)
        manager.check(manual = false)
        manager.start()
        val checksum = awaitPhase(AppUpdatePhase.ERROR)
        assertEquals(APP_UPDATE_CHECKSUM_MESSAGE, checksum.error)
        assertEquals("1.4.1", checksum.version)
        assertTrue(checksum.detail.isNotEmpty())

        // A new check clears the error.
        manager.check(manual = false)
        assertEquals(AppUpdatePhase.IDLE, manager.status().phase)

        server.remove(apkPath("1.4.1"))
        manager.start()
        assertEquals(APP_UPDATE_NETWORK_MESSAGE, awaitPhase(AppUpdatePhase.ERROR).error)
    }

    @Test
    fun cancellingKeepsTheBytesForTheNextAttempt() {
        publish("1.4.1")
        server.setSlow(apkPath("1.4.1"), true)
        manager.check(manual = false)
        manager.start()
        waitFor("some progress") { manager.status().received > 0 }
        assertEquals(AppUpdatePhase.IDLE, manager.cancel().phase)
        val part = File(packageFile("1.4.1").path + ".part")
        assertTrue("kept ${part.length()} bytes", part.length() in 1 until apk.size)

        server.setSlow(apkPath("1.4.1"), false)
        manager.start()
        awaitPhase(AppUpdatePhase.READY)
        assertArrayEquals(apk, packageFile("1.4.1").readBytes())
        assertTrue(server.requests.any { it.getHeader("Range")?.startsWith("bytes=") == true })
    }

    @Test
    fun keepsADownloadedUpdateUntilANewerVersionAppears() {
        downloadReady("1.4.1")
        // An automatic check now held back by a staged rollout keeps the download.
        publish("1.4.1", rollout = 40)
        manager.check(manual = false)
        assertEquals(AppUpdatePhase.READY, manager.status().phase)

        publish("1.4.2")
        manager.check(manual = false)
        assertEquals(AppUpdatePhase.IDLE, manager.status().phase)
        manager.start()
        awaitPhase(AppUpdatePhase.READY)
        assertTrue(packageFile("1.4.2").isFile)
        assertFalse("packages of other versions are removed", packageFile("1.4.1").parentFile!!.exists())
    }

    @Test
    fun releaseHistoryReportsEveryReleaseWithTheFieldsACheckUses() {
        publishChangelog(
            testChangelogJson(
                listOf(
                    testChangelogRelease("1.4.1"),
                    testChangelogRelease("1.5.0"),
                    // Only a version, so the empty fields are left out.
                    JSONObject().put("version", "1.4.0").put("tag", "v1.4.0"),
                ),
            ),
        )
        val history = manager.releaseHistory()
        assertEquals("1.4.0", history.getString("currentVersion"))
        val releases = history.getJSONArray("releases")
        assertEquals(3, releases.length())
        assertEquals(
            listOf("1.5.0", "1.4.1", "1.4.0"),
            (0 until releases.length()).map { releases.getJSONObject(it).getString("version") },
        )

        val newest = releases.getJSONObject(0)
        assertEquals("v1.5.0", newest.getString("tag"))
        assertEquals("v1.5.0 — 更新 / Update", newest.getString("title"))
        assertEquals("2026-12-03T08:00:00Z", newest.getString("publishedAt"))
        assertEquals("## v1.5.0\n\n- notes", newest.getString("body"))
        assertEquals("https://github.com/RoseKhlifa/Image-Studio/releases/tag/v1.5.0", newest.getString("releaseURL"))

        val bare = releases.getJSONObject(2)
        assertEquals("v1.4.0", bare.getString("tag"))
        assertFalse(bare.has("title"))
        assertFalse(bare.has("publishedAt"))
        assertFalse(bare.has("body"))
        assertEquals(RELEASES_PAGE_URL, bare.getString("releaseURL"))
    }

    @Test
    fun releaseHistoryIsKeptForAWhileAndReportsWhyItFailed() {
        publishChangelog(testChangelogJson("1.4.1", "1.4.0"))
        assertEquals(2, manager.releaseHistory().getJSONArray("releases").length())
        val fetched = server.requests.size

        // The sources are left alone while the list is fresh.
        server.remove("/stable/changelog.json")
        server.remove("/stable/changelog.json.sig")
        assertEquals(2, manager.releaseHistory().getJSONArray("releases").length())
        assertEquals(fetched, server.requests.size)

        // Ten minutes on it is fetched again, and now there is nothing to fetch.
        platform.clock += 10L * 60 * 1000
        try {
            manager.releaseHistory()
            fail("reported a history nobody published")
        } catch (error: IOException) {
            val message = error.message.orEmpty()
            assertTrue(message, message.startsWith(APP_RELEASE_HISTORY_FAILURE))
            assertTrue(message, message.contains("HTTP 404"))
        }
    }

    @Test
    fun outcomesFollowTheDesktopRules() {
        val pending = PendingInstall("1.4.0", "1.4.1", 0)
        assertEquals(AppUpdateOutcome(APP_UPDATE_OUTCOME_UPDATED, "1.4.0", "1.4.1", "1.4.1"), appUpdateOutcomeFor(pending, "1.4.1", 1000))
        assertEquals(APP_UPDATE_OUTCOME_FAILED, appUpdateOutcomeFor(pending, "1.4.0", 1000).result)
        assertEquals("a newer version installed another way", "", appUpdateOutcomeFor(pending, "1.4.2", 1000).result)
        assertEquals("too old", "", appUpdateOutcomeFor(pending, "1.4.1", 15L * 24 * 60 * 60 * 1000).result)
        assertEquals("", appUpdateOutcomeFor(null, "1.4.1", 0).result)
        assertEquals("", appUpdateOutcomeFor(pending.copy(toVersion = "garbage"), "1.4.1", 0).result)

        val json = AppUpdateOutcome(APP_UPDATE_OUTCOME_FAILED, "1.4.0", "1.4.1", "1.4.0").toJson()
        assertEquals("failed", json.getString("result"))
        assertEquals("1.4.0", json.getString("fromVersion"))
        assertEquals("1.4.1", json.getString("toVersion"))
        assertEquals("1.4.0", json.getString("currentVersion"))

        val status = AppUpdateStatus(AppUpdatePhase.READY, "1.4.1", 5, 5, error = "oops").toJson()
        assertEquals("ready", status.getString("phase"))
        assertEquals(5L, status.getLong("received"))
        assertEquals("oops", status.getString("error"))
        assertFalse(status.has("detail"))
    }
}
