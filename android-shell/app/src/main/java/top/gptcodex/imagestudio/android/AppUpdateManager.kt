package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.PublicKey
import kotlin.concurrent.thread

// In-app updates for the Android shell. The states, messages and JSON shapes
// follow the desktop service (image-studio/backend/app_update*.go) so the
// same update dialog drives both.

internal const val APP_UPDATE_STATUS_EVENT = "app-update:status"

internal object AppUpdatePhase {
    const val IDLE = "idle"
    const val DOWNLOADING = "downloading"
    const val READY = "ready"
    const val INSTALLING = "installing"
    const val ERROR = "error"
}

internal const val APP_UPDATE_DEBUG_BUILD_REASON = "调试版本不支持应用内更新，请前往下载页下载正式版"
internal const val APP_UPDATE_SIGNATURE_MISMATCH_REASON = "当前安装包与正式版签名不同，无法直接覆盖安装，需要卸载后从下载页重新安装"
internal const val APP_UPDATE_NO_OFFER_MESSAGE = "没有可以安装的更新，请重新检查更新"
internal const val APP_UPDATE_NOT_READY_MESSAGE = "更新包还没有下载完成"
internal const val APP_UPDATE_CHECKSUM_MESSAGE = "更新包校验失败，请稍后重试"
internal const val APP_UPDATE_NETWORK_MESSAGE = "下载更新失败，请检查网络后重试"
internal const val APP_UPDATE_PACKAGE_CHANGED_MESSAGE = "更新包已损坏，请重新下载"
internal const val APP_UPDATE_PACKAGE_MISMATCH_MESSAGE = "更新包与当前安装的应用不匹配，请前往下载页更新"
internal const val APP_UPDATE_PERMISSION_MESSAGE = "需要允许 Image Studio 安装应用才能更新"
internal const val APP_UPDATE_SETTINGS_MESSAGE = "无法打开系统设置，请在设置里允许 Image Studio 安装应用"
internal const val APP_UPDATE_INSTALLER_MESSAGE = "无法打开系统安装界面"

private const val CANCEL_WAIT_MS = 5_000L
private const val OUTCOME_MAX_AGE_MS = 14L * 24 * 60 * 60 * 1000
private const val RELEASE_HISTORY_MAX_AGE_MS = 10L * 60 * 1000

/** The update state shown by the update dialog. */
internal data class AppUpdateStatus(
    val phase: String = AppUpdatePhase.IDLE,
    val version: String = "",
    val received: Long = 0,
    val total: Long = 0,
    /** A short message for the user; detail keeps the cause for troubleshooting. */
    val error: String = "",
    val detail: String = "",
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("phase", phase)
        if (version.isNotEmpty()) put("version", version)
        put("received", received)
        put("total", total)
        if (error.isNotEmpty()) put("error", error)
        if (detail.isNotEmpty()) put("detail", detail)
    }
}

/** What a check found. */
internal data class AppUpdateInfo(
    val currentVersion: String,
    val latestVersion: String,
    val releaseTag: String,
    val releaseURL: String,
    val publishedAt: String,
    val body: String,
    val hasUpdate: Boolean,
    /** The update can be downloaded and installed in-app; otherwise manualReason says why not. */
    val canInstall: Boolean,
    val manualReason: String,
    val required: Boolean,
    val downloadSize: Long,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("currentVersion", currentVersion)
        put("latestVersion", latestVersion)
        put("releaseTag", releaseTag)
        put("releaseURL", releaseURL)
        if (publishedAt.isNotEmpty()) put("publishedAt", publishedAt)
        if (body.isNotEmpty()) put("body", body)
        put("hasUpdate", hasUpdate)
        put("source", "manifest")
        put("installKind", UPDATE_KIND_ANDROID)
        put("canInstall", canInstall)
        if (manualReason.isNotEmpty()) put("manualReason", manualReason)
        if (required) put("required", true)
        if (downloadSize > 0) put("downloadSize", downloadSize)
    }
}

/** An update handed to the system installer; kept across restarts. */
internal data class PendingInstall(val fromVersion: String, val toVersion: String, val startedAtMillis: Long)

internal const val APP_UPDATE_OUTCOME_UPDATED = "updated"
internal const val APP_UPDATE_OUTCOME_FAILED = "failed"

