"""Check preloading at login, persistent reuse and dictation during a slow download."""
import os, tempfile
from playwright.sync_api import sync_playwright, expect

url = os.environ.get("URL", "http://127.0.0.1:18787/")
profile = {"name":"云朵", "birthDate":"2026-10-01"}
session = {"user":{"id":"u","username":"test"}, "babies":[{"id":"b","profile":profile}],
           "current":{"id":"b","profile":profile,"records":[],"turns":[]}, "model":"test"}

with sync_playwright() as pw:
    for engine in (pw.webkit, pw.chromium):
        storage = tempfile.TemporaryDirectory()
        browser = engine.launch_persistent_context(storage.name, headless=True,
            viewport={"width":430,"height":932}, is_mobile=True, has_touch=True, locale="zh-CN",
            service_workers="block", **({"channel":"chrome"} if engine == pw.chromium else {}))
        page = browser.pages[0] if browser.pages else browser.new_page()
        page.bring_to_front()
        page.set_default_timeout(30000)
        requests, errors = [], []
        page.on("pageerror",lambda e: errors.append(str(e)))
        page.on("request",lambda r: requests.append(r.url) if r.url.endswith(".bin") else None)
        account = {"user":None}
        page.route("**/api/session*", lambda route: route.fulfill(json=account))
        page.add_init_script("""window.opens=0;
          Object.defineProperty(navigator,'mediaDevices',{value:{
            getUserMedia(){ window.opens++; throw Error('unexpected microphone access') }
          }});
          window.fakeSpeech=class {
            start(){ window.speech=this; this.onaudiostart() }
            stop(){ this.stopped=true }
            abort(){ this.aborted=true }
            result(text,isFinal=false){this.onresult({results:[Object.assign([{transcript:text}],{isFinal})]})}
          };
          Object.defineProperty(window,'SpeechRecognition',{value:fakeSpeech});
        """)
        page.goto(url)
        mic = page.locator("#voice-button")
        expect(page.locator("#speech-mode")).to_have_value("auto")
        expect(mic).to_have_attribute("data-local-ready","true",timeout=65000)
        assert page.evaluate("opens===0 && state.user===null")
        assert len(requests)==1, requests
        # Cache writes are asynchronous. Verify reuse by counting network
        # requests across a navigation, including access from the worker.
        page.wait_for_timeout(1200)
        page.goto(url+'?startup=2')
        expect(mic).to_have_attribute("data-local-ready","true",timeout=65000)
        assert len(requests)==1 and page.evaluate("opens===0"), requests
        print(engine.name, "preloaded before login, no mic, no second download", flush=True)
        # A worker stuck on startup must not block the first press or switch
        # engines halfway through a browser recognition session.
        account = session
        page.add_init_script("""window.Worker=class {
            constructor(){window.loader=this}
            terminate(){this.terminated=true}
            emit(data){this.onmessage({data})}
        }""")
        page.reload()
        entry = page.locator("#chat-input")
        expect(mic).to_be_enabled()
        page.evaluate("loader.emit({progress:27})")
        expect(mic).to_be_visible()
        box = mic.bounding_box()
        page.mouse.move(box['x'] + 12,box['y'] + 12)
        page.mouse.down()
        page.evaluate("speech.result('宝宝')")
        expect(entry).to_have_value("宝宝")
        expect(mic).to_have_text("松开结束")
        assert page.evaluate("!speech.stopped && speech.interimResults && !opens")
        page.mouse.up()
        page.evaluate("speech.result('宝宝睡着了',true);speech.onend()")
        expect(entry).to_have_value("宝宝睡着了")
        # A second browser press is possible before the download completes.
        # Do not interrupt this press when the local decoder becomes ready.
        page.evaluate("window.firstSpeech=speech")
        page.mouse.down()
        assert page.evaluate("firstSpeech.stopped && speech!==firstSpeech && !opens"), page.evaluate("[opens,document.querySelector('#voice-status').textContent]")
        page.evaluate("speech.result('刚才');firstSpeech.onend();loader.emit({ready:true})")
        expect(entry).to_have_value("宝宝睡着了，刚才")
        page.mouse.up()
        page.evaluate("speech.onerror({error:'aborted'});speech.onend();speech.result('刚才喝了奶',true)")
        expect(entry).to_have_value("宝宝睡着了，刚才喝了奶")
        assert page.evaluate("speech.stopped && !speech.aborted && !opens && voiceEngine()!==fakeSpeech")
        # If there is no queued text, offer a deliberate switch to local
        # dictation. It must not reopen the microphone after release.
        page.reload()
        expect(mic).to_be_visible()
        box = mic.bounding_box()
        page.mouse.move(box['x']+12,box['y']+12)
        page.mouse.down()
        page.mouse.up()
        page.evaluate("speech.onerror({error:'aborted'});speech.onend()")
        page.locator("[data-local-retry]").tap()
        expect(page.locator("#speech-mode")).to_have_value("device")
        assert page.evaluate("!opens && speech.stopped && !speech.aborted")
        # An explicit local choice must not silently start browser recognition.
        page.reload()
        page.evaluate("loader.emit({progress:42})")
        expect(page.locator("#speech-progress")).to_contain_text("42%")
        expect(mic).to_be_disabled()
        assert page.evaluate("!opens && !window.speech")
        page.evaluate("loader.emit({failed:true})")
        expect(page.locator("#speech-retry")).to_be_visible()
        page.locator("#speech-retry").tap()
        page.evaluate("loader.emit({progress:10})")
        page.locator("#speech-browser").tap()
        expect(mic).to_be_enabled()
        assert page.evaluate("loader.terminated && voiceEngine()===fakeSpeech && !opens")
        assert not errors, errors
        print(engine.name, "live interim during loading, release, next press, retry and switch PASS",flush=True)
        browser.close()
        storage.cleanup()
