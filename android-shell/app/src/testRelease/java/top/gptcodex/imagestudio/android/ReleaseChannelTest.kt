package top.gptcodex.imagestudio.android

import org.junit.Assert.*
import org.junit.Test

class ReleaseChannelTest {
    @Test fun trustsOnlyProductionSigners() {
        assertFalse(UpdateChannel.local)
        assertEquals(defaultManifestSources(), UpdateChannel.sources)
        assertEquals(listOf(TRUSTED_MAIN_KEY_PEM, TRUSTED_BACKUP_KEY_PEM).map(::parsePublicKeyPem), UpdateChannel.keys)
    }
}
