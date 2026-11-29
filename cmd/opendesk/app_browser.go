package main

import (
	"context"
	"log"
	"opendesk/internal/browserbridge"
	"opendesk/internal/officialassets"
	"opendesk/pkg/appshell"
	"opendesk/pkg/localization"
	"os"
	"strings"
	"sync"
)

// Product-owned registration/grants never start a Runtime or browser operation.
func configureAppBrowser(ctx context.Context, shell *appshell.Shell, host appshell.NativeHost, product bool) func(string) {
	if !product {
		return nil
	}
	promptHost, ok := host.(appshell.BrowserPromptHost)
	if !ok {
		return nil
	}
	var dialogs sync.Mutex
	pairing := &browserbridge.PairingService{}
	show := func(message string) {
		_, err := promptHost.BrowserPrompt(ctx, appshell.BrowserPrompt{Kind: "status", Message: message})
		if err != nil {
			log.Printf("[BROWSER_SETUP] dialog error=%v", err)
		}
	}
	err := shell.BindBrowserAction(func(_ appshell.ActionEvent) error {
		options := appshell.BrowserStatusOptions{English: localization.GetResolvedLocale() == localization.LocaleEnUS}
		if config, err := officialassets.Config(); err == nil {
			options.ExtensionStoreURL = config.BrowserExtensionStoreURL
		} else {
			log.Printf("[BROWSER_SETUP] product config unavailable error=%v", err)
		}
		controller := appBrowserStatus{dialogs: &dialogs}
		if !appshell.ShowBrowserStatus(ctx, options, controller.handle) {
			go show("此平台暂不支持浏览器连接状态窗口。")
		}
		return nil
	})
	if err != nil {
		log.Printf("[BROWSER_SETUP] action binding error=%v", err)
		return nil
	}
	return func(raw string) {
		if !dialogs.TryLock() {
			log.Printf("[BROWSER_SETUP] pairing blocked: dialog busy")
			return
		}
		defer dialogs.Unlock()
		result, err := pairing.Handle(ctx, raw, func(ctx context.Context, intent browserbridge.PairingIntent) (bool, error) {
			choice, err := promptHost.BrowserPrompt(ctx, appshell.BrowserPrompt{Kind: "pair", ExtensionID: intent.ExtensionID, DeadlineMillis: intent.IssuedAt.Add(browserbridge.PairingLifetime).UnixMilli()})
			return choice.Approved, err
		})
		if err != nil {
			if strings.HasPrefix(err.Error(), "E_PAIRING_") {
				log.Printf("[BROWSER_SETUP] rejected pairing request error=%v", err)
				return
			}
			show("开发版配对未完成。申请可能已过期、已消费，或与现有 Host 安装冲突。\n\n诊断：" + err.Error())
			return
		}
		if result["paired"] == true {
			show("Native Host 已登记。返回浏览器点击「检测连接」；必要时先结束运行并重新加载扩展。文件与网站仍需分别授权。")
		}
	}
}

func isBrowserPairingIntent(raw string) bool {
	return strings.HasPrefix(raw, "opendesk://browser-pair")
}
func prepareAppBrowser(ctx context.Context) {
	// Startup does not prove that a new executable is a trusted installer.
	// Keep an existing authenticated registration; only explicit setup/update
	// may move it to another executable. Never implicitly migrate legacy Node.
	if _, err := browserbridge.Load(); err == nil {
		return
	} else if !os.IsNotExist(err) {
		log.Printf("[BROWSER_SETUP] existing registration unavailable error=%v", err)
		return
	}
	if _, err := browserbridge.SetupAutomaticContext(ctx, "", "", "", ""); err != nil {
		log.Printf("[BROWSER_SETUP] automatic registration unavailable error=%v", err)
	}
}
