"""Mobile chat regression using a synthetic session and intercepted messages."""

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
        page.add_init_script("""
        Object.defineProperty(navigator,'standalone',{value:true});
        window.micCalls=0;
        Object.defineProperty(navigator,'mediaDevices',{value:{
          getUserMedia() { window.micCalls++; throw Error('unexpected capture'); }
        }});
        window.SpeechRecognition=window.webkitSpeechRecognition=class {
          constructor() { window.micCalls++; throw Error('unexpected dictation'); }
        };
        localStorage.setItem('baby_record_voice_mode','device');
        """)
        removed_assets = []
        page.on("request", lambda r: removed_assets.append(r.url) if "/speech/" in r.url or r.url.endswith(".wasm") else None)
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
        entry = page.locator("#chat-input")
        js = page.evaluate
        expect(entry).to_be_visible()
        expect(page.locator("#voice-button, #voice-panel, #speech-setting, #speech-preparation")).to_have_count(0)
        assert js("localStorage.getItem('baby_record_voice_mode')===null")
        expect(
            page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')
        ).to_have_attribute("content", "default")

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
        # Keyboard dictation inserts editable text. Committing a candidate
        # with Return must not accidentally submit an unfinished message.
        entry.fill("")
        page.keyboard.insert_text("刚才，瓶喂90毫升")
        entry.dispatch_event("keydown", {"key":"Enter", "isComposing":True})
        expect(entry).to_have_value("刚才，瓶喂90毫升")
        entry.fill("")
        page.keyboard.insert_text("刚才，瓶喂95毫升")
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
        expect(entry).to_have_value("")
        entry.fill("睡着了")
        page.locator(".mobile-baby").tap()
        expect(page.locator("#account")).to_be_visible()
        expect(entry).to_have_value("睡着了")
        page.locator("#account [data-close]").tap()
        page.locator("#attach-image").tap()
        expect(page.locator("#library")).to_be_visible()
        page.locator("#library [data-close]").first.tap()
        page.locator("#new-chat").tap()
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
            assert entry.bounding_box()["width"] >= w - 165
            for button in ["#attach-image", ".composer-button.send"]:
                box = page.locator(button).bounding_box()
                assert min(box["width"],box["height"]) >= 44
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
        entry.press("Enter")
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
        tab("agent")
        page.locator("#new-chat").first.tap()
        expect(page.locator("#quick-prompts button")).to_have_count(2)
        expect(page.locator("[data-prompt*='喂']")).to_have_count(0)
        before=len(sent)
        page.locator("#quick-prompts button").first.tap()
        expect(entry).to_have_value("现在适合跟宝宝玩什么早教游戏？")
        assert len(sent)==before
        # Render an older saved overview, including its original citation lines.
        legacy=(
            "成长手册 · 2个月 · 早教指南\n试试轮流说话。\n> 阶段参考　《测试》第20页\n"
            "### 语言 · 对话\n**怎么做**　轻声打招呼。等一等。\n**看什么**　有没有回应。\n"
            "书中插图 21-1 · 对话\n> 语言参考　第21页、第22页\n示范 011 · 00:10 · 互动\n"
            "### 认知 · 追视\n**怎么做**　看看玩具。\n**看什么**　视线变化。"
        )
        page.unroute("**/api/babies/b/agent")
        def overview(route):
            data=route.request.post_data_json
            assert data["submitted"] is True
            sent.append(data["text"])
            route.fulfill(json={**data,"question":data["text"],"reply":legacy})
        page.route("**/api/babies/b/agent",overview)
        page.route("**/api/book/figures/*",lambda route: route.fulfill(status=503,json={}))
        page.route("**/api/lessons/*",lambda route: route.fulfill(status=503,json={}))
        entry.fill("二月龄宝宝应该早教什么")
        page.locator(".composer-button.send").tap()
        guide=page.locator(".assistant .message-content").last
        expect(guide.locator(".guide-card")).to_have_count(2)
        expect(guide.locator("[data-figure]")).to_have_text("插图加载失败，点此重试")
        expect(guide.locator("[data-lesson]")).to_be_visible()
        assert "页" not in guide.text_content() and "《" not in guide.text_content()
        expect(page.locator("#quick-prompts")).to_be_hidden()
        expect(page.locator(".parsed-record,[data-recover-turn]")).to_have_count(0)
        expect(guide.locator("details[open]")).to_have_count(0)
        guide.locator("summary").first.tap()
        expect(guide.locator("details[open]")).to_contain_text("有没有回应")
        assert len(sent)==before+1 and sent[-1]=="二月龄宝宝应该早教什么"
        assert js("micCalls===0") and not removed_assets, removed_assets
        assert not errors, errors
        print(
            browser.name,
            "PASS: text input, send, rich text, keyboard, photos, nav, record links, no recording",
            baseline,
            flush=True,
        )
        br.close()
