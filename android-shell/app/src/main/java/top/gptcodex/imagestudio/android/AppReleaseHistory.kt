package top.gptcodex.imagestudio.android

import org.json.JSONObject
import java.time.OffsetDateTime

// The release changelog published next to the update manifest and signed the
// same way. It lists every release on the channel so the app can show what
// changed between the installed version and the latest one, plus a version
// history the user can open at any time. Every rule here mirrors the desktop
// client (shared/updater-go); keep the two in step.

internal const val MAX_CHANGELOG_BYTES = 4 shl 20

/** Opens the error thrown when no source can deliver a usable changelog. */
internal const val APP_RELEASE_HISTORY_FAILURE = "无法获取版本历史"

/** Where a release whose own page link is unusable sends the user instead. */
internal const val RELEASES_PAGE_URL = "https://github.com/RoseKhlifa/Image-Studio/releases"

/** One published release, as the changelog lists it. */
internal data class ChangelogRelease(
    val version: SemVer,
    /** The version exactly as written in the changelog. */
    val versionText: String,
    val tag: String,
    /** Optional one-line title; empty when the release has none. */
    val title: String,
    /** Empty when the changelog carries no readable date. */
    val pubDate: String,
    val notes: String,
    val releasePage: String,
)

/** Every release published on a channel, newest first. */
internal data class UpdateChangelog(val channel: String, val releases: List<ChangelogRelease>)

internal class InvalidChangelogException(message: String) : Exception(message)

/**
 * Decodes and validates changelog bytes. Verify the signature first.
 *
 * A single release the client cannot make sense of is dropped rather than
 * failing the whole list, so one bad entry never hides the rest of the
 * history; a changelog with nothing left is an error.
 */
internal fun parseUpdateChangelog(data: ByteArray, channel: String = UPDATE_CHANNEL_STABLE): UpdateChangelog {
    if (data.size > MAX_CHANGELOG_BYTES) throw InvalidChangelogException("changelog is larger than $MAX_CHANGELOG_BYTES bytes")
    val json = try {
        JSONObject(String(data, Charsets.UTF_8))
    } catch (error: Exception) {
        throw InvalidChangelogException("decode changelog: ${error.message}")
    }
    fun fail(message: String): Nothing = throw InvalidChangelogException(message)

    if (json.optInt("schema", -1) != 1) fail("unsupported changelog schema ${json.opt("schema")}")
    val product = json.optString("product")
    if (product != UPDATE_PRODUCT) fail("changelog is for product \"$product\"")
    val channelText = json.optString("channel")
    if (channelText != channel) fail("changelog channel \"$channelText\", want \"$channel\"")

    // Keyed by the version as written so a version listed twice is shown
    // once; the entry that comes first in the document wins.
    val releases = LinkedHashMap<String, ChangelogRelease>()
    val array = json.optJSONArray("releases")
    for (i in 0 until (array?.length() ?: 0)) {
        val entry = array?.optJSONObject(i) ?: continue
        val release = parseChangelogRelease(entry) ?: continue
        if (!releases.containsKey(release.versionText)) releases[release.versionText] = release
    }
    if (releases.isEmpty()) fail("changelog has no usable releases")
    return UpdateChangelog(channelText, releases.values.sortedByDescending { it.version })
}

// Null when the entry cannot be trusted: a version the client cannot compare,
// a tag that disagrees with it or notes beyond the manifest's own limit. Most
// tags are "v" plus the version; a few early ones were written without it.
private fun parseChangelogRelease(entry: JSONObject): ChangelogRelease? {
    val versionText = entry.optString("version")
    val version = SemVer.parse(versionText) ?: return null
    if (versionText.startsWith("v") || versionText.startsWith("V")) return null
    val tag = entry.optString("tag")
    if (tag != "v$versionText" && tag != versionText) return null
    val notes = entry.optString("notes")
    if (notes.toByteArray(Charsets.UTF_8).size > MAX_NOTES_BYTES) return null
    val pubDate = entry.optString("pubDate")
    val published = try {
        OffsetDateTime.parse(pubDate)
        pubDate
    } catch (_: Exception) {
        ""
    }
    val releasePage = entry.optString("releasePage")
    return ChangelogRelease(
        version = version,
        versionText = versionText,
        tag = tag,
        title = entry.optString("title"),
        pubDate = published,
        notes = notes,
        releasePage = if (isHttpsUrl(releasePage)) releasePage else RELEASES_PAGE_URL,
    )
}
