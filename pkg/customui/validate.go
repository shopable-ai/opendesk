package customui

import (
	"fmt"
	"math"
	"net/url"
	"opendesk/pkg/customui/toolbar"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
)

var publicIDPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)

var allowedElements = map[string]bool{
	"html": true, "head": true, "body": true, "meta": true, "title": true, "style": true,
	"div": true, "section": true, "main": true, "header": true, "footer": true,
	"aside": true, "details": true, "summary": true, "pre": true,
	"button": true, "span": true, "p": true, "label": true, "strong": true, "em": true,
	"img": true, "input": true, "textarea": true, "select": true, "option": true,
}

var cssURLPattern = regexp.MustCompile(`(?i)url\s*\(`)
var cssImageSetPattern = regexp.MustCompile(`(?i)(?:-webkit-)?image-set\s*\(`)
var cssImportPattern = regexp.MustCompile(`(?i)@\s*import\b`)
var cssCommentPattern = regexp.MustCompile(`(?s)/\*.*?\*/`)
var safeDataImagePattern = regexp.MustCompile(`(?i)^data:image/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\r\n]+$`)

var interactiveElements = map[string]bool{
	"button": true, "input": true, "textarea": true, "select": true,
}

var publicControlTypes = map[string]bool{
	"button": true, "text": true, "img": true, "switch": true,
	"input": true, "select": true, "container": true,
}

var allowedInputTypes = map[string]bool{
	"text": true, "checkbox": true, "number": true, "email": true,
	"search": true, "password": true, "range": true,
}

