package top.gptcodex.imagestudio.android

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import okhttp3.OkHttpClient
import java.io.File
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

/** Update state kept in the app's own storage. */
internal class AndroidAppUpdatePlatform(context: Context) : AppUpdatePlatform {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    override val currentVersion: String = BuildConfig.VERSION_NAME
    override val packageName: String = app.packageName
    override val isDebugBuild: Boolean = BuildConfig.DEBUG && !UpdateChannel.local

    // Served to the system installer through the FileProvider (cache-path app_updates).
    override val downloadsRoot: File = File(app.cacheDir, DOWNLOADS_DIR)

    // A random ID that only places this install in a staged rollout.
    @Synchronized
    override fun installId(): String {
        prefs.getString(KEY_INSTALL_ID, null)?.let { if (installIdPattern.matches(it)) return it }
        val id = toHex(ByteArray(16).also { SecureRandom().nextBytes(it) })
        prefs.edit().putString(KEY_INSTALL_ID, id).apply()
        return id
    }

    @Suppress("DEPRECATION") // The PackageInfoFlags overload needs Android 13.
    override fun installedCertDigests(): Set<String> = try {
        certDigests(app.packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES))
    } catch (_: Exception) {
        emptySet()
    }

    @Suppress("DEPRECATION")
    override fun readApk(file: File): ApkIdentity? = try {
        // Android 9 only reads an archive's certificates when GET_SIGNATURES is set.
        val flags = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        app.packageManager.getPackageArchiveInfo(file.path, flags)?.let { ApkIdentity(it.packageName, certDigests(it)) }
    } catch (_: Exception) {
        null
    }

    override fun canInstallPackages(): Boolean = app.packageManager.canRequestPackageInstalls()

    override fun loadPending(): PendingInstall? {
        val toVersion = prefs.getString(KEY_PENDING_TO, null) ?: return null
        return PendingInstall(
            fromVersion = prefs.getString(KEY_PENDING_FROM, null).orEmpty(),
            toVersion = toVersion,
            startedAtMillis = prefs.getLong(KEY_PENDING_STARTED_AT, 0L),
        )
    }

    override fun savePending(pending: PendingInstall?) {
        val editor = prefs.edit()
        if (pending == null) {
            editor.remove(KEY_PENDING_FROM).remove(KEY_PENDING_TO).remove(KEY_PENDING_STARTED_AT)
        } else {
            editor.putString(KEY_PENDING_FROM, pending.fromVersion)
                .putString(KEY_PENDING_TO, pending.toVersion)
                .putLong(KEY_PENDING_STARTED_AT, pending.startedAtMillis)
        }
        // Written at once: a successful update ends this process.
        editor.commit()
    }

    private companion object {
        // Excluded from backups (backup_rules.xml, data_extraction_rules.xml).
        const val PREFS_NAME = "image_studio_app_update"
        const val DOWNLOADS_DIR = "app-updates"
        const val KEY_INSTALL_ID = "install_id"
        const val KEY_PENDING_FROM = "pending_from_version"
        const val KEY_PENDING_TO = "pending_to_version"
        const val KEY_PENDING_STARTED_AT = "pending_started_at"
        val installIdPattern = Regex("^[0-9a-f]{32}$")
    }
}

// SHA-256 of each signing certificate, like `apksigner verify --print-certs`.
@Suppress("DEPRECATION")
private fun certDigests(info: PackageInfo): Set<String> {
    val signing = info.signingInfo
    val certs = mutableListOf<Signature>()
    if (signing != null) {
        signing.apkContentsSigners?.let { certs += it }
        // Includes earlier certificates when the signing key was rotated.
        if (!signing.hasMultipleSigners()) signing.signingCertificateHistory?.let { certs += it }
    }
    if (certs.isEmpty()) info.signatures?.let { certs += it }
    return certs.map { sha256Hex(it.toByteArray()) }.toSet()
}

/** The process-wide update manager, so a download outlives the activity. */
internal object AppUpdates {
    @Volatile
    private var instance: AppUpdateManager? = null

    fun manager(context: Context): AppUpdateManager = instance ?: synchronized(this) {
        instance ?: createManager(context).also { instance = it }
    }

    private fun createManager(context: Context): AppUpdateManager {
        val platform = AndroidAppUpdatePlatform(context)
        val client = newHttpClient()
        return AppUpdateManager(platform, client, UpdateChannel.sources, UpdateChannel.keys)
    }

    // Follows the system proxy like other apps; the read timeout also ends
    // stalled downloads, which resume on the next try.
    private fun newHttpClient(): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
}
