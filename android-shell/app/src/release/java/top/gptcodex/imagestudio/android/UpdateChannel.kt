package top.gptcodex.imagestudio.android

internal object UpdateChannel {
    const val local = false
    val sources = defaultManifestSources()
    val keys = trustedUpdateKeys
}
