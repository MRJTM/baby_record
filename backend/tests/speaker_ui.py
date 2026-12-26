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
            'user':{'id':'u','username':'demo'},'babies':[baby],'voiceSync':True,
            'current':dict(baby, records=[], turns=[], images=[])}))
        page.route('**/records/speaker?*',lambda r:r.fulfill(json={'rows':[]}))
        state = {'state':'idle','voiceChat':True}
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
                    assert data['voiceChat'] is True
                    state['voiceChat']=False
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
        expect(page.locator('#mi-scope')).to_contain_text('DeepSeek')
        expect(page.locator('#mi-action')).to_have_text('开启小漪语音记录')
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
        voice=[]
        def chat(route):
            route.fulfill(json={'rows':[], 'turns':voice})
        page.route('**/records/speaker?*',chat)
        page.locator('[data-view=agent]:visible').first.click()
        page.locator('#chat-input').fill('没发完的草稿')
        nap={'id':'nap','source':'xiaoai','type':'sleep','startAt':'2026-12-26T14:59:00','endAt':'2026-12-26T15:59:00','updatedAt':'1'}
        def push(i,q,reply,record):
            voice.append({'id':f'a10a100{i}-abcd-8000-aaaa-111111111111','threadId':'speaker-thread',
                'question':q,'reply':reply,'record':record,'recordId':record and record['id'],'time':f'2026-12-26T16:0{i}:00'})
        push(1,'宝宝刚才睡了一个小时','已记录睡眠 60 分钟',nap)
        expect(page.locator('#voice-thread')).to_be_visible()
        expect(page.locator('#chat-input')).to_have_value('没发完的草稿')
        page.locator('#chat-input').fill('')
        page.click('#voice-thread')
        expect(page.locator('#messages .user .message-content')).to_have_text('宝宝刚才睡了一个小时')
        push(2,'刚刚宝宝睡了一小时','没有重复计时',None)
        expect(page.locator('#messages')).to_contain_text('没有重复计时')
        nap.update(startAt='2026-12-26T15:29:00',updatedAt='2')
        push(3,'不对，是半小时','已更正为睡眠 30 分钟',nap)
        expect(page.locator('#messages')).to_contain_text('已更正为睡眠 30 分钟')
        expect(page.locator('#messages .user .message-meta')).to_have_count(3)
        expect(page.locator('#messages .parsed-record')).to_have_count(1)
        expect(page.locator('#messages .parsed-record')).to_contain_text('15:29')
        change={'id':'change','source':'xiaoai','type':'diaper','diaperKind':None,
                'startAt':'2026-12-26T16:20:56','endAt':'2026-12-26T16:20:56','updatedAt':'1'}
        push(4,'记录宝宝换了一次尿布','已记录 16:20 换尿布一次。',change)
        card=page.locator('#messages .parsed-record').last
        expect(card).to_contain_text('换尿布')
        expect(card).to_contain_text('1 次')
        card.get_by_role('button',name='查看记录').click()
        expect(page.locator('#diaper-kind .active')).to_have_text('只记换尿布')
        expect(page.locator('#field-start')).to_have_value('16:20')
        page.click('#cancel-record')
        page.goto(url.rstrip('/')+'/#speaker')
        expect(page.locator('#mi')).to_be_visible()
        assert not errors, errors
        page.close()
        print('speaker WebKit', width, 'OK')
    browser.close()
