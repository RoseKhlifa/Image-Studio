package top.gptcodex.imagestudio.android

internal object UpdateChannel {
    private val key = BuildConfig.TEST_UPDATE_KEY
    val local = key.isNotEmpty()
    private const val url = "http://127.0.0.1:18765/manifest.json"
    val sources = if (local) listOf(ManifestSource("local", url, "$url.sig")) else defaultManifestSources()
    val keys = if (local) listOf(parsePublicKeyPem(key)) else trustedUpdateKeys
}
