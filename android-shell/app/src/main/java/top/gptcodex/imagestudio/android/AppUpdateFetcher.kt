package top.gptcodex.imagestudio.android

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.PublicKey
import java.util.concurrent.TimeUnit

/** One place to fetch a manifest and its detached signature from. */
internal data class ManifestSource(val name: String, val manifestUrl: String, val signatureUrl: String)

private const val R2_MANIFEST_BASE = "https://update.imagestudio.ink/image-studio/"
private const val GITHUB_LATEST_DOWNLOAD = "https://github.com/RoseKhlifa/Image-Studio/releases/latest/download/"
private const val GITHUB_MANIFEST_ASSET = "update-manifest.json"

/** The R2 manifest first and the copy on the latest GitHub release as a fallback, like updater.DefaultSources. */
internal fun defaultManifestSources(channel: String = UPDATE_CHANNEL_STABLE): List<ManifestSource> = listOf(
    ManifestSource(
        name = "r2",
        manifestUrl = "$R2_MANIFEST_BASE$channel/manifest.json",
        signatureUrl = "$R2_MANIFEST_BASE$channel/manifest.json.sig",
    ),
    ManifestSource(
        name = "github",
        manifestUrl = GITHUB_LATEST_DOWNLOAD + GITHUB_MANIFEST_ASSET,
        signatureUrl = "$GITHUB_LATEST_DOWNLOAD$GITHUB_MANIFEST_ASSET.sig",
    ),
)

/** The User-Agent for update traffic; it carries the app version and nothing else. */
internal fun appUpdateUserAgent(version: String): String = "ImageStudio/$version"

/**
 * Downloads manifests and keeps the first one whose signature verifies and
 * whose channel matches, like updater.Fetcher in shared/updater-go.
 */
internal class ManifestFetcher(
    private val client: OkHttpClient,
    private val userAgent: String,
    private val keys: List<PublicKey>,
    private val channel: String = UPDATE_CHANNEL_STABLE,
    private val requestTimeoutMs: Long = 10_000,
    private val totalTimeoutMs: Long = 20_000,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    fun fetch(sources: List<ManifestSource>): UpdateManifest {
        require(sources.isNotEmpty()) { "no update sources" }
        val deadline = clock() + totalTimeoutMs
        val errors = mutableListOf<String>()
        for (source in sources) {
            try {
                return fetchOne(source, deadline)
            } catch (error: Exception) {
                errors += "${source.name}: ${error.message ?: error.javaClass.simpleName}"
            }
        }
        throw IOException("无法获取更新信息（${errors.joinToString("；")}）")
    }

    private fun fetchOne(source: ManifestSource, deadline: Long): UpdateManifest {
        val raw = get(source.manifestUrl, MAX_MANIFEST_BYTES, deadline)
        val signature = get(source.signatureUrl, MAX_SIGNATURE_BYTES, deadline)
        if (!verifyManifestSignature(raw, signature, keys)) throw IOException("manifest signature does not verify")
        val manifest = parseUpdateManifest(raw)
        if (manifest.channel != channel) throw IOException("manifest channel \"${manifest.channel}\", want \"$channel\"")
        return manifest
    }

    private fun get(url: String, limit: Int, deadline: Long): ByteArray {
        val left = deadline - clock()
        if (left <= 0) throw IOException("timed out")
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            .header("Cache-Control", "no-cache")
            .build()
        val call = client.newCall(request)
        call.timeout().timeout(minOf(left, requestTimeoutMs), TimeUnit.MILLISECONDS)
        call.execute().use { response ->
            if (response.code != 200) throw IOException("GET $url: HTTP ${response.code}")
            val body = response.body ?: throw IOException("GET $url: empty response")
            return readAtMost(body.byteStream(), limit) ?: throw IOException("GET $url: response larger than $limit bytes")
        }
    }
}

// Returns null when the stream holds more than limit bytes.
internal fun readAtMost(input: InputStream, limit: Int): ByteArray? {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(16 * 1024)
    var total = 0
    while (true) {
        val read = input.read(buffer)
        if (read < 0) return output.toByteArray()
        total += read
        if (total > limit) return null
        output.write(buffer, 0, read)
    }
}
