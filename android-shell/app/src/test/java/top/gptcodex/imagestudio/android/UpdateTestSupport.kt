package top.gptcodex.imagestudio.android

import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.security.KeyPairGenerator
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** Signs manifests with a key made for the test run, the way update-manifest sign does. */
internal class TestManifestSigner {
    private val pair = KeyPairGenerator.getInstance("EC")
        .apply { initialize(ECGenParameterSpec("secp256r1")) }
        .generateKeyPair()

    val publicKey: PublicKey get() = pair.public

    fun sign(data: ByteArray): ByteArray {
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(pair.private)
            update(data)
            sign()
        }
        return (Base64.getEncoder().encodeToString(der) + "\n").toByteArray()
    }
}

/** A valid manifest offering [apk] from [mirror], as JSON text. */
internal fun testManifestJson(
    version: String,
    mirror: String,
    apk: ByteArray,
    certSha256: String = "",
    channel: String = UPDATE_CHANNEL_STABLE,
    rollout: Int? = null,
    minimumVersion: String = "",
): String {
    val android = JSONObject()
        .put("name", "image-studio-$version-android-release.apk")
        .put("size", apk.size)
        .put("sha256", sha256Hex(apk))
    if (certSha256.isNotEmpty()) android.put("certSha256", certSha256)
    val manifest = JSONObject()
        .put("schema", 1)
        .put("product", UPDATE_PRODUCT)
        .put("channel", channel)
        .put("version", version)
        .put("tag", "v$version")
        .put("pubDate", "2026-12-03T08:00:00Z")
        .put("notes", "## v$version\n\n- notes")
        .put("releasePage", "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v$version")
        .put("mirrors", JSONArray(listOf(mirror)))
        .put("files", JSONObject().put(UPDATE_FILE_ANDROID, android))
    if (rollout != null) manifest.put("rollout", rollout)
    if (minimumVersion.isNotEmpty()) manifest.put("minimumVersion", minimumVersion)
    return manifest.toString()
}

/** A valid changelog entry for version, with every optional field filled in. */
internal fun testChangelogRelease(version: String): JSONObject = JSONObject()
    .put("version", version)
    .put("tag", "v$version")
    .put("title", "v$version — 更新 / Update")
    .put("pubDate", "2026-12-03T08:00:00Z")
    .put("notes", "## v$version\n\n- notes")
    .put("releasePage", "https://github.com/RoseKhlifa/Image-Studio/releases/tag/v$version")

/** A changelog listing releases, as JSON text. An entry that is not a JSONObject is written as it is. */
internal fun testChangelogJson(
    releases: List<Any>,
    channel: String = UPDATE_CHANNEL_STABLE,
    product: String = UPDATE_PRODUCT,
    schema: Int = 1,
): String = JSONObject()
    .put("schema", schema)
    .put("product", product)
    .put("channel", channel)
    .put("releases", JSONArray(releases))
    .toString()

/** A valid changelog for these versions, newest first or not. */
internal fun testChangelogJson(vararg versions: String): String =
    testChangelogJson(versions.map(::testChangelogRelease))

/** Serves fixed bodies by path; anything else is a 404. Range requests are honoured. */
internal class TestUpdateServer {
    private val server = MockWebServer()
    private val bodies = ConcurrentHashMap<String, ByteArray>()
    private val slowPaths = ConcurrentHashMap.newKeySet<String>()
    val requests: MutableList<RecordedRequest> = Collections.synchronizedList(mutableListOf())

    init {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                val path = request.path.orEmpty()
                val body = bodies[path] ?: return MockResponse().setResponseCode(404)
                val range = request.getHeader("Range")
                val response = if (range == null) {
                    MockResponse().setBody(Buffer().write(body))
                } else {
                    val start = range.removePrefix("bytes=").removeSuffix("-").toInt()
                    MockResponse()
                        .setResponseCode(206)
                        .addHeader("Content-Range", "bytes $start-${body.size - 1}/${body.size}")
                        .setBody(Buffer().write(body, start, body.size - start))
                }
                if (path in slowPaths) response.throttleBody(8 * 1024, 50, TimeUnit.MILLISECONDS)
                return response
            }
        }
        // Bind and address the server by IP: manifests only allow plain http
        // for loopback hosts, and the machine may map 127.0.0.1 to another name.
        server.start(InetAddress.getByName("127.0.0.1"), 0)
    }

    fun url(path: String): String = "http://127.0.0.1:${server.port}$path"

    fun put(path: String, body: ByteArray) {
        bodies[path] = body
    }

    fun remove(path: String) {
        bodies.remove(path)
    }

    /** Sends path at about 160 KB/s so a download can be caught halfway. */
    fun setSlow(path: String, slow: Boolean) {
        if (slow) slowPaths += path else slowPaths -= path
    }

    /** Publishes a signed manifest at path and its signature at path.sig. */
    fun putManifest(path: String, json: String, signer: TestManifestSigner) {
        val data = json.toByteArray()
        put(path, data)
        put("$path.sig", signer.sign(data))
    }

    /** Publishes a signed changelog the same way. */
    fun putChangelog(path: String, json: String, signer: TestManifestSigner) = putManifest(path, json, signer)

    fun source(name: String, path: String) = ManifestSource(name, url(path), url("$path.sig"))

    fun shutdown() = server.shutdown()
}