// Normalize validates a public declaration, loads local HTML/CSS files, and
// produces the stable control order consumed by every platform driver.
func Normalize(spec WindowSpec, baseDir string) (WindowSpec, error) {
	if spec.AllowChromeChange && (!spec.AppOwned || spec.Trusted == nil || (spec.Kind != "" && spec.Kind != "normal") || (spec.Chrome != "" && spec.Chrome != "system")) {
		return WindowSpec{}, invalidSpec("dynamic chrome requires an app-owned normal trusted window with initial system chrome")
	}
	if spec.ResizableWidth && (spec.Trusted == nil || spec.Kind != "floating" || strings.TrimSpace(spec.Chrome) != "none") {
		return WindowSpec{}, invalidSpec("resizableWidth requires a trusted floating window with chrome none")
	}
	if math.IsNaN(spec.CornerRadius) || spec.CornerRadius < 0 || spec.CornerRadius > 32 {
		return WindowSpec{}, invalidSpec("cornerRadius must be between 0 and 32 points")
	}
	if spec.CornerRadius > 0 && (spec.Trusted == nil || spec.Kind != "floating" || strings.TrimSpace(spec.Chrome) != "none") {
		return WindowSpec{}, invalidSpec("cornerRadius requires a trusted floating window with chrome none")
	}
	if spec.Trusted != nil {
		fixed := spec.Trusted
		if spec.Content.File != "" || spec.Content.HTML != "" || spec.Content.CSS != "" || spec.Content.CSSFile != "" || spec.Content.BasePath != "" || spec.Content.Assets != nil || spec.Controls != nil || spec.Toolbar != nil || spec.Notification != nil || spec.Measurement != nil || spec.ReferenceSelection != nil {
			return WindowSpec{}, invalidSpec("trusted content cannot be combined with other content or controls")
		}
		if len(fixed.HTML) > MaxTrustedHTMLBytes || !utf8.ValidString(fixed.HTML) {
			return WindowSpec{}, invalidSpec("invalid trusted HTML")
		}
		resizableWidth, cornerRadius := spec.ResizableWidth, spec.CornerRadius
		allowChrome := spec.AllowChromeChange
		spec.AllowChromeChange = false
		spec.Trusted = nil
		spec.ResizableWidth = false
		spec.CornerRadius = 0
		spec.Content = ContentSpec{HTML: "<div></div>"}
		normalized, err := Normalize(spec, baseDir)
		if err != nil {
			return WindowSpec{}, err
		}
		normalized.Content = ContentSpec{}
		normalized.Controls = nil
		normalized.Trusted = fixed
		normalized.AllowChromeChange = allowChrome
		normalized.ResizableWidth = resizableWidth
		normalized.CornerRadius = cornerRadius
		return normalized, nil
	}

	spec.ID = strings.TrimSpace(spec.ID)
	if !publicIDPattern.MatchString(spec.ID) {
		return WindowSpec{}, invalidSpec("window id must match ^[A-Za-z][A-Za-z0-9_-]{0,63}$")
	}
	spec.InteractionGroup = strings.TrimSpace(spec.InteractionGroup)
	if spec.InteractionGroup != "" && !publicIDPattern.MatchString(spec.InteractionGroup) {
		return WindowSpec{}, invalidSpec("interactionGroup must match ^[A-Za-z][A-Za-z0-9_-]{0,63}$")
	}
	if spec.Controls != nil {
		return WindowSpec{}, invalidSpec("controls is derived and cannot be declared")
	}
	if spec.AppCloseBehavior != "" && spec.AppCloseBehavior != "hide" && spec.AppCloseBehavior != "quit" {
		return WindowSpec{}, invalidSpec("app close behavior must be hide, quit, or omitted")
	}
	spec.Chrome = strings.TrimSpace(spec.Chrome)
	if spec.Chrome == "" {
		spec.Chrome = "system"
	}
	if spec.Chrome != "system" && spec.Chrome != "none" {
		return WindowSpec{}, &Error{Code: CodeUnsupportedCapability, Operation: "createWindow", Capability: "chrome", Message: "custom UI supports system or none window chrome"}
	}
	if spec.Chrome == "none" && (spec.Notification != nil || spec.Toolbar != nil) {
		return WindowSpec{}, invalidSpec("chrome none is available only to floating HTML windows")
	}
	if spec.Placement != nil {
		placement, err := NormalizeInitialWindowPlacement(*spec.Placement)
		if err != nil {
			return WindowSpec{}, withUIErrorContext(err, "createWindow", spec.ID, "")
		}
		spec.Placement = &placement
	}
	if spec.Notification != nil {
		return normalizeNotificationWindow(spec, baseDir)
	}
	if spec.Toolbar != nil {
		if spec.KeyEvents {
			return WindowSpec{}, invalidSpec("keyEvents is available only to normal HTML windows")
		}
		return normalizeToolbarWindow(spec)
	}
	if spec.Kind == "" {
		spec.Kind = "normal"
	}
	if spec.Kind != "normal" && spec.Kind != "floating" && spec.Kind != "measurement" && spec.Kind != "reference-selection" {
		return WindowSpec{}, invalidSpec("window kind must be normal, floating, or a host-owned measurement surface")
	}
	if spec.Chrome == "none" && spec.Kind != "floating" {
		return WindowSpec{}, invalidSpec("chrome none requires kind floating")
	}
	if spec.Theme == "" {
		spec.Theme = "system"
	}
	if spec.Theme != "system" && spec.Theme != "dark" {
		return WindowSpec{}, &Error{Code: CodeUnsupportedCapability, Operation: "createWindow", Capability: "theme", Message: "custom UI v1 supports system or dark themes"}
	}
	if !validBounds(spec.Bounds) {
		return WindowSpec{}, invalidSpec("window bounds must contain finite coordinates and positive finite width and height")
	}
	if spec.Content.Assets != nil {
		return WindowSpec{}, invalidSpec("content.assets is not supported in custom UI v1; use relative img src paths under basePath")
	}

	fileSet := strings.TrimSpace(spec.Content.File) != ""
	htmlValue := strings.TrimSpace(spec.Content.HTML)
	if fileSet && htmlValue != "" {
		return WindowSpec{}, invalidSpec("content requires exactly one of file or html")
	}
	// Keep the explicit file field for callers that need an absolute contained
	// path, while making the common JavaScript form concise:
	// content: { html: "./views/panel.html" }.
	// Only relative .html/.htm values opt into file loading so inline markup
	// remains unambiguous.
	htmlFileSet := !fileSet && isRelativeHTMLFileReference(htmlValue)
	if !fileSet && htmlValue == "" {
		return WindowSpec{}, invalidSpec("content requires exactly one of file or html")
	}
	if baseDir == "" {
		baseDir = "."
	}
	rootDir, err := canonicalDirectory(baseDir)
	if err != nil {
		return WindowSpec{}, invalidSpec("script base directory is invalid: " + err.Error())
	}
	if fileSet || htmlFileSet {
		file := spec.Content.File
		if htmlFileSet {
			file = htmlValue
		}
		path, err := resolveContainedPath(rootDir, file, false)
		if err != nil {
			field := "content.file"
			if htmlFileSet {
				field = "content.html"
			}
			return WindowSpec{}, invalidSpec(field + " must stay within the script directory: " + err.Error())
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Message: "read HTML content", Cause: err}
		}
		spec.Content.HTML = string(data)
		spec.Content.File = path
		if spec.Content.BasePath == "" {
			spec.Content.BasePath = filepath.Dir(path)
		}
	} else if spec.Content.BasePath == "" {
		spec.Content.BasePath = rootDir
	}
	if strings.TrimSpace(spec.Content.CSSFile) != "" {
		path, err := resolveContainedPath(rootDir, spec.Content.CSSFile, false)
		if err != nil {
			return WindowSpec{}, invalidSpec("content.cssFile must stay within the script directory: " + err.Error())
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Message: "read CSS content", Cause: err}
		}
		spec.Content.CSS += "\n" + string(data)
		spec.Content.CSSFile = path
	}
	basePath, err := resolveContainedPath(rootDir, spec.Content.BasePath, true)
	if err != nil {
		return WindowSpec{}, invalidSpec("content.basePath must stay within the script directory: " + err.Error())
	}
	spec.Content.BasePath = basePath
	// Validate the source document before removing its style elements. This keeps
	// the public HTML policy (including forbidden attributes on <style>) and the
	// derived control order identical to an unsplit declaration.
	controls, err := inspectHTML(spec.Content.HTML, basePath)
	if err != nil {
		return WindowSpec{}, err
	}
	strippedHTML, inlineCSS, foundStyles, err := extractInlineStyles(spec.Content.HTML)
	if err != nil {
		return WindowSpec{}, err
	}
	if foundStyles {
		spec.Content.HTML = strippedHTML
		if inlineCSS != "" {
			spec.Content.CSS = inlineCSS + "\n" + spec.Content.CSS
		}
	}
	if err := validateCSS(spec.Content.CSS); err != nil {
		return WindowSpec{}, err
	}
	spec.Controls = controls
	if spec.Measurement != nil {
		targetID := strings.TrimSpace(spec.Measurement.TargetID)
		if !publicIDPattern.MatchString(targetID) {
			return WindowSpec{}, invalidSpec("measurement target id is invalid")
		}
		found := false
		for _, control := range controls {
			if control.ID == targetID && control.Type == "img" {
				found = true
				break
			}
		}
		if !found {
			return WindowSpec{}, invalidSpec("measurement target must identify a declared img control")
		}
		spec.Measurement = &MeasurementSurfaceSpec{TargetID: targetID}
		if spec.Kind != "measurement" {
			return WindowSpec{}, invalidSpec("measurement extension requires the host-owned measurement window kind")
		}
	} else if spec.Kind == "measurement" {
		// The public JavaScript declaration has no Measurement field. Keeping this
		// check here makes the reserved surface impossible to request through a
		// normal Custom UI call even if a future decoder accidentally accepts its
		// kind string.
		return WindowSpec{}, invalidSpec("host-owned measurement window requires a measurement extension")
	}
	if spec.ReferenceSelection != nil {
		if spec.Kind != "reference-selection" {
			return WindowSpec{}, invalidSpec("reference selection extension requires the host-owned reference-selection window kind")
		}
		role := strings.TrimSpace(spec.ReferenceSelection.Role)
		if role == "" {
			role = ReferenceSelectionRoleCandidate
		}
		switch role {
		case ReferenceSelectionRoleCandidate, ReferenceSelectionRoleDimmer, ReferenceSelectionRoleInstruction:
		default:
			return WindowSpec{}, invalidSpec("reference selection role must be candidate, dimmer, or instruction")
		}
		label := strings.TrimSpace(spec.ReferenceSelection.Label)
		if role == ReferenceSelectionRoleInstruction && label == "" {
			return WindowSpec{}, invalidSpec("reference selection instruction requires a label")
		}
		if role != ReferenceSelectionRoleInstruction && label != "" {
			return WindowSpec{}, invalidSpec("only a reference selection instruction may declare a label")
		}
		spec.ReferenceSelection = &ReferenceSelectionSurfaceSpec{Role: role, Label: label}
	} else if spec.Kind == "reference-selection" {
		return WindowSpec{}, invalidSpec("host-owned reference selection window requires a reference selection extension")
	}
	return spec, nil
}

