"""Category defaults and history drilldown on phone screens. All API data is synthetic."""
import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright, expect

url = os.getenv('URL', 'http://127.0.0.1:18787/')
today = datetime.now(ZoneInfo('Asia/Shanghai')).date()
recent = (today - timedelta(days=3)).isoformat()
old = (today - timedelta(days=370)).isoformat()
birth = (today - timedelta(days=400)).isoformat()

def entry(kind, day, time='08:00', **extra):
    at = f'{day}T{time}:00'
    return dict(id=kind+at.replace(':','-'), type=kind, startAt=at, endAt=at, **extra)

def samples():
    rows = [entry('vaccine',old,'00:00',vaccineName='乙肝疫苗',vaccineDose='第一针',dateOnly=True),
            entry('vaccine',recent,'09:30',vaccineName='五联疫苗',vaccineDose='第二针'),
            entry('vaccine',recent,'14:10',vaccineName='乙肝疫苗',vaccineDose='第二针')]
    for day in [today.isoformat(),old]:
        rows.extend([entry('feeding',day,feedingMethod='bottle',amountMl=95),entry('sleep',day),
                     entry('diaper',day),entry('growth',day,heightCm=65,weightKg=8),
                     entry('checkup',day,note='体检'),entry('medication',day,medicationName='维生素 B3')])
    return sorted(rows,key=lambda r:r['startAt'])

with sync_playwright() as pw:
    for engine in (pw.webkit,pw.chromium):
        browser=engine.launch(headless=True,**({'channel':'chrome'} if engine==pw.chromium else {}))
        page=browser.new_page(viewport={'width':430,'height':932},is_mobile=True,has_touch=True,
                              locale='zh-CN',timezone_id='Asia/Shanghai',service_workers='block')
        page.set_default_timeout(6500)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        records=samples()
        def api(route):
            req=route.request
            if '/api/session' in req.url:
                current=dict(id='b',profile=dict(name='云朵',birthDate=birth),records=records,turns=[])
                return route.fulfill(json=dict(user=dict(id='u',username='test'),babies=[current],current=current,model='test'))
            if '/records/' in req.url and req.method=='PUT':
                r=next(r for r in records if r['id']==req.url.split('/')[-1])
                r.update(req.post_data_json)
                return route.fulfill(json=r)
            errors.append('unexpected '+req.method)
            route.abort()
        page.route('**/api/**',api)
        page.goto(url)
        loc=page.locator
        loc('.bottom-nav [data-view=records]').tap()
        def select(kind):
            loc(f'[data-filter="{kind}"]').tap()
            expect(loc(f'[data-filter="{kind}"]')).to_have_attribute('aria-pressed','true')
        def history():
            expect(loc('#record-date-title')).to_have_text('全部日期')
            expect(loc('#record-date-full')).to_contain_text('3 条')
            expect(loc('#record-summary-strip')).to_be_hidden()
            expect(loc('#previous-day')).to_be_hidden()
            expect(loc('.record-day')).to_have_count(2)
            expect(loc('.record-row.vaccine')).to_have_count(3)
            expect(loc('.record-day time').first).to_have_attribute('datetime',recent)
            expect(loc('.record-day time').last).to_have_attribute('datetime',old)
            expect(loc('.record-day time').last).to_contain_text(old[:4]+'年')
            expect(loc('.record-row.vaccine .record-time strong')).to_have_text(['14:10','09:30','时间未填'])
            expect(loc('.record-day').last).to_contain_text('乙肝疫苗 · 第一针')
        for w,h in [(430,932),(320,640),(375,812),(390,844)]:
            page.set_viewport_size({'width':w,'height':h})
            select('vaccine')
            history()
            if w==430 and os.getenv('RANGE_SHOT'):
                page.screenshot(path=os.environ['RANGE_SHOT']+'-'+engine.name+'.png')
            assert loc('#view-records').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            loc('.record-day-heading').first.tap()
            expect(loc('.record-row.vaccine')).to_have_count(2)
            expect(loc('#record-summary-strip')).to_be_visible()
            expect(loc('#record-scope')).to_have_text('全部日期')
            assert loc('#view-records').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            loc('#record-scope').tap()
            history()
            loc('#record-scope').tap()
            expect(loc('#record-date-title')).to_have_text('今天')
            expect(loc('.record-row')).to_have_count(0)
            loc('#record-scope').tap()
            for rare,daily in [('growth','feeding'),('checkup','sleep'),('medication','diaper')]:
                select(rare)
                expect(loc('.record-day')).to_have_count(2)
                select(daily)
                expect(loc('#record-date-title')).to_have_text('今天')
                expect(loc('#record-summary-strip')).to_contain_text('95')
                expect(loc('.record-row')).to_have_count(1)
                expect(loc('.record-row.'+daily)).to_have_count(1)
                expect(loc('#record-scope')).to_be_hidden()
        select('other')
        expect(loc('.timeline-day-empty')).to_contain_text('已查看全部日期')
        select('vaccine')
        loc('.record-day .record-card').last.tap()
        expect(loc('#field-date')).to_have_value(old)
        loc('#field-vaccine-name').fill('测试疫苗')
        loc('#record-form button[type=submit]').tap()
        expect(loc('#record-dialog')).not_to_be_visible()
        expect(loc('.record-day')).to_have_count(2)
        expect(loc('.record-row.vaccine').last).to_contain_text('测试疫苗')
        loc('.records-page .page-intro [data-action=add-record]').tap()
        expect(loc('#field-date')).to_have_value(today.isoformat())
        expect(loc('#field-vaccine-name')).to_be_visible()
        loc('#close-dialog').tap()
        assert not errors, errors
        print(engine.name,'PASS daily defaults, year-spanning groups, date drilldown, empty history, edit and add')
        browser.close()
