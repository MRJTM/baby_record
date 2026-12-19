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
        page.add_init_script("""window.sessions=[];window.fakeSpeech=class {
     constructor(){window.sessions.push(this);window.last=this}
     start(){ if (window.failStart) throw Error('startup'); }
     stop(){this.stopped=true}
     abort(){this.aborted=true;this.onend?.()}
     result(text){this.onresult({results:{length:1,0:[{transcript:text}]}})}
   };
   Object.defineProperty(window,'SpeechRecognition',{configurable:true,writable:true,value:window.fakeSpeech});
   Object.defineProperty(window,'webkitSpeechRecognition',{configurable:true,writable:true,value:undefined});
  """)
        page.goto(url)
        # The fixture contains a blank historical response. Retrying must not send automatically.
        mic = page.locator("#voice-button")
        entry = page.locator("#chat-input")
        js = page.evaluate

        def phase(s):
            expect(mic).to_have_attribute("data-phase", s)

        def tap():
            mic.tap()

        def value(s):
            expect(entry).to_have_value(s)

        page.locator("[data-ask-again]").tap()
        value("今天睡了多久？")
        # A second tap cancels startup. Stale events cannot change the next draft.
        entry.fill("刚才")
        tap()
        phase("starting")
        tap()
        phase("idle")
        assert js("sessions.length==1 && last.aborted")
        tap()
        js('last.onstart();sessions[0].onend();sessions[0].result("旧结果")')
        phase("listening")
        value("刚才")
        js('last.result("瓶");last.result("瓶喂95毫升")')
        value("刚才，瓶喂95毫升")
        tap()
        phase("stopping")
        tap()
        assert js("sessions.length===2 && last.stopped")
        js('last.result("瓶喂九十五毫升");last.onend()')
        phase("idle")
        value("刚才，瓶喂九十五毫升")
        # Denied permission and synchronous start failures must leave the button usable.
        tap()
        js('last.onerror({error:"not-allowed"});last.onend()')
        phase("idle")
        expect(page.locator("#voice-status")).to_contain_text("权限")
        page.locator("#voice-keyboard").tap()
        expect(entry).to_be_focused()
        js("window.failStart=true")
        tap()
        phase("idle")
        expect(page.locator("#voice-status")).to_contain_text("启动失败")
        js("window.failStart=false")
        tap()
        js("last.onaudiostart()")
        phase("listening")
        entry.fill("自己键入")
        js('last.result("迟到的文字")')
        value("自己键入")
        phase("idle")
        tap()
        js("last.onstart()")
        page.locator(".mobile-baby").tap()
        js('last.result("错误的宝宝")')
        value("自己键入")
        phase("idle")
        page.locator("#account [data-close]").tap()
        tap()
        js("last.onstart()")
        page.locator("#new-chat").tap()
        js('last.result("上一对话")')
        value("")
        phase("idle")
        # If the browser never emits end, the stop watchdog must recover.
        tap()
        js("last.onstart()")
        tap()
        phase("stopping")
        phase("idle")
        tap()
        js('last.onstart();last.result("睡着了")')
        page.locator(".bottom-nav [data-view=records]").tap()
        assert js("last.aborted")
        page.locator(".bottom-nav [data-view=agent]").tap()
        value("睡着了")
        js("window.SpeechRecognition=undefined")
        tap()
        expect(entry).to_be_focused()
        expect(page.locator("#voice-status")).to_contain_text("听写")
        for w, h in [(320, 640), (375, 812), (390, 844), (430, 932)]:
            page.set_viewport_size({"width": w, "height": h})
            assert js("document.documentElement.scrollWidth<=innerWidth")
            assert (
                mic.bounding_box()["width"] >= 44 and mic.bounding_box()["height"] >= 44
            )
        assert not errors, errors
        print(
            browser.name,
            "PASS: historical blank, tap, stop, stale, permission, failed start, input, switch, timeout, keyboard",
            flush=True,
        )
        br.close()
