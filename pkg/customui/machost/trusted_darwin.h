#import <WebKit/WebKit.h>

// Fixed-byte, per-window origin. No filesystem handler is registered here.
@interface CDTrustedSchemeHandler : NSObject <WKURLSchemeHandler>
@property(nonatomic, copy) NSData *html;
@property(nonatomic, strong) NSURL *url;
@end

static NSString *CDTrustedNonce(void) {
 unsigned char bytes[32]; arc4random_buf(bytes, sizeof(bytes));
 NSMutableString *result = [NSMutableString string];
 for (NSUInteger i=0;i<sizeof(bytes);i++) [result appendFormat:@"%02x",bytes[i]];
 return result;
}

static BOOL CDTrustedJSONValue(id value, NSUInteger depth, NSUInteger *nodes) {
 if (depth>32 || ++*nodes>4096) return NO;
 if (value==NSNull.null || [value isKindOfClass:NSString.class]) return YES;
 if ([value isKindOfClass:NSNumber.class]) return isfinite([value doubleValue]);
 if ([value isKindOfClass:NSArray.class]) { for (id item in value) if (!CDTrustedJSONValue(item,depth+1,nodes)) return NO; return YES; }
 if ([value isKindOfClass:NSDictionary.class]) { for (id key in value) if (![key isKindOfClass:NSString.class] || !CDTrustedJSONValue(value[key],depth+1,nodes)) return NO; return YES; }
 return NO;
}
static BOOL CDTrustedJSON(id value) {
 NSUInteger nodes=0;
 if (!CDTrustedJSONValue(value,0,&nodes)) return NO;
 NSData *data=[NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingFragmentsAllowed error:nil];
 return data && data.length<=65536;
}

static NSString *CDTrustedCSP(void) {
 return @"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; font-src 'none'; media-src 'none'";
}

@implementation CDTrustedSchemeHandler
- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
 if (![task.request.URL.absoluteString isEqualToString:self.url.absoluteString] || !self.html) {
  [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorResourceUnavailable userInfo:nil]]; return;
 }
 NSString *policy=CDTrustedCSP();
 NSHTTPURLResponse *response=[[NSHTTPURLResponse alloc] initWithURL:self.url statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:@{@"Content-Type":@"text/html; charset=utf-8",@"Content-Security-Policy":policy,@"Cache-Control":@"no-store"}];
 [task didReceiveResponse:response]; [task didReceiveData:self.html]; [task didFinish];
}
- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {}
@end

static NSString *CDTrustedBridgeSource(NSString *nonce) {
 return [NSString stringWithFormat:@"(()=>{'use strict';const nonce=%@,listeners=new Set();const valid=v=>{let n=0;const walk=(x,d)=>{if(d>32||++n>4096)throw Error('message limits');if(x===null||typeof x==='string'||typeof x==='boolean')return;if(typeof x==='number'&&Number.isFinite(x))return;if(Array.isArray(x)){for(const y of x)walk(y,d+1);return;}if(typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype){for(const k of Object.keys(x))walk(x[k],d+1);return;}throw Error('JSON required');};walk(v,0);const s=JSON.stringify(v);if(new TextEncoder().encode(s).length>65536)throw Error('message too large');return s;};const send=(kind,json)=>window.webkit.messageHandlers.opendeskTrusted.postMessage({nonce,kind,json});Object.defineProperty(window,'OpenDeskApp',{value:Object.freeze({postMessage(v){send('message',valid(v));},showMenu(items){return window.webkit.messageHandlers.opendeskTrustedMenu.postMessage({nonce,json:valid(items)});},linkFocusOwner(ownerId){return window.webkit.messageHandlers.opendeskTrustedMenu.postMessage({nonce,ownerId});},onMessage(fn){if(typeof fn!=='function')throw TypeError('handler required');listeners.add(fn);return()=>listeners.delete(fn);}}),writable:false,configurable:false});Object.defineProperty(window,'__opendeskTrustedReceive',{value:(token,json)=>{if(token!==nonce)return;const value=JSON.parse(json);valid(value);for(const fn of [...listeners]){try{fn(value);}catch(e){console.error(e);}}},writable:false,configurable:false});send('ready','null');})();",CDJSONString(nonce)];
}

