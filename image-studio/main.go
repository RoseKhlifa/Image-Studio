package main

import (
	"embed"
	"net/http"
	"os"
	"runtime"

	"image-studio/backend"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	wailsmac "github.com/wailsapp/wails/v2/pkg/options/mac"
	wailswindows "github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	// After an in-app update the previous process may still be exiting; it
	// must release the single-instance lock before wails.Run checks it.
	backend.PrepareAppUpdateRelaunch(os.Args[1:])

	svc := backend.NewService()
	appOptions := &options.App{
		Title:     "Image Studio",
		Width:     1440,
		Height:    980,
		MinWidth:  1100,
		MinHeight: 780,
		AssetServer: &assetserver.Options{
			Assets:     assets,
			Handler:    svc.MediaHandler(http.NotFoundHandler()),
			Middleware: svc.MediaHandler,
		},
		BackgroundColour: &options.RGBA{R: 18, G: 20, B: 26, A: 1},
		OnStartup:        svc.Startup,
		OnShutdown:       svc.Shutdown,
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "top.gptcodex.imagestudio",
			OnSecondInstanceLaunch: func(secondInstanceData options.SecondInstanceData) {
				svc.HandlePromptImportArgs(secondInstanceData.Args)
			},
		},
		Bind: []interface{}{
			svc,
		},
	}

	if runtime.GOOS == "darwin" {
		if err := backend.MigrateMacWebkitDataDir(); err != nil {
			println("Warning:", err.Error())
		}
		appOptions.Mac = &wailsmac.Options{
			Appearance:           wailsmac.DefaultAppearance,
			TitleBar:             wailsmac.TitleBarHiddenInset(),
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			OnUrlOpen:            svc.HandlePromptImportURL,
		}
		// Without a menu macOS shows an empty menu bar: no Edit menu (copy and
		// paste in text fields), no ⌘Q, ⌘H or ⌘,.
		appOptions.Menu = backend.MacAppMenu(svc)
	}
	if runtime.GOOS == "windows" {
		webviewUserDataPath, err := backend.WindowsWebviewUserDataPath()
		if err != nil {
			println("Error:", err.Error())
			return
		}
		legacyWebviewUserDataPaths, err := backend.WindowsLegacyWebviewUserDataPaths()
		if err != nil {
			println("Error:", err.Error())
			return
		}
		if err := backend.MigrateWindowsWebviewDataDirs(webviewUserDataPath, legacyWebviewUserDataPaths); err != nil {
			println("Warning:", err.Error())
		}
		fixedWebviewBrowserPath, err := backend.WindowsPortableWebviewBrowserPath()
		if err != nil {
			println("Warning:", err.Error())
		}
		if fixedWebviewBrowserPath != "" {
			if err := backend.EnsureWindowsFixedWebviewRuntimePermissions(fixedWebviewBrowserPath); err != nil {
				println("Warning:", err.Error())
			}
		}
		// On a 150% laptop screen the default size is taller than the space
		// above the taskbar, so the title bar starts off-screen.
		fitted := backend.FitWindowsStartupWindow(backend.WindowSize{
			Width: appOptions.Width, Height: appOptions.Height,
			MinWidth: appOptions.MinWidth, MinHeight: appOptions.MinHeight,
		})
		appOptions.Width, appOptions.Height = fitted.Width, fitted.Height
		appOptions.MinWidth, appOptions.MinHeight = fitted.MinWidth, fitted.MinHeight
		// Render the caption in the Windows frontend so dragging cannot repaint
		// native caption text with a different background from the app theme.
		appOptions.Frameless = true
		appOptions.Windows = &wailswindows.Options{
			Theme:                wailswindows.SystemDefault,
			BackdropType:         wailswindows.None,
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			WebviewBrowserPath:   fixedWebviewBrowserPath,
			WebviewUserDataPath:  webviewUserDataPath,
		}
	}

	err := wails.Run(appOptions)

	if err != nil {
		println("Error:", err.Error())
	}
}
