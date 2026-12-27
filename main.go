package main

import (
	"context"
	"embed"
	"github.com/d0kur0/Yoru/internal/core"
	"github.com/d0kur0/Yoru/internal/ctl"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if handled, err := core.HandlePrivilegedCore(os.Args[1:]); handled {
		if err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	if handled, code := ctl.HandleSubcommand(os.Args[1:], os.Stdout, os.Stderr); handled {
		os.Exit(code)
	}
	configDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	dir := filepath.Join(configDir, "Yoru")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var mainWindow atomic.Pointer[application.WebviewWindow]
	appearance := newAppearance()
	vpn := &VPN{updates: newAppUpdateManager()}
	var control atomic.Pointer[core.ControlServer]
	app := application.New(application.Options{
		Name:        product.Name,
		Services:    []application.Service{application.NewService(appearance), application.NewService(vpn)},
		Description: "Клиент Mihomo для Windows, macOS и Linux.",
		OnShutdown: func() {
			cancel()
			control.Load().Close()
			if vpn.manager != nil {
				_ = vpn.manager.Shutdown()
			}
		},
		Assets: application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		Mac:    application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "local.yoru.desktop",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				if window := mainWindow.Load(); window != nil {
					showMainWindow(window)
				}
			},
		},
	})
	// application.New handles secondary launches before we wait for an offline
	// writer or read config.json. Only the primary instance reaches this point.
	lock, err := core.LockControlTimeout(dir, 3*time.Second)
	if err != nil {
		log.Printf("Cannot lock Yoru configuration: %v", err)
		return
	}
	defer lock.Close()
	if info, err := core.ReadControl(dir); err == nil && core.ControlAlive(info.PID) {
		log.Print("Yoru configuration already in use")
		return
	}
	manager, err := core.New(dir)
	if err != nil {
		log.Fatal(err)
	}
	vpn.manager = manager
	traySupported := runtime.GOOS == "windows" || runtime.GOOS == "darwin"
	background := application.NewRGB(24, 24, 29)
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: product.Name,
		Name:  "main",
		Width: 1160, Height: 760,
		Frameless: true,
		MinWidth:  800, MinHeight: 640,
		BackgroundColour: background,
		URL:              "/",
		Hidden:           traySupported && (slices.Contains(os.Args[1:], "--minimized") || manager.Config().Settings.Minimized),
		Windows:          application.WindowsWindow{Theme: application.SystemDefault},
		Mac:              application.MacWindow{Appearance: application.DefaultAppearance, TitleBar: application.MacTitleBar{Hide: true}},
	})
	appearance.app, appearance.window = app, window
	vpn.app, vpn.window = app, window

	mainWindow.Store(window)
	if traySupported {
		setupTray(app, window, manager)
	}
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		server, err := manager.StartControl(product.Version)
		if err != nil {
			log.Print("Local control unavailable")
		} else {
			control.Store(server)
			_ = lock.Close()
		}
		go func() {
			if manager.Config().Settings.AutoConnect {
				if err := manager.Start(ctx); err != nil {
					log.Printf("Autoconnect: %v", err)
				}
			}
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					manager.RefreshDue(ctx)
				}
			}
		}()
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
