"""Mac bridge setup UI with synthetic data only. No login or real Xiaomi access."""
from playwright.sync_api import sync_playwright, expect
import os

url = os.environ.get('URL', 'http://127.0.0.1:18787/')
with sync_playwright() as pw:
    browser = pw.webkit.launch()
    for width in (320, 430):
        page = browser.new_page(viewport={'width': width, 'height': 932}, is_mobile=True,
                                has_touch=True, service_workers='block', locale='zh-CN')
        page.set_default_timeout(10000)
        page.set_default_navigation_timeout(40000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        confirmations = []
        def confirm(d):
            confirmations.append(d.message)
            if len(confirmations)==1:
                d.dismiss()
            else:
                d.accept()
        page.on('dialog', confirm)
        baby = {'id':'b', 'profile':{'name':'音箱测试', 'birthDate':'2026-01-01'}}
        page.route('**/api/session*', lambda r: r.fulfill(json={
            'user':{'id':'u','username':'demo'},'babies':[baby],
            'current':dict(baby, records=[], turns=[], images=[])}))
        state = {'state':'idle'}
        def speaker(r):
            if r.request.method == 'DELETE':
                state.clear()
                state.update(state='idle')
            elif r.request.method == 'POST':
                data = r.request.post_data_json
                assert data['baby'] == 'b'
                if data['action'] == 'login':
                    if state['state']=='scan':
                        assert data['id']=='id'
                        state.update(id='fresh', image='/icon-512.png')
                    else:
                        state.update(state='scan', baby='b', id='id', image='/icon-192.png', until=2500000000000)
                elif data['action']=='retryList':
                    assert data['id']=='fresh'
                    state.update(state='choose', devices=[{'key':'a','name':'卧室','hardware':'X8F'}])
                else:
                    assert data['devices'] == ['a']
                    state.update(state='active', until=1900000000000, checked=page_time)
            elif state['state'] == 'scan' and state['id']=='fresh':
                state.update(state='retryList')
            r.fulfill(json=state)
        page.route('**/api/local-speaker', speaker)
        page.goto(url, wait_until='domcontentloaded')
        page_time=page.evaluate('Date.now()')
        page.locator('[data-account]:visible').first.click()
        expect(page.locator('#mi-badge')).to_have_text('未配对')
        page.click('#open-speaker')
        expect(page.locator('#mi-pair-title')).to_have_text('未配对')
        expect(page.locator('#mi-target')).to_contain_text('音箱测试')
        page.click('#mi-action')
        expect(page.locator('#mi-qr')).to_be_visible()
        expect(page.locator('#mi-status')).to_contain_text('剩余')
        page.get_by_role('button',name='刷新二维码').click()
        expect(page.locator('#mi-qr')).to_have_attribute('src','/icon-512.png')
        page.get_by_role('button',name='重新获取音箱').click()
        page.check('#mi-devices input')
        expect(page.locator('#mi-pair-title')).to_have_text('已登录，待选音箱')
        page.click('#mi-action')
        expect(page.locator('#mi-pair-title')).to_have_text('配对成功')
        expect(page.locator('#mi-names')).to_contain_text('卧室 · X8F')
        expect(page.locator('#mi-sync')).to_have_text('连接正常')
        expect(page.locator('#mi-types')).to_contain_text('睡眠记录尚未启用')
        expect(page.locator('#mi-stop')).to_have_text('解除绑定')
        assert page.locator('#mi').evaluate('d=>d.scrollWidth<=d.clientWidth')
        page.locator('#mi [data-close]').click()
        page.locator('[data-account]:visible').first.click()
        expect(page.locator('#mi-badge')).to_have_text('已配对')
        state['error']='暂时无法读取音箱，正在重试。'
        state['supportsSleep']=True
        page.click('#open-speaker')
        expect(page.locator('#mi-pair-title')).to_have_text('已配对')
        expect(page.locator('#mi-sync')).to_have_text('同步重试中')
        expect(page.locator('#mi-types')).to_have_text('可记录瓶喂和睡眠')
        page.click('#mi-switch')
        assert state['state']=='active' and '扫码' in confirmations[0]
        page.click('#mi-switch')
        expect(page.locator('#mi-qr')).to_be_visible()
        assert state['state']=='scan'
        page.click('#mi-stop')
        expect(page.locator('#mi-action')).to_have_text('登录小米账号')
        page.locator('#mi [data-close]').click()
        # Simulate a new speaker event while the timeline remains open.
        polls = []
        def feed(route):
            from urllib.parse import parse_qs, urlparse
            day = parse_qs(urlparse(route.request.url).query)['day'][0]
            polls.append(day)
            row = {'id':'turn','threadId':'thread','recordId':'feed',
                   'question':'小爱音箱 · 瓶喂 135 毫升','reply':'已记录',
                   'time':day+'T14:42:05','record':{'id':'feed','source':'xiaoai',
                   'type':'feeding','feedingMethod':'bottle','note':'小爱音箱',
                   'startAt':day+'T14:42:01','endAt':day+'T14:42:01','amountMl':135}}
            sleep = dict(row, id='asleep', recordId='night', record={
                'id':'night','source':'xiaoai','type':'sleep','startAt':day+'T13:50:00','endAt':day+'T14:50:00'})
            route.fulfill(json={'rows':[] if len(polls)==1 else [row,sleep,dict(sleep,id='awake')]})
        page.route('**/records/speaker?*',feed)
        page.locator('[data-view=records]:visible').first.click()
        expect(page.locator('#records-timeline .record-card')).to_have_count(2)
        expect(page.locator('#records-timeline .record-row.sleep')).to_contain_text('13:50 入睡 · 14:50 醒来 · 小爱音箱')
        expect(page.locator('#records-timeline')).to_contain_text('135 毫升')
        assert len(polls)>=2
        page.goto(url.rstrip('/')+'/#speaker')
        expect(page.locator('#mi')).to_be_visible()
        assert not errors, errors
        page.close()
        print('speaker WebKit', width, 'OK')
    browser.close()