// extractInlineStyles moves every <style> text block out of a source document.
// The returned markup contains no style elements; the caller passes the CSS to
// the host's constrained style channel after the original document has been
// validated. Rendering is avoided when no style elements were found so callers
// without inline CSS keep their source HTML byte-for-byte intact.
func extractInlineStyles(source string) (string, string, bool, error) {
	doc, err := html.Parse(strings.NewReader(source))
	if err != nil {
		return "", "", false, invalidSpec("HTML could not be parsed: " + err.Error())
	}
	styles := make([]string, 0)
	found := false
	var visit func(*html.Node)
	visit = func(parent *html.Node) {
		for child := parent.FirstChild; child != nil; {
			next := child.NextSibling
			if child.Type == html.ElementNode && strings.EqualFold(child.Data, "style") {
				found = true
				var css strings.Builder
				for node := child.FirstChild; node != nil; node = node.NextSibling {
					if node.Type == html.TextNode {
						css.WriteString(node.Data)
					}
				}
				styles = append(styles, css.String())
				parent.RemoveChild(child)
			} else {
				visit(child)
			}
			child = next
		}
	}
	visit(doc)
	if !found {
		return source, "", false, nil
	}
	var rendered strings.Builder
	if err := html.Render(&rendered, doc); err != nil {
		return "", "", false, invalidSpec("render HTML after extracting inline styles: " + err.Error())
	}
	return rendered.String(), strings.Join(styles, "\n"), true, nil
}

func isRelativeHTMLFileReference(value string) bool {
	path := strings.TrimSpace(value)
	if path == "" || filepath.IsAbs(path) || strings.ContainsAny(path, "<>\r\n") {
		return false
	}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".html", ".htm":
		return true
	default:
		return false
	}
}