/** How the last in-app update went; result is empty when there is nothing to report. */
internal data class AppUpdateOutcome(
    val result: String = "",
    val fromVersion: String = "",
    val toVersion: String = "",
    val currentVersion: String = "",
) {
    fun toJson(): JSONObject = JSONObject()
        .put("result", result)
        .put("fromVersion", fromVersion)
        .put("toVersion", toVersion)
        .put("currentVersion", currentVersion)
}

/** Whether the version handed to the installer is the one running now. */
internal fun appUpdateOutcomeFor(pending: PendingInstall?, current: String, nowMillis: Long): AppUpdateOutcome {
    if (pending == null || nowMillis - pending.startedAtMillis > OUTCOME_MAX_AGE_MS) return AppUpdateOutcome()
    val want = SemVer.parse(pending.toVersion) ?: return AppUpdateOutcome()
    val running = SemVer.parse(current) ?: return AppUpdateOutcome()
    val compared = running.compareTo(want)
    // A newer version installed some other way is not worth a notice.
    if (compared > 0) return AppUpdateOutcome()
    val result = if (compared == 0) APP_UPDATE_OUTCOME_UPDATED else APP_UPDATE_OUTCOME_FAILED
    return AppUpdateOutcome(result, pending.fromVersion, pending.toVersion, current)
}

/** The package name and signing certificate digests of an APK. */
internal data class ApkIdentity(val packageName: String, val certDigests: Set<String>)

/** The Android parts the manager needs, kept apart so it can be tested on the JVM. */
internal interface AppUpdatePlatform {
    /** The running version, such as "1.4.0". */
    val currentVersion: String
    val packageName: String
    /** Debug builds have their own package name, so a release cannot update them. */
    val isDebugBuild: Boolean
    /** Downloaded packages go into one folder per version below this. */
    val downloadsRoot: File

    fun installId(): String

    /** SHA-256 digests (lowercase hex) of the running app's signing certificates; empty if unknown. */
    fun installedCertDigests(): Set<String>

    /** Null when the APK cannot be read. */
    fun readApk(file: File): ApkIdentity?

    fun canInstallPackages(): Boolean

    fun loadPending(): PendingInstall?

    fun savePending(pending: PendingInstall?)

    fun now(): Long = System.currentTimeMillis()
}

/** System screens the install goes through; both throw if they cannot be opened. */
internal interface AppUpdateInstallUi {
    /** The "install unknown apps" switch for this app; the result goes to onInstallPermissionResult. */
    fun openInstallPermissionSettings()

    /** The result goes to onInstallerClosed. */
    fun openPackageInstaller(apk: File)
}

private class PackageCheckException(val userMessage: String, detail: String) : IOException(detail)

/**
 * Checks for, downloads and installs app updates, one at a time. A single
 * instance lives as long as the process so a download keeps going when the
 * activity is recreated.
 */
