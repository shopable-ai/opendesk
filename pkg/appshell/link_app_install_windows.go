//go:build windows

package appshell

import (
	"context"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"github.com/lxn/win"
)

const (
	installerCompleteMsg     = linkAppCancelMsg + 1
	installerLaunchFailedMsg = linkAppCancelMsg + 2
	installerSetDefault      = win.WM_USER + 1 // DM_SETDEFID
	installerSetImage        = 0x0172          // STM_SETIMAGE
)

const (
	installerStepSource = 200 + iota
	installerStepReview
	installerStepResult
	installerHeading
	installerHelp
	installerSourceLabel
	installerSource
	installerPick
	installerSourceError
	installerDrop
	installerNameLabel
	installerName
	installerVersionLabel
	installerVersion
	installerOriginLabel
	installerOrigin
	installerRedirectLabel
	installerRedirect
	installerDetails
	installerDetailText
	installerAdvice
	installerMenuLabel
	installerMenuIcon
	installerMenuText
	installerFeedback
	installerSecondary
	installerRetryMenu
)

var (
	installerDialogCallback = syscall.NewCallback(windowsLinkAppInstallerProc)
	installerPickerCallback = syscall.NewCallback(windowsLinkAppPickerProc)
	installerSetWindowText  = linkAppUser32.NewProc("SetWindowTextW")
	installerDialogs        sync.Map // OS thread ID -> *windowsLinkAppInstaller
)

type windowsLinkAppInstaller struct {
	ctx    context.Context
	labels map[string]string
	handle func(context.Context, LinkAppInstallAction) LinkAppInstallState
	worker sync.WaitGroup
	done   chan struct{}

	// Only the dialog thread may access presentation and operation state.
	state        LinkAppInstallState
	details      bool
	busy         string
	result       <-chan LinkAppInstallState
	stop         context.CancelFunc
	picking      bool
	picker       win.HWND
	icon         win.HICON
	launchFailed bool

	mu   sync.Mutex // Protects hwnd against asynchronous notifications.
	hwnd win.HWND
}

func RunLinkAppInstaller(ctx context.Context, labels map[string]string, _ string, _ <-chan LinkAppInstallAction, handle func(context.Context, LinkAppInstallAction) LinkAppInstallState) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	d := &windowsLinkAppInstaller{
		ctx: ctx, labels: labels, handle: handle,
		state: LinkAppInstallState{Stage: "source"},
		done:  make(chan struct{}),
	}
	// The caller may dispose of its candidate as soon as we return.
	defer d.worker.Wait()
	defer close(d.done)
	defer func() {
		if d.icon != 0 {
			win.DestroyIcon(d.icon)
		}
	}()
	template := windowsLinkAppInstallerTemplate(labels)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	thread := win.GetCurrentThreadId()
	installerDialogs.Store(thread, d)
	defer installerDialogs.Delete(thread)
	stopCancel := context.AfterFunc(ctx, func() { d.post(linkAppCancelMsg) })
	defer stopCancel()
	defer d.clearWindow()
	result, _, err := linkAppDialogBoxIndirectParamW.Call(
		uintptr(win.GetModuleHandle(nil)), uintptr(unsafe.Pointer(&template[0])), 0, installerDialogCallback, 0,
	)
	runtime.KeepAlive(template)
	if int32(result) == -1 {
		return fmt.Errorf("creating linked app installer: %w", err)
	}
	return ctx.Err()
}

func windowsLinkAppInstallerProc(hwnd win.HWND, msg uint32, wParam, _ uintptr) uintptr {
	value, ok := installerDialogs.Load(win.GetCurrentThreadId())
	if !ok {
		return 0
	}
	d := value.(*windowsLinkAppInstaller)
	switch msg {
	case win.WM_INITDIALOG:
		d.mu.Lock()
		d.hwnd = hwnd
		d.mu.Unlock()
		if d.ctx.Err() != nil {
			d.close(hwnd)
			return 1
		}
		if path := d.labels["trayIcon"]; path != "" {
			filename := installerUTF16(path)
			width, height := windowsTrayIconSize(hwnd)
			d.icon = win.HICON(win.LoadImage(0, &filename[0], win.IMAGE_ICON, width, height, win.LR_LOADFROMFILE))
			if d.icon != 0 {
				win.SendMessage(win.GetDlgItem(hwnd, installerMenuIcon), installerSetImage, win.IMAGE_ICON, uintptr(d.icon))
			}
		}
		d.render(hwnd)
		win.SetFocus(win.GetDlgItem(hwnd, installerSource))
		return 0
	case win.WM_COMMAND:
		id, notification := int32(uint16(wParam)), uint16(wParam>>16)
		if id == installerSource && notification == win.EN_CHANGE && d.canEditSource() {
			d.clearSourceError(hwnd)
		}
		if notification == win.BN_CLICKED && d.command(hwnd, id) {
			return 1
		}
	case win.WM_DROPFILES:
		d.drop(hwnd, win.HDROP(wParam))
		return 1
	case installerCompleteMsg:
		d.complete(hwnd)
		return 1
	case installerLaunchFailedMsg:
		if d.ctx.Err() == nil {
			if d.busy == "" {
				d.start(hwnd, LinkAppInstallAction{Type: "launchFailed"})
			} else {
				d.launchFailed = true
			}
		}
		return 1
	case win.WM_CLOSE, linkAppCancelMsg:
		d.close(hwnd)
		return 1
	case win.WM_NCDESTROY:
		d.clearWindow()
	}
	return 0
}

