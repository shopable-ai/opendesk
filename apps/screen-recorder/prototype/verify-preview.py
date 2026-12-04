"""Offline browser verification for the single-file recorder UI. No system capture."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import json, os, shutil, hashlib, html
f=Path(__file__).resolve().with_name('index.html')
root=f.parents[3] if len(f.parents)>3 else f.parent
out=Path(os.environ.get('OD_UI_EVIDENCE',str(root/'.runtime/tests/screen-recorder-ui')))
out.mkdir(parents=True,exist_ok=True)
checks=[]; shots=[]
def check(name,v=True):
    assert v,name
    checks.append(name)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium') or None,args=['--no-sandbox'])
    page=b.new_page(viewport={'width':1000,'height':760}); page.set_default_timeout(3500)
    errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content(f.read_text()); page.clock.install()
    click=lambda s:page.locator(s).click(); txt=lambda s:page.locator(s).inner_text(); vis=lambda s:page.locator(s).is_visible(); fill=lambda s,v:page.locator(s).fill(str(v)); sel=lambda s,v:page.locator(s).select_option(str(v)); tick=lambda n:page.clock.run_for(n); checked=lambda s:page.locator(s).is_checked(); close=lambda:click('#cancelDialog'); apply=lambda:click('#applyDialog'); tool=lambda k:click('[data-tool="'+k+'"]'); press=lambda s,v:page.locator(s).set_checked(v); count=lambda s:page.locator(s).count(); value=lambda s:page.locator(s).input_value()
    def shot(name):
        page.screenshot(path=str(out/(name+'.png')),animations='disabled'); shots.append(name+'.png')
    def dialog_closed():
        page.locator('#dialog').wait_for(state='hidden')
    def drag(a,x1,y1,x2,y2):
        r=page.locator(a).bounding_box();page.mouse.move(r['x']+r['width']*x1,r['y']+r['height']*y1);page.mouse.down();page.mouse.move(r['x']+r['width']*x2,r['y']+r['height']*y2,steps=6);page.mouse.up()
    def open_tool(k):
        tool(k);check(k+' opens',vis('#dialog'))
    def save_tool(k):
        apply();dialog_closed();check(k+' enabled',page.locator('[data-tool="'+k+'"]').get_attribute('aria-pressed')=='true')
    def focus_id():
        return page.evaluate('document.activeElement.id')
    def coords():
        return tuple(int(value('#coord'+k)) for k in 'xywh')
    def resize_to_edge(direction):
        click('[data-size="1280,720"]')
        handle=page.locator('[data-h="'+direction+'"]').bounding_box()
        screen=page.locator('#screen').bounding_box()
        x=handle['x']+handle['width']/2
        y=handle['y']+handle['height']/2
        target_x=screen['x']-1 if 'w' in direction else screen['x']+screen['width']+1 if 'e' in direction else x
        target_y=screen['y']-1 if 'n' in direction else screen['y']+screen['height']+1 if 's' in direction else y
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(target_x,target_y,steps=5);page.mouse.up()
        expected=(0 if 'w' in direction else 320,0 if 'n' in direction else 180,
                  1600 if 'w' in direction or 'e' in direction else 1280,
                  900 if 'n' in direction or 's' in direction else 720)
        check('region clamps '+direction,tuple(int(value('#coord'+key)) for key in 'xywh')==expected)
    all_passed=False
    try:
        check('initial controls',vis('#start') and not vis('#live') and not vis('#advanced') and txt('#start')=='开始');shot('01-main')
        click('#expand');check('eight advanced tools',count('[data-tool]')==8 and vis('#advanced'));shot('02-toolbox')
        click('#source');click('[data-mode="窗口"]');fill('#sourceSearch','浏览器');check('source search',count('[data-source]')==1);click('[data-source="示例浏览器"]');shot('03-source');apply();dialog_closed();check('window confirmation',txt('#sourceSub')=='示例浏览器')
        click('#source');click('[data-mode="显示器"]');click('[data-source="显示器 2"]');close();dialog_closed();check('source cancel',txt('#sourceSub')=='示例浏览器')
        click('#source');click('[data-mode="显示器"]');click('[data-source="显示器 2"]');apply();dialog_closed();check('display source',txt('#sourceSub')=='显示器 2')
        click('#source');click('[data-mode="窗口"]')
        click('[data-source="模拟聊天窗口"]');fill('#sourceSearch','无匹配')
        check('source empty',page.locator('#applyDialog').is_disabled() and page.locator('#windowRegionChoice').is_disabled());shot('03b-source-empty')
        fill('#sourceSearch','聊天');click('#windowRegionChoice')
        check('window supplies initial region',coords()==(960,160,720,760) and txt('.desk-winbar b')=='模拟聊天窗口')
        shot('03c-window-region')
        drag('#selection',.5,.5,.35,.45)
        check('window region can move',coords()[0]<960 and coords()[2:]==(720,760))
        page.keyboard.press('Escape');dialog_closed()
        check('window region cancel keeps prior source',txt('#sourceSub')=='显示器 2' and focus_id()=='source')
        click('#source');click('[data-mode="窗口"]');click('[data-source="示例浏览器"]');click('#windowRegionChoice')
        check('different window supplies a different region',coords()==(128,96,1536,864) and txt('.desk-winbar b')=='示例浏览器')
        page.locator('[data-h="e"]').focus();page.keyboard.press('ArrowLeft');apply();dialog_closed()
        check('confirm adjusted window region',txt('#sourceText')=='区域 ⌄' and txt('#sourceSub')=='1535 × 864')
        click('#region');check('eight resize handles',count('.handle')==8);fill('#coordw',2000);apply();check('region invalid',vis('#dialog') and bool(txt('#regionError')));shot('04b-region-invalid');click('[data-size="1280,720"]');check('preset',value('#coordw')=='1280');shot('04-region');apply();dialog_closed();check('region apply',txt('#regionSub')=='1280 × 720')
        click('#region');fill('#coordw',600);close();dialog_closed();check('region cancel',txt('#regionSub')=='1280 × 720')
        click('#region');drag('#screen',.02,.12,.30,.30);check('new region drag',int(value('#coordw'))<1000);oldx=int(value('#coordx'));drag('#selection',.5,.5,.8,.6);check('move region',int(value('#coordx'))>oldx);r=page.locator('[data-h="se"]').bounding_box();old=int(value('#coordw'));page.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2);page.mouse.down();page.mouse.move(r['x']+50,r['y']+25,steps=4);page.mouse.up();check('resize region',int(value('#coordw'))>old);apply();dialog_closed()
        # R1.3-A: selection is a full-size transparent cutout, not a nested mini-preview.
        click('#region'); click('[data-size="1280,720"]')
        check('region full viewport overlay',page.locator('#dialog').evaluate('e=>e.classList.contains("region-overlay")&&e.getBoundingClientRect().width===innerWidth&&e.getBoundingClientRect().height===innerHeight'))
        check('clear cutout and dashed outline',page.locator('#selection').evaluate('e=>getComputedStyle(e).backgroundColor==="rgba(0, 0, 0, 0)"&&getComputedStyle(e,"::before").borderTopStyle==="dashed"&&getComputedStyle(e).boxShadow!=="none"'))
        check('corner and midpoint affordances',page.locator('[data-h="nw"]').evaluate('e=>getComputedStyle(e,"::before").borderTopWidth==="4px"') and page.locator('[data-h="n"]').evaluate('e=>getComputedStyle(e,"::before").height==="4px"'))
        check('size badge outside',page.locator('#selection').get_attribute('data-badge')=='above');shot('04a-region-cutout')
        def resize_drag(x,y,dx,dy):
            page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+dx,y+dy,steps=5);page.mouse.up()
        for k in ('nw','n','ne','w','e','sw','s','se'):
            click('[data-size="1280,720"]');r=page.locator('[data-h="'+k+'"]').bounding_box();before=coords();dx=-24 if 'w' in k else 24 if 'e' in k else 0;dy=-24 if 'n' in k else 24 if 's' in k else 0
            resize_drag(r['x']+r['width']/2,r['y']+r['height']/2,dx,dy);after=coords()
            check('all eight resize directions '+k,(after[2]>before[2] if dx else after[2]==before[2]) and (after[3]>before[3] if dy else after[3]==before[3]) and (after[0]<before[0] if 'w' in k else after[0]==before[0]) and (after[1]<before[1] if 'n' in k else after[1]==before[1]))
        for k in ('n','s','w','e'):
            click('[data-size="1280,720"]');r=page.locator('#selection').bounding_box();before=coords();x=r['x']+r['width']*.23 if k in 'ns' else r['x']+(r['width'] if k=='e' else 0);y=r['y']+r['height']*.25 if k in 'we' else r['y']+(r['height'] if k=='s' else 0);dx=-20 if k=='w' else 20 if k=='e' else 0;dy=-20 if k=='n' else 20 if k=='s' else 0
            resize_drag(x,y,dx,dy);after=coords();check('continuous edge '+k,after[2]>before[2] if dx else after[3]>before[3])
        click('[data-size="1280,720"]');before=coords();page.locator('#selection').focus();page.keyboard.press('ArrowRight');check('keyboard move one pixel',coords()[0]==before[0]+1);page.keyboard.press('Shift+ArrowDown');check('keyboard resize one pixel',coords()[3]==before[3]+1);page.locator('[data-h="nw"]').focus();old=coords();page.keyboard.press('ArrowLeft');check('keyboard corner resize',coords()[0]==old[0]-1 and coords()[2]==old[2]+1)
        click('[data-size="1920,1080"]');check('fullscreen bounds and hidden badge',coords()==(0,0,1920,1080) and page.locator('#selection').get_attribute('data-badge')=='none');page.locator('[data-h="nw"]').focus();page.keyboard.press('ArrowLeft');check('keyboard boundary clamp',coords()==(0,0,1920,1080));shot('04c-region-fullscreen')
        click('[data-size="1280,720"]');before=coords();r=page.locator('#screen').bounding_box();page.mouse.click(r['x']+3,r['y']+3);check('stray click preserves selection',coords()==before);page.keyboard.press('Escape');dialog_closed();check('region focus restoration',page.evaluate('document.activeElement.id')=='region');
        # The trigger is now a menu; preserve all previous device-dialog assertions via its settings entry.
        click('#audio');check('audio menu not modal',vis('#audioMenu') and not vis('#dialog') and page.locator('#audio').get_attribute('aria-expanded')=='true');check('audio four modes',count('#audioMenu [role=menuitemradio]')==4 and count('#audioMenu [aria-checked=true]')==1);shot('05a-audio-menu')
        for mode,expected in [('system','仅系统声音'),('mic','仅麦克风'),('none','关闭'),('both','系统 + 麦克风')]:
            if not vis('#audioMenu'):click('#audio')
            click('[data-audio-mode="'+mode+'"]');check('audio direct mode '+mode,txt('#audioSub')==expected and not vis('#audioMenu') and not vis('#dialog') and page.evaluate('document.activeElement.id')=='audio')
        page.locator('#audio').focus();page.keyboard.press('ArrowDown');check('audio keyboard first',page.evaluate('document.activeElement.dataset.audioMode')=='both');page.keyboard.press('ArrowDown');page.keyboard.press('Enter');check('audio keyboard select',txt('#audioSub')=='仅系统声音' and not vis('#audioMenu'))
        click('#audio');page.keyboard.press('End');check('audio keyboard settings focus',page.evaluate('document.activeElement.id')=='audioSettings');page.keyboard.press('Escape');check('audio Escape',not vis('#audioMenu') and page.evaluate('document.activeElement.id')=='audio')
        click('#audio');page.keyboard.press('Tab');check('audio Tab exits menu',not vis('#audioMenu') and page.evaluate('!document.activeElement.closest("#audioMenu")'));click('#audio');page.keyboard.press('Shift+Tab');check('audio Shift+Tab exits menu',not vis('#audioMenu') and page.evaluate('!document.activeElement.closest("#audioMenu")'))
        click('#audio');page.locator('.brand').click();check('audio outside click dismiss',not vis('#audioMenu') and txt('#audioSub')=='仅系统声音')
        click('#audio');click('[data-audio-mode="both"]')
        click('#audio');click('#audioSettings');press('#sys',False);sel('#micDevice','USB 麦克风');fill('#micVolume',55);shot('05-audio');apply();dialog_closed();check('independent audio',txt('#audioSub')=='仅麦克风');click('#audio');click('#audioSettings');check('audio remembers',value('#micVolume')=='55' and value('#micDevice')=='USB 麦克风');sel('#micDevice','设备不可用');apply();check('audio unavailable rejects',vis('#dialog') and '不可用' in txt('#micState'));shot('05b-audio-unavailable');close();dialog_closed()
        check('audio settings restore trigger',page.evaluate('document.activeElement.id')=='audio')
        click('#audio');click('#audioSettings');press('#sys',False);sel('#sysDevice','设备不可用');apply();dialog_closed();click('#audio');check('audio unavailable mode marked',page.locator('[data-audio-mode=both]').get_attribute('aria-disabled')=='true');page.locator('[data-audio-mode=both]').click(force=True);check('audio unavailable mode unchanged',vis('#audioMenu') and txt('#audioSub')=='仅麦克风');click('#audioSettings');sel('#sysDevice','默认输出');apply();dialog_closed()
        click('#camera');check('camera off keeps dependent fields inactive',not vis('#pip') and page.locator('#camDevice').is_disabled() and page.locator('#camPos').is_disabled() and page.locator('#camSize').is_disabled());shot('06a-camera-off')
        press('#camEnabled',True);sel('#camPos','左上');fill('#camSize',40);check('pip updates',vis('#pip') and page.locator('#pip').evaluate('e=>e.style.width')=='40%' and txt('#camSizeOut')=='40%');shot('06-camera');apply();dialog_closed();check('camera saves',txt('#cameraSub')=='开启 · 左上')
        click('#camera');sel('#camDevice','设备不可用');apply();check('camera unavailable rejects',vis('#dialog') and '不可用' in txt('#camState') and not vis('#pip') and focus_id()=='camDevice');shot('06b-camera-unavailable')
        sel('#camDevice','USB 摄像头');check('camera recovers within the draft',vis('#pip') and not txt('#toolError') and page.locator('#camSize').is_enabled())
        page.set_viewport_size({'width':390,'height':680});check('camera narrow stacks',page.locator('#cameraPreview').bounding_box()['y']>page.locator('.cam-controls').bounding_box()['y']);shot('06c-camera-narrow');page.set_viewport_size({'width':1000,'height':760})
        close();dialog_closed();click('#camera');check('camera cancel keeps device and framing',value('#camDevice')=='内置摄像头' and value('#camPos')=='左上' and value('#camSize')=='40');close();dialog_closed()
        click('#auto');click('[data-limit="10"]');shot('07-auto');apply();dialog_closed();check('auto saves','10 秒' in txt('#auto'))
        click('#capture');check('snapshot inherits configured region',page.locator('#shotPreview').get_attribute('data-mode')=='region' and '当前选区' in txt('#shotTarget'))
        sel('#shotSource','窗口');sel('#shotWindow','示例浏览器');apply();check('screenshot mock only','未生成图片文件' in txt('#shotResult') and '示例浏览器' in txt('#shotResult') and page.locator('#shotPreview').get_attribute('data-mode')=='window');shot('08-capture')
        sel('#shotSource','全屏');check('source change clears previous result',not txt('#shotResult') and txt('#applyDialog')=='模拟截图' and page.locator('#shotPreview').get_attribute('data-mode')=='full' and not vis('#shotWindow'));shot('08b-capture-full')
        sel('#shotSource','区域');check('explicit region shows crop',page.locator('#shotFrame').evaluate('e=>parseFloat(e.style.width)<100') and '当前选区' in txt('#shotTarget'));shot('08c-capture-region')
        page.set_viewport_size({'width':390,'height':600});check('capture narrow primary stays visible',vis('#applyDialog') and page.locator('#applyDialog').bounding_box()['y']+36<=600);shot('08d-capture-narrow');page.set_viewport_size({'width':1000,'height':760})
        close();dialog_closed();tool('shot');check('toolbox screenshot opens',vis('#shotPreview') and value('#shotSource')=='当前录制来源' and not txt('#shotResult'));close();dialog_closed()
        open_tool('spot');check('spot disabled is not keyboard target',page.locator('#spotPreview').get_attribute('tabindex')=='-1')
        press('#toolEnabled',True);fill('#spotRadius',30);fill('#spotOpacity',80)
        gradient=lambda:page.locator('#spotLayer').evaluate('e=>e.style.background')
        check('spot preview','radial-gradient' in gradient() and txt('#spotRadiusOut')=='30%' and txt('#spotOpacityOut')=='80%');shot('09-spotlight')
        center=gradient(); view=page.locator('#spotPreview'); view.hover(position={'x':35,'y':35}); check('spot follows pointer', gradient()!=center)
        sel('#spotMode','固定区域');check('spot fixed starts centered after follow', gradient()==center);view.hover(position={'x':65,'y':40});check('fixed hover does not move', gradient()==center)
        view.click(position={'x':90,'y':57}); clicked=gradient();check('fixed click moves target',clicked!=center)
        view.focus();page.keyboard.press('ArrowRight');moved=gradient();check('fixed keyboard adjusts independently',moved!=clicked and focus_id()=='spotPreview');shot('09b-spotlight-fixed')
        sel('#spotMode','跟随鼠标');sel('#spotMode','固定区域');check('mode change preserves fixed location',gradient()==moved)
        save_tool('spot');tool('spot');check('spot restores',checked('#toolEnabled') and value('#spotRadius')=='30' and value('#spotMode')=='固定区域' and gradient()==moved)
        view.click(position={'x':150,'y':80});close();dialog_closed();tool('spot');check('spot cancels draft position',gradient()==moved)
        page.set_viewport_size({'width':390,'height':640});check('spot narrow stacked',view.bounding_box()['y']>page.locator('.spot-controls').bounding_box()['y']);shot('09c-spotlight-narrow');page.set_viewport_size({'width':1000,'height':760});close();dialog_closed()
        open_tool('pen');press('#toolEnabled',True);drag('#drawCanvas',.2,.3,.6,.6);sel('#drawTool','箭头');click('#addDraw');sel('#drawTool','矩形');click('#addDraw');sel('#drawTool','文字');click('#addDraw');check('four drawn marks','4 个标记' in txt('#drawCount'));shot('10-drawing');click('#undoDraw');check('undo','3 个标记' in txt('#drawCount'));click('#clearDraw');check('clear','0 个标记' in txt('#drawCount'));click('#addDraw');save_tool('pen');tool('pen');check('drawing restored','1 个标记' in txt('#drawCount'));close();dialog_closed()
        open_tool('exclude');press('#toolEnabled',True);press('[data-exclude="示例编辑器"]',True);press('[data-exclude="模拟聊天窗口"]',True);fill('#excludeSearch','聊天');check('exclusion filter',count('[data-exclude]')==1 and '2 个' in txt('#excludeCount'));shot('11-exclusion');save_tool('exclude');tool('exclude');check('exclude persists',checked('[data-exclude="示例编辑器"]') and checked('[data-exclude="模拟聊天窗口"]'));click('#clearExclusion');close();dialog_closed();tool('exclude');check('exclude cancel', '2 个' in txt('#excludeCount'));close();dialog_closed()
        open_tool('water');press('#toolEnabled',True);fill('#waterText','OpenDesk Demo');fill('#waterAlpha',45);sel('#waterPos','左下');check('watermark preview',txt('#waterMark')=='OpenDesk Demo');shot('12-watermark');sel('#waterKind','图片');apply();check('watermark image required',vis('#dialog') and '请选择图片' in txt('#toolError'));page.locator('#waterFile').set_input_files({'name':'fixture.png','mimeType':'image/png','buffer':bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415408d763f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082')});page.locator('#waterMark img').wait_for();check('local image preview',page.locator('#waterMark img').get_attribute('src').startswith('data:image/png'));shot('12b-watermark-image');save_tool('water');tool('water');check('water restores image',vis('#waterMark img'));close();dialog_closed()
        open_tool('text');press('#toolEnabled',True);fill('#promptText','第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行');click('#promptRun');tick(1200);check('prompt scrolls',page.locator('#promptPreview').evaluate('e=>e.scrollTop')>0);shot('13-teleprompter');click('#promptPause');y=page.locator('#promptPreview').evaluate('e=>e.scrollTop');tick(600);check('prompt pause',page.locator('#promptPreview').evaluate('e=>e.scrollTop')==y);save_tool('text');tool('text');check('prompt reopens stopped',page.locator('#promptRun').is_enabled());close();dialog_closed()
        open_tool('keys');click('[data-key="⌘ + S"]');sel('#keyStyle','浅色');check('example key preview',txt('#keyCap')=='⌘ + S');shot('14-keys');save_tool('keys')
        open_tool('timer');shot('15b-scheduler-empty');click('#newTask');fill('#taskName','晨间演示');fill('#taskWhen','2099-01-01T09:00');fill('#taskDuration',15);sel('#taskRepeat','每天');shot('15c-scheduler-edit');apply();check('scheduler draft row',count('[data-edit]')==1);click('#newTask');fill('#taskWhen','2099-01-01T09:05');apply();check('scheduler rejects conflict','冲突' in txt('#toolError'));shot('15d-scheduler-conflict');page.keyboard.press('Escape');check('scheduler cancel edit',count('[data-edit]')==1);shot('15-scheduler');apply();dialog_closed();tool('timer');check('scheduler persisted',count('[data-edit]')==1);click('[data-toggle="0"]');check('scheduler disable draft','已停用' in txt('[data-toggle="0"]'));close();dialog_closed();tool('timer');check('scheduler outer cancel','已启用' in txt('[data-toggle="0"]'));close();dialog_closed()
        click('#settings');sel('#prefFps','60');sel('#prefCountdown','3');shot('16-settings');click('#prefs-tab-storage');sel('#prefFormat','MOV');check('save folder uses the full row',page.locator('#prefFolder').evaluate('e=>e.getBoundingClientRect().width>=e.parentElement.clientWidth-1'));shot('16b-storage');apply();dialog_closed();check('settings synchronization',value('#fps')=='60');click('#settings');click('#prefs-tab-storage');check('settings persist format',value('#prefFormat')=='MOV');close();dialog_closed()
        click('#library');check('example library has three separately marked samples', count('.library-row')==3 and '示例视频' in txt('#libraryContext') and count('[data-delete]')==0);shot('17a-library-examples')
        page.set_viewport_size({'width':320,'height':550});check('sample list fits narrow',page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));shot('29-library-narrow');page.set_viewport_size({'width':1000,'height':760})
        click('[data-preview="-2"]');check('sample can open preview',vis('#videoPreview'));page.keyboard.press('Escape');check('sample preview back keeps samples',count('.library-row')==3)
        fill('#videoSearch','工作流程');check('sample search is scoped',count('.library-row')==1 and '工作流程' in txt('#videoRows'))
        click('#librarySampleToggle');check('library empty','暂无' in txt('#videoRows'));shot('17b-library-empty');close();dialog_closed()
        click('#start');check('countdown starts',txt('#liveState')=='准备录制');shot('18b-countdown');click('#stop');check('cancel no recording',vis('#start') and not vis('#result'));check('cancel keeps next auto stop','10 秒' in txt('#auto'))
        click('#start');tick(3100);check('recording phase',txt('#liveState')=='录制中');check('compact active width',page.locator('.panel').bounding_box()['width']<=550);tick(2100);shot('18-recording')
        timed_bounds=page.locator('#live').bounding_box()
        check('elapsed clock only',count('#remaining')==0 and vis('#clock'))
        check('recording uses a green dot',page.locator('#live .dot').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(100, 215, 160)')
        check('recording status is visually hidden',page.locator('#liveState').evaluate('e=>getComputedStyle(e).clipPath==="inset(50%)"'))
        hide=page.get_by_role('button',name='收起录制浮窗',exact=True)
        glyph = hide.locator('svg[aria-hidden=true]')
        hide_bounds = hide.bounding_box()
        check('hide control is a fixed-size menu bar minimize icon',glyph.is_visible()
              and glyph.locator('path').count()==2 and glyph.locator('circle').count()==2 and hide.inner_text()==''
              and (hide_bounds['width'],hide_bounds['height'])==(36,34))
        toolbar_controls = ['#pause','#stop','#clock','#liveCapture','#closeTransport']
        before_translation = [page.locator(selector).bounding_box() for selector in toolbar_controls]
        hide.evaluate('e=>{e.dataset.help=e.title;e.dataset.name=e.getAttribute("aria-label");e.title="Leiste mit den Aufnahmebedienelementen ausblenden und über das Aufnahmemenü in der macOS-Menüleiste erneut öffnen";e.setAttribute("aria-label","Schwebende Leiste mit den Aufnahmebedienelementen ausblenden")}')
        check('long translated help and name do not move toolbar controls',[page.locator(selector).bounding_box() for selector in toolbar_controls]==before_translation)
        page.locator('#closeTransport').evaluate('e=>{e.title=e.dataset.help;e.setAttribute("aria-label",e.dataset.name)}')
        check('hide control tooltip explains menu bar restore',hide.get_attribute('title')=='收起录制浮窗，可从菜单栏的录屏菜单重新打开')
        check('live one row',page.locator('#live').evaluate('e=>Math.max(...[...e.children].filter(x=>!x.hidden&&x.id!=="liveSource").map(x=>x.getBoundingClientRect().bottom))-Math.min(...[...e.children].filter(x=>!x.hidden&&x.id!=="liveSource").map(x=>x.getBoundingClientRect().top))<=38'));check('duplicate message visually removed',page.locator('#message').evaluate('e=>getComputedStyle(e).clipPath==="inset(50%)"'));r=page.locator('#pause').bounding_box();click('#pause');check('pause fixed location',page.locator('#pause').bounding_box()['x']==r['x'] and page.locator('#pause').bounding_box()['width']==r['width']);c=txt('#clock');tick(1100);check('paused clock frozen',txt('#clock')==c)
        check('paused status is visually hidden',page.locator('#liveState').evaluate('e=>getComputedStyle(e).clipPath==="inset(50%)"'))
        shot('18c-paused');click('#pause');check('resume',txt('#liveState')=='录制中');click('#liveCapture');apply();check('live screenshot mock', '未生成图片文件' in txt('#shotResult'));close();dialog_closed();click('#stop');check('saving phase',txt('#liveState')=='保存中…');shot('19b-saving');tick(850);check('mock success',vis('#result') and '未生成视频文件' in txt('#resultText'));shot('19-save-success');click('#resultAction');click('#openFolder');check('directory simulation','未访问文件系统' in txt('#folderInfo'));check('library mock row',count('.library-row')==1);shot('17-library');click('#videoTiles');check('tiles',page.locator('#videoRows').get_attribute('class')=='tiles');shot('17c-library-tiles');click('[data-preview="1"]');check('simulated playback preview',vis('#videoPreview'));click('#previewPlay');tick(300);check('playback advances',int(value('#previewSeek'))>0);click('#previewPlay');progress=value('#previewSeek');tick(500);check('playback pause',value('#previewSeek')==progress);fill('#previewSeek',70);check('playback seek',value('#previewSeek')=='70');shot('17d-library-preview');page.keyboard.press('Escape');check('escape returns library',vis('#videoRows'));click('#videoList');click('[data-rename="1"]');fill('#newVideoName','演示片段');apply();check('renamed record','演示片段' in txt('#videoRows'));fill('#videoSearch','not found');check('library search empty','无匹配' in txt('#videoRows'));fill('#videoSearch','演示');click('[data-delete="1"]');shot('17e-library-delete');close();check('delete cancel',count('.library-row')==1);click('[data-delete="1"]');apply();check('delete record',count('.library-row')==0);close();dialog_closed();click('#dismiss')
        check('auto stop reset to off',txt('#auto')=='自动停止：关')
        sel('#outcome','fail');click('#start');tick(3100);check('auto stop layout is identical',page.locator('#live').bounding_box()==timed_bounds);click('#stop');tick(850);check('mock save failure','失败' in txt('#resultText'));shot('19c-save-failure');click('#library');check('failure not listed',count('.library-row')==0);close();dialog_closed();click('#dismiss')
        sel('#outcome','ok');click('#auto');click('[data-limit="10"]');apply();dialog_closed();click('#start');tick(3100);tick(1000);click('#pause');tick(12000);check('auto stop excludes pause',txt('#liveState')=='已暂停');click('#pause');tick(10000);tick(850);check('auto stop finalizes',vis('#result') and '完成' in txt('#resultText'));click('#dismiss')
        # 390px viewport and equivalent 200% reflow from a 960 CSS px window.
        for width in [480,390,320]:
            page.set_viewport_size({'width':width,'height':760});check('main reflow '+str(width),page.evaluate('document.documentElement.scrollWidth<=innerWidth'));click('#audio');check('audio menu fits '+str(width),page.locator('#audioMenu').evaluate('e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}'));click('#audioSettings');check('dialog reflow '+str(width),page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));page.keyboard.press('Escape');dialog_closed();check('keyboard focus '+str(width),page.evaluate('document.activeElement.id')=='audio')
        page.set_viewport_size({'width':480,'height':760});shot('20-narrow');
        for entry in ['#source','#region','#audio','#camera','#auto','#capture','[data-tool=spot]','[data-tool=pen]','[data-tool=exclude]','[data-tool=water]','[data-tool=text]','[data-tool=keys]','[data-tool=timer]','#settings','#library']:
            click(entry)
            if entry=='#audio':click('#audioSettings')
            check('200% equivalent reflow '+entry,page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));page.keyboard.press('Escape');dialog_closed()
        click('#settings');shot('20b-narrow-settings');close();dialog_closed()
        page.set_viewport_size({'width':320,'height':420})
        click('#audio');check('320x420 audio menu remains inside viewport',page.locator('#audioMenu').evaluate('e=>{const r=e.getBoundingClientRect();return r.left>=8&&r.right<=innerWidth-8&&r.bottom<=innerHeight-8}'));shot('24-audio-menu-narrow');page.keyboard.press('Escape')
        click('#source');click('[data-mode="窗口"]');check('narrow source is a compact selectable list',count('.source-card .thumb')==0 and page.locator('.source-card').first.bounding_box()['height']<=54);shot('25-source-narrow');close();dialog_closed()
        click('#auto');check('narrow auto stop footer remains visible',page.locator('#applyDialog').evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight'));shot('26-auto-narrow');close();dialog_closed()
        for width in [480,390,320]:
            page.set_viewport_size({'width':width,'height':760});click('#region');check('region overlay narrow '+str(width),page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));click('[data-size="1280,720"]');shot('21-region-'+str(width));close();dialog_closed();click('#start');tick(3100);check('live narrow single row '+str(width),page.locator('#live').evaluate('e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().height<=60'));shot('22-live-'+str(width));click('#stop');tick(850);click('#dismiss')
        check('no JS errors',not errors)
        # Open and inventory every existing secondary entry on the same build.
        page.set_viewport_size({'width':1000,'height':760})
        reviews=[
            ('source','#source'),('region','#region'),('audio','#audio'),('camera','#camera'),('auto','#auto'),('capture','#capture'),
            ('spotlight','[data-tool=spot]'),('drawing','[data-tool=pen]'),('exclude','[data-tool=exclude]'),('watermark','[data-tool=water]'),
            ('prompter','[data-tool=text]'),('keys','[data-tool=keys]'),('scheduler','[data-tool=timer]'),('settings','#settings'),('library','#library')]
        for name,entry in reviews:
            click(entry)
            if name=='audio':
                shot('audit-audio-menu');click('#audioSettings')
            check('audit open '+name,vis('#dialog'))
            check('audit without horizontal overflow '+name,page.locator('#dialog').evaluate('el=>el.scrollWidth<=el.clientWidth+1'))
            shot('audit-'+name);page.keyboard.press('Escape');dialog_closed()
        page.set_viewport_size({'width':320,'height':550})
        tool('pen');check('unused drawing text does not waste a row',not vis('#drawTextRow'));sel('#drawTool','文字');check('drawing text appears when relevant',vis('#drawTextRow'))
        check('canvas has effective margins',page.locator('#drawCanvas').evaluate('e=>{const r=e.getBoundingClientRect(),d=e.closest("dialog").getBoundingClientRect();return r.left>d.left+8&&r.right<d.right-8}'));shot('27-drawing-narrow');page.locator('#addDraw').scroll_into_view_if_needed();check('narrow draw action reachable',page.locator('#addDraw').evaluate('e=>e.getBoundingClientRect().bottom<=e.closest("#dialogBody").getBoundingClientRect().bottom+1'));shot('27b-drawing-narrow-actions');close();dialog_closed()
        tool('text')
        check('prompter editor uses full content width',page.locator('#promptText').evaluate('e=>e.clientWidth>0&&e.getBoundingClientRect().width>=e.parentElement.clientWidth-1&&e.getBoundingClientRect().width>=e.closest("dialog").clientWidth*.80'))
        check('prompter actions remain available',page.locator('#applyDialog').evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight'));shot('28-prompter-narrow');page.locator('#promptRun').scroll_into_view_if_needed();check('narrow prompter preview action reachable',page.locator('#promptRun').evaluate('e=>e.getBoundingClientRect().bottom<=e.closest("#dialogBody").getBoundingClientRect().bottom+1'));shot('28b-prompter-narrow-controls');close();dialog_closed()
        click('#library');check('current recordings fit narrow',page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));close();dialog_closed()
        # Keep the R1.2 keyboard regressions on the R1.3 dialogs and transport.
        page.set_viewport_size({'width':1000,'height':760})
        camera=page.get_by_role('button',name='摄像头',exact=True)
        check('camera name is stable when enabled',camera.count()==1 and camera.get_attribute('aria-pressed')=='true')
        camera.focus();page.keyboard.press('Space');press('#camEnabled',False);apply();dialog_closed()
        check('camera name is stable when disabled',camera.count()==1 and camera.get_attribute('aria-pressed')=='false' and focus_id()=='camera')
        check('screenshot command has no pressed state',page.locator('[data-tool=shot]').get_attribute('aria-pressed') is None)
        click('#source');click('[data-mode="窗口"]');fill('#sourceSearch','无匹配');page.keyboard.press('Escape');dialog_closed()
        check('Escape on a source search field closes the picker in one press',focus_id()=='source')
        click('#source');click('#regionChoice');check('region entry focuses movable selection',focus_id()=='selection')
        for direction in ('n','s','e','w','nw','ne','sw','se'):
            resize_to_edge(direction)
        page.keyboard.press('Escape');dialog_closed();check('region returns focus to source',focus_id()=='source')
        page.set_viewport_size({'width':320,'height':420})
        check('expanded tools fit at 320 CSS px',page.locator('[data-tool]').evaluate_all('(items) => items.every(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)'))
        page.locator('#source').focus();page.keyboard.press('Tab')
        check('region button has a visible keyboard focus ring',focus_id()=='region' and page.locator('#region').evaluate('(el) => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle === "solid"'))
        page.keyboard.press('Enter');check('short region dialog reflows',page.locator('#dialog').evaluate('(el) => el.scrollWidth <= el.clientWidth'))
        original_height=value('#coordh');fill('#coordh',1081);page.locator('#applyDialog').focus();page.keyboard.press('Enter')
        height=page.locator('#coordh')
        check('invalid height has focus, description and visible ring',focus_id()=='coordh' and height.get_attribute('aria-invalid')=='true' and height.get_attribute('aria-describedby')=='regionError' and height.evaluate('(el) => el.matches(":focus-visible")'))
        check('invalid field, error and actions stay visible together',page.locator('#dialog').evaluate('''dialog => {
            const field = dialog.querySelector('#coordh').getBoundingClientRect();
            const error = dialog.querySelector('#regionError').getBoundingClientRect();
            const apply = dialog.querySelector('#applyDialog').getBoundingClientRect();
            return field.top >= 0 && field.bottom <= error.top && error.height > 0 && error.bottom <= apply.top && apply.bottom <= innerHeight;
        }'''))
        shot('21-region-keyboard-error-320');fill('#coordh',original_height)
        check('fixing height clears the validation state',height.get_attribute('aria-invalid') is None and not txt('#regionError'))
        apply();dialog_closed();check('region confirmation remains reachable',focus_id()=='region')
        click('#start');tick(3100);check('countdown completion keeps focus on Stop',focus_id()=='stop')
        page.keyboard.press('Enter');check('saving moves focus to the visible status',focus_id()=='liveState' and page.locator('#liveState').evaluate('(el) => el.getBoundingClientRect().width > 1'));tick(850)
        check('save result action receives focus',focus_id()=='resultAction');shot('22-save-result-keyboard-320')
        click('#dismiss');click('#settings');sel('#prefCountdown','0');apply();dialog_closed()
        click('#start');check('immediate start focuses Stop',txt('#liveState')=='录制中' and focus_id()=='stop');click('#stop');tick(850)
        click('#dismiss');page.set_viewport_size({'width':480,'height':380});click('#settings')
        for kind,controls in [('recording',('prefFps','prefQuality','prefResolution','pointer','prefCountdown')),('storage',('prefFormat','prefFolder')),('shortcuts',('prefHotkey',))]:
            click('#prefs-tab-'+kind)
            for control in controls:
                page.keyboard.press('Tab')
                check('settings focus unobscured '+control,focus_id()==control and page.evaluate("""() => {
                    const field = document.activeElement.getBoundingClientRect();
                    const body = document.querySelector('#dialogBody').getBoundingClientRect();
                    const actions = document.querySelector('#dialogActions').getBoundingClientRect();
                    return field.top >= body.top && field.bottom <= body.bottom && field.bottom < actions.top;
                }"""))
                if control=='prefFolder':
                    shot('23-settings-keyboard-480')
        page.keyboard.press('Escape');dialog_closed();check('settings returns keyboard focus',focus_id()=='settings')
        page.set_viewport_size({'width':320,'height':550})
        click('#settings');click('#prefs-tab-recording');page.keyboard.press('ArrowRight')
        check('keyboard switches settings tabs',focus_id()=='prefs-tab-storage' and vis('#prefs-panel-storage') and not vis('#prefs-panel-recording'))
        fill('#prefFolder','');click('#prefs-tab-shortcuts');apply()
        check('invalid folder sends focus to storage',focus_id()=='prefFolder' and txt('#settingsError')=='请输入保存目录。');fill('#prefFolder','影片 / OpenDesk')
        click('#prefs-tab-shortcuts');check('shortcut editor fits 320px',page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1'));shot('16c-shortcuts-narrow')
        click('#prefHotkey');page.keyboard.press('Control+Shift+r')
        check('browser reload binding rejected','浏览器组合' in txt('#shortcutMessage') and vis('#dialog'));shot('16d-shortcut-conflict')
        page.keyboard.press('Control+Alt+p');check('duplicate binding rejected','暂停 / 继续' in txt('#shortcutMessage'))
        page.keyboard.press('Escape');check('first Escape only cancels capture',vis('#dialog') and txt('#prefHotkey')=='Ctrl+Alt+R')
        click('#prefHotkey');page.keyboard.press('Control+Alt+k');check('capture records staged chord',txt('#prefHotkey')=='Ctrl+Alt+K')
        close();dialog_closed()
        click('#settings');click('#prefs-tab-shortcuts');check('Cancel discards shortcut draft',txt('#prefHotkey')=='Ctrl+Alt+R')
        click('#prefHotkey');page.keyboard.press('Control+Alt+k');apply();dialog_closed()
        check('applied shortcut updates tooltip semantics',page.locator('#start').get_attribute('aria-keyshortcuts')=='Control+Alt+K')
        page.keyboard.press('Control+Alt+k');check('custom shortcut starts',txt('#liveState')=='录制中')
        page.keyboard.press('Control+Alt+p');check('shortcut pauses',txt('#liveState')=='已暂停');page.keyboard.press('Control+Alt+p');check('same shortcut resumes',txt('#liveState')=='录制中')
        page.keyboard.press('Control+Alt+i');check('shortcut opens screenshot in recording',vis('#shotPreview'));close();dialog_closed()
        page.keyboard.press('Control+Alt+k');check('same shortcut stops',txt('#liveState')=='保存中…');tick(850);click('#dismiss')
        click('#settings');click('#prefs-tab-shortcuts');click('[data-clear-shortcut="record"]');apply();dialog_closed()
        page.keyboard.press('Control+Alt+k');check('clear stops binding',not vis('#live') and page.locator('#start').get_attribute('aria-keyshortcuts') is None)
        click('#settings');click('#prefs-tab-shortcuts');click('#resetShortcuts');apply();dialog_closed()
        check('reset restores defaults',page.locator('#start').get_attribute('aria-keyshortcuts')=='Control+Alt+R')
        click('#library');fill('#videoSearch','测试');page.keyboard.press('Control+Alt+r');check('active modal prevents recorder shortcut',not vis('#live') and vis('#videoSearch'));close();dialog_closed()
        check('keyboard regressions have no JS errors',not errors)
        all_passed=True
    finally:
        summary={'all_passed':all_passed,'passed':len(checks),'checks':checks,'screenshots':shots,'page_errors':errors,'chromium':b.version,'sha256':hashlib.sha256(f.read_bytes()).hexdigest()};(out/'test-results.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
        cards=''.join('<figure><a href="'+html.escape(name)+'"><img loading="lazy" src="'+html.escape(name)+'" alt="'+html.escape(name)+'"></a><figcaption>'+html.escape(name)+'</figcaption></figure>' for name in shots)
        (out/'index.html').write_text('<!doctype html><meta charset="utf-8"><title>Screen Recorder UI evidence</title><style>body{font:15px system-ui;background:#151619;color:#eee;padding:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}figure{margin:0;background:#24262a;padding:10px;border-radius:8px}img{width:100%;height:auto}a{color:#a4e5d7}</style><h1>Screen Recorder UI · 实际浏览器截图</h1><p>'+str(len(checks))+' assertions; all_passed='+str(all_passed)+' · '+summary['sha256']+'</p><p><a href="test-results.json">测试结果 JSON</a></p><main>'+cards+'</main>',encoding='utf-8')
        print(json.dumps(summary,ensure_ascii=False,indent=2));b.close()
