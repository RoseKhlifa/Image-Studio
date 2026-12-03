package top.gptcodex.imagestudio.android

import android.annotation.SuppressLint
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import androidx.webkit.WebViewClientCompat
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var bridge: AndroidImageStudioBridge
    private lateinit var assetLoader: WebViewAssetLoader
    private val openImageDocumentLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (::bridge.isInitialized) bridge.onOpenImageDialogResult(uri)
    }
    private val openImagePickerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (::bridge.isInitialized) bridge.onOpenImageDialogResult(result.data?.data)
    }
    private val requestLegacyGalleryPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        launchGalleryImagePicker()
    }
    private val requestNotificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private val importTextFileLauncher = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (::bridge.isInitialized) bridge.onImportTextFileResult(uri)
    }
    private val pickConfigBackupLauncher = registerForActivityResult(OpenConfigBackupContract()) { uri: Uri? ->
        if (::bridge.isInitialized) bridge.onConfigBackupPicked(uri)
    }
    private val createConfigBackupLauncher = registerForActivityResult(CreateConfigBackupContract()) { uri: Uri? ->
        if (::bridge.isInitialized) bridge.onConfigBackupFileCreated(uri)
    }
    private val createJsonDocumentLauncher = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        if (::bridge.isInitialized) bridge.onCreateJsonDocumentResult(uri)
    }
    private var pageFileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val pageFileChooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = pageFileChooserCallback ?: return@registerForActivityResult
        pageFileChooserCallback = null
        callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
    }
    private val installPermissionLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        AppUpdates.manager(this).onInstallPermissionResult(appUpdateInstallUi)
    }
    // A successful update replaces this process, so a result only arrives
    // when the installer closed without installing.
    private val packageInstallerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        AppUpdates.manager(this).onInstallerClosed()
    }
    private val appUpdateInstallUi: AppUpdateInstallUi = object : AppUpdateInstallUi {
        override fun openInstallPermissionSettings() = runOnUiThreadAndWait {
            val forThisApp = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
            try {
                installPermissionLauncher.launch(forThisApp)
            } catch (_: ActivityNotFoundException) {
                // Some systems only open the list of all apps.
                installPermissionLauncher.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES))
            }
        }

        override fun openPackageInstaller(apk: File) = runOnUiThreadAndWait {
            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", apk)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            packageInstallerLauncher.launch(intent)
        }
    }

    // The bridge calls in from worker threads; activities start on the UI thread.
    private fun runOnUiThreadAndWait(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
            return
        }
        val failure = AtomicReference<Throwable?>()
        val done = CountDownLatch(1)
        runOnUiThread {
            try {
                block()
            } catch (error: Throwable) {
                failure.set(error)
            } finally {
                done.countDown()
            }
        }
        if (!done.await(10, TimeUnit.SECONDS)) throw IllegalStateException("界面没有响应")
        failure.get()?.let { throw it }
    }

    private fun ensureBackgroundTaskNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                return@runOnUiThread
            }
            val prefs = getSharedPreferences(notificationPermissionPrefs, MODE_PRIVATE)
            if (prefs.getBoolean(notificationPermissionRequestedKey, false)) return@runOnUiThread
            try {
                requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                prefs.edit().putBoolean(notificationPermissionRequestedKey, true).apply()
            } catch (_: IllegalStateException) {
                // The foreground service can still run; Android exposes it in the active-apps UI.
            }
        }
    }

    private fun launchImageImport() {
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.READ_EXTERNAL_STORAGE,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                requestLegacyGalleryPermissionLauncher.launch(Manifest.permission.READ_EXTERNAL_STORAGE)
                return
            }
        }
        launchGalleryImagePicker()
    }

    private fun launchGalleryImagePicker() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
            }
        } else {
            @Suppress("DEPRECATION")
            Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).apply {
                type = "image/*"
            }
        }

        try {
            openImagePickerLauncher.launch(intent)
        } catch (_: ActivityNotFoundException) {
            openImageDocumentLauncher.launch(arrayOf("image/*"))
        } catch (_: IllegalStateException) {
            openImageDocumentLauncher.launch(arrayOf("image/*"))
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webview)
        
        // Apply edge-to-edge padding to the webview container if needed, 
        // but typically we want the web content to handle its own safe areas.
        // For now, we'll let it flow under the bars.
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            insets
        }

        bridge = AndroidImageStudioBridge(
            this,
            webView,
            launchOpenImageDialog = {
                launchImageImport()
            },
            launchImportTextFile = {
                importTextFileLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
            },
            launchCreateJsonDocument = { suggestedName ->
                createJsonDocumentLauncher.launch(suggestedName)
            },
            ensureBackgroundTaskNotificationPermission = {
                ensureBackgroundTaskNotificationPermission()
            },
            appUpdateInstallUi = appUpdateInstallUi,
            launchPickConfigBackup = {
                pickConfigBackupLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
            },
            launchCreateConfigBackup = { suggestedName ->
                createConfigBackupLauncher.launch(suggestedName)
            },
        )
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            databaseEnabled = true
            
            // Performance optimizations
            setSupportZoom(false)
            displayZoomControls = false
            builtInZoomControls = false
        }
        
        // Hardware acceleration
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)

        // Keep the Android shell visually consistent with the app's own theme
        // tokens instead of letting WebView auto-darken individual form controls.
        when {
            WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING) -> {
                WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, false)
            }
            WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK) -> {
                WebSettingsCompat.setForceDark(webView.settings, WebSettingsCompat.FORCE_DARK_OFF)
            }
        }
        
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                Log.d(
                    "ImageStudioWebView",
                    "${consoleMessage.messageLevel()}: ${consoleMessage.message()} @ ${consoleMessage.sourceId()}:${consoleMessage.lineNumber()}",
                )
                return super.onConsoleMessage(consoleMessage)
            }

            // Without this, <input type="file"> in the page (for example the
            // custom completion sound) does nothing on Android.
            override fun onShowFileChooser(
                view: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                pageFileChooserCallback?.onReceiveValue(null)
                pageFileChooserCallback = filePathCallback
                return try {
                    pageFileChooserLauncher.launch(fileChooserParams.createIntent())
                    true
                } catch (_: ActivityNotFoundException) {
                    pageFileChooserCallback = null
                    false
                }
            }
        }
        webView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)
        }
        webView.addJavascriptInterface(bridge, "AndroidImageStudio")
        val launchNonce = System.currentTimeMillis()
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html?target=${BuildConfig.TARGET_PLATFORM}&rev=$launchNonce")
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        webView.post {
            webView.evaluateJavascript(
                """
                (() => {
                  window.dispatchEvent(new Event('resize'));
                  window.dispatchEvent(new Event('orientationchange'));
                  if (window.visualViewport) {
                    window.visualViewport.dispatchEvent(new Event('resize'));
                  }
                })();
                """.trimIndent(),
                null,
            )
        }
    }

    override fun onDestroy() {
        if (::bridge.isInitialized) bridge.detach()
        webView.removeJavascriptInterface("AndroidImageStudio")
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val notificationPermissionPrefs = "image_studio_android_permissions"
        private const val notificationPermissionRequestedKey = "background_task_notification_requested"
    }
}
