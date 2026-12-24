package top.gptcodex.imagestudio.android

import org.junit.Assert.*
import org.junit.Test

class GalleryImageTest {
    @Test fun bytesOverrideExtensionsAndRepeatedNamesStayDistinct() {
        for ((signature, mime) in mapOf("\u0089PNG\r\n\u001a\n" to "image/png", "\u00ff\u00d8\u00ff" to "image/jpeg",
            "RIFF1234WEBP" to "image/webp", "GIF89a" to "image/gif", "GIF87a" to "image/gif")) {
            val format = GalleryImage.detect(signature.toByteArray(Charsets.ISO_8859_1))
            assertEquals(mime, format.mime)
            assertEquals("照片-a." + format.extension, format.displayName("../照片.txt", "a"))
            assertNotEquals(format.displayName("照片", "a"), format.displayName("照片", "b"))
        }
        assertThrows(IllegalArgumentException::class.java) { GalleryImage.detect(ByteArray(12)) }
    }
}
