"""Portrait regression with synthetic growth histories. No account or API writes."""
import os
from datetime import date

from playwright.sync_api import expect, sync_playwright


def check(page, sex, birth, measurements):
    records = [
        dict(type="growth", id=str(i), startAt=date+"T09:10:00", endAt=date+"T09:10:00",
             heightCm=height, weightKg=weight)
        for i, (date, height, weight) in enumerate(measurements)
    ]
    profile = dict(name="云朵", sex=sex, birthDate=birth)
    turns = []
    if len(records) >= 2:
        turns.append(dict(id="t",threadId="group",question="补录生长测量",reply="已保存两条",
                          time="2026-12-22T09:10:00",recordIds=["0","1"],recordId="1"))
    baby = dict(id="b", profile=profile, turns=turns, records=records)
    page.unroute("**/api/session*")
    page.route("**/api/session*", lambda r: r.fulfill(json=dict(
        user=dict(id="u", username="test"), babies=[baby], current=baby)))
    page.goto("about:blank")
    page.goto(os.getenv("URL", "http://127.0.0.1:18787/")+"#analytics")
    expect(page.locator("#growth-panel h3")).to_be_visible()
    if not measurements:
        expect(page.locator(".growth-dot")).to_have_count(0)
        return
    if turns:
        page.locator('.bottom-nav [data-view="agent"]').tap()
        expect(page.locator(".message.assistant .parsed-record")).to_have_count(2)
        expect(page.locator(".parsed-record time")).to_have_text([m[0] for m in measurements[:2]])
        page.locator('[data-open-record="0"]').tap()
        expect(page.locator("#field-date")).to_have_value(measurements[0][0])
        page.locator("#close-dialog").tap()
        page.locator('.bottom-nav [data-view="analytics"]').tap()
    for metric, index in [("heightCm", 1), ("weightKg", 2)]:
        page.locator('[data-growth-metric="'+metric+'"]').tap()
        points = [m for m in measurements if m[index] is not None]
        expect(page.locator(".growth-dot")).to_have_count(len(points))
        if not points:
            continue
        expect(page.locator('[data-growth-metric="'+metric+'"] time')).to_have_text(points[-1][0])
        age = (date.fromisoformat(points[0][0])-date.fromisoformat(birth)).days
        expect(page.locator(".growth-median")).to_have_count(1 if sex and age <= 1856 else 0)
        if not sex:
            expect(page.locator(".growth-info")).to_contain_text("性别")
        for width in (320, 375, 390, 430):
            page.set_viewport_size({"width": width, "height": 932})
            page.wait_for_timeout(220)
            expect(page.locator(".growth-plot svg")).to_be_visible()
            chart = page.locator(".growth-plot svg").bounding_box()
            assert chart["height"] > 140 and chart["width"] > 240, chart
            assert page.evaluate("document.querySelector('#view-analytics').scrollWidth<=innerWidth")
        if os.getenv("GROWTH_SHOT") and sex == "女":
            page.screenshot(path=os.environ["GROWTH_SHOT"]+"-"+metric+".png")
        if len(points)>1:
            dates=page.locator(".growth-dates")
            initial=dates.inner_text()
            page.locator('[data-zoom="in"]').tap()
            expect(dates).not_to_have_text(initial)
            zoomed=dates.inner_text()
            box=page.locator(".growth-plot").bounding_box()
            x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
            page.mouse.move(x,y)
            page.mouse.down()
            page.mouse.move(x+64,y,steps=6)
            page.mouse.up()
            expect(dates).not_to_have_text(zoomed)
            page.locator('[data-zoom="fit"]').tap()
            expect(dates).to_have_text(initial)
            if page.context.browser.browser_type.name == "chromium":
                dev = page.context.new_cdp_session(page)
                for gap in (30, 40, 60, 85, 115):
                    dev.send("Input.dispatchTouchEvent", {
                        "type": "touchStart" if gap == 30 else "touchMove",
                        "touchPoints": [{"id": i, "x": x+offset, "y": y} for i, offset in enumerate((-gap, gap))],
                    })
                dev.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
                dev.detach()
                expect(dates).not_to_have_text(initial)
                page.locator('[data-zoom="fit"]').tap()
                expect(dates).to_have_text(initial)
            page.locator('.growth-rail input').first.press('ArrowRight')
            expect(dates).not_to_have_text(initial)
            page.locator('[data-zoom="fit"]').tap()
            expect(page.locator(".growth-dot")).to_have_count(len(points))


with sync_playwright() as pw:
    for engine in (pw.webkit, pw.chromium):
        browser = engine.launch(headless=True, **({"channel": "chrome"} if engine == pw.chromium else {}))
        page = browser.new_page(viewport={"width": 430, "height": 932}, is_mobile=True, has_touch=True,
                                locale="zh-CN", timezone_id="Asia/Shanghai", service_workers="block")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        history = [("2026-09-04", 49.5, 3.2), ("2026-10-10", 54.4, 4.1),
                   ("2026-11-03", 57.2, 5.2), ("2026-12-20", 60, None), ("2026-12-22", None, 6.2)]
        check(page, "女", "2026-09-04", history)
        expect(page.locator(".growth-info")).to_contain_text("女宝 · 109 日龄")
        check(page, "", "2026-09-04", history)
        check(page, "男", "2026-09-04", history[:1])
        expect(page.locator(".growth-info")).to_contain_text("3.35 kg")
        check(page, "男", "2019-01-01", history[-1:])
        expect(page.locator(".growth-info")).to_contain_text("超出")
        check(page, "男", "2026-09-04", [])
        assert not errors, errors
        print(engine.name, "PASS: growth chart size, history, partial values, sex, age range, empty state")
        browser.close()
