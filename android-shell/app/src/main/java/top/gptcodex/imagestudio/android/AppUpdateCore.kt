package top.gptcodex.imagestudio.android

import org.json.JSONObject
import java.net.URI
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.time.OffsetDateTime
import java.util.Base64

// Update manifest handling shared with the desktop app. Every rule here
// mirrors shared/updater-go (version.go, manifest.go, signature.go and
// policy.go); keep the two in step.

internal const val UPDATE_PRODUCT = "image-studio"
internal const val UPDATE_CHANNEL_STABLE = "stable"
internal const val UPDATE_FILE_ANDROID = "android"
internal const val UPDATE_KIND_ANDROID = "android"
internal const val MAX_MANIFEST_BYTES = 1 shl 20
internal const val MAX_SIGNATURE_BYTES = 4 shl 10
private const val MAX_FILE_SIZE = 2L shl 30
internal const val MAX_NOTES_BYTES = 256 shl 10

// The same public keys as shared/updater-go/keys.go; a unit test checks that
// they match. The private halves never enter the repository.
internal const val TRUSTED_MAIN_KEY_PEM = """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPFSkLAgJERfuY5mSZeu2HpJfo61Z
kQG0DkQgyC/CtolPu2D26doM00/9FeZoYYhNGyMCcMQxs7Sz2Omj82Mx1Q==
-----END PUBLIC KEY-----"""
internal const val TRUSTED_BACKUP_KEY_PEM = """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEZYk8O8yXcSlcjOI+VU6KmjxsUidM
38SnLreeGuI9faeIHstBZa+EFUB/HZuF3SzdTMg6Yw+N47EMsJlBZidWgw==
-----END PUBLIC KEY-----"""

internal val trustedUpdateKeys: List<PublicKey> by lazy {
    listOf(TRUSTED_MAIN_KEY_PEM, TRUSTED_BACKUP_KEY_PEM).map(::parsePublicKeyPem)
}

internal fun parsePublicKeyPem(pem: String): PublicKey {
    val body = pem.lineSequence()
        .map(String::trim)
        .filter { it.isNotEmpty() && !it.startsWith("-----") }
        .joinToString("")
    return KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(body)))
}

/** Semantic version; build metadata is ignored when comparing. */
internal data class SemVer(
    val major: Int,
    val minor: Int,
    val patch: Int,
    val prerelease: List<String> = emptyList(),
    val build: String = "",
) : Comparable<SemVer> {
    val core: String get() = "$major.$minor.$patch"
    val isPrerelease: Boolean get() = prerelease.isNotEmpty()

    override fun toString(): String = buildString {
        append(core)
        if (prerelease.isNotEmpty()) append('-').append(prerelease.joinToString("."))
        if (build.isNotEmpty()) append('+').append(build)
    }

    override fun compareTo(other: SemVer): Int {
        major.compareTo(other.major).let { if (it != 0) return Integer.signum(it) }
        minor.compareTo(other.minor).let { if (it != 0) return Integer.signum(it) }
        patch.compareTo(other.patch).let { if (it != 0) return Integer.signum(it) }
        return comparePrerelease(prerelease, other.prerelease)
    }

    companion object {
        /** Parses "1.4.0", "v1.4.0", "1.4.0-beta.1" or "1.4.0-ci.30.1+0f9cea0"; null if invalid. */
        fun parse(input: String): SemVer? {
            var value = input.trim().removePrefix("v").removePrefix("V")
            if (value.isEmpty()) return null
            var build = ""
            val plus = value.indexOf('+')
            if (plus >= 0) {
                build = value.substring(plus + 1)
                if (!validIdentifiers(build)) return null
                value = value.substring(0, plus)
            }
            var prerelease = emptyList<String>()
            val dash = value.indexOf('-')
            if (dash >= 0) {
                val pre = value.substring(dash + 1)
                if (!validIdentifiers(pre)) return null
                prerelease = pre.split('.')
                value = value.substring(0, dash)
            }
            val parts = value.split('.')
            if (parts.size != 3) return null
            val numbers = parts.map { parseNumber(it) ?: return null }
            return SemVer(numbers[0], numbers[1], numbers[2], prerelease, build)
        }

        private fun comparePrerelease(a: List<String>, b: List<String>): Int {
            if (a.isEmpty() && b.isEmpty()) return 0
            if (a.isEmpty()) return 1
            if (b.isEmpty()) return -1
            for (i in 0 until minOf(a.size, b.size)) {
                if (a[i] == b[i]) continue
                val an = parseNumber(a[i])
                val bn = parseNumber(b[i])
                return when {
                    an != null && bn != null -> Integer.signum(an.compareTo(bn))
                    an != null -> -1
                    bn != null -> 1
                    a[i] > b[i] -> 1
                    else -> -1
                }
            }
            return Integer.signum(a.size.compareTo(b.size))
        }

        private fun parseNumber(s: String): Int? {
            if (s.isEmpty() || s.length > 9 || s.any { it !in '0'..'9' }) return null
            return s.toInt()
        }

        private fun validIdentifiers(s: String): Boolean {
            if (s.isEmpty()) return false
            return s.split('.').all { ident ->
                ident.isNotEmpty() && ident.all { it in '0'..'9' || it in 'a'..'z' || it in 'A'..'Z' || it == '-' }
            }
        }
    }
}