func normalizeToolbarWindow(spec WindowSpec) (WindowSpec, error) {
	if spec.Kind != "" && spec.Kind != "floating" {
		return WindowSpec{}, invalidSpec("native toolbar window kind must be floating")
	}
	spec.Kind = "floating"
	if spec.Theme != "" && spec.Theme != "dark" {
		return WindowSpec{}, &Error{Code: CodeUnsupportedCapability, Operation: "createWindow", Capability: "theme", Message: "FloatingWindow v1 supports only the dark theme"}
	}
	spec.Theme = "dark"
	if !finiteNumber(spec.Bounds.X) || !finiteNumber(spec.Bounds.Y) {
		return WindowSpec{}, invalidSpec("native toolbar position must contain finite x and y")
	}
	if spec.Content.File != "" || spec.Content.HTML != "" || spec.Content.CSSFile != "" ||
		spec.Content.CSS != "" || spec.Content.BasePath != "" || spec.Content.Assets != nil {
		return WindowSpec{}, invalidSpec("native toolbar declarations cannot contain HTML, CSS, assets, URLs, or paths")
	}
	declaration := *spec.Toolbar
	if declaration.TooltipPosition != "" {
		if !toolbar.IsValidTooltipPosition(declaration.TooltipPosition) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "tooltipPosition", Message: "native toolbar tooltipPosition must be auto, right, left, top, or bottom"}
		}
		if runtime.GOOS == "windows" {
			return WindowSpec{}, &Error{Code: CodeUnsupportedCapability, Operation: "createWindow", Capability: "tooltipPosition", Message: "explicit tooltipPosition is not supported on Windows"}
		}
	}
	// Schema v1 was button-only. Accept it at the core boundary so persisted
	// internal declarations can be normalized safely, then send only the current
	// typed Items shape to the native host. Public JavaScript has always used
	// addButton(), so callers do not need to migrate to a wire-object DSL.
	if declaration.SchemaVersion == toolbar.LegacySchemaVersion {
		if len(declaration.Items) != 0 {
			return WindowSpec{}, invalidSpec("native toolbar schemaVersion 1 cannot contain items")
		}
		items := make([]toolbar.ToolbarItemSpec, 0, len(declaration.Buttons))
		for _, button := range declaration.Buttons {
			if button.Badge != "" {
				return WindowSpec{}, invalidSpec("native toolbar schemaVersion 1 cannot contain badges")
			}
			items = append(items, toolbar.ButtonItem(button))
		}
		declaration.Items = items
		declaration.Buttons = nil
		declaration.SchemaVersion = toolbar.SchemaVersion
	} else if declaration.SchemaVersion == toolbar.StructuredSchemaVersion {
		if len(declaration.Buttons) != 0 {
			return WindowSpec{}, invalidSpec("native toolbar schemaVersion 2 requires items instead of buttons")
		}
		for _, item := range declaration.Items {
			if item.Type == toolbar.ItemLabel || item.Label != nil || item.Control != nil || toolbar.IsControlItemType(item.Type) || (item.Button != nil && item.Button.Badge != "") {
				return WindowSpec{}, invalidSpec("native toolbar schemaVersion 2 cannot contain labels, controls, or badges")
			}
		}
		declaration.SchemaVersion = toolbar.SchemaVersion
	} else if declaration.SchemaVersion == toolbar.LabelSchemaVersion {
		if len(declaration.Buttons) != 0 {
			return WindowSpec{}, invalidSpec("native toolbar schemaVersion 3 requires items instead of buttons")
		}
		for _, item := range declaration.Items {
			if item.Control != nil || toolbar.IsControlItemType(item.Type) || (item.Button != nil && item.Button.Badge != "") {
				return WindowSpec{}, invalidSpec("native toolbar schemaVersion 3 cannot contain controls or badges")
			}
		}
		declaration.SchemaVersion = toolbar.SchemaVersion
	} else if declaration.SchemaVersion != toolbar.SchemaVersion {
		return WindowSpec{}, invalidSpec("native toolbar schemaVersion is unsupported")
	} else if len(declaration.Buttons) != 0 {
		return WindowSpec{}, invalidSpec("native toolbar schemaVersion 4 requires items instead of buttons")
	}
	if declaration.Orientation == "" {
		declaration.Orientation = toolbar.OrientationHorizontal
	}
	if !toolbar.IsValidOrientation(declaration.Orientation) {
		return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "orientation", Message: "native toolbar orientation must be horizontal or vertical"}
	}
	if declaration.Orientation == toolbar.OrientationVertical {
		if (declaration.MaxColumns != 0 && declaration.MaxColumns != 1) || declaration.MaxRows != 0 || declaration.MaxWidth != 0 {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "toolbar", Message: "vertical native toolbar must have one column"}
		}
		declaration.MaxColumns = 1
	} else {
		if declaration.MaxColumns == 0 {
			declaration.MaxColumns = toolbar.MaxColumns
		}
		if declaration.MaxColumns < 1 || declaration.MaxColumns > toolbar.MaxColumns {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "toolbar", Message: fmt.Sprintf("native horizontal toolbar columns must be between 1 and %d", toolbar.MaxColumns)}
		}
		if declaration.MaxRows < 0 || declaration.MaxRows > toolbar.MaxButtons {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "toolbar", Message: fmt.Sprintf("native horizontal toolbar maxRows must be between 1 and %d", toolbar.MaxButtons)}
		}
		if declaration.MaxWidth != 0 && (declaration.MaxWidth < toolbar.MinOuterWidth || declaration.MaxWidth > toolbar.MaxOuterWidth) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "toolbar", Message: fmt.Sprintf("native horizontal toolbar maxWidth must be between %d and %d", toolbar.MinOuterWidth, toolbar.MaxOuterWidth)}
		}
	}
	maxItems := toolbar.MaxItemsForOrientation(declaration.Orientation)
	if len(declaration.Items) == 0 || len(declaration.Items) > maxItems {
		return WindowSpec{}, invalidSpec(fmt.Sprintf("native %s toolbar requires between 1 and %d items", declaration.Orientation, maxItems))
	}
	buttonCount := declaration.ButtonCount()
	maxButtons := toolbar.MaxButtonsForOrientation(declaration.Orientation)
	if buttonCount > maxButtons {
		return WindowSpec{}, invalidSpec(fmt.Sprintf("native %s toolbar supports at most %d buttons", declaration.Orientation, maxButtons))
	}
	contentCount := declaration.ContentCount()
	maxContent := toolbar.MaxContentItemsForOrientation(declaration.Orientation)
	if contentCount < 1 || contentCount > maxContent {
		return WindowSpec{}, invalidSpec(fmt.Sprintf("native %s toolbar requires between 1 and %d content items", declaration.Orientation, maxContent))
	}
	if declaration.Revision == 0 {
		return WindowSpec{}, invalidSpec("native toolbar revision must be positive")
	}
	seen := make(map[string]struct{}, len(declaration.Items))
	controls := make([]Control, 0, contentCount)
	items := make([]toolbar.ToolbarItemSpec, len(declaration.Items))
	totalImageBytes := 0
	for index, item := range declaration.Items {
		if !toolbar.IsValidItemType(item.Type) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "item", Message: "toolbar item type is invalid"}
		}
		if !publicIDPattern.MatchString(item.ID) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "item", Message: "toolbar item id is invalid"}
		}
		if _, exists := seen[item.ID]; exists {
			return WindowSpec{}, &Error{Code: CodeDuplicateID, Operation: "createWindow", TargetID: item.ID, Capability: "item", Message: "duplicate toolbar item id"}
		}
		seen[item.ID] = struct{}{}
		if index == 0 && toolbar.IsStructuralItemType(item.Type) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "structure", Message: "toolbar cannot start with a separator or spacer"}
		}
		if index > 0 && toolbar.IsStructuralItemType(item.Type) && toolbar.IsStructuralItemType(declaration.Items[index-1].Type) {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "structure", Message: "toolbar cannot contain consecutive structural items"}
		}
		if toolbar.IsStructuralItemType(item.Type) {
			if item.Button != nil || item.Label != nil || item.Control != nil {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "structure", Message: "separator and spacer cannot carry content payloads"}
			}
			items[index] = item
			continue
		}
		if item.Type == toolbar.ItemLabel {
			if item.Button != nil || item.Label == nil || item.Control != nil || item.Label.ID != item.ID {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "label", Message: "toolbar label item must contain a matching label payload"}
			}
			label := *item.Label
			if strings.TrimSpace(label.Text) == "" || utf8.RuneCountInString(label.Text) > toolbar.MaxLabelRunes {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "label", Message: fmt.Sprintf("toolbar label text must contain 1 to %d Unicode characters", toolbar.MaxLabelRunes)}
			}
			if !finiteNumber(label.Width) || label.Width < toolbar.MinLabelWidth || label.Width > toolbar.MaxLabelWidth {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "label", Message: fmt.Sprintf("toolbar label width must be between %d and %d", toolbar.MinLabelWidth, toolbar.MaxLabelWidth)}
			}
			if !toolbar.IsValidLabelAlignment(label.Alignment) {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "label", Message: "toolbar label alignment is invalid"}
			}
			// Older internal schema-v3 Label declarations predate the explicit
			// vertical field. Normalize them to the public center default so the
			// current native wire always carries an explicit, verifiable value.
			if label.VerticalAlignment == "" {
				label.VerticalAlignment = toolbar.LabelVerticalAlignmentCenter
			}
			if !toolbar.IsValidLabelVerticalAlignment(label.VerticalAlignment) {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "label", Message: "toolbar label verticalAlignment is invalid"}
			}
			if !toolbar.IsValidLabelTone(label.Tone) {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "label", Message: "toolbar label tone is invalid"}
			}
			if label.Revision == 0 || label.Revision > declaration.Revision {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: label.ID, Capability: "revision", Message: "toolbar label revision is invalid"}
			}
			item.Label = &label
			items[index] = item
			controls = append(controls, Control{ID: label.ID, Type: "text", Order: len(controls)})
			continue
		}
		if toolbar.IsControlItemType(item.Type) {
			if item.Button != nil || item.Label != nil || item.Control == nil || item.Control.ID != item.ID || item.Control.Kind != item.Type {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "control", Message: "toolbar control item must contain one matching control payload"}
			}
			control := *item.Control
			if control.Revision > declaration.Revision {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "revision", Message: "toolbar control revision is invalid"}
			}
			if err := toolbar.ValidateControlSpec(control); err != nil {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: item.Type, Message: err.Error()}
			}
			item.Control = &control
			items[index] = item
			controls = append(controls, Control{ID: control.ID, Type: control.Kind, Order: len(controls)})
			continue
		}
		if item.Label != nil || item.Control != nil {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "button", Message: "toolbar button cannot carry a label payload"}
		}
		if item.Button == nil || item.Button.ID != item.ID {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: item.ID, Capability: "button", Message: "toolbar button item must contain a matching button payload"}
		}
		button := *item.Button
		if strings.TrimSpace(button.Label) == "" || utf8.RuneCountInString(button.Label) > 60 {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "label", Message: "toolbar button label must contain 1 to 60 Unicode characters"}
		}
		if _, ok := toolbar.IconPresentationForButton(button); !ok {
			message := "unknown built-in toolbar icon " + button.Icon
			if button.IconImage != nil || button.Text != "" {
				message = "toolbar icon must be exactly one valid built-in, image, or compact text source"
			}
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "icon", Message: message}
		}
		if err := toolbar.ValidateBadge(button.Badge); err != nil {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "badge", Message: err.Error()}
		}
		if button.IconImage != nil {
			totalImageBytes += button.IconImage.ByteLength
			if totalImageBytes > toolbar.MaxToolbarImageBytes {
				return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "icon", Message: fmt.Sprintf("custom toolbar icon data exceeds the %d-byte window limit", toolbar.MaxToolbarImageBytes)}
			}
		}
		if button.State.Revision == 0 || button.State.Revision > declaration.Revision {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "revision", Message: "toolbar button revision is invalid"}
		}
		if len(button.State.Error) > 2048 {
			return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: button.ID, Capability: "state", Message: "toolbar button error is too long"}
		}
		item.Button = &button
		items[index] = item
		controls = append(controls, Control{ID: button.ID, Type: "button", Order: len(controls)})
	}
	if toolbar.IsStructuralItemType(items[len(items)-1].Type) {
		return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", TargetID: items[len(items)-1].ID, Capability: "structure", Message: "toolbar cannot end with a separator or spacer"}
	}
	declaration.Items = items
	spec.Toolbar = &declaration
	spec.Controls = controls
	if _, err := toolbar.Plan(declaration); err != nil {
		return WindowSpec{}, &Error{Code: CodeInvalidSpec, Operation: "createWindow", Capability: "toolbar", Message: err.Error()}
	}
	// The native host owns the real outer dimensions. A positive placeholder
	// keeps the generic window transport valid until native create readback.
	spec.Bounds.Width, spec.Bounds.Height = 1, 1
	return spec, nil
}

