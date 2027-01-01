"""Check mobile journal cards, edit and filters. Intercept every app request."""
import os
from playwright.sync_api import sync_playwright, expect

url = os.getenv('URL','http://127.0.0.1:18787/')
profile = {'name':'云朵','birthDate':'2026-01-01'}
with sync_playwright() as pw:
    for engine in (pw.webkit,pw.chromium):
        browser=engine.launch(headless=True,**({'channel':'chrome'} if engine==pw.chromium else {}))
        page=browser.new_page(viewport={'width':430,'height':932},locale='zh-CN',timezone_id='Asia/Shanghai',
                              has_touch=True,is_mobile=True,service_workers='block')
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        def item(kind,time,note):
            stamp='2026-10-03T'+(time or '00:00')+':00'
            return dict(id=kind,type=kind,startAt=stamp,endAt=stamp,note=note,dateOnly=not time,source='agent')
        records=[item('vaccine','09:30','10月3日上午9点半，接种乙肝疫苗第二针'),
                 item('checkup','','体检结果，身高60cm，体重9斤，头围40cm，医生说发育正常。'),
                 item('other','14:12','第一次独立翻身 <img src=x>')]
        records.append(item('medication','08:15','宝宝吃了维生素 B3'))
        records[3].update(medicationName='维生素 B3',medicationDose='一粒')
        records[0].update(vaccineName='乙肝疫苗',vaccineDose='第二针')
        def api(route):
            req=route.request
            if '/api/session' in req.url:
                turn=dict(id='t',threadId='th',question='补记宝宝的几件事',reply='已保存',
                          recordId='other',recordIds=[r['id'] for r in records],time='2026-10-03T15:01:02')
                current=dict(id='b',profile=profile,records=records,turns=[turn])
                return route.fulfill(json=dict(user={'id':'u','username':'test'},babies=[current],current=current,model='test'))
            if req.url.endswith('/records/medication') and req.method=='PUT':
                records[3].update(req.post_data_json)
                return route.fulfill(json=records[3])
            if req.url.endswith('/records/vaccine') and req.method=='PUT':
                records[0].update(req.post_data_json)
                return route.fulfill(json=records[0])
            if req.url.endswith('/records/checkup') and req.method=='PUT':
                records[1].update(req.post_data_json)
                return route.fulfill(json=records[1])
            errors.append(req.method+' unexpected API')
            route.abort()
        page.route('**/api/**',api)
        page.goto(url)
        loc=page.locator
        expect(loc('.journal-preview')).to_have_count(4)
        expect(loc('.journal-preview').first).to_contain_text('09:30')
        expect(loc('.journal-preview strong').first).to_contain_text('乙肝疫苗 · 第二针')
        expect(loc('.journal-preview').nth(1)).to_contain_text('时间未填')
        expect(loc('.journal-preview img')).to_have_count(0)
        loc('[data-open-record="checkup"]').tap()
        expect(loc('#field-start')).to_have_value('')
        expect(loc('#field-date')).to_have_value('2026-10-03')
        expect(loc('#field-note')).to_have_value(records[1]['note'])
        expect(loc('#end-field')).to_be_hidden()
        loc('#field-start').fill('11:45')
        loc('#field-note').fill('头围更正为41cm')
        loc('#record-form button[type=submit]').tap()
        expect(loc('#record-dialog')).not_to_be_visible()
        expect(loc('.record-row.checkup')).to_contain_text('11:45')
        assert not records[1]['dateOnly'] and records[1]['startAt']==records[1]['endAt']
        expect(loc('.record-row.checkup')).to_contain_text('41cm')
        for width,height in [(320,640),(375,812),(390,844),(430,932)]:
            page.set_viewport_size({'width':width,'height':height})
            for kind in ['vaccine','other','checkup','medication']:
                loc(f'[data-filter="{kind}"]').tap()
                expect(loc('.record-row')).to_have_count(1)
                expect(loc('.record-row.'+kind)).to_contain_text(records[['vaccine','checkup','other','medication'].index(kind)]['note'])
            assert page.evaluate("""['#record-filters','#view-records'].every(s=>{
              let el=document.querySelector(s);return el.scrollWidth<=el.clientWidth+1})""")
            loc('[data-filter=all]').tap()
            if os.getenv('JOURNAL_SHOT') and width==430:
                page.screenshot(path=os.environ['JOURNAL_SHOT']+'-'+engine.name+'.png')
            loc('[data-edit-record="vaccine"]').tap()
            expect(loc('#field-start')).to_have_value('09:30')
            expect(loc('#field-vaccine-name')).to_have_value('乙肝疫苗')
            expect(loc('#field-vaccine-dose')).to_have_value('第二针')
            expect(loc('#field-vaccine-name')).to_be_visible()
            assert loc('#record-dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            loc('#close-dialog').tap()
            loc('[data-edit-record="medication"]').tap()
            expect(loc('#field-medication-name')).to_have_value('维生素 B3')
            expect(loc('#field-medication-dose')).to_have_value('一粒')
            expect(loc('#end-field')).to_be_hidden()
            assert loc('#record-dialog').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            loc('#close-dialog').tap()
        loc('[data-edit-record="vaccine"]').tap()
        loc('#field-vaccine-name').fill('五联疫苗')
        loc('#field-vaccine-dose').fill('第一针')
        loc('#field-note').fill('')
        loc('#record-form button[type=submit]').tap()
        expect(loc('.record-row.vaccine h3')).to_have_text('五联疫苗 · 第一针')
        loc('[data-edit-record="medication"]').tap()
        loc('#field-medication-name').fill('维生素 D4')
        loc('#field-medication-dose').fill('')
        loc('#field-note').fill('')
        loc('#record-form button[type=submit]').tap()
        expect(loc('.record-row.medication h3')).to_have_text('维生素 D4')
        assert records[3]['medicationDose'] is None
        page.reload()
        expect(loc('.journal-preview strong').last).to_contain_text('维生素 D4')
        expect(loc('.journal-preview strong').first).to_contain_text('五联疫苗 · 第一针')
        expect(loc('.journal-preview').nth(1)).to_contain_text('41cm')
        assert not errors, errors
        print(engine.name,'PASS records, date-only, edit, reload, narrow layouts',flush=True)
        browser.close()
