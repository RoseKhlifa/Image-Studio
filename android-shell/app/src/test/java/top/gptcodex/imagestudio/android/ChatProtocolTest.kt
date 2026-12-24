package top.gptcodex.imagestudio.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatProtocolTest {
    @Test fun clipOrderWinsAndOnlyDistinctOverflowCounts() {
        val clips = listOf("b", null, "a", "b", "c")
        assertEquals(ReferenceSelection(listOf("b", "a", "c"), 0), parseReferenceSelection(true, clips, "a", 9))
        assertEquals(ReferenceSelection(listOf("b", "a"), 2), parseReferenceSelection(true, clips, "d", 2))
        assertEquals(listOf("d"), parseReferenceSelection(true, emptyList(), "d", 9).items)
        assertEquals(ReferenceSelection(emptyList<String>(), 0), parseReferenceSelection(false, clips, "d", 9))
    }

    @Test fun busyAndMismatchedResultsPreserveTheOwnerUntilCompletionOrDetach() {
        val requests = ImagePickerRequests()
        val single = ImageRequest("one", null)
        val multi = ImageRequest("many", 9)
        assertTrue(requests.begin(single))
        assertFalse(requests.begin(multi))
        assertNull(requests.take(true))
        assertSame(single, requests.take(false))
        assertTrue(requests.begin(multi))
        assertFalse(requests.begin(single))
        assertSame(multi, requests.take(true))
        assertNull(requests.take(true))
        assertTrue(requests.begin(multi))
        requests.detach()
        assertNull(requests.pending)
        assertFalse(requests.begin(single))
    }

    @Test fun onlyLiteralTrueConsumesBack() {
        for (result in listOf("true", "false", "null", "\"true\"", null)) {
            val requests = ChatBackRequests()
            val id = requireNotNull(requests.begin())
            var count = 0
            requests.finish(id, result) { count++ }
            requests.finish(id, null) { count++ }
            assertEquals(if (result == "true") 0 else 1, count)
        }
    }

    @Test fun timeoutAndLateCallbacksCannotFinishAnotherRequest() {
        val requests = ChatBackRequests()
        val first = requireNotNull(requests.begin())
        assertNull(requests.begin())
        var count = 0
        requests.finish(first, null) { count++ }
        val next = requireNotNull(requests.begin())
        requests.finish(first, "false") { count++ }
        assertNull(requests.begin())
        requests.clear()
        requests.finish(next, null) { count++ }
        assertEquals(1, count)
    }
}