func validBounds(bounds Bounds) bool {
	return finiteNumber(bounds.X) && finiteNumber(bounds.Y) &&
		finiteNumber(bounds.Width) && finiteNumber(bounds.Height) &&
		bounds.Width > 0 && bounds.Height > 0
}

func finiteNumber(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0)
}

func canonicalDirectory(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		path = "."
	}
	absPath, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	realPath, err := filepath.EvalSymlinks(absPath)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(realPath)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", path)
	}
	return realPath, nil
}

func resolveContainedPath(root, path string, wantDirectory bool) (string, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		trimmed = root
	}
	candidate := filepath.Clean(trimmed)
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(root, candidate)
	}
	absCandidate, err := filepath.Abs(candidate)
	if err != nil {
		return "", err
	}
	realCandidate, err := filepath.EvalSymlinks(absCandidate)
	if err != nil {
		return "", err
	}
	if err := ensureContained(root, realCandidate); err != nil {
		return "", err
	}
	info, err := os.Stat(realCandidate)
	if err != nil {
		return "", err
	}
	if wantDirectory && !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", path)
	}
	if !wantDirectory && !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s is not a regular file", path)
	}
	return realCandidate, nil
}

func ensureContained(root, candidate string) error {
	relative, err := filepath.Rel(root, candidate)
	if err != nil {
		return err
	}
	if relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) || filepath.IsAbs(relative) {
		return fmt.Errorf("path escapes %s", root)
	}
	return nil
}

