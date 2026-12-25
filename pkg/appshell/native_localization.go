package appshell

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"

	"opendesk/pkg/localization"
)

// localizedNativeHost keeps locale switching inside App Shell. Native menu
// callbacks for the stable locale action IDs are consumed here and never reach
// the business JavaScript action sink.
type localizedNativeHost struct {
	inner       NativeHost
	manifest    Manifest
	manager     *localization.Manager
	productMenu *ProductMenuPolicy

	opMu sync.Mutex
	mu   sync.Mutex
	wg   sync.WaitGroup

	closed            bool
	runtimeLabelOwned map[string]bool
}

func newLocalizedNativeHost(manifest Manifest, inner NativeHost, manager *localization.Manager, policy *ProductMenuPolicy) NativeHost {
	if inner == nil || manager == nil || !IsOpenDeskProduct(manifest) {
		return inner
	}
	host := &localizedNativeHost{
		inner:             inner,
		manifest:          manifest,
		manager:           manager,
		productMenu:       policy,
		runtimeLabelOwned: make(map[string]bool),
	}
	// AppKit owns the main thread. The Windows tray runs its own message
	// loop, so exposing a no-op RunMain would signal an early shutdown.
	if loop, ok := inner.(MainThreadHost); ok {
		return struct {
			*localizedNativeHost
			MainThreadHost
		}{host, loop}
	}
	return host
}

func (h *localizedNativeHost) Start(ctx context.Context, handler func(string, string)) error {
	if handler == nil {
		return fmt.Errorf("App Shell tray action handler is required")
	}
	return h.inner.Start(ctx, func(itemID, source string) {
		preference, ok := localePreferenceForAction(itemID)
		if !ok {
			h.mu.Lock()
			closed := h.closed
			h.mu.Unlock()
			if !closed {
				handler(itemID, source)
			}
			return
		}

		// Windows invokes this callback on its tray message-loop thread. Calling
		// UpdateMenuItem synchronously from that thread would wait on the same
		// message loop. Run the locale operation outside the native callback and
		// serialize it with all other menu presentation updates.
		h.mu.Lock()
		if h.closed {
			h.mu.Unlock()
			return
		}
		h.wg.Add(1)
		h.mu.Unlock()
		go func() {
			defer h.wg.Done()
			if err := h.switchLocale(context.Background(), preference); err != nil && !errors.Is(err, ErrTornDown) {
				log.Printf("localization code=I18N_MENU_REFRESH_FAILED preference=%q error=%q", preference, err.Error())
			}
		}()
	})
}

func (h *localizedNativeHost) Activate(ctx context.Context) error {
	return h.inner.Activate(ctx)
}

func (h *localizedNativeHost) updateTray(ctx context.Context, patch TrayPatch) error {
	host, ok := h.inner.(trayAppearanceHost)
	if !ok {
		return ErrTrayUpdateUnsupported
	}
	return host.updateTray(ctx, patch)
}

func (h *localizedNativeHost) UpdateMenuItem(ctx context.Context, id string, patch MenuItemPatch) error {
	h.opMu.Lock()
	defer h.opMu.Unlock()

	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return ErrTornDown
	}
	if patch.Label != nil {
		h.runtimeLabelOwned[id] = true
	}
	h.mu.Unlock()
	return h.inner.UpdateMenuItem(ctx, id, patch)
}

// nativeMenuReplacer accepts a complete projected menu. The AppKit host
// publishes it on the main thread without replacing the status item.
type nativeMenuReplacer interface {
	replaceMenu(context.Context, []nativeMenuItem) error
}

func (h *localizedNativeHost) replaceProductMenu(ctx context.Context, policy *ProductMenuPolicy, overrides map[string]MenuItemPatch) error {
	h.opMu.Lock()
	defer h.opMu.Unlock()
	h.mu.Lock()
	closed := h.closed
	h.mu.Unlock()
	if closed {
		return ErrTornDown
	}
	host, ok := h.inner.(nativeMenuReplacer)
	if !ok {
		return errors.New("native personal menu refresh is unavailable")
	}
	items := nativeMenuWithProductPolicy(h.manifest, policy)
	applyRuntimeMenuPatches(items, overrides)
	if err := host.replaceMenu(ctx, items); err != nil {
		return err
	}
	h.productMenu = policy
	h.mu.Lock()
	for id, patch := range overrides {
		if patch.Label != nil {
			h.runtimeLabelOwned[id] = true
		}
	}
	h.mu.Unlock()
	return nil
}