func (d *windowsLinkAppInstaller) post(msg uint32) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.hwnd != 0 {
		win.PostMessage(d.hwnd, msg, 0, 0)
	}
}

func (d *windowsLinkAppInstaller) clearWindow() {
	d.mu.Lock()
	d.hwnd = 0
	d.mu.Unlock()
	if d.stop != nil {
		d.stop()
		d.stop = nil
	}
}

func (d *windowsLinkAppInstaller) closeAllowed() bool {
	return d.busy != "install" && d.busy != "launch" && d.busy != "retryMenu"
}

func (d *windowsLinkAppInstaller) canEditSource() bool {
	return d.state.Stage == "source" && d.busy == ""
}

func (d *windowsLinkAppInstaller) close(hwnd win.HWND) {
	if d.picking {
		if d.picker != 0 {
			win.PostMessage(d.picker, win.WM_CLOSE, 0, 0)
		}
		return
	}
	if d.closeAllowed() {
		d.clearWindow()
		win.EndDialog(hwnd, linkAppCancel)
	}
}

func (d *windowsLinkAppInstaller) command(hwnd win.HWND, id int32) bool {
	if id == linkAppCancel { // Escape uses IDCANCEL even without a control with that ID.
		if d.busy == "check" && d.ctx.Err() == nil {
			d.stopCheck(hwnd)
		} else {
			d.close(hwnd)
		}
		return true
	}
	if d.ctx.Err() != nil || d.picking {
		return true
	}
	switch id {
	case installerSecondary:
		switch d.busy {
		case "check":
			d.stopCheck(hwnd)
		case "stopping":
			d.close(hwnd)
		case "":
			if d.state.Stage == "review" {
				d.start(hwnd, LinkAppInstallAction{Type: "back"})
			} else {
				d.close(hwnd)
			}
		}
	case linkAppOK:
		if d.busy != "" {
			return true
		}
		switch d.state.Stage {
		case "source":
			input := win.GetDlgItem(hwnd, installerSource)
			length, _, _ := linkAppGetWindowTextLengthW.Call(uintptr(input))
			buf := make([]uint16, length+1)
			n, _, _ := linkAppGetDlgItemTextW.Call(uintptr(hwnd), installerSource, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
			d.clearSourceError(hwnd)
			d.start(hwnd, LinkAppInstallAction{Type: "check", Source: strings.TrimSpace(syscall.UTF16ToString(buf[:n]))})
		case "review":
			d.start(hwnd, LinkAppInstallAction{Type: "install"})
		case "result":
			if !d.state.LaunchRequested {
				d.start(hwnd, LinkAppInstallAction{Type: "launch"})
			}
		}
	case installerRetryMenu:
		if d.busy == "" && d.state.Stage == "result" && d.state.MenuPending {
			d.start(hwnd, LinkAppInstallAction{Type: "retryMenu"})
		}
	case installerPick:
		if d.canEditSource() {
			d.pick(hwnd)
		}
	case installerDetails:
		if d.state.Stage == "review" && d.busy == "" {
			d.details = !d.details
			d.render(hwnd)
		}
	default:
		return false
	}
	return true
}

func (d *windowsLinkAppInstaller) start(hwnd win.HWND, action LinkAppInstallAction) {
	ctx := d.ctx
	if action.Type == "check" {
		ctx, d.stop = context.WithCancel(ctx)
	}
	d.busy = action.Type
	d.run(ctx, action)
	d.render(hwnd)
	if action.Type == "check" {
		installerFocus(hwnd, installerSecondary)
	}
}

// The dialog starts a fresh worker only after the prior callback has returned.
func (d *windowsLinkAppInstaller) run(ctx context.Context, action LinkAppInstallAction) {
	result := make(chan LinkAppInstallState, 1)
	d.result = result
	d.worker.Add(1)
	go func() {
		defer d.worker.Done()
		defer func() {
			close(result)
			d.post(installerCompleteMsg)
		}()
		if ctx.Err() == nil {
			result <- d.handle(ctx, action)
		}
	}()
}

func (d *windowsLinkAppInstaller) stopCheck(hwnd win.HWND) {
	d.stop()
	d.stop = nil
	d.busy = "stopping"
	d.render(hwnd)
	installerFocus(hwnd, installerSource)
}

func (d *windowsLinkAppInstaller) complete(hwnd win.HWND) {
	select {
	case state, ok := <-d.result:
		if ok && d.busy == "stopping" {
			// Stop can race with a successful check. Reset the shared handler
			// before accepting another check without showing the discarded review.
			if state.Stage == "review" && d.ctx.Err() == nil {
				d.run(d.ctx, LinkAppInstallAction{Type: "back"})
				return
			}
		} else if ok {
			if state.Stage != d.state.Stage {
				d.details = false
			}
			d.state = state
			if d.busy == "launch" && state.LaunchExit != nil {
				go func() {
					select {
					case <-d.done:
					case err := <-state.LaunchExit:
						if err != nil {
							d.post(installerLaunchFailedMsg)
						}
					}
				}()
			}
		}
	default:
		return
	}
	if d.stop != nil {
		d.stop()
		d.stop = nil
	}
	operation := d.busy
	d.busy, d.result = "", nil
	if d.ctx.Err() != nil {
		d.close(hwnd)
		return
	}
	if d.launchFailed {
		d.launchFailed = false
		d.start(hwnd, LinkAppInstallAction{Type: "launchFailed"})
		return
	}
	d.render(hwnd)
	if operation == "stopping" {
		return
	}
	switch d.state.Stage {
	case "source":
		installerFocus(hwnd, installerSource)
		if !d.state.InvalidSource {
			win.SendMessage(win.GetDlgItem(hwnd, installerSource), win.EM_SETSEL, ^uintptr(0), 0)
		}
	case "review":
		if d.state.Message != "" {
			installerFocus(hwnd, linkAppOK)
		} else {
			installerFocus(hwnd, installerName)
		}
	case "result":
		switch {
		case operation == "retryMenu" && d.state.MenuPending:
			installerFocus(hwnd, installerRetryMenu)
		case d.state.Message != "" && !d.state.LaunchRequested:
			installerFocus(hwnd, linkAppOK)
		case d.state.LaunchRequested:
			installerFocus(hwnd, installerSecondary)
		default:
			installerFocus(hwnd, installerMenuText)
		}
	}
}

func (d *windowsLinkAppInstaller) clearSourceError(hwnd win.HWND) {
	if d.state.Message != "" || d.state.InvalidSource {
		d.state.Message, d.state.InvalidSource = "", false
		d.render(hwnd)
	}
}

func (d *windowsLinkAppInstaller) pick(hwnd win.HWND) {
	var file [32768]uint16
	filter := syscall.StringToUTF16("ZIP (*.zip)")
	filter = append(filter, syscall.StringToUTF16("*.zip")...)
	filter = append(filter, 0)
	title := installerUTF16(d.labels["pick"])
	args := win.OPENFILENAME{
		HwndOwner: hwnd, LpstrFilter: &filter[0], LpstrFile: &file[0], NMaxFile: uint32(len(file)),
		LpstrTitle: &title[0],
		Flags: win.OFN_EXPLORER | win.OFN_ENABLEHOOK | win.OFN_ENABLESIZING | win.OFN_FILEMUSTEXIST |
			win.OFN_PATHMUSTEXIST | win.OFN_NOCHANGEDIR | win.OFN_DONTADDTORECENT | win.OFN_HIDEREADONLY,
		LpfnHook: win.LPOFNHOOKPROC(installerPickerCallback),
	}
	args.LStructSize = uint32(unsafe.Sizeof(args))
	d.picking = true
	ok := win.GetOpenFileName(&args)
	d.picking, d.picker = false, 0
	if d.ctx.Err() != nil {
		d.close(hwnd)
	} else if ok {
		d.setFile(hwnd, syscall.UTF16ToString(file[:]))
	}
}

func windowsLinkAppPickerProc(hwnd win.HWND, msg uint32, _, _ uintptr) uintptr {
	if msg == win.WM_INITDIALOG {
		if value, ok := installerDialogs.Load(win.GetCurrentThreadId()); ok {
			d := value.(*windowsLinkAppInstaller)
			d.picker = win.GetParent(hwnd) // Explorer-style hooks run in a child dialog.
			if d.ctx.Err() != nil {
				win.PostMessage(d.picker, win.WM_CLOSE, 0, 0)
			}
		}
	}
	return 0
}

func (d *windowsLinkAppInstaller) drop(hwnd win.HWND, drop win.HDROP) {
	defer win.DragFinish(drop)
	if !d.canEditSource() || d.picking || d.ctx.Err() != nil {
		return
	}
	path := ""
	if win.DragQueryFile(drop, 0xffffffff, nil, 0) == 1 {
		length := win.DragQueryFile(drop, 0, nil, 0)
		buf := make([]uint16, length+1)
		n := win.DragQueryFile(drop, 0, &buf[0], uint(len(buf)))
		path = syscall.UTF16ToString(buf[:n])
	}
	d.setFile(hwnd, path)
}

func (d *windowsLinkAppInstaller) setFile(hwnd win.HWND, path string) {
	if !strings.EqualFold(filepath.Ext(path), ".zip") {
		d.state.Message, d.state.InvalidSource = d.labels["invalidDrop"], true
		d.render(hwnd)
	} else {
		installerText(win.GetDlgItem(hwnd, installerSource), path)
		d.clearSourceError(hwnd)
	}
	installerFocus(hwnd, installerSource)
	win.SendMessage(win.GetDlgItem(hwnd, installerSource), win.EM_SETSEL, ^uintptr(0), 0)
}

func installerFocus(hwnd win.HWND, id int32) {
	win.SendMessage(hwnd, win.WM_NEXTDLGCTL, uintptr(win.GetDlgItem(hwnd, id)), 1)
}

func installerUTF16(text string) []uint16 {
	return syscall.StringToUTF16(strings.ReplaceAll(text, "\x00", "\uFFFD"))
}

func installerText(hwnd win.HWND, text string) {
	buf := installerUTF16(text)
	installerSetWindowText.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&buf[0])))
}

