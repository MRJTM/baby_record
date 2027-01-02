"""Portrait daily report using synthetic data and an accelerated Beijing clock."""
import os
from datetime import date,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

base=os.getenv('URL','http://127.0.0.1:18843/')
day=date(2027,1,1)
records=[]
def entry(n,kind,start,end=None,**fields):
    dt=str(day-timedelta(days=n))+'T'
    records.append(dict(id='r'+str(len(records)),type=kind,startAt=dt+start,endAt=dt+(end or start),**fields))

for n in [0,1,2,4,5]:
    for a,b in [('00:00','03:40'),('04:10','06:50'),('08:40','09:35'),('11:00','12:40'),('14:20','15:00'),('16:20','17:05'),('20:00','23:30')]:
        entry(n,'sleep',a,b)
    for t in ['03:45','07:30','10:00','13:15','16:05','19:15','23:35']:
        entry(n,'feeding',t,feedingMethod='bottle',amountMl=100-n*3)
    for t in ['04:00','09:45','15:00','17:20','20:00','23:50']:
        entry(n,'diaper',t,diaperKind='mixed')
entry(0,'vaccine','00:00',dateOnly=True,vaccineName='测试接种')
entry(-1,'feeding','01:00','01:15',feedingMethod='breast')
baby=dict(id='b',profile=dict(name='朵朵',birthDate='2026-10-18'),turns=[],records=records,
          morning=dict(date='2027-01-01',metrics=dict(milk=700)))
with sync_playwright() as p:
 for engine in [p.webkit,p.chromium]:
    br=engine.launch(headless=True,**({'channel':'chrome'} if engine==p.chromium else {}))
    page=br.new_page(viewport={'width':430,'height':932},is_mobile=True,has_touch=True,timezone_id='America/Los_Angeles',locale='zh-CN',service_workers='block')
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/api/session*',lambda r:r.fulfill(json=dict(user=dict(id='u',username='test'),babies=[baby],current=baby)))
    page.route('**/api/babies/b?view=daily',lambda r:r.fulfill(json=baby))
    page.clock.install(time='2027-01-01T23:59:15Z')
    page.goto(base+'#analytics')
    panel=page.locator('#daily-panel')
    expect(panel).to_have_attribute('data-date','2026-12-31')
    page.clock.fast_forward(62000)
    expect(panel).to_have_attribute('data-date','2027-01-01')
    expect(panel).to_contain_text('云端已生成')
    expect(panel.locator('.daily-row')).to_have_count(4)
    expect(panel.locator('.pin.feed')).to_have_count(7)
    expect(panel.locator('.daily-untimed')).to_contain_text('1 项')
    expect(panel.locator('.daily-strip')).to_contain_text('700ml')
    expect(panel.locator('.daily-review')).to_contain_text('500–750')
    expect(panel.locator('.daily-review')).to_contain_text('14–17')
    for width in [320,375,390,430]:
        page.set_viewport_size({'width':width,'height':932})
        page.wait_for_timeout(120)
        assert page.evaluate('document.querySelector("#view-analytics").scrollWidth<=innerWidth && document.querySelector("#daily-panel").scrollWidth<=document.querySelector("#daily-panel").clientWidth+1'),width
    def shot(name):
        if engine==p.webkit and os.getenv('SHOTS'):
            page.screenshot(path=Path(os.environ['SHOTS'])/(name+'.png'))
    shot('日报')
    panel.locator('.daily-row summary').first.tap()
    expect(panel.locator('details[open] .daily-list')).to_contain_text('03:45')
    panel.locator('.daily-row summary').first.tap()
    panel.get_by_text('今天',exact=True).tap()
    expect(panel).to_contain_text('明天北京时间')
    expect(panel.locator('.daily-strip')).to_contain_text('亲喂 1 次')
    panel.get_by_text('昨日日报',exact=True).tap()
    page.locator('.daily-review').evaluate('e=>e.scrollIntoView()')
    page.wait_for_timeout(200)
    shot('评价')
    expect(page.locator('.chart-point')).to_have_count(5)
    page.locator('[data-metric="sleep"]').tap()
    expect(page.locator('.chart-point')).to_have_count(5)
    for n in [14,30,7]:
        page.locator('[data-range="'+str(n)+'"]').tap()
        expect(page.locator('[data-trend-date]')).to_have_count(n)
    page.locator('.daily-heading').evaluate('e=>e.scrollIntoView()')
    page.wait_for_timeout(200)
    shot('趋势')
    page.locator('[data-trend-date="2026-12-29"]').tap()
    expect(panel).to_have_attribute('data-date','2026-12-29')
    expect(panel).to_contain_text('缺少记录')
    assert not errors,errors
    print(engine.name,'PASS date rollover, 4 portrait widths, details, trends, gaps')
    br.close()