func applyRuntimeMenuPatches(items []nativeMenuItem, overrides map[string]MenuItemPatch) {
	for i := range items {
		item := &items[i]
		patch := overrides[item.ID]
		if patch.Label != nil {
			item.Label = *patch.Label
		}
		if patch.Enabled != nil {
			item.Enabled = patch.Enabled
		}
		if patch.Visible != nil {
			item.Visible = patch.Visible
		}
		applyRuntimeMenuPatches(item.Children, overrides)
	}
}

func (h *localizedNativeHost) Teardown(ctx context.Context) error {
	h.mu.Lock()
	h.closed = true
	h.mu.Unlock()
	h.wg.Wait()

	h.opMu.Lock()
	defer h.opMu.Unlock()
	return h.inner.Teardown(ctx)
}

func (h *localizedNativeHost) Wait() { h.inner.Wait() }

func (h *localizedNativeHost) SetOpenDocumentHandler(handler func(string)) {
	if host, ok := h.inner.(OpenDocumentHost); ok {
		host.SetOpenDocumentHandler(handler)
	}
}

func (h *localizedNativeHost) SetOpenURLHandler(handler func(rawURL string)) {
	if host, ok := h.inner.(OpenURLHost); ok {
		host.SetOpenURLHandler(handler)
	}
}

func (h *localizedNativeHost) OpenFlowFiles(ctx context.Context) ([]string, error) {
	if host, ok := h.inner.(FlowInstallHost); ok {
		return host.OpenFlowFiles(ctx)
	}
	return nil, fmt.Errorf("native Flow file picker is unavailable")
}

func (h *localizedNativeHost) BrowserPrompt(ctx context.Context, prompt BrowserPrompt) (BrowserChoice, error) {
	if host, ok := h.inner.(BrowserPromptHost); ok {
		return host.BrowserPrompt(ctx, prompt)
	}
	return BrowserChoice{}, fmt.Errorf("native Browser dialog is unavailable on this platform")
}

func (h *localizedNativeHost) ConfirmFlowTrust(ctx context.Context, prompt FlowTrustPrompt) (FlowTrustDecision, error) {
	if host, ok := h.inner.(FlowInstallHost); ok {
		return host.ConfirmFlowTrust(ctx, prompt)
	}
	return FlowTrustCancel, fmt.Errorf("native Flow trust prompt is unavailable")
}

func (h *localizedNativeHost) ConfirmMarketplaceInstall(ctx context.Context, prompt MarketplaceInstallPrompt) (FlowTrustDecision, error) {
	if host, ok := h.inner.(MarketplaceInstallHost); ok {
		return host.ConfirmMarketplaceInstall(ctx, prompt)
	}
	return FlowTrustCancel, fmt.Errorf("native Marketplace install confirmation is unavailable")
}

func (h *localizedNativeHost) switchLocale(ctx context.Context, preference string) error {
	h.opMu.Lock()
	defer h.opMu.Unlock()

	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return ErrTornDown
	}
	h.mu.Unlock()

	if err := h.manager.SetLocalePreference(preference); err != nil {
		return err
	}

	var refreshErrors []error
	visitNativeMenu(nativeMenuWithProductPolicy(h.manifest, h.productMenu), func(item nativeMenuItem) {
		if item.Type == "separator" || item.ID == "" {
			return
		}

		h.mu.Lock()
		runtimeOwned := h.runtimeLabelOwned[item.ID]
		h.mu.Unlock()
		if runtimeOwned {
			return
		}

		label := item.Label
		if err := h.inner.UpdateMenuItem(ctx, item.ID, MenuItemPatch{Label: &label}); err != nil {
			refreshErrors = append(refreshErrors, fmt.Errorf("refresh menu item %s: %w", item.ID, err))
		}
	})
	return errors.Join(refreshErrors...)
}

func localePreferenceForAction(action string) (string, bool) {
	switch strings.TrimSpace(action) {
	case ActionLocaleAuto:
		return localization.PreferenceAuto, true
	case ActionLocaleZhCN:
		return localization.LocaleZhCN, true
	case ActionLocaleEnUS:
		return localization.LocaleEnUS, true
	default:
		return "", false
	}
}