func installerLines(lines ...string) string {
	text := strings.Join(lines, "\n")
	return strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n")
}

func (d *windowsLinkAppInstaller) render(hwnd win.HWND) {
	show := func(id int32, visible bool) {
		mode := int32(win.SW_HIDE)
		if visible {
			mode = win.SW_SHOWNA
		}
		win.ShowWindow(win.GetDlgItem(hwnd, id), mode)
	}
	set := func(id int32, text string) { installerText(win.GetDlgItem(hwnd, id), text) }
	enable := func(id int32, enabled bool) { win.EnableWindow(win.GetDlgItem(hwnd, id), enabled) }
	labels := d.labels
	source, review, result := d.state.Stage == "source", d.state.Stage == "review", d.state.Stage == "result"
	idle := d.busy == ""
	step := 0
	if review {
		step = 1
	} else if result {
		step = 2
	}
	for index, key := range []string{"stepSource", "stepReview", "stepResult"} {
		marker := fmt.Sprintf("%d.", index+1)
		if index < step {
			marker = "✓"
		} else if index == step {
			marker = "▶  " + marker
		}
		set(installerStepSource+int32(index), marker+"  "+labels[key])
	}

	for _, id := range []int32{installerSourceLabel, installerSource, installerPick, installerDrop} {
		show(id, source)
	}
	win.SendMessage(win.GetDlgItem(hwnd, installerSource), win.EM_SETREADONLY, uintptr(win.BoolToBOOL(!d.canEditSource())), 0)
	enable(installerPick, d.canEditSource())
	win.DragAcceptFiles(hwnd, d.canEditSource())

	app := d.state.Review
	if app == nil {
		app = &LinkAppInstallReview{}
	}
	for _, id := range []int32{installerNameLabel, installerName, installerVersionLabel, installerVersion,
		installerOriginLabel, installerOrigin, installerDetails, installerAdvice} {
		show(id, review)
	}
	show(installerRedirectLabel, review && app.Redirect != "")
	show(installerRedirect, review && app.Redirect != "")
	show(installerDetailText, review && d.details)
	enable(installerDetails, idle)
	show(installerMenuLabel, result)
	show(installerMenuIcon, result && !d.state.MenuPending && d.icon != 0)
	show(installerMenuText, result)
	show(installerRetryMenu, result && d.state.MenuPending)
	enable(installerRetryMenu, idle)

	var title, help, secondary, primary string
	feedback, sourceError := d.state.Message, ""
	primaryEnabled, secondaryEnabled := idle, idle
	switch d.state.Stage {
	case "source":
		title, help = labels["sourceTitle"], labels["sourceHelp"]
		secondary, primary = labels["cancel"], labels["continue"]
		sourceError, feedback = feedback, ""
		if d.busy == "check" {
			secondary, feedback, secondaryEnabled = labels["stop"], labels["checking"], true
		} else if d.busy == "stopping" {
			secondaryEnabled = true
		}
	case "review":
		title, help = labels["stepReview"], labels["reviewHelp"]
		secondary, primary = labels["back"], labels["install"]
		set(installerName, app.Name)
		set(installerVersion, app.Version)
		set(installerOrigin, app.Source)
		set(installerRedirect, app.Redirect)
		detailsLabel := labels["details"]
		if d.details {
			detailsLabel = labels["hideDetails"]
			fullSource := labels["fullSource"]
			if app.Local {
				fullSource = labels["fullLocal"]
			}
			lines := []string{fullSource + "  " + app.FullSource}
			if app.FullRedirect != "" {
				lines = append(lines, labels["fullRedirect"]+"  "+app.FullRedirect)
			}
			lines = append(lines, labels["appID"]+"  "+app.AppID)
			if app.QueryOmitted {
				lines = append(lines, labels["omitted"])
			}
			set(installerDetailText, installerLines(lines...))
		}
		set(installerDetails, strings.ReplaceAll(detailsLabel, "&", "&&"))
		if d.busy == "install" {
			feedback = labels["installing"]
		} else if feedback != "" {
			primary = labels["retryInstall"]
		}
	case "result":
		title, help = labels["installed"], app.Name+" · "+app.Version
		secondary, primary = labels["done"], labels["launch"]
		menuTitle := labels["menuPath"]
		menuLabel := d.state.MenuLabel
		if menuLabel == "" {
			menuLabel = app.Name
		}
		menuText := installerLines(labels["menuOrigin"]+"  ›  "+menuLabel, "", labels["trayHint"])
		if d.state.MenuPending {
			menuTitle, menuText = "", labels["refreshHint"]
		}
		switch {
		case d.busy == "retryMenu":
			feedback = labels["refreshingMenu"]
		case d.busy == "launch":
			feedback = labels["launching"]
		case d.state.LaunchRequested:
			feedback, primaryEnabled = labels["launchRequested"], false
		case feedback != "":
			primary = labels["retryLaunch"]
		}
		set(installerMenuLabel, strings.ReplaceAll(menuTitle, "&", "&&"))
		set(installerMenuText, installerLines(menuText))
	}
	set(installerHeading, title)
	set(installerHelp, help)
	set(installerSourceError, installerLines(sourceError))
	show(installerSourceError, sourceError != "")
	set(installerFeedback, installerLines(feedback))
	show(installerFeedback, feedback != "")
	set(installerSecondary, strings.ReplaceAll(secondary, "&", "&&"))
	set(linkAppOK, strings.ReplaceAll(primary, "&", "&&"))
	show(linkAppOK, true)
	show(installerSecondary, true)
	enable(linkAppOK, primaryEnabled)
	enable(installerSecondary, secondaryEnabled)
	defaultID := uintptr(linkAppCancel)
	if primaryEnabled {
		defaultID = linkAppOK
	} else if secondaryEnabled {
		defaultID = installerSecondary
	}
	win.SendMessage(hwnd, installerSetDefault, defaultID, 0)
	closeFlags := uint32(win.MF_BYCOMMAND | win.MF_ENABLED)
	if !d.closeAllowed() {
		closeFlags |= win.MF_GRAYED
	}
	win.EnableMenuItem(win.GetSystemMenu(hwnd, false), win.SC_CLOSE, closeFlags)
	win.DrawMenuBar(hwnd)
}

