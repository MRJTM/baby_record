"""Touch interactions with an intercepted session, real audio decoding and a fast clock."""
import os
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as pw:
    for browser in (pw.webkit,pw.chromium):
        br=browser.launch(headless=True,**({'channel':'chrome'} if browser==pw.chromium else {}))
        pg=br.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
        pg.set_default_timeout(8500)
        pg.clock.install()
        errors=[]
        writes=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        pg.on('request',lambda r:writes.append(r.method) if r.method=='POST' else None)
        baby=dict(id='b',profile=dict(name='测试',birthDate='2026-12-01'),records=[],turns=[])
        pg.route('**/api/session*',lambda r:r.fulfill(json=dict(current=baby,user=dict(id='u',username='test'),babies=[baby])))
        rows=[dict(id='043',title='趴趴时间',terms=['练趴'],min=0,max=3,skill='大运动能力'),
              dict(id='412',title='纸的世界',terms=[],min=4,max=6,skill='精细运动能力',caution='纸张易撕碎')]
        family=[]
        pg.route('**/api/lessons?library=1',lambda r:r.fulfill(json=dict(lessons=rows,sounds=family)))
        pg.route('**/api/lessons/covers*',lambda r:r.fulfill(json={key:dict(cover='/icon-180.png',video='/demo.mp4') for key in ['043','412']}))
        pg.route('**/api/lessons/043',lambda r:r.fulfill(json=dict(video='/demo.mp4',frames=[dict(at=2,image='/icon-180.png')])))
        pg.route('**/api/lessons/412',lambda r:r.fulfill(json=dict(video='/demo.mp4',frames=[])))
        pg.route('**/demo.mp4',lambda r:r.fulfill(status=404))
        pg.goto(os.environ.get('URL','http://127.0.0.1:18842/')+'#toolbox')
        expect(pg.locator('[data-video]')).to_have_count(2)
        pg.locator('[data-group="精细动作"]').tap()
        expect(pg.locator('[data-video]')).to_have_count(1)
        expect(pg.locator('[data-video="412"]')).to_contain_text('请勿跟做')
        expect(pg.locator('[data-video="412"] img')).to_have_count(1)
        # Observe the actual tap handler before the media server responds.
        pg.evaluate("""() => {
          window.actions=[];
          const play=HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play=function(){
            if(this.tagName==='VIDEO') actions.push([this.getAttribute('src'),window.inTap]);
            return play.call(this);
          };
          document.addEventListener('click',()=>window.inTap=true,true);
          document.addEventListener('click',()=>window.inTap=false);
        }""")
        pg.locator('[data-video="412"]').tap()
        expect(pg.locator('.tool-warning')).to_be_visible()
        assert pg.evaluate("actions")==[['/demo.mp4',True]]
        pg.locator('[data-dismiss]').tap()
        pg.locator('#tools-query').fill('抬头')
        expect(pg.locator('[data-video="043"] img')).to_have_count(1)
        pg.locator('[data-video="043"]').tap()
        assert pg.evaluate("actions")==[['/demo.mp4',True]]*2
        expect(pg.locator('#tool-video .lesson-open')).to_have_count(0)
        expect(pg.locator('#tool-video .lesson > button')).to_contain_text('重试')
        pg.locator('[data-dismiss]').tap()
        pg.locator('#tools-query').fill('午睡')
        expect(pg.locator('[data-sound="white"]')).to_be_visible()
        for query,sid in [('羊水声','lull'),('流水声','brook'),('吹风机','dryer')]:
            pg.locator('#tools-query').fill(query)
            expect(pg.locator('[data-sound="'+sid+'"]')).to_be_visible()
        pg.locator('#tools-query').fill('子宫')
        expect(pg.locator('[data-sound="womb"]')).to_be_visible()
        pg.locator('#tools-query').fill('')
        expect(pg.locator('[data-sound]')).to_have_count(9)
        expect(pg.locator('[data-sound="hush"]')).to_have_count(0)
        expect(pg.locator('#view-toolbox a[href]')).to_have_count(0)
        expect(pg.locator('#tools-results')).not_to_contain_text('外部试听')
        pg.locator('.sound-sources summary').tap()
        expect(pg.locator('.sound-sources')).to_contain_text('CC0')
        pg.locator('.sound-sources summary').tap()
        for tag in ('em','small','span'):
            notes=pg.locator('.sound-guide '+tag).all_text_contents()
            assert len(notes)==9 and all(notes)
        status=pg.locator('#sound-status')
        audio_requests=[]
        pg.on('request',lambda r:audio_requests.append(r.url) if '.mp3' in r.url else None)
        for sid in ('rain','sea','soft','lull','brook','dryer'):
            button=pg.locator('[data-sound="'+sid+'"]')
            button.tap()
            expect(button.locator('i')).to_have_text('Ⅱ')
        pg.locator('[data-sound="womb"]').tap()
        expect(status).to_contain_text('剩余')
        pg.clock.fast_forward(181000)
        expect(status).to_have_text('定时关闭')
        pg.locator('[data-sound="white"]').tap()
        expect(status).to_contain_text('剩余')
        pg.clock.fast_forward(185000)
        expect(status).to_contain_text('剩余')
        pg.locator('#tools-audio select').select_option('5')
        pg.clock.fast_forward(301000)
        expect(status).to_have_text('定时关闭')
        pg.locator('[data-sound="shush"]').tap()
        expect(status).to_contain_text('剩余')
        pg.clock.fast_forward(185000)
        expect(status).to_contain_text('剩余')
        pg.locator('#sound-toggle').tap()
        expect(status).to_contain_text('已暂停')
        pg.locator('#sound-toggle').tap()
        expect(status).to_contain_text('剩余')
        origin=pg.evaluate('location.origin')
        assert set(audio_requests)=={origin+'/sound-'+sid+'.mp3' for sid in ('shush','womb','white','rain','sea','soft','lull','brook','dryer')}
        assert len(pg.context.pages)==1
        pg.locator('.bottom-nav [data-view=records]').tap()
        expect(status).to_have_text('定时关闭')
        family.extend(['pulse','water','hush'])
        pg.goto(os.environ.get('URL','http://127.0.0.1:18842/')+'#toolbox')
        pg.reload()
        pg.locator('#tools-query').fill('小红书')
        expect(pg.locator('[data-sound]')).to_have_count(3)
        expect(pg.locator('.sound-guide strong')).to_have_count(3)
        expect(pg.locator('#view-toolbox a[href]')).to_have_count(0)
        assert 'CC0' not in pg.locator('.sound-sources li').first.text_content()
        assert not writes and not errors,(writes,errors)
        br.close()
        print(browser.name,'PASS, single tap, retry, reference guard, search, nine public and three family sounds, no external links, audio tips, timers, pause and view transition')
