package top.gptcodex.imagestudio.android

internal enum class GalleryImage(val extension: String, val mime: String) {
    PNG("png", "image/png"), JPEG("jpg", "image/jpeg"), WEBP("webp", "image/webp"), GIF("gif", "image/gif");

    fun displayName(suggested: String, suffix: String): String {
        val stem = suggested.substringAfterLast('/').substringAfterLast('\\')
            .substringBeforeLast('.').replace(Regex("[^\\p{L}\\p{N}_-]"), "_").take(48).ifBlank { "ImageStudio" }
        return "$stem-$suffix.$extension"
    }

    companion object {
        fun detect(header: ByteArray): GalleryImage {
            val bytes = header.toString(Charsets.ISO_8859_1)
            return when {
                bytes.startsWith("\u0089PNG\r\n\u001a\n") -> PNG
                bytes.startsWith("\u00ff\u00d8\u00ff") -> JPEG
                bytes.startsWith("RIFF") && bytes.startsWith("WEBP", 8) -> WEBP
                bytes.startsWith("GIF87a") || bytes.startsWith("GIF89a") -> GIF
                else -> throw IllegalArgumentException("图片损坏或格式不支持")
            }
        }
    }
}
