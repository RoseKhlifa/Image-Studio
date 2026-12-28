package top.gptcodex.imagestudio.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CustomHeadersTest {
    @Test fun validateAndMask() {
        fun parse(name: String) = customHeaders(JSONObject("""{"customHeaders":[{"name":" Cookie ","value":" demo-token "},{"name":"$name","value":"demo"}]}"""))
        assertEquals("demo-token", parse("Authorization")["Cookie"])
        assertFalse(parse("Authorization").mask("demo-token").contains("demo-token"))
        for (name in listOf("COOKIE", "Host", "sec-websocket-key", "bad name")) {
            assertThrows(IllegalArgumentException::class.java) { parse(name) }
        }
    }
}