// The fixed isolated script reads layout. Only its client world can send geometry.
static NSString *CDTrustedDragSource(void) {
 return @"(() => {\n"
        "  const marker = '[data-opendesk-drag]';\n"
        "  const protectedArea = 'a[href],button,input,select,textarea,label,summary,[popover],'+\n"
        "    '[tabindex],[contenteditable]:not([contenteditable=false]),'+\n"
        "    '[role=button],[role=link],[role=menu],[role=menuitem],[role=checkbox],'+\n"
        "    '[role=radio],[role=switch],[role=slider],[role=tab],[role=textbox],'+\n"
        "    '[role=combobox],[role=listbox],[role=option],[role=spinbutton],'+\n"
        "    'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]';\n"
        "  let frame = 0, previous = '';\n"
        "  const rect = (left, top, right, bottom) => ({left, top, right, bottom});\n"
        "  const positive = r => r.right > r.left && r.bottom > r.top;\n"
        "  const intersect = (a, b) => rect(Math.max(a.left,b.left), Math.max(a.top,b.top),\n"
        "    Math.min(a.right,b.right), Math.min(a.bottom,b.bottom));\n"
        "  const subtract = (a, b) => {\n"
        "    const overlap = intersect(a, b);\n"
        "    if (!positive(overlap)) return [a];\n"
        "    return [rect(a.left,a.top,a.right,overlap.top), rect(a.left,overlap.bottom,a.right,a.bottom),\n"
        "      rect(a.left,overlap.top,overlap.left,overlap.bottom),\n"
        "      rect(overlap.right,overlap.top,a.right,overlap.bottom)].filter(positive);\n"
        "  };\n"
        "  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';\n"
        "  function measure(width, height) {\n"
        "    if (window.visualViewport && window.visualViewport.scale !== 1) return [];\n"
        "    const viewport = rect(0,0,width,height);\n"
        "    const markers = document.querySelectorAll(marker);\n"
        "    if (!markers.length || markers.length > 32) return [];\n"
        "    const protectedElements = document.querySelectorAll(protectedArea);\n"
        "    if (protectedElements.length > 256) return [];\n"
        "    const exclusions = [];\n"
        "    for (const el of protectedElements) {\n"
        "      if (!visible(el)) continue;\n"
        "      if (el.matches('dialog[open],[aria-modal=true]')) return [];\n"
        "      exclusions.push(el.getBoundingClientRect());\n"
        "    }\n"
        "    let regions = [];\n"
        "    for (const el of markers) {\n"
        "      if (el.closest(protectedArea) || !visible(el) || getComputedStyle(el).pointerEvents === 'none') continue;\n"
        "      // Markers are rectangular light DOM areas. Clip to scroll containers\n"
        "      // and skip nonrectangular or transformed layouts conservatively.\n"
        "      let clip = viewport;\n"
        "      for (let node = el; node && clip; node = node.parentElement) {\n"
        "        const style = getComputedStyle(node);\n"
        "        if (style.transform !== 'none' || style.clipPath !== 'none') { clip = null; break; }\n"
        "        if (node === el || node === document.body || node === document.documentElement) continue;\n"
        "        const clipX = style.overflowX !== 'visible', clipY = style.overflowY !== 'visible';\n"
        "        if (!clipX && !clipY) continue;\n"
        "        const box = node.getBoundingClientRect();\n"
        "        const x = box.left + node.clientLeft, y = box.top + node.clientTop;\n"
        "        clip = intersect(clip, rect(clipX ? x : 0, clipY ? y : 0,\n"
        "          clipX ? x + node.clientWidth : width, clipY ? y + node.clientHeight : height));\n"
        "      }\n"
        "      if (!clip || !positive(clip)) continue;\n"
        "      for (const box of el.getClientRects()) {\n"
        "        const clipped = intersect(clip, box);\n"
        "        if (positive(clipped)) regions.push(clipped);\n"
        "        if (regions.length > 128) return [];\n"
        "      }\n"
        "    }\n"
        "    for (const exclusion of exclusions) {\n"
        "      regions = regions.flatMap(region => subtract(region, exclusion));\n"
        "      if (regions.length > 128) return [];\n"
        "    }\n"
        "    return regions.map(r => ({x:r.left,y:r.top,width:r.right-r.left,height:r.bottom-r.top}));\n"
        "  }\n"
        "  function schedule() {\n"
        "    if (!frame) frame = requestAnimationFrame(update);\n"
        "  }\n"
        "  function update() {\n"
        "    frame = 0;\n"
        "    const width = innerWidth, height = innerHeight;\n"
        "    const value = {width, height, regions: measure(width, height)};\n"
        "    const signature = JSON.stringify(value);\n"
        "    if (signature !== previous) {\n"
        "      previous = signature;\n"
        "      window.webkit.messageHandlers.opendeskTrustedDrag.postMessage(value);\n"
        "    }\n"
        "    if (document.getAnimations().some(a => a.playState === 'running' || a.pending)) schedule();\n"
        "  }\n"
        "  const resize = new ResizeObserver(schedule);\n"
        "  const observeLayout = () => {\n"
        "    resize.disconnect();\n"
        "    resize.observe(document.documentElement);\n"
        "    const elements = document.querySelectorAll(marker + ',' + protectedArea);\n"
        "    if (elements.length <= 288) for (const el of elements) resize.observe(el);\n"
        "    schedule();\n"
        "  };\n"
        "  new MutationObserver(observeLayout).observe(document.documentElement,\n"
        "    {subtree:true,childList:true,attributes:true,characterData:true});\n"
        "  for (const event of ['resize','scroll','load','visibilitychange','focusin','focusout',\n"
        "                       'pointerover','pointerout','transitionrun','animationstart']) {\n"
        "    window.addEventListener(event, schedule, true);\n"
        "  }\n"
        "  if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);\n"
        "  observeLayout();\n"
        "})();";
}
