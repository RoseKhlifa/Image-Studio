package top.gptcodex.imagestudio.android

import android.annotation.SuppressLint
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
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
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

internal class ChatBackRequests {
    private var sequence = 0L
    private var pending: Long? = null

    fun begin(): Long? {
        if (pending != null) return null
        sequence += 1
        pending = sequence
        return sequence
    }

    fun finish(id: Long, result: String?, fallback: () -> Unit) {
        if (pending != id) return
        pending = null
        if (result != "true") fallback()
    }

    fun clear() { pending = null }
}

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
        try {
            launchGalleryImagePicker()
        } catch (error: Exception) {
            bridge.onImagePickerError(false, error)
        }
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
    private val galleryRequests = mutableListOf<(Boolean) -> Unit>()
    private val galleryPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val requests = galleryRequests.toList()
        galleryRequests.clear()
        requests.forEach { it(granted) }
    }

    private fun requestGalleryWrite(callback: (Boolean) -> Unit) = runOnUiThread {
        if (Build.VERSION.SDK_INT >= 29 || checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
            callback(true)
        } else {
            galleryRequests.add(callback)
            if (galleryRequests.size == 1) galleryPermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
    }

    private val installPermissionLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        kotlin.concurrent.thread { AppUpdates.manager(this).onInstallPermissionResult(appUpdateInstallUi) }
    }
    // A successful update replaces this process, so a result only arrives
    // when the installer closed without installing.
    private val packageInstallerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        // A successful replacement may deliver RESULT_OK before process death.
        if (it.resultCode != RESULT_OK) AppUpdates.manager(this).onInstallerClosed(failed = it.resultCode != RESULT_CANCELED)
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
                putExtra(Intent.EXTRA_RETURN_RESULT, true)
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

    // Use the same clip-first parser for the system picker and OpenMultipleDocuments.
    private val referenceLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (::bridge.isInitialized) {
            try {
                val data = result.data.takeIf { result.resultCode == RESULT_OK }
                val clip = data?.clipData
                val clips = if (clip == null) emptyList() else List(clip.itemCount) { clip.getItemAt(it).uri }
                bridge.onReferenceImagesResult(result.resultCode == RESULT_OK, clips, data?.data)
            } catch (error: Exception) {
                bridge.onImagePickerError(true, error)
            }
        }
    }

    private fun launchReferenceImages(max: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                referenceLauncher.launch(Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                    type = "image/*"
                    putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, minOf(max, MediaStore.getPickImagesMaxLimit()))
                })
                return
            } catch (_: ActivityNotFoundException) {
                // Devices without a photo picker can still use the document provider.
            }
        }
        referenceLauncher.launch(ActivityResultContracts.OpenMultipleDocuments().createIntent(this, arrayOf("image/*")))
    }

    private val backRequests = ChatBackRequests()
    private var backTimeout: Runnable? = null
    @Volatile private var chatInsets: JSONObject? = null

    private val chatBack = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            val ime = WindowInsetsCompat.Type.ime()
            if (ViewCompat.getRootWindowInsets(webView)?.isVisible(ime) == true) {
                ViewCompat.getWindowInsetsController(webView)?.hide(ime)
                return
            }
            val id = backRequests.begin() ?: return
            fun finish(result: String?) {
                backRequests.finish(id, result) {
                    isEnabled = false
                    try {
                        onBackPressedDispatcher.onBackPressed()
                    } finally {
                        isEnabled = true
                    }
                }
            }
            val timeout = Runnable { finish(null) }
            backTimeout = timeout
            webView.postDelayed(timeout, 800L)
            val script = """
                (function() {
                    return typeof window.__imageStudioChatBack === 'function' &&
                        window.__imageStudioChatBack({v:1,id:"$id"}) === true;
                })()
            """.trimIndent()
            try {
                webView.evaluateJavascript(script) { result ->
                    webView.removeCallbacks(timeout)
                    finish(result)
                }
            } catch (_: Exception) {
                webView.removeCallbacks(timeout)
                finish(null)
            }
        }
    }

    private fun fitWebViewAboveKeyboard() {
        val parent = webView.parent as? View ?: return
        val params = webView.layoutParams as? ViewGroup.MarginLayoutParams ?: return
        val keyboard = ViewCompat.getRootWindowInsets(window.decorView)
            ?.isVisible(WindowInsetsCompat.Type.ime()) == true
        val margin = if (keyboard) {
            val visible = Rect().also { window.decorView.getWindowVisibleDisplayFrame(it) }
            val location = IntArray(2).also { parent.getLocationOnScreen(it) }
            (location[1] + parent.height - visible.bottom).coerceAtLeast(0)
        } else {
            0
        }
        if (params.bottomMargin != margin) {
            params.bottomMargin = margin
            webView.layoutParams = params
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webview)
        
        onBackPressedDispatcher.addCallback(this, chatBack)
        // Some systems resize the window for the keyboard, others (edge-to-edge on
        // Android 11+) do not. Measure what is really visible and lift the WebView
        // only by the part the keyboard still covers.
        window.decorView.viewTreeObserver.addOnGlobalLayoutListener { fitWebViewAboveKeyboard() }
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            fitWebViewAboveKeyboard()
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val density = resources.displayMetrics.density
            val snapshot = JSONObject()
                .put("top", safe.top / density)
                .put("right", safe.right / density)
                .put("bottom", safe.bottom / density)
                .put("left", safe.left / density)
                .put("imeVisible", insets.isVisible(WindowInsetsCompat.Type.ime()))
            chatInsets = snapshot
            webView.evaluateJavascript(
                "if (typeof window.__imageStudioChatInsets === 'function') window.__imageStudioChatInsets($snapshot)",
                null,
            )
            insets
        }

        bridge = AndroidImageStudioBridge(
            this,
            webView,
            launchReferenceImages = ::launchReferenceImages,
            currentChatInsets = { chatInsets },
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
            requestGalleryWrite = ::requestGalleryWrite,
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
        backRequests.clear()
        backTimeout?.let { webView.removeCallbacks(it) }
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
