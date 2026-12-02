from playwright.sync_api import sync_playwright
from pathlib import Path
import json, os, shutil
f=Path(__file__).resolve().with_name('index.html');html=f.read_text();out=Path(os.environ.get('OD_UI_EVIDENCE',str(f.parents[3]/'.runtime/tests/screen-recorder-ui')));out.mkdir(parents=True,exist_ok=True);checks=[]
def check(name,v=True):
 assert v,name; checks.append(name)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium') or None,args=['--no-sandbox']);page=b.new_page(viewport={'width':960,'height':590});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(html);page.screenshot(path=str(out/'01-default.png'))
 click=lambda s:page.locator(s).click(); txt=lambda s:page.locator(s).inner_text(); vis=lambda s:page.locator(s).is_visible();
 check('default',vis('#start') and not vis('#advanced') and not vis('#live'))
 click('#expand');check('expanded',vis('#advanced') and page.locator('[data-tool]').count()==8);page.screenshot(path=str(out/'02-expanded.png'))
 click('#audio');page.locator('#sys').uncheck();click('#applyDialog');check('independent audio',txt('#audioSub')=='仅麦克风');click('#camera');check('camera toggle',page.locator('#camera').get_attribute('aria-pressed')=='true');click('#camera')
 camera = page.get_by_role('button', name='摄像头', exact=True)
 check('camera has an accessible name independent of its state',camera.count()==1 and camera.get_attribute('aria-pressed')=='false')
 camera.focus();page.keyboard.press('Space');check('camera keeps its accessible name when pressed',camera.count()==1 and camera.get_attribute('aria-pressed')=='true' and txt('#cameraSub')=='已开启（模拟）');page.keyboard.press('Space')
 click('#source');click('#windowChoice');check('window source',txt('#sourceText').startswith('窗口'))
 click('#source');click('#regionChoice');check('region gives focus to coordinates',page.locator('#coordx').evaluate('(el) => el === document.activeElement'));page.keyboard.press('Escape');check('region restores source chooser focus',not vis('#dialog') and page.evaluate('document.activeElement.id')=='source')
 click('#source');click('#regionChoice');page.locator('#coordw').wait_for();page.locator('#coordw').fill('2000');click('#applyDialog');check('reject invalid area',vis('#dialog') and txt('#regionError') and page.locator('#coordw').get_attribute('aria-describedby')=='regionError')
 width = page.locator('#coordw')
 check('invalid region submission focuses and marks its invalid field',page.evaluate('document.activeElement.id')=='coordw' and width.get_attribute('aria-invalid')=='true')
 width.fill('1280');check('fixing the area clears the field and dialog error',width.get_attribute('aria-invalid') is None and not txt('#regionError'))
 page.screenshot(path=str(out/'03-region.png'));click('#applyDialog');check('confirm area',txt('#sourceText').startswith('区域') and txt('#regionSub')=='1280 × 720')
 click('#region');page.locator('#coordw').fill('600');click('#cancelDialog');check('cancel area preserves previous',txt('#regionSub')=='1280 × 720')
 click('#region');box=page.locator('#screen').bounding_box();page.mouse.move(box['x']+50,box['y']+40);page.mouse.down();page.mouse.move(box['x']+300,box['y']+180,steps=4);page.mouse.up();click('#applyDialog');check('drag region',txt('#regionSub')!='1280 × 720')
 for k in ['spot','pen','exclude','water','text','keys','timer']:
  click('[data-tool="'+k+'"]');page.locator('#toolEnabled').check();
  if k in ('water','text'):page.locator('#toolValue').fill('测试内容')
  if k=='timer':page.locator('#toolValue').fill('2099-01-01T09:00')
  click('#applyDialog');check('advanced '+k,page.locator('[data-tool="'+k+'"]').get_attribute('aria-pressed')=='true')
 click('#capture');check('no fake screenshot', '没有生成图片文件' in txt('#message'));check('screenshot is a momentary action',page.locator('[data-tool=shot]').get_attribute('aria-pressed') is None)
 click('#settings');page.locator('#prefFps').select_option('60');click('#applyDialog');check('settings sync',page.locator('#fps').input_value()=='60')
 click('#start');click('#stop');check('countdown cancel',vis('#start') and not vis('#result'))
 click('#start');page.locator('#live[data-phase=recording]').wait_for();check('compact active width',page.locator('.panel').bounding_box()['width']<=550);check('keyboard stays on stop after countdown',page.locator('#stop').evaluate('(el) => el === document.activeElement'));page.screenshot(path=str(out/'04-recording.png'));click('#liveCapture');check('active screenshot is mock','没有生成图片文件' in txt('#message'));click('#pause');c=txt('#clock');page.wait_for_timeout(1100);check('paused clock frozen',txt('#clock')==c and txt('#liveState')=='已暂停');page.screenshot(path=str(out/'05-paused.png'));click('#pause');check('resume',txt('#liveState')=='录制中');click('#stop');check('saving retains a visible focus target',page.locator('#liveState').evaluate('(el) => el === document.activeElement'));page.locator('#result').wait_for();check('success only mock', '未生成视频文件' in txt('#resultText'));page.screenshot(path=str(out/'06-success.png'));click('#resultAction');check('library mock entry',page.locator('.library-row').count()==1);click('#cancelDialog');click('#dismiss');
 page.locator('#outcome').select_option('fail');click('#start');page.locator('#live[data-phase=recording]').wait_for();click('#stop');page.locator('#result').wait_for();check('failure path','失败' in txt('#resultText'));page.screenshot(path=str(out/'07-failure.png'));click('#library');check('failure not listed',page.locator('.library-row').count()==1);click('#cancelDialog');click('#dismiss')
 # Browser virtual clock verifies automatic stop without real capture.
 page.clock.install();page.locator('#outcome').select_option('ok');click('#auto');page.locator('#limit').select_option('10');click('#applyDialog');click('#start');page.clock.run_for(3100);check('auto starts',txt('#liveState')=='录制中');page.clock.run_for(10100);page.clock.run_for(600);check('auto stop',vis('#result') and '完成' in txt('#resultText'));click('#dismiss')
 check('no JS errors',not errors)
 # Narrow viewport and keyboard focus.
 page.set_viewport_size({'width':390,'height':780});check('no horizontal overflow',page.evaluate('document.documentElement.scrollWidth<=innerWidth'));page.screenshot(path=str(out/'08-narrow.png'));click('#audio');page.keyboard.press('Escape');check('escape and focus restoration',not vis('#dialog') and page.evaluate('document.activeElement.id')=='audio');
 # A 640px viewport at 200% has 320 CSS pixels available for layout.
 page.set_viewport_size({'width':320,'height':420})
 check('expanded tools reflow at 320 CSS px',page.locator('[data-tool]').evaluate_all('(items) => items.every(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)'))
 page.locator('#source').focus();page.keyboard.press('Tab');check('keyboard focus ring is visible',page.locator('#region').evaluate('(el) => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle === "solid"'))
 page.keyboard.press('Enter');check('region dialog reflows',page.locator('#dialog').evaluate('(el) => el.scrollWidth <= el.clientWidth'));page.screenshot(path=str(out/'09-region-320.png'))
 original_height = page.locator('#coordh').input_value();page.locator('#coordh').fill('1081');page.locator('#applyDialog').focus();page.keyboard.press('Enter')
 check('keyboard reaches and highlights the invalid height in a narrow dialog',page.evaluate('document.activeElement.id')=='coordh' and page.locator('#coordh').evaluate('(field) => field.matches(":focus-visible")'))
 check('narrow dialog displays both the error and invalid field without manual scrolling',page.locator('#dialog').evaluate('''dialog => {
   const field = dialog.querySelector('#coordh').getBoundingClientRect();
   const body = dialog.querySelector('#dialogBody').getBoundingClientRect();
   const error = dialog.querySelector('#regionError').getBoundingClientRect();
   const actions = dialog.querySelector('#dialogActions').getBoundingClientRect();
   return field.top >= body.top + 4 && field.bottom <= body.bottom - 4 && error.height > 0 && error.top >= body.bottom && error.bottom <= actions.top;
 }'''))
 page.screenshot(path=str(out/'10-region-error-320.png'));page.locator('#coordh').fill(original_height);click('#applyDialog');check('region confirmation remains reachable',not vis('#dialog'))
 b.close()
print(json.dumps({'passed':len(checks),'checks':checks},ensure_ascii=False,indent=2));(out/'test-results.json').write_text(json.dumps({'passed':len(checks),'checks':checks},ensure_ascii=False,indent=2)+'\n')