internal class AppUpdateManager(
    private val platform: AppUpdatePlatform,
    private val client: OkHttpClient,
    private val sources: List<ManifestSource> = defaultManifestSources(),
    private val keys: List<PublicKey> = trustedUpdateKeys,
    private val changelogSources: List<ManifestSource> = defaultChangelogSources(),
) {
    private class Offer(val currentVersion: String, val version: String, val file: UpdateFile, val urls: List<String>)

    private val lock = Any()
    private var offer: Offer? = null
    private var status = AppUpdateStatus()
    private var packageFile: File? = null
    private var downloader: UpdateDownloader? = null
    private var downloadThread: Thread? = null
    private var awaitingInstallPermission = false

    // The release history is only read by the user, so a short-lived copy
    // spares the sources when the page is opened again.
    private val historyLock = Any()
    private var history: List<ChangelogRelease>? = null
    private var historyFetchedAt = 0L

    /** Receives every status change; the page that is showing sets it. */
    @Volatile
    var statusListener: ((AppUpdateStatus) -> Unit)? = null

    fun status(): AppUpdateStatus = synchronized(lock) { status }

    /** Manual checks skip staged rollouts, like on desktop. */
    fun check(manual: Boolean): AppUpdateInfo {
        val current = SemVer.parse(platform.currentVersion)
            ?: throw IllegalStateException("无法识别当前版本 ${platform.currentVersion}")
        val manifest = ManifestFetcher(client, appUpdateUserAgent(current.toString()), keys).fetch(sources)
        val evaluated = evaluateUpdate(
            manifest,
            current,
            installTarget(manifest),
            rolloutBucket(platform.installId(), manifest.versionText),
            manual,
        )
        val file = evaluated.file
        val urls = if (evaluated.autoInstall) manifest.downloadUrls(evaluated.fileKey) else emptyList()
        val installable = if (file != null && urls.isNotEmpty()) {
            Offer(current.toString(), manifest.versionText, file, urls)
        } else {
            null
        }
        rememberOffer(installable)
        return AppUpdateInfo(
            currentVersion = current.toString(),
            latestVersion = manifest.versionText,
            releaseTag = manifest.tag,
            releaseURL = manifest.releasePage,
            publishedAt = manifest.pubDate,
            body = manifest.notes,
            hasUpdate = evaluated.available,
            canInstall = installable != null,
            manualReason = evaluated.manualReason,
            required = evaluated.required,
            downloadSize = file?.size ?: 0,
        )
    }

    // Android only installs an update signed with the same certificate, so
    // catch a mismatch before the user downloads anything.
    private fun installTarget(manifest: UpdateManifest): UpdateTarget {
        if (platform.isDebugBuild) return UpdateTarget(UPDATE_KIND_ANDROID, "", APP_UPDATE_DEBUG_BUILD_REASON)
        val expected = manifest.files[UPDATE_FILE_ANDROID]?.certSha256.orEmpty()
        if (expected.isNotEmpty()) {
            val installed = platform.installedCertDigests()
            if (installed.isNotEmpty() && expected !in installed) {
                return UpdateTarget(UPDATE_KIND_ANDROID, "", APP_UPDATE_SIGNATURE_MISMATCH_REASON)
            }
        }
        return UpdateTarget(UPDATE_KIND_ANDROID, UPDATE_FILE_ANDROID)
    }

    // A running download or install is left alone, and a downloaded update is
    // only replaced by a different version, so an automatic check held back
    // by a staged rollout cannot throw away what the user downloaded.
    private fun rememberOffer(next: Offer?) {
        val changed = synchronized(lock) {
            var reset = false
            when (status.phase) {
                AppUpdatePhase.DOWNLOADING, AppUpdatePhase.INSTALLING -> Unit
                AppUpdatePhase.READY -> if (next != null && next.version != offer?.version) {
                    offer = next
                    packageFile = null
                    reset = true
                }
                else -> {
                    offer = next
                    reset = status.phase == AppUpdatePhase.ERROR
                }
            }
            if (reset) status = AppUpdateStatus()
            if (reset) status else null
        }
        changed?.let(::emit)
    }

    /**
     * Every release published on the channel, newest first, for the release
     * notes between two versions and the version history page. The list is
     * kept for a few minutes so reopening the page costs nothing.
     */
    fun releaseHistory(): JSONObject {
        val cached = synchronized(historyLock) {
            history?.takeIf { platform.now() - historyFetchedAt in 0 until RELEASE_HISTORY_MAX_AGE_MS }
        }
        if (cached != null) return releaseHistoryJson(cached)
        val fetched = ChangelogFetcher(client, appUpdateUserAgent(currentVersionText()), keys).fetch(changelogSources)
        synchronized(historyLock) {
            history = fetched.releases
            historyFetchedAt = platform.now()
        }
        return releaseHistoryJson(fetched.releases)
    }

    // The field names are the ones a check already reports, so the same code
    // renders a release from either.
    private fun releaseHistoryJson(releases: List<ChangelogRelease>): JSONObject {
        val array = JSONArray()
        for (release in releases) {
            val entry = JSONObject()
                .put("version", release.versionText)
                .put("tag", release.tag)
                .put("releaseURL", release.releasePage)
            if (release.title.isNotEmpty()) entry.put("title", release.title)
            if (release.pubDate.isNotEmpty()) entry.put("publishedAt", release.pubDate)
            if (release.notes.isNotEmpty()) entry.put("body", release.notes)
            array.put(entry)
        }
        return JSONObject().put("currentVersion", currentVersionText()).put("releases", array)
    }

    // A version the client cannot parse is still worth showing as it is.
    private fun currentVersionText(): String =
        SemVer.parse(platform.currentVersion)?.toString() ?: platform.currentVersion

    /**
     * Downloads the update offered by the last check in the background;
     * progress arrives through statusListener. While busy it just returns the
     * current state.
     */
    fun start(): AppUpdateStatus {
        val job: Offer
        val dest: File
        val task: UpdateDownloader
        val worker: Thread
        val started = synchronized(lock) {
            when (status.phase) {
                AppUpdatePhase.DOWNLOADING, AppUpdatePhase.READY, AppUpdatePhase.INSTALLING -> return status
            }
            job = offer ?: throw IllegalStateException(APP_UPDATE_NO_OFFER_MESSAGE)
            dest = preparePackageFile(job)
            task = newDownloader(job)
            worker = thread(start = false, name = "image-studio-update-download") { runDownload(task, job, dest) }
            downloader = task
            downloadThread = worker
            status = AppUpdateStatus(AppUpdatePhase.DOWNLOADING, job.version, 0, job.file.size)
            status
        }
        emit(started)
        worker.start()
        return started
    }

    private fun newDownloader(job: Offer): UpdateDownloader {
        lateinit var task: UpdateDownloader
        task = UpdateDownloader(client, appUpdateUserAgent(job.currentVersion)) { received, total ->
            onProgress(task, received, total)
        }
        return task
    }

    private fun onProgress(task: UpdateDownloader, received: Long, total: Long) {
        val next = synchronized(lock) {
            if (downloader !== task || status.phase != AppUpdatePhase.DOWNLOADING) return
            status = status.copy(received = received, total = total)
            status
        }
        emit(next)
    }

    private fun runDownload(task: UpdateDownloader, job: Offer, dest: File) {
        val failure = try {
            task.download(job.urls, job.file.size, job.file.sha256, dest)
            null
        } catch (error: Exception) {
            error
        }
        val next = synchronized(lock) {
            if (downloader !== task) return
            downloader = null
            downloadThread = null
            status = when (failure) {
                null -> {
                    packageFile = dest
                    AppUpdateStatus(AppUpdatePhase.READY, job.version, job.file.size, job.file.size)
                }
                // The part file stays so the next attempt resumes.
                is DownloadCancelledException -> AppUpdateStatus()
                else -> AppUpdateStatus(
                    phase = AppUpdatePhase.ERROR,
                    version = job.version,
                    error = if (failure is ChecksumMismatchException) APP_UPDATE_CHECKSUM_MESSAGE else APP_UPDATE_NETWORK_MESSAGE,
                    detail = failure.message ?: failure.javaClass.simpleName,
                )
            }
            status
        }
        emit(next)
    }

    /** Stops a running download and waits briefly for it to wind down; the bytes are kept. */
    fun cancel(): AppUpdateStatus {
        val (task, worker) = synchronized(lock) { downloader to downloadThread }
        if (task != null) {
            task.cancel()
            worker?.join(CANCEL_WAIT_MS)
        }
        return status()
    }

    // Returns where the offered package goes and removes packages left from
    // other versions.
    private fun preparePackageFile(job: Offer): File {
        val root = platform.downloadsRoot
        root.listFiles()?.forEach { if (it.name != job.version) it.deleteRecursively() }
        val dir = File(root, job.version)
        if (!dir.isDirectory && !dir.mkdirs()) throw IOException("无法创建更新下载目录")
        // The manifest only allows plain file names, never paths.
        return File(dir, job.file.name)
    }

    /**
     * Hands the downloaded update to the system installer. The first time,
     * the user is sent to allow installs from this app instead and the
     * install continues in onInstallPermissionResult.
     */
    fun install(ui: AppUpdateInstallUi) {
        val job: Offer
        val apk: File
        val installing = synchronized(lock) {
            val current = offer
            val pkg = packageFile
            if (status.phase != AppUpdatePhase.READY || current == null || pkg == null) {
                throw IllegalStateException(APP_UPDATE_NOT_READY_MESSAGE)
            }
            job = current
            apk = pkg
            awaitingInstallPermission = false
            status = AppUpdateStatus(AppUpdatePhase.INSTALLING, job.version, job.file.size, job.file.size)
            status
        }
        emit(installing)
        verifyBeforeInstall(job, apk)
        if (platform.canInstallPackages()) {
            handOff(job, apk, ui)
            return
        }
        synchronized(lock) { awaitingInstallPermission = true }
        try {
            ui.openInstallPermissionSettings()
        } catch (error: Exception) {
            synchronized(lock) { awaitingInstallPermission = false }
            backToReady(job, APP_UPDATE_SETTINGS_MESSAGE, error)
            throw IllegalStateException(APP_UPDATE_SETTINGS_MESSAGE)
        }
    }

    /** The user came back from the install permission screen. */
    fun onInstallPermissionResult(ui: AppUpdateInstallUi) {
        val job: Offer
        val apk: File
        synchronized(lock) {
            if (!awaitingInstallPermission) return
            awaitingInstallPermission = false
            val current = offer
            val pkg = packageFile
            if (status.phase != AppUpdatePhase.INSTALLING || current == null || pkg == null) return
            job = current
            apk = pkg
        }
        if (!platform.canInstallPackages()) {
            backToReady(job, APP_UPDATE_PERMISSION_MESSAGE, null)
            return
        }
        try {
            verifyBeforeInstall(job, apk)
            handOff(job, apk, ui)
        } catch (_: Exception) {
            // Verification or handOff already reported it through the status.
        }
    }

    /** The system installer closed while this process kept running, so nothing was installed. */
    fun onInstallerClosed(failed: Boolean = false) {
        val ready = synchronized(lock) {
            val current = offer
            if (status.phase != AppUpdatePhase.INSTALLING || awaitingInstallPermission || current == null) return
            status = AppUpdateStatus(AppUpdatePhase.READY, current.version, current.file.size, current.file.size,
                error = if (failed) "系统安装失败，请重试" else "")
            status
        }
        if (!failed) platform.savePending(null)
        emit(ready)
    }

    private fun handOff(job: Offer, apk: File, ui: AppUpdateInstallUi) {
        // Recorded first: a successful update replaces this process, and the
        // next launch reports whether the new version is running.
        platform.savePending(PendingInstall(job.currentVersion, job.version, platform.now()))
        try {
            ui.openPackageInstaller(apk)
        } catch (error: Exception) {
            platform.savePending(null)
            backToReady(job, APP_UPDATE_INSTALLER_MESSAGE, error)
            throw IllegalStateException(APP_UPDATE_INSTALLER_MESSAGE)
        }
    }

    private fun verifyBeforeInstall(job: Offer, apk: File) {
        try {
            checkPackage(job, apk)
        } catch (error: PackageCheckException) {
            apk.delete()
            val failed = synchronized(lock) {
                packageFile = null
                status = AppUpdateStatus(AppUpdatePhase.ERROR, job.version, error = error.userMessage, detail = error.message.orEmpty())
                status
            }
            emit(failed)
            throw IllegalStateException(error.userMessage)
        }
    }

    // Re-checks the package right before it is used, in case it changed after
    // the download finished.
    private fun checkPackage(job: Offer, apk: File) {
        if (!runCatching { fileMatches(apk, job.file.size, job.file.sha256) }.getOrDefault(false)) {
            throw PackageCheckException(APP_UPDATE_PACKAGE_CHANGED_MESSAGE, "size or SHA-256 no longer matches")
        }
        // The system installer checks the same again; this only gives a clearer message.
        val identity = platform.readApk(apk) ?: return
        if (identity.packageName != platform.packageName) {
            throw PackageCheckException(APP_UPDATE_PACKAGE_MISMATCH_MESSAGE, "package ${identity.packageName}, want ${platform.packageName}")
        }
        val installed = platform.installedCertDigests()
        if (installed.isNotEmpty() && identity.certDigests.isNotEmpty() && identity.certDigests.none { it in installed }) {
            throw PackageCheckException(APP_UPDATE_PACKAGE_MISMATCH_MESSAGE, "signed with a different certificate")
        }
    }

    private fun backToReady(job: Offer, message: String, cause: Exception?) {
        val ready = synchronized(lock) {
            status = AppUpdateStatus(
                phase = AppUpdatePhase.READY,
                version = job.version,
                received = job.file.size,
                total = job.file.size,
                error = message,
                detail = cause?.message.orEmpty(),
            )
            status
        }
        emit(ready)
    }

    /**
     * Reports, once, whether the update handed to the installer before is the
     * version running now, and removes packages that are no longer needed.
     */
    fun consumeOutcome(): AppUpdateOutcome {
        val current = platform.currentVersion
        removeStaleDownloads(current)
        // The page reloaded while the installer is still open; keep the record.
        if (status().phase == AppUpdatePhase.INSTALLING) return AppUpdateOutcome()
        val pending = platform.loadPending() ?: return AppUpdateOutcome()
        platform.savePending(null)
        return appUpdateOutcomeFor(pending, current, platform.now())
    }

    // Deletes packages for versions that are not newer than the running one.
    private fun removeStaleDownloads(current: String) {
        val running = SemVer.parse(current) ?: return
        platform.downloadsRoot.listFiles()?.forEach { dir ->
            val version = SemVer.parse(dir.name)
            if (version == null || version <= running) dir.deleteRecursively()
        }
    }

    private fun emit(status: AppUpdateStatus) {
        statusListener?.invoke(status)
    }
}