func windowsLinkAppInstallerTemplate(labels map[string]string) []uint16 {
	const (
		buttonClass = 0x80
		editClass   = 0x81
		staticClass = 0x82
		width       = 352
		margin      = 12
		bodyWidth   = width - 2*margin
	)
	style := uint32(win.WS_POPUP | win.WS_CAPTION | win.WS_SYSMENU | win.DS_MODALFRAME | win.DS_SETFONT | win.DS_CENTER | win.DS_SETFOREGROUND)
	template := []uint16{uint16(style), uint16(style >> 16), 0, 0, 0, 0, 0, width, 248, 0, 0}
	template = append(template, installerUTF16(labels["title"])...)
	template = append(template, 9)
	template = append(template, installerUTF16("Segoe UI")...)
	add := func(class, id uint16, style, exStyle uint32, x, y, w, h int, text string) {
		if len(template)%2 != 0 { // DLGITEMTEMPLATE is DWORD aligned.
			template = append(template, 0)
		}
		template[4]++
		style |= win.WS_CHILD
		template = append(template, uint16(style), uint16(style>>16), uint16(exStyle), uint16(exStyle>>16),
			uint16(x), uint16(y), uint16(w), uint16(h), id, 0xffff, class)
		template = append(template, installerUTF16(text)...)
		template = append(template, 0)
	}
	static := func(id uint16, style uint32, x, y, w, h int, label string) {
		add(staticClass, id, style|linkAppNoPrefix, 0, x, y, w, h, label)
	}
	readOnly := func(id uint16, x, y, w, h int, label string) {
		add(editClass, id, win.WS_TABSTOP|win.WS_VSCROLL|win.ES_MULTILINE|win.ES_AUTOVSCROLL|win.ES_READONLY,
			0, x, y, w, h, installerLines(label))
	}
	for i := 0; i < 3; i++ {
		static(installerStepSource+uint16(i), win.WS_VISIBLE, margin+i*110, 9, 106, 13, "")
	}
	static(0xffff, win.WS_VISIBLE|win.SS_ETCHEDHORZ, margin, 23, bodyWidth, 1, "")
	static(installerHeading, win.WS_VISIBLE, margin, 30, bodyWidth, 13, "")
	static(installerHelp, win.WS_VISIBLE, margin, 44, bodyWidth, 17, "")
	static(installerSourceLabel, 0, margin, 69, 43, 14, labels["sourceLabel"])
	add(editClass, installerSource, win.WS_TABSTOP|win.ES_AUTOHSCROLL, win.WS_EX_CLIENTEDGE, 57, 66, 181, 17, "")
	add(buttonClass, installerPick, win.WS_TABSTOP, 0, 244, 65, 96, 19, strings.ReplaceAll(labels["pick"], "&", "&&"))
	readOnly(installerSourceError, margin, 88, bodyWidth, 29, "")
	static(installerDrop, win.WS_BORDER|win.SS_CENTER|win.SS_CENTERIMAGE, margin, 122, bodyWidth, 61, labels["drop"])

	rows := []struct {
		label, value uint16
		key          string
	}{
		{installerNameLabel, installerName, "name"}, {installerVersionLabel, installerVersion, "version"},
		{installerOriginLabel, installerOrigin, "sourceLabel"}, {installerRedirectLabel, installerRedirect, "redirect"},
	}
	for index, row := range rows {
		y := 61 + 13*index
		static(row.label, 0, margin, y, 78, 12, labels[row.key])
		add(editClass, row.value, win.WS_TABSTOP|win.ES_AUTOHSCROLL|win.ES_READONLY, 0, 92, y, 248, 12, "")
	}
	add(buttonClass, installerDetails, win.WS_TABSTOP, 0, margin, 114, 165, 18, "")
	readOnly(installerDetailText, margin, 135, bodyWidth, 35, "")
	readOnly(installerAdvice, margin, 172, bodyWidth, 24, labels["advice"])

	add(buttonClass, installerMenuLabel, win.BS_GROUPBOX, 0, margin, 62, bodyWidth, 87, "")
	static(installerMenuIcon, win.SS_ICON, margin+8, 77, 14, 14, "")
	readOnly(installerMenuText, margin+29, 77, bodyWidth-37, 62, "")
	readOnly(installerFeedback, margin, 197, bodyWidth, 23, "")
	static(0xffff, win.WS_VISIBLE|win.SS_ETCHEDHORZ, margin, 221, bodyWidth, 1, "")
	add(buttonClass, installerRetryMenu, win.WS_TABSTOP, 0, 18, 228, 102, 16, labels["retryMenu"])
	add(buttonClass, installerSecondary, win.WS_TABSTOP, 0, 128, 228, 102, 16, "")
	add(buttonClass, linkAppOK, win.WS_TABSTOP|win.BS_DEFPUSHBUTTON, 0, 238, 228, 102, 16, "")
	return template
}