func inspectHTML(source, basePath string) ([]Control, error) {
	doc, err := html.Parse(strings.NewReader(source))
	if err != nil {
		return nil, invalidSpec("HTML could not be parsed: " + err.Error())
	}
	ids := map[string]struct{}{}
	controls := make([]Control, 0)
	var visit func(*html.Node) error
	visit = func(node *html.Node) error {
		if node.Type == html.ElementNode {
			tag := strings.ToLower(node.Data)
			if tag == "script" {
				return invalidSpec("HTML business scripts are not allowed")
			}
			if !allowedElements[tag] {
				return invalidSpec("HTML element <" + tag + "> is not supported in custom UI v1")
			}
			id := ""
			dragRegion := false
			publicDragRegion := false
			if tag == "meta" {
				if len(node.Attr) != 1 || strings.ToLower(node.Attr[0].Key) != "charset" || !strings.EqualFold(strings.TrimSpace(node.Attr[0].Val), "utf-8") {
					return invalidSpec("only <meta charset=\"utf-8\"> is allowed")
				}
			}
			for _, attribute := range node.Attr {
				name := strings.ToLower(attribute.Key)
				value := strings.TrimSpace(attribute.Val)
				if strings.HasPrefix(name, "on") {
					return invalidSpec("inline HTML event handlers are not allowed")
				}
				if name == "autofocus" {
					return invalidSpec("autofocus is not allowed; floating windows must not take focus when shown")
				}
				if name == "srcset" {
					return invalidSpec("srcset is not supported; use one validated local img src")
				}
				if tag == "select" && name == "multiple" {
					return invalidSpec("multiple select is not supported in custom UI v1")
				}
				if tag == "input" && name == "type" {
					inputType := strings.ToLower(value)
					if !allowedInputTypes[inputType] {
						return invalidSpec("input type " + inputType + " is not supported in custom UI v1")
					}
				}
				if name == "id" {
					id = value
				}
				if name == "data-clawdesk-drag" || name == "data-opendesk-drag" {
					if value != "" && !strings.EqualFold(value, "true") {
						return invalidSpec("custom UI drag attributes accept only an empty value or true")
					}
					dragRegion = true
					publicDragRegion = publicDragRegion || name == "data-clawdesk-drag"
				}
				if name == "style" {
					if err := validateCSS(value); err != nil {
						return err
					}
				}
				if name == "src" || name == "href" || name == "poster" || name == "action" || name == "formaction" {
					if tag != "img" || name != "src" {
						return invalidSpec("only validated img src resources are supported")
					}
					if err := validateResourceReference(value, basePath); err != nil {
						return err
					}
				}
			}
			if tag == "style" {
				for child := node.FirstChild; child != nil; child = child.NextSibling {
					if child.Type == html.TextNode {
						if err := validateCSS(child.Data); err != nil {
							return err
						}
					}
				}
			}
			if interactiveElements[tag] && id == "" {
				return invalidSpec(fmt.Sprintf("interactive <%s> requires a stable id", tag))
			}
			if dragRegion && controlType(node) != "container" {
				return invalidSpec("custom UI drag regions require a supported container element")
			}
			if publicDragRegion && id == "" {
				return invalidSpec("data-clawdesk-drag regions require a stable id")
			}
			if id != "" {
				if !publicIDPattern.MatchString(id) {
					return invalidSpec("control id " + id + " is invalid")
				}
				controlType := controlType(node)
				if !publicControlTypes[controlType] {
					return invalidSpec(fmt.Sprintf("HTML element <%s> cannot declare a public control id in custom UI v1", tag))
				}
				if _, exists := ids[id]; exists {
					return &Error{Code: CodeDuplicateID, Operation: "createWindow", TargetID: id, Message: "duplicate control id " + id}
				}
				ids[id] = struct{}{}
				controls = append(controls, Control{ID: id, Type: controlType, Order: len(controls)})
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			if err := visit(child); err != nil {
				return err
			}
		}
		return nil
	}
	if err := visit(doc); err != nil {
		return nil, err
	}
	return controls, nil
}

func validateResourceReference(value, basePath string) error {
	trimmed := strings.TrimSpace(value)
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "data:") {
		if safeDataImagePattern.MatchString(trimmed) {
			return nil
		}
		return invalidSpec("only base64 PNG, JPEG, GIF, and WebP data images are allowed")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme != "" || parsed.Host != "" || strings.HasPrefix(trimmed, "//") {
		return invalidSpec("remote, file, data document, and javascript resources are not allowed")
	}
	resourcePath, err := url.PathUnescape(parsed.EscapedPath())
	if err != nil || strings.TrimSpace(resourcePath) == "" {
		return invalidSpec("image source path is invalid")
	}
	extension := strings.ToLower(filepath.Ext(resourcePath))
	switch extension {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico":
	default:
		return invalidSpec("image source type is not supported in custom UI v1")
	}
	if _, err := resolveContainedPath(basePath, resourcePath, false); err != nil {
		return invalidSpec("image source must stay within content.basePath: " + err.Error())
	}
	return nil
}

func validateCSS(source string) error {
	withoutComments := cssCommentPattern.ReplaceAllString(source, "")
	lower := strings.ToLower(withoutComments)
	if strings.Contains(lower, "</style") || strings.Contains(source, `\`) {
		return invalidSpec("CSS closing style tags and escape sequences are not allowed")
	}
	if cssImportPattern.MatchString(withoutComments) || cssURLPattern.MatchString(withoutComments) || cssImageSetPattern.MatchString(withoutComments) {
		return invalidSpec("CSS imports, url(), and image-set() resources are not supported in custom UI v1")
	}
	return nil
}

func controlType(node *html.Node) string {
	tag := strings.ToLower(node.Data)
	if tag == "div" || tag == "section" || tag == "main" || tag == "header" || tag == "footer" {
		return "container"
	}
	if tag != "input" {
		if tag == "textarea" {
			return "input"
		}
		if tag == "span" || tag == "p" || tag == "label" || tag == "strong" || tag == "em" {
			return "text"
		}
		return tag
	}
	typeName := "text"
	role := ""
	for _, attribute := range node.Attr {
		switch strings.ToLower(attribute.Key) {
		case "type":
			typeName = strings.ToLower(strings.TrimSpace(attribute.Val))
		case "role":
			role = strings.ToLower(strings.TrimSpace(attribute.Val))
		}
	}
	if typeName == "checkbox" && role == "switch" {
		return "switch"
	}
	return "input"
}

func validateControlPatch(control Control, patch ControlPatch, basePath string) error {
	if patch.Text == nil && patch.Icon == nil && patch.IconPresentation == nil && patch.Value == nil && patch.Checked == nil && patch.Active == nil &&
		patch.Disabled == nil && patch.Busy == nil && patch.Error == nil && patch.Visible == nil &&
		patch.Classes == nil && patch.Source == nil && patch.Options == nil {
		return invalidSpec("control patch must change at least one supported property")
	}
	if patch.Text != nil && control.Type != "button" && control.Type != "text" {
		return unsupportedControlPatch(control, "text")
	}
	if patch.Value != nil && control.Type != "input" && control.Type != "select" {
		return unsupportedControlPatch(control, "value")
	}
	if patch.Checked != nil && control.Type != "input" && control.Type != "switch" {
		return unsupportedControlPatch(control, "checked")
	}
	if patch.Disabled != nil && control.Type != "button" && control.Type != "input" && control.Type != "select" && control.Type != "switch" {
		return unsupportedControlPatch(control, "disabled")
	}
	if patch.Icon != nil {
		if control.Type != "button" {
			return unsupportedControlPatch(control, "icon")
		}
		if _, ok := ToolbarIconToken(*patch.Icon); !ok {
			return &Error{Code: CodeInvalidSpec, Operation: "updateControl", TargetID: control.ID, Capability: "icon", Message: "unknown built-in toolbar icon " + *patch.Icon}
		}
	}
	if patch.IconPresentation != nil {
		if control.Type != "button" || patch.Icon == nil {
			return &Error{Code: CodeInvalidSpec, Operation: "updateControl", TargetID: control.ID, Capability: "icon", Message: "icon presentation requires a trusted button icon update"}
		}
		expected, ok := ToolbarIconPresentationFor(*patch.Icon)
		if !ok || expected != *patch.IconPresentation {
			return &Error{Code: CodeInvalidSpec, Operation: "updateControl", TargetID: control.ID, Capability: "icon", Message: "icon presentation does not match the trusted toolbar registry"}
		}
	}
	if patch.Active != nil && control.Type != "button" {
		return unsupportedControlPatch(control, "active")
	}
	if patch.Busy != nil && control.Type != "button" {
		return unsupportedControlPatch(control, "busy")
	}
	if patch.Error != nil {
		if control.Type != "button" {
			return unsupportedControlPatch(control, "error")
		}
		if len(*patch.Error) > 2048 {
			return invalidSpec("button error state must contain at most 2048 bytes")
		}
	}
	if patch.Source != nil {
		if control.Type != "img" {
			return unsupportedControlPatch(control, "source")
		}
		if err := validateResourceReference(*patch.Source, basePath); err != nil {
			return err
		}
	}
	if patch.Options != nil && control.Type != "select" {
		return unsupportedControlPatch(control, "options")
	}
	return nil
}

func unsupportedControlPatch(control Control, capability string) error {
	return &Error{
		Code:       CodeUnsupportedCapability,
		Operation:  "updateControl",
		TargetID:   control.ID,
		Capability: capability,
		Message:    fmt.Sprintf("%s controls do not support %s updates", control.Type, capability),
	}
}