internal data class UpdateFile(
    val name: String,
    val size: Long,
    val sha256: String,
    /** Expected APK signing certificate, lowercase hex; Android only. */
    val certSha256: String = "",
)

internal data class UpdateManifest(
    val version: SemVer,
    /** The version exactly as written in the manifest. */
    val versionText: String,
    val tag: String,
    val channel: String,
    val pubDate: String,
    val notes: String,
    val releasePage: String,
    val minimumVersion: SemVer?,
    /** Staged rollout percentage; null means everyone. */
    val rollout: Int?,
    val disabledKinds: List<String>,
    val mirrors: List<String>,
    val files: Map<String, UpdateFile>,
) {
    fun kindDisabled(kind: String): Boolean = disabledKinds.any { it == "*" || it == kind }

    /** The file's URL on every mirror, in mirror order. Names never need escaping. */
    fun downloadUrls(fileKey: String): List<String> {
        val file = files[fileKey] ?: return emptyList()
        return mirrors.map { it + file.name }
    }
}

internal class InvalidManifestException(message: String) : Exception(message)

private val assetNamePattern = Regex("^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$")
private val sha256Pattern = Regex("^[0-9a-f]{64}$")
private val fileKeyPattern = Regex("^[a-z0-9][a-z0-9-]{0,63}$")

/** Decodes and validates manifest bytes. Verify the signature first. */
internal fun parseUpdateManifest(data: ByteArray): UpdateManifest {
    if (data.size > MAX_MANIFEST_BYTES) throw InvalidManifestException("manifest is larger than $MAX_MANIFEST_BYTES bytes")
    val json = try {
        JSONObject(String(data, Charsets.UTF_8))
    } catch (error: Exception) {
        throw InvalidManifestException("decode manifest: ${error.message}")
    }
    fun fail(message: String): Nothing = throw InvalidManifestException(message)

    if (json.optInt("schema", -1) != 1) fail("unsupported manifest schema ${json.opt("schema")}")
    val product = json.optString("product")
    if (product != UPDATE_PRODUCT) fail("manifest is for product \"$product\"")
    val channel = json.optString("channel")
    if (!fileKeyPattern.matches(channel)) fail("invalid channel \"$channel\"")
    val versionText = json.optString("version")
    val version = SemVer.parse(versionText) ?: fail("invalid version \"$versionText\"")
    if (versionText.startsWith("v") || versionText.startsWith("V")) fail("version \"$versionText\" must not start with v")
    val tag = json.optString("tag")
    if (tag != "v$version") fail("tag \"$tag\" does not match version \"$versionText\"")
    val pubDate = json.optString("pubDate")
    try {
        OffsetDateTime.parse(pubDate)
    } catch (_: Exception) {
        fail("invalid pubDate \"$pubDate\"")
    }
    val notes = json.optString("notes")
    if (notes.toByteArray(Charsets.UTF_8).size > MAX_NOTES_BYTES) fail("release notes are larger than $MAX_NOTES_BYTES bytes")
    val releasePage = json.optString("releasePage")
    if (!isHttpsUrl(releasePage)) fail("invalid releasePage \"$releasePage\"")
    val minimumText = json.optString("minimumVersion")
    val minimumVersion = if (minimumText.isEmpty()) null else SemVer.parse(minimumText) ?: fail("invalid minimumVersion \"$minimumText\"")
    val rollout = if (json.has("rollout") && !json.isNull("rollout")) json.getInt("rollout") else null
    if (rollout != null && rollout !in 0..100) fail("rollout $rollout is outside 0-100")
    val disabledKinds = json.optJSONArray("disabledKinds")?.let { array -> List(array.length()) { array.getString(it) } }.orEmpty()
    disabledKinds.forEach { if (it != "*" && !fileKeyPattern.matches(it)) fail("invalid disabled kind \"$it\"") }
    val mirrors = json.optJSONArray("mirrors")?.let { array -> List(array.length()) { array.getString(it) } }.orEmpty()
    if (mirrors.isEmpty()) fail("manifest has no mirrors")
    mirrors.forEach {
        if (!it.endsWith("/")) fail("mirror \"$it\" must end with /")
        if (!isHttpsUrl(it)) fail("invalid mirror \"$it\"")
    }
    val filesJson = json.optJSONObject("files") ?: fail("manifest has no files")
    val files = LinkedHashMap<String, UpdateFile>()
    for (key in filesJson.keys()) {
        if (!fileKeyPattern.matches(key)) fail("invalid file key \"$key\"")
        val entry = filesJson.optJSONObject(key) ?: fail("file \"$key\" is not an object")
        val file = UpdateFile(
            name = entry.optString("name"),
            size = entry.optLong("size", 0L),
            sha256 = entry.optString("sha256"),
            certSha256 = entry.optString("certSha256"),
        )
        if (!assetNamePattern.matches(file.name) || file.name.contains("..")) fail("file \"$key\": invalid name \"${file.name}\"")
        if (file.size <= 0 || file.size > MAX_FILE_SIZE) fail("file \"$key\": invalid size ${file.size}")
        if (!sha256Pattern.matches(file.sha256)) fail("file \"$key\": invalid sha256")
        if (file.certSha256.isNotEmpty() && !sha256Pattern.matches(file.certSha256)) fail("file \"$key\": invalid certSha256")
        files[key] = file
    }
    if (files.isEmpty()) fail("manifest has no files")
    return UpdateManifest(
        version = version,
        versionText = versionText,
        tag = tag,
        channel = channel,
        pubDate = pubDate,
        notes = notes,
        releasePage = releasePage,
        minimumVersion = minimumVersion,
        rollout = rollout,
        disabledKinds = disabledKinds,
        mirrors = mirrors,
        files = files,
    )
}

