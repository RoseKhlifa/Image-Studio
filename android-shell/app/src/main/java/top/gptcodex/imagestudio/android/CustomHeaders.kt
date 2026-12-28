package top.gptcodex.imagestudio.android

import org.json.JSONObject

private val token = Regex("[A-Za-z0-9!#$%&'*+.^_~|\\x60-]{1,128}")
private val forbidden = setOf("host", "content-length", "content-type", "transfer-encoding", "connection", "upgrade", "accept-encoding")

internal fun customHeaders(payload: JSONObject): Map<String, String> {
    val rows = payload.optJSONArray("customHeaders") ?: return emptyMap()
    require(rows.length() <= 20) { "自定义请求头最多 20 个" }
    val seen = mutableSetOf<String>()
    return (0 until rows.length()).associate { index ->
        val row = rows.getJSONObject(index)
        val name = row.getString("name").trim()
        val key = name.lowercase()
        val raw = row.getString("value")
        val value = raw.trim()
        require(token.matches(name) && seen.add(key) && key !in forbidden && !key.startsWith("sec-websocket-")) {
            "请求头名称无效或重复"
        }
        require(raw.none { it.isISOControl() && it != '\t' && it.code <= 127 } && value.codePointCount(0, value.length) <= 4096) {
            "请求头值无效"
        }
        name to value
    }
}

internal fun Map<String, String>.mask(text: String) =
    values.filter { it.isNotEmpty() }.fold(text) { result, value -> result.replace(value, "***") }
