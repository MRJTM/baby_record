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
        page.add_init_script("""localStorage.setItem('baby_record_voice_mode','system');
        Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'});
        window.speechWorkers=0;
        const RealWorker=window.Worker;
        window.Worker=class extends RealWorker {
          constructor(url,options) { super(url,options);if(String(url).includes('speech/')) window.speechWorkers++; }
        };
        window.sessions=[]; window.fakeSpeech=class {
          constructor(){window.sessions.push(this);window.last=this;this.aborts=0}
          start(){ if (window.failStart) throw Error('startup'); }
          stop(){this.stopped=true;if(window.failStop) throw Error('stop')}
          abort(){this.aborts++}
          result(text,isFinal=false){this.onresult({results:[Object.assign([{transcript:text}],{isFinal})]})}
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
        expect(page.locator("#speech-mode")).to_have_value("system")
        assert js('speechWorkers===0')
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
            js("last.onstart();last.onaudiostart()")
            phase("listening")

        def aborted():
            phase("idle")
            assert js("last.aborts>0 && !last.stopped")
            expect(entry).not_to_be_focused()

        def finish():
            page.mouse.up()
            phase("finishing")
            expect(mic).to_have_attribute("aria-pressed","false")
            assert js("last.stopped && !last.aborts")
            expect(entry).not_to_be_focused()
            assert nav() == baseline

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
        aborted()
        js('last.onaudiostart();last.result("迟到");last.onend()')
        assert js("last.aborts>=2")
        expect(entry).to_have_value("刚才")
        # A short utterance may have no partial result until after the release.
        hold()
        finish()
        expect(page.locator("#voice-status")).to_contain_text("转成文字")
        expect(page.locator(".composer-button.send")).to_be_disabled()
        assert not sent
        js('last.onaudioend();last.result("瓶喂95毫升",true);last.onend()')
        phase("idle")
        expect(entry).to_have_value("刚才，瓶喂95毫升")
        assert js("last.aborts===0")
        if browser == pw.chromium:
            # Exercise real touch/pointer capture and a small drift past the edge.
            entry.fill("")
            touch = page.context.new_cdp_session(page)
            box = mic.bounding_box()
            x, y = box["x"] + box["width"], box["y"] + box["height"] / 2
            def finger(kind, points):
                touch.send("Input.dispatchTouchEvent", {"type":kind, "touchPoints":points})

            finger("touchStart", [{"x":x-12, "y":y}])
            phase("starting")
            js("last.onstart()")
            phase("starting")
            js("last.onaudiostart()")
            phase("listening")
            finger("touchMove", [{"x":x+6, "y":y}])
            phase("listening")
            finger("touchMove", [{"x":x+23, "y":y+5}])
            phase("listening")
            finger("touchEnd", [])
            phase("finishing")
            assert js("last.stopped && !last.aborts")
            js('last.onaudioend();last.result("刚才喝了奶",true);last.onend()')
            expect(entry).to_have_value("刚才喝了奶")
            expect(entry).not_to_be_focused()
            touch.detach()
        entry.fill("刚才")
        hold()
        js('last.result("瓶");last.result("瓶喂九十")')
        expect(entry).to_have_value("刚才，瓶喂九十")
        assert js("last.interimResults && last.aborts===0 && !last.stopped && speechWorkers===0")
        phase("listening")
        assert nav() == baseline
        finish()
        # A tap during final decoding must never send an interim number.
        expect(page.locator(".composer-button.send")).to_be_disabled()
        js("document.querySelector('#chat-form').requestSubmit()")
        assert not sent
        js('last.result("瓶喂95毫升",true);last.onend()')
        expect(page.locator(".composer-button.send")).to_be_enabled()
        phase("idle")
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
        # Dictation composes at the caret or replaces the selected quantity.
        entry.fill("宝宝喝了九十毫升")
        entry.evaluate("e=>e.setSelectionRange(4,6)")
        hold()
        js('last.result("一百");last.result("一百二")')
        expect(entry).to_have_value("宝宝喝了一百二毫升")
        finish()
        js('last.result("一百二十",true);last.onend()')
        expect(entry).to_have_value("宝宝喝了一百二十毫升")
        assert entry.evaluate("e=>e.selectionStart===8 && e.selectionEnd===8")
        entry.evaluate("e=>e.setSelectionRange(2,2)")
        hold()
        finish()
        js('last.result("刚才",true);last.onend()')
        expect(entry).to_have_value("宝宝刚才喝了一百二十毫升")
        expect(entry).not_to_be_focused()
        assert sent == ["刚才，瓶喂95毫升"]
        entry.fill("")
        entry.blur()
        # Keep a queued final result after end, but isolate it from the next press.
        hold()
        finish()
        js('last.onend();last.result("睡醒了",true)')
        phase("idle")
        expect(entry).to_have_value("睡醒了")
        entry.fill("")
        hold()
        finish()
        js("window.previous=last")
        hold()
        js('previous.result("不能串到下一次",true);previous.onend()')
        assert js("previous.aborts===1")
        expect(entry).to_have_value("")
        finish()
        entry.fill("手动改字")
        js('last.result("不能覆盖改字",true);last.onend()')
        expect(entry).to_have_value("手动改字")
        entry.fill("")
        hold()
        finish()
        js("window.dispatchEvent(new Event('pagehide'))")
        phase("idle")
        assert js("last.aborts===1")
        js('last.result("不能写入后台",true);last.onend()')
        expect(entry).to_have_value("")
        # Safari may send only touchend or touchcancel for a captured finger.
        for terminal in ("touchend", "touchcancel"):
            mic.dispatch_event("pointerdown", {"pointerId": 456, "pointerType": "touch", "button": 0, "isPrimary": True})
            js("last.onaudiostart()")
            phase("listening")
            js("type=>window.dispatchEvent(Object.assign(new Event(type), {touches:[]}))",terminal)
            if terminal=="touchend":
                phase("finishing")
                assert js("last.stopped")
                js('last.result("松手结束",true);last.onend()')
                expect(entry).to_have_value("松手结束")
                entry.fill("")
                entry.blur()
            else:
                aborted()
            phase("idle")
        # On a second press Safari can report an interruption during
        # stop(), ahead of an already queued transcript. Do not abort twice.
        hold()
        js('last.result("宝宝醒了")')
        finish()
        js('last.result("宝宝醒了",true);last.onend()')
        hold()
        js("""() => {last.stop=function(){
            this.stopped=true;
            this.onerror({error:'aborted'});
            this.onend();
        }}""")
        page.mouse.up()
        js('last.result("换了一次尿布",true)')
        expect(entry).to_have_value("宝宝醒了，换了一次尿布")
        assert js("last.aborts===0 && last.stopped")
        phase("idle")
        assert sent == ["刚才，瓶喂95毫升"]
        entry.fill("")
        entry.blur()
        hold()
        finish()
        js('last.onerror({error:"aborted"});last.onend()')
        phase("idle")
        expect(entry).to_have_value("")
        expect(page.locator("#voice-status")).to_contain_text("没有返回文字")
        assert js("last.aborts===0")
        hold()
        js('last.result("刚刚")')
        finish()
        js('last.onerror({error:"aborted"});last.onend()')
        phase("idle")
        expect(entry).to_have_value("刚刚")
        entry.fill("")
        entry.blur()
        # A stuck stop must fall back to abort even if no end event ever arrives.
        hold()
        finish()
        phase("idle")
        assert js("last.aborts===1")
        expect(page.locator("#voice-status")).to_contain_text("没有识别到文字")
        hold()
        js("window.failStop=true")
        page.mouse.up()
        phase("idle")
        assert js("last.aborts===1")
        js("window.failStop=false")
        # Interruptions during capture must abort without waiting for a transcript.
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
            aborted()
            page.mouse.up()
            assert nav() == baseline
        hold()
        js('last.onerror({error:"not-allowed"});last.onend()')
        page.mouse.up()
        aborted()
        expect(page.locator("#voice-status")).to_contain_text("权限")
        js("window.failStart=true")
        mic.tap()
        aborted()
        js("window.failStart=false")
        hold()
        js("last.result('睡着了');document.querySelector('.mobile-baby').click()")
        page.mouse.up()
        aborted()
        js("last.result('不应写到另一份档案')")
        expect(entry).to_have_value("睡着了")
        page.locator("#account [data-close]").tap()
        hold()
        js('document.querySelector("#new-chat").click()')
        page.mouse.up()
        aborted()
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
        # A save from the composer must supersede a stale day and category.
        def tab(name):
            page.locator(f'.bottom-nav [data-view="{name}"]').tap()

        def stale_filters():
            tab("records")
            page.locator("#previous-day").tap()
            page.locator('[data-filter="sleep"]').tap()
            tab("agent")

        def saved_event(route):
            turn = route.request.post_data_json
            record = {
                "id": "feed", "type": "feeding", "feedingMethod": "bottle",
                "amountMl": 95, "startAt": "2026-10-01T08:00:00", "endAt": "2026-10-01T08:00:00",
            }
            route.fulfill(json={**turn, "question": turn["text"], "reply": "已记录",
                                "recordId": record["id"], "record": record})

        page.route("**/api/babies/b/agent", saved_event)
        stale_filters()
        entry.fill("10月1日早上8点瓶喂95毫升")
        page.locator(".composer-button.send").tap()
        expect(page.locator(".parsed-record time")).to_have_text("2026-10-01")
        tab("records")
        expect(page.locator('[data-filter="all"]')).to_have_class("active")
        expect(page.locator('[data-edit-record="feed"]')).to_be_in_viewport()
        expect(page.locator("#record-summary-strip")).to_contain_text("95")
        page.locator('[data-filter="sleep"]').tap()
        page.locator('[data-action="show-all"]').tap()
        expect(page.locator(".record-card")).to_have_count(1)
        stale_filters()
        page.locator('[data-open-record="feed"]').tap()
        expect(page.locator("#field-date")).to_have_value("2026-10-01")
        page.locator("#close-dialog").tap()
        expect(page.locator('[data-edit-record="feed"]')).to_be_in_viewport()
        assert not errors, errors
        print(
            browser.name,
            "PASS: release, delayed transcript, interruption, timeout, stale events, send, rich text, keyboard, nav, record links",
            baseline,
            flush=True,
        )
        br.close()