// https only, plus http on loopback hosts for local tests.
internal fun isHttpsUrl(raw: String): Boolean {
    val uri = try {
        URI(raw)
    } catch (_: Exception) {
        return false
    }
    val host = uri.host
    if (host.isNullOrEmpty() || uri.rawUserInfo != null || uri.rawFragment != null || uri.rawQuery != null) return false
    return when (uri.scheme) {
        "https" -> true
        "http" -> host == "localhost" || host == "127.0.0.1" || host == "[::1]"
        else -> false
    }
}

/** Checks a ".sig" file (base64 ASN.1 ECDSA over SHA-256) against data with each key. */
internal fun verifyManifestSignature(data: ByteArray, signatureFile: ByteArray, keys: List<PublicKey>): Boolean {
    val raw = try {
        Base64.getDecoder().decode(String(signatureFile, Charsets.US_ASCII).trim())
    } catch (_: IllegalArgumentException) {
        return false
    }
    if (raw.isEmpty()) return false
    return keys.any { key ->
        try {
            Signature.getInstance("SHA256withECDSA").run {
                initVerify(key)
                update(data)
                verify(raw)
            }
        } catch (_: Exception) {
            false
        }
    }
}

/** The running install: an empty fileKey means the user has to download manually. */
internal data class UpdateTarget(val kind: String, val fileKey: String, val reason: String = "")

internal data class UpdateOffer(
    val available: Boolean,
    val currentVersion: String,
    val version: String,
    val required: Boolean = false,
    val heldByRollout: Boolean = false,
    val autoInstall: Boolean = false,
    val manualReason: String = "",
    val fileKey: String = "",
    val file: UpdateFile? = null,
)

/** Decides whether the manifest offers an update for this install (policy.go Evaluate). */
internal fun evaluateUpdate(
    manifest: UpdateManifest,
    current: SemVer,
    target: UpdateTarget,
    rolloutBucket: Int,
    manual: Boolean,
): UpdateOffer {
    val latest = manifest.version
    val none = UpdateOffer(available = false, currentVersion = current.toString(), version = manifest.versionText)
    if (latest <= current) return none
    // CI builds such as 1.4.0-ci.30.1+sha are testers' builds of the release
    // with the same core version; do not nag them to "update" to it.
    if (current.isPrerelease && current.core == latest.core && !latest.isPrerelease) return none
    val required = manifest.minimumVersion?.let { current < it } ?: false
    if (!manual && !required && !inRollout(manifest.rollout, rolloutBucket)) {
        return none.copy(heldByRollout = true)
    }
    val available = none.copy(available = true, required = required)
    if (target.fileKey.isEmpty()) {
        return available.copy(manualReason = target.reason.ifEmpty { "当前安装方式不支持应用内更新" })
    }
    if (manifest.kindDisabled(target.kind)) {
        return available.copy(manualReason = "应用内更新已暂时关闭，请前往下载页更新")
    }
    val file = manifest.files[target.fileKey]
        ?: return available.copy(manualReason = "这个版本没有提供当前平台的更新包")
    return available.copy(autoInstall = true, fileKey = target.fileKey, file = file)
}

internal fun inRollout(rollout: Int?, bucket: Int): Boolean = rollout == null || bucket < rollout

/** Maps an install ID and release version to 0-99, like updater.RolloutBucket. */
internal fun rolloutBucket(installId: String, version: String): Int {
    val sum = MessageDigest.getInstance("SHA-256").digest("$installId\u0000$version".toByteArray(Charsets.UTF_8))
    var value = 0L
    for (i in 0 until 4) value = (value shl 8) or (sum[i].toLong() and 0xff)
    return (value % 100).toInt()
}
