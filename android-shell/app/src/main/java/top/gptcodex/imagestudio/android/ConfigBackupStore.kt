package top.gptcodex.imagestudio.android

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.activity.result.contract.ActivityResultContracts
import org.json.JSONObject

private const val EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents"
private const val MAX_BACKUP_BYTES = 16 shl 20

/**
 * Keeps a copy of the app's settings in Documents/ImageStudio, which stays
 * on the device when the app is uninstalled. The app writes it through
 * MediaStore without a storage permission (Android 10 and later); on
 * Android 9 the user picks where it goes once. After a reinstall the file
 * belongs to nobody, so the user picks it once to restore it, and the app
 * then keeps writing to that same file.
 */
internal class ConfigBackupStore(context: Context) {
    private val app = context.applicationContext
    private val resolver = app.contentResolver
    private val prefs = app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** Whether backups can be written now and where they go, as JSON for the page. */
    fun info(): JSONObject {
        val target = savedTarget()
        return JSONObject()
            .put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q || target != null)
            .put("location", target?.let(::locationOf) ?: "$RELATIVE_DIR$FILE_NAME")
            .put("lastWrittenAt", prefs.getLong(KEY_WRITTEN_AT, 0L))
    }

    /** Replaces the backup with text and returns where it is, for display. */
    @Synchronized
    fun write(text: String): String {
        val bytes = text.toByteArray(Charsets.UTF_8)
        savedTarget()?.let { target ->
            if (writeTo(target, bytes)) return recordWrite(target)
            // Deleted, moved or no longer granted; start a new file below.
            forget(target)
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            throw IllegalStateException("Android 9 需要先选择备份保存的位置")
        }
        val uri = findOwnBackup() ?: createBackup()
        if (!writeTo(uri, bytes)) throw IllegalStateException("无法写入配置备份")
        return recordWrite(uri)
    }

    /**
     * Reads a backup this install wrote, for example after its data was
     * cleared. A backup left by an uninstalled copy is not visible here.
     */
    fun readOwn(): String? {
        val uri = savedTarget() ?: findOwnBackup() ?: return null
        return try {
            readText(uri)
        } catch (_: Exception) {
            null
        }
    }

    fun readText(uri: Uri): String {
        val input = resolver.openInputStream(uri) ?: throw IllegalStateException("无法读取所选文件")
        val bytes = input.use { readAtMost(it, MAX_BACKUP_BYTES) } ?: throw IllegalStateException("所选文件过大，不是配置备份")
        return String(bytes, Charsets.UTF_8)
    }

    /**
     * Keeps writing to a file the user picked, either a backup they restored
     * from or a new file on Android 9, instead of starting a second file.
     * Returns false when the file cannot be kept, for example a read-only one.
     */
    @Synchronized
    fun adopt(uri: Uri): Boolean {
        try {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (_: SecurityException) {
            // Read-only or not persistable; keep using a file of our own.
            return false
        }
        val previous = savedTarget()
        prefs.edit().putString(KEY_TARGET, uri.toString()).apply()
        if (previous != null && previous != uri) release(previous)
        return true
    }

    private fun savedTarget(): Uri? = prefs.getString(KEY_TARGET, null)?.let(Uri::parse)

    private fun recordWrite(uri: Uri): String {
        prefs.edit()
            .putString(KEY_TARGET, uri.toString())
            .putLong(KEY_WRITTEN_AT, System.currentTimeMillis())
            .apply()
        return locationOf(uri)
    }

    private fun forget(uri: Uri) {
        prefs.edit().remove(KEY_TARGET).apply()
        release(uri)
    }

    private fun release(uri: Uri) {
        try {
            resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (_: Exception) {
            // Files the app created itself carry no grant to release.
        }
    }

    // Truncating mode: plain "w" can leave the tail of a longer old backup behind.
    private fun writeTo(uri: Uri, bytes: ByteArray): Boolean = try {
        val output = resolver.openOutputStream(uri, "wt")
        output?.use { it.write(bytes) }
        output != null
    } catch (_: Exception) {
        false
    }

    // Only files this app created are visible to it without a storage permission.
    private fun findOwnBackup(): Uri? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val selection = "${MediaStore.MediaColumns.RELATIVE_PATH} = ? AND ${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ?"
        val args = arrayOf(RELATIVE_DIR, "$FILE_STEM%.json")
        return try {
            resolver.query(collection, arrayOf(MediaStore.MediaColumns._ID), selection, args, "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")
                ?.use { cursor -> if (cursor.moveToFirst()) ContentUris.withAppendedId(collection, cursor.getLong(0)) else null }
        } catch (_: Exception) {
            null
        }
    }

    private fun createBackup(): Uri {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IllegalStateException("无法创建配置备份")
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, FILE_NAME)
            put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
            put(MediaStore.MediaColumns.RELATIVE_PATH, RELATIVE_DIR)
        }
        return resolver.insert(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
            ?: throw IllegalStateException("无法在 Documents 文件夹里创建配置备份")
    }

    // "Documents/ImageStudio/image-studio-config.json", or the picked file's path.
    private fun locationOf(uri: Uri): String {
        if (uri.authority == EXTERNAL_STORAGE_AUTHORITY && DocumentsContract.isDocumentUri(app, uri)) {
            val id = DocumentsContract.getDocumentId(uri)
            if (id.startsWith("primary:")) return id.removePrefix("primary:")
        }
        val name = try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
        return RELATIVE_DIR + (name ?: FILE_NAME)
    }

    companion object {
        const val FILE_STEM = "image-studio-config"
        const val FILE_NAME = "$FILE_STEM.json"
        const val RELATIVE_DIR = "Documents/ImageStudio/"

        // Excluded from system backups (backup_rules.xml, data_extraction_rules.xml).
        private const val PREFS_NAME = "image_studio_config_backup"
        private const val KEY_TARGET = "target_uri"
        private const val KEY_WRITTEN_AT = "last_written_at"
    }
}

// Documents/ImageStudio on the device's own storage, where the pickers open.
private fun configBackupFolderUri(): Uri =
    DocumentsContract.buildDocumentUri(EXTERNAL_STORAGE_AUTHORITY, "primary:Documents/ImageStudio")

/** The system file picker, opened in Documents/ImageStudio where backups are written. */
internal class OpenConfigBackupContract : ActivityResultContracts.OpenDocument() {
    override fun createIntent(context: Context, input: Array<String>): Intent =
        super.createIntent(context, input).putExtra(DocumentsContract.EXTRA_INITIAL_URI, configBackupFolderUri())
}

/**
 * The system save dialog, for Android 9 where the app cannot create a file
 * in Documents without a storage permission: the user picks where the
 * backup goes once, and later backups overwrite that file.
 */
internal class CreateConfigBackupContract : ActivityResultContracts.CreateDocument("application/json") {
    override fun createIntent(context: Context, input: String): Intent =
        super.createIntent(context, input).putExtra(DocumentsContract.EXTRA_INITIAL_URI, configBackupFolderUri())
}
