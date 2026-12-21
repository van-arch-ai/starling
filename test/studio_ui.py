"""Exercise an isolated test workspace, never the delivered workspace."""
from playwright.sync_api import sync_playwright, expect
import subprocess, sys, atexit, tempfile
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8')
out=Path('tmp')
out.mkdir(exist_ok=True)
server=subprocess.Popen(["node","--experimental-transform-types","test/serve.mjs"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")
def stop():
    server.stdin.close()
    server.wait(timeout=12)
atexit.register(stop)
origin=next(line.strip()[7:] for line in server.stdout if line.startswith("ORIGIN="))
assert origin.startswith("http://127.0.0.1:")
with sync_playwright() as p:
    b=p.chromium.launch()
    t=b.new_page(viewport={"width":1360,"height":930})
    errors=[]
    t.on("pageerror",lambda e: errors.append(str(e)))
    t.on("console",lambda m: print(m.text[:100]) if m.type in ["warning","error"] else None)
    t.set_default_timeout(5500)
    def snap(name):
        t.screenshot(path=out/(name+".png"))
    def click(cmd,scope='',val=None):
        t.locator(scope+' [data-do="'+cmd+'"]'+('' if val is None else '[data-id="'+val+'"]')).first.click()
    def fill(name,value):
        t.locator('dialog [name="'+name+'"]').fill(value)
    def submit():
        t.locator('dialog footer .primary').click()
        expect(t.locator('dialog')).not_to_be_visible()

    def at(route):
        t.goto(origin+'/#'+route)
        expect(t.locator('main header')).to_be_visible()
        t.wait_for_timeout(130)
    def action(prefix,scope="main"):
        t.locator(scope+' [data-do^="'+prefix+'/"]').first.click()
    def pick(name,val):
        t.locator('dialog [name="'+name+'"]').select_option(val)

    try:
        at('issues')
        click('layout/table')
        expect(t.locator('.issuetable tbody tr').first).to_be_visible()
        snap('table')
        click('displayOptions')
        pick('group','priority')
        pick('sort','updated')
        t.locator('dialog [name=compact]').check()
        submit()
        click('layout/board')
        expect(t.locator('[data-group="priority"]').first).to_be_visible()
        click('floating','.top')
        expect(t.frame_locator('#floating iframe').locator('main header')).to_be_visible()
        click('floating','#floating')
        at('shortcuts')
        click('shortcut','header')
        fill('name','核对承诺')
        fill('body','请核对交付日期与负责人')
        submit()
        expect(t.locator('main')).to_contain_text('核对承诺')
        at('issues')
        click('new','header')
        fill('title','内部核对')
        submit()
        action('useShortcut')
        expect(t.locator('main')).to_contain_text('请核对交付日期与负责人')
        at('docs')
        click('doc','header')
        fill('title','上线承诺')
        fill('body','我们小组承诺周五前提交报告。')
        submit()
        expect(t.locator('.docbody')).to_be_visible()
        other=b.new_page()
        other.on('pageerror',lambda e:errors.append(str(e)))
        other.goto(t.url)
        other.locator('[data-do^="editLive/"]').click()
        action('editLive')
        expect(t.locator('.peers')).to_contain_text('第 ')
        other.locator('#draft').fill('我们小组承诺周五前提交报告。\\n验收人是林工。')
        expect(t.locator('#draft')).to_have_value('我们小组承诺周五前提交报告。\\n验收人是林工。')
        snap('live')
        t.locator('#draft').fill('新版本')
        other.locator('#draft').fill('不同版本')
        loser=t
        for _ in range(30):
            if other.locator('.conflict').count():
                loser=other
                break
            if t.locator('.conflict').count():break
            t.wait_for_timeout(130)
        expect(loser.locator('.conflict')).to_be_visible()
        loser.locator('#draft').fill('合并保留两份承诺')
        loser.locator('[data-do="mergeLive"]').click()
        for page in [t,other]:
            expect(page.locator('#draft')).to_have_value('合并保留两份承诺')
            page.locator('[data-do="leaveLive"]').click()
            expect(page.locator('dialog')).not_to_be_visible()
        other.close()
        expect(t.locator('.docbody')).to_contain_text('合并保留两份承诺')
        action('editLive')
        t.context.set_offline(True)
        t.locator('#draft').fill('验收人：林工')
        expect(t.locator('.saved')).to_contain_text('保存未确认')
        with t.expect_download() as event:
            click('downloadDraft','dialog')
        assert Path(event.value.path()).read_text(encoding='utf8')=='验收人：林工'
        t.context.set_offline(False)
        t.locator('#draft').press('Control+Enter')
        expect(t.locator('dialog')).not_to_be_visible()
        expect(t.locator('.docbody')).to_contain_text('验收人：林工')
        action('docIssue')
        fill('title','确认上线时的验收人')
        fill('intent','验收人：张工\n先核对记录\n然后通知相关人')
        pick('assignee','graph')
        t.locator('dialog details summary').first.click()
        t.locator('dialog [name=dispatch]').check()
        submit()
        expect(t.locator('.answer .evidence').first).to_contain_text('验收人：林工',timeout=10500)
        t.locator('.answer .decision').first.scroll_into_view_if_needed()
        snap('evidence')
        t.locator('.answer .decision').first.click()
        fill('answer','林工负责初验，张工负责交付验收。')
        submit()
        action('split')
        t.locator('dialog [name=chain]').check()
        submit()
        expect(t.locator('.paper')).to_contain_text('子任务 ·')
        for width in (390,320):
            t.set_viewport_size({'width':width,'height':844})
            for key in ['issues','inbox','chat','kb','team']:
                t.locator('.mobilebar a[href="#'+key+'"]').click()
                expect(t.locator('main header')).to_be_visible()
                t.wait_for_timeout(150)
                assert t.evaluate('document.documentElement.scrollWidth <= innerWidth'),(key,width)
                if key=='issues':snap('phone'+str(width))
        assert not errors,errors
        print('PASS table, grouping, floating chat, shared shortcuts, live editing, offline draft, GoA evidence, splitting and mobile navigation')
    except:
        print(t.url,errors,t.locator('#toast').inner_text(),t.locator('dialog .error').all_text_contents())
        snap('studio-problem')
        raise
    finally:
        b.close()
