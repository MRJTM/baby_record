"""Mobile UI regression with mock speech events and a synthetic session. No mic access."""

from playwright.sync_api import sync_playwright, expect
import os

url = os.environ.get("URL", "http://127.0.0.1:18787/")
with sync_playwright() as pw:
    for browser in [pw.webkit, pw.chromium]:
        br = browser.launch(
            headless=True, **({"channel": "chrome"} if browser == pw.chromium else {})
        )
        page = br.new_page(
            viewport={"width": 430, "height": 932},
            is_mobile=True,
            has_touch=True,
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
            service_workers="block",
        )
        page.set_default_timeout(6500)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route(
            "**/api/session*",
            lambda route: route.fulfill(
                json={
                    "user": {"id": "u", "username": "test"},
                    "babies": [{"id": "b", "profile": {"name": "云朵"}}],
                    "current": {
                        "id": "b",
                        "profile": {"name": "云朵", "birthDate": "2026-10-01"},
                        "records": [],
                        "turns": [
                            {
                                "id": "t1",
                                "question": "今天睡了多久？",
                                "reply": " " * 37,
                                "threadId": "t",
                                "time": "2026-10-01T16:00:00",
                            }
                        ],
                    },
                    "model": "test",
                }
            ),
        )
        page.add_init_script("""window.sessions=[]; window.fakeSpeech=class {
          constructor(){window.sessions.push(this);window.last=this;this.aborts=0}
          start(){ if (window.failStart) throw Error('startup'); }
          stop(){this.stopped=true}
          abort(){this.aborts++}
          result(text){this.onresult({results:{length:1,0:[{transcript:text}]}})}
        };
        Object.defineProperty(window,'SpeechRecognition',{configurable:true,writable:true,value:undefined});
        Object.defineProperty(window,'webkitSpeechRecognition',{configurable:true,writable:true,value:window.fakeSpeech});
        Object.defineProperty(navigator,'standalone',{value:true});
        """)
        sent = []

        def answer(route):
            turn = route.request.post_data_json
            sent.append(turn["text"])
            reply = (
                "🍼 **今天的奶量** 是 ==95 ml==。👨‍👩‍👧\n"
                "- 瓶喂\n- 亲喂\n1. 先记录\n\n2. 再查看\n"
                "| 日期 | 喂养次数 | 瓶喂 | 睡眠 | 尿布 | 备注 |\n"
                "|:---|---:|---|---|---|---|\n"
                "| 今天 | **1 次** | 95 ml | 暂无 | 暂无 | 待补充 |\n"
                "<img src=x onerror=alert(1)>"
            )
            route.fulfill(
                json={**turn, "question": turn["text"], "reply": reply, "record": None}
            )

        page.route("**/api/babies/b/agent", answer)
        page.goto(url)
        mic = page.locator("#voice-button")
        entry = page.locator("#chat-input")
        js = page.evaluate
        expect(mic).to_be_visible()
        expect(
            page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')
        ).to_have_attribute("content", "default")

        def phase(s):
            expect(mic).to_have_attribute("data-phase", s)

        def hold():
            box = mic.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.down()
            phase("starting")
            js("last.onstart()")
            phase("listening")

        def released():
            phase("idle")
            assert js("last.aborts>0 && !last.stopped")
            expect(entry).not_to_be_focused()

        def nav():
            return js("""()=>{const n=document.querySelector('.bottom-nav').getBoundingClientRect();
                return [n.bottom,innerHeight,scrollY,...Array.from(document.querySelectorAll('.bottom-nav button'),b=>b.getBoundingClientRect().top)]}""")

        baseline = nav()
        assert baseline[:3] == [932, 932, 0], baseline
        expect(page.locator("#view-agent #day-overview, #view-agent #today-summary")).to_have_count(0)
        expect(page.locator(".user .message-avatar")).to_have_accessible_name("我")
        assert page.locator("#messages").bounding_box()["height"] >= 630
        page.locator("[data-ask-again]").tap()
        expect(entry).to_have_value("今天睡了多久？")
        entry.fill("刚才")
        mic.tap()
        released()
        js('last.onaudiostart();last.result("迟到");last.onend()')
        assert js("last.aborts>=2")
        expect(entry).to_have_value("刚才")
        hold()
        js('last.result("瓶");last.result("瓶喂95毫升")')
        expect(entry).to_have_value("刚才，瓶喂95毫升")
        assert js("last.interimResults && last.aborts===0")
        assert nav() == baseline
        page.mouse.up()
        released()
        js('last.result("不能覆盖");last.onend()')
        expect(entry).to_have_value("刚才，瓶喂95毫升")
        assert not sent
        page.locator(".composer-button.send").tap()
        rich = page.locator(".assistant .message-content").last
        expect(rich.locator("mark")).to_have_text("95 ml")
        expect(rich.locator("strong")).to_have_count(2)
        expect(rich.locator("ol")).to_have_count(1)
        expect(rich.locator("ol li")).to_have_count(2)
        expect(rich.locator("ul li")).to_have_count(2)
        expect(rich.locator("table td")).to_have_count(6)
        expect(rich.locator("img")).to_have_count(0)
        expect(rich).to_contain_text("👨‍👩‍👧")
        assert sent == ["刚才，瓶喂95毫升"]
        assert js("""Array.from(document.querySelectorAll('.message.user')).every(row =>
            row.querySelector('.message-avatar').getBoundingClientRect().left >=
            row.querySelector('.message-content').getBoundingClientRect().right)""")
        assert nav() == baseline
        assert rich.locator(".reply-table").evaluate("e=>e.scrollWidth>e.clientWidth")
        # Every path must actively abort. The fake intentionally never sends end.
        for event in [
            "blur",
            "pagehide",
            "freeze",
            "visibilitychange",
            "pointercancel",
            "lostpointercapture",
            "move",
        ]:
            hold()
            if event == "move":
                page.mouse.move(10, 40)
            elif event in ["pointercancel", "lostpointercapture"]:
                mic.dispatch_event(event, {"pointerId": js("state.voice.pointerId")})
            elif event == "visibilitychange":
                js(
                    "Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden"
                )
            else:
                js(
                    "e=>(e==='freeze'?document:window).dispatchEvent(new Event(e))",
                    event,
                )
            released()
            page.mouse.up()
            assert nav() == baseline
        hold()
        js('last.onerror({error:"not-allowed"});last.onend()')
        page.mouse.up()
        released()
        expect(page.locator("#voice-status")).to_contain_text("权限")
        js("window.failStart=true")
        mic.tap()
        released()
        js("window.failStart=false")
        hold()
        js("last.result('睡着了');document.querySelector('.mobile-baby').click()")
        page.mouse.up()
        released()
        js("last.result('不应写到另一份档案')")
        expect(entry).to_have_value("睡着了")
        page.locator("#account [data-close]").tap()
        hold()
        js('document.querySelector("#new-chat").click()')
        page.mouse.up()
        released()
        expect(entry).to_have_value("")
        # Simulate an on-screen keyboard and iOS reporting a stale offset at blur.
        entry.focus()
        js("""()=>{const v=visualViewport;
          for (const [key,value] of Object.entries({height:520,offsetTop:42,scale:1}))
            Object.defineProperty(v,key,{configurable:true,value});
          v.dispatchEvent(new Event('resize'))}""")
        expect(page.locator(".bottom-nav")).to_be_hidden()
        entry.blur()
        expect(page.locator(".bottom-nav")).to_be_visible()
        js(
            """()=>{const v=visualViewport;delete v.height;delete v.offsetTop;delete v.scale;v.dispatchEvent(new Event('resize'))}"""
        )
        assert nav() == baseline
        assert js("!document.documentElement.style.getPropertyValue('--visible-top')")
        for view in ["records", "analytics", "agent"]:
            page.locator('.bottom-nav [data-view="' + view + '"]').tap()
            if view == "records":
                expect(page.locator("#record-summary-strip .strip-item")).to_have_count(4)
                expect(page.locator("#record-summary-strip")).to_be_in_viewport()
            assert nav() == baseline
        js("window.webkitSpeechRecognition=undefined")
        mic.tap()
        expect(entry).not_to_be_focused()
        expect(page.locator("#voice-status")).to_contain_text("不支持")
        for w, h in [(320, 640), (375, 812), (390, 844), (430, 932)]:
            page.set_viewport_size({"width": w, "height": h})
            assert js("document.documentElement.scrollWidth<=innerWidth")
            assert nav()[:3] == [h, h, 0], nav()
            assert js("""Array.from(document.querySelectorAll('.bottom-nav button')).every(b => {
              const box = b.getBoundingClientRect()
              return box.height >= 44 && box.bottom === innerHeight
            })""")
            assert js("""document.querySelector('.composer').getBoundingClientRect().bottom <=
              document.querySelector('.bottom-nav').getBoundingClientRect().top""")
            assert (
                mic.bounding_box()["width"] >= 44 and mic.bounding_box()["height"] >= 44
            )
        assert not errors, errors
        print(
            browser.name,
            "PASS: release, interruption, stale events, send, rich text, keyboard, nav",
            baseline,
            flush=True,
        )
        br.close()
