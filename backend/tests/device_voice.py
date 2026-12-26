"""Run the real Mandarin decoder with generated WAV files. No microphone or account."""
import base64
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

url = os.environ.get("URL", "http://127.0.0.1:18787/")
samples = ["宝宝今天睡了多久", "刚才瓶喂九十五毫升", "宝宝换了一次尿布"]
audio = [base64.b64encode((Path(sys.argv[1]) / (s+".wav")).read_bytes()).decode() for s in samples]
with sync_playwright() as pw:
    for browser in [pw.webkit, pw.chromium]:
        br = browser.launch(headless=True, **({"channel":"chrome"} if browser == pw.chromium else {}))
        page = br.new_page(viewport={"width":430,"height":932}, is_mobile=True, has_touch=True,
                           locale="zh-CN", service_workers="block")
        page.set_default_timeout(12000)
        errors, writes, models = [], [], []
        page.on("request", lambda r: models.append(r.url) if r.url.endswith(".bin") else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: print(m.type, m.text[:180]) if m.type=="error" else None)
        page.on("request", lambda r: writes.append(r.method) if r.method != "GET" else None)
        profile = {"name":"云朵","birthDate":"2026-10-01"}
        page.route("**/api/session*", lambda route: route.fulfill(json={
            "user":{"id":"u","username":"test"}, "babies":[{"id":"b","profile":profile}],
            "current":{"id":"b","profile":profile,"records":[],"turns":[]}, "model":"test"
        }))
        def answer(route):
            turn=route.request.post_data_json
            assert set(turn)=={"id","threadId","text"}
            assert turn["text"]=="，".join(samples[:2])
            route.fulfill(json={**turn,"question":turn["text"],"reply":"已收到"})

        page.route("**/api/babies/b/agent", answer)
        page.add_init_script("""Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'});
          localStorage.setItem('baby_record_voice_mode','device');
          window.webkitSpeechRecognition=class { constructor(){ throw Error('unexpected browser recognizer'); } };
          window.tracks=[];
          Object.defineProperty(navigator,'mediaDevices',{value:{
            async getUserMedia(){
              if (window.busy) {
                window.busy=false;
                throw new DOMException('releasing previous stream','NotReadableError');
              }
              const ctx=window.generator;
              const out=ctx.createMediaStreamDestination();
              const node=ctx.createBufferSource();
              node.buffer=window.wavs[window.which];
              node.connect(out);
              window.tracks.push(out.stream.getAudioTracks()[0]);
              if(window.delay) await new Promise(r=>window.grant=r);
              node.start();
              return out.stream;
            }
          }});
        """)
        page.goto(url)
        mic, entry = page.locator("#voice-button"), page.locator("#chat-input")
        expect(mic).to_be_visible()
        expect(page.locator("#speech-mode")).to_have_value("device")
        page.evaluate("""async files=>{
          const ctx=window.generator=new AudioContext();
          window.wavs=await Promise.all(files.map(f=>ctx.decodeAudioData(Uint8Array.from(atob(f),c=>c.charCodeAt(0)).buffer)));
        }""",audio)

        # Opening chat should prepare the model without opening the microphone.
        for _ in range(50):
            if models: break
            page.wait_for_timeout(100)
        assert len(models)==1 and page.evaluate("tracks.length===0"), (models, errors)

        expect(mic).to_be_enabled()
        def press(i):
            page.evaluate("i=>{window.which=i}",i)
            box = mic.bounding_box()
            page.mouse.move(box["x"]+box["width"]/2,box["y"]+box["height"]/2)
            page.mouse.down()

        def stopped():
            assert page.evaluate("tracks.every(t=>t.readyState==='ended')"), "mic still open"
            expect(entry).not_to_be_focused()
            assert page.evaluate("document.querySelector('#voice-button').getAttribute('aria-pressed')==='false'")

        print(browser.name, "starting",flush=True)
        for i in range(3):
            if i == 2:
                assert not writes
                page.locator(".composer-button.send").tap()
                expect(page.locator(".message.assistant").last).to_contain_text("已收到")
                expect(entry).to_have_value("")
            if i==1:
                # Simulate a second Web Audio graph that produces packets of
                # digital silence even though the original track is working.
                page.evaluate("""()=>{
                    const proto=AudioContext.prototype;
                    window.originalSource=proto.createMediaStreamSource;
                    proto.createMediaStreamSource=function(stream){
                      const gain=this.createGain();
                      gain.gain.value=0;
                      originalSource.call(this,stream).connect(gain);
                      return gain;
                    };
                }""")
            if i==2:
                page.evaluate("AudioContext.prototype.createMediaStreamSource=originalSource;window.busy=true")
            press(i)
            expect(mic).to_have_attribute("data-phase","listening")
            duration=page.evaluate("wavs[which].duration")
            if i==0:
                expect(entry).not_to_have_value("",timeout=4000)
                expect(mic).to_have_attribute("data-phase","listening")
                assert page.evaluate("tracks.at(-1).readyState==='live'")
                print(browser.name,"interim before release:",entry.input_value(),flush=True)
            page.wait_for_timeout(round(duration*1000+50))
            page.mouse.up()
            stopped()
            expect(mic).to_have_attribute("data-phase","idle", timeout=12000)
            result = entry.input_value()
            print(browser.name,i+1,result,page.locator("#voice-status").text_content(),flush=True)
            assert result==("，".join(samples[:2]) if i==1 else samples[i]), (result, errors)
        assert len(models)==1, models
        # Delete the entire transcript with the input still focused, then
        # immediately press again. No send, blur or page refresh in between.
        for i in (0,1):
            entry.focus()
            entry.select_text()
            page.keyboard.press("Backspace")
            expect(entry).to_have_value("")
            expect(entry).to_be_focused()
            press(i)
            expect(mic).to_have_attribute("data-phase","listening")
            expect(entry).not_to_have_value("",timeout=4500)
            assert page.evaluate("tracks.at(-1).readyState==='live'")
            page.wait_for_timeout(round(page.evaluate("wavs[which].duration")*1000))
            page.mouse.up()
            stopped()
            expect(mic).to_have_attribute("data-phase","idle")
            expect(entry).to_have_value(samples[i])
            assert writes==["POST"]
            print(browser.name,"cleared, held again",entry.input_value(),flush=True)
        # Start another phrase immediately, without waiting for the first end event.
        entry.fill("")
        entry.blur()
        for i in (0,1):
            press(i)
            expect(mic).to_have_attribute("data-phase","listening")
            page.wait_for_timeout(round(page.evaluate("wavs[which].duration")*1000+50))
            page.mouse.up()
            stopped()
        expect(mic).to_have_attribute("data-phase","idle")
        expect(entry).to_have_value("，".join(samples[:2]))
        # The second live path must show text while still holding. Only if
        # neither path works should a recorded clip be used.
        for scenario in ("resume", "worklet", "both"):

            page.evaluate("""scenario=>{
                const proto = AudioContext.prototype;
                const worklet = Object.getPrototypeOf(generator.audioWorklet);
                window.original ||= {resume: proto.resume, module: worklet.addModule, processor:proto.createScriptProcessor};
                proto.resume = scenario === 'resume' ? () => new Promise(()=>{}) : original.resume;
                worklet.addModule = scenario !== 'resume' ? () => new Promise(()=>{}) : original.module;
                proto.createScriptProcessor = scenario === 'both' ? undefined : original.processor;
            }""",scenario)
            entry.fill("")
            entry.blur()
            press(0)
            expect(mic).to_have_attribute("data-phase","listening",timeout=1500)
            if scenario == "both":
                page.evaluate("""()=>{
                  window.resultsAfterRelease=[];
                  const engine=state.voice.recognition;
                  const apply=engine.onresult;
                  engine.onresult=event=>{
                    if(engine.stopped) resultsAfterRelease.push(event.results[0].isFinal);
                    apply(event);
                  };
                }""")
                expect(page.locator("#voice-status")).to_contain_text("松手后转成文字")
            elif scenario == "worklet":
                expect(entry).not_to_have_value("",timeout=4000)
                assert page.evaluate("!!state.voice.recognition.processor && tracks.at(-1).readyState==='live'")
                print(browser.name,"worklet blocked, interim before release:",entry.input_value(),flush=True)
            page.wait_for_timeout(round(page.evaluate("wavs[0].duration")*1000+50))
            page.mouse.up()
            stopped()
            expect(mic).to_have_attribute("data-phase","idle")
            expect(entry).to_have_value(samples[0])
            if scenario == "both":
                assert page.evaluate("resultsAfterRelease")==[True]
            print(browser.name, scenario, "blocked, transcript recovered", flush=True)
        # The recorder emits its last chunk asynchronously, even after tracks stop.
        entry.fill("")
        entry.blur()
        for i in (0,1):
            press(i)
            expect(page.locator("#voice-status")).to_contain_text("松手后转成文字")
            page.wait_for_timeout(round(page.evaluate("wavs[which].duration")*1000+50))
            page.mouse.up()
            stopped()
        expect(mic).to_have_attribute("data-phase","idle")
        expect(entry).to_have_value("，".join(samples[:2]))
        page.evaluate("""()=>{
            AudioContext.prototype.resume = original.resume;
            AudioContext.prototype.createScriptProcessor = original.processor;
            Object.getPrototypeOf(generator.audioWorklet).addModule = original.module;
        }""")
        # A release during the permission request must also close its late track.
        page.evaluate("window.delay=true")
        press(0)
        expect(page.locator("#voice-status")).to_contain_text("允许")
        page.mouse.up()
        page.evaluate("grant()")
        stopped()
        expect(entry).to_have_value("，".join(samples[:2]))
        press(0)
        expect(mic).to_have_attribute("data-phase","idle",timeout=6500)
        expect(page.locator("#voice-status")).to_contain_text("检查权限")
        page.mouse.up()
        page.evaluate("grant()")
        stopped()
        page.evaluate("window.delay=false")
        press(1)
        expect(mic).to_have_attribute("data-phase","listening")
        page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        page.mouse.up()
        stopped()
        # Hold back the ready signal from a real decoder. A second WebKit
        # dictation would return nothing during this cold start.
        page.evaluate("""()=>{
            const Base = Worker;
            window.Worker = class extends Base {
              constructor(...args) {
                super(...args);
                this.addEventListener('message', event => {
                  if (!event.data.ready) return;
                  event.stopImmediatePropagation();
                  window.completeWarmup = () => this.onmessage({data:event.data});
                });
              }
            };
            window.dictations = 0;
            class BrowserOnce {
              start() {
                this.onaudiostart();
                if (++window.dictations === 1) {
                  this.onresult({results:[Object.assign([{transcript:'宝宝今天睡了多久'}],{isFinal:true})]});
                }
              }
              stop() { this.onend(); }
              abort() {}
            }
            Object.defineProperty(window,'SpeechRecognition',{value:BrowserOnce,configurable:true});
            const mode = document.querySelector('#speech-mode');
            mode.value='auto';
            mode.dispatchEvent(new Event('change'));
        }""")
        for _ in range(200):
            if page.evaluate("!!window.completeWarmup"): break
            page.wait_for_timeout(50)
        assert page.evaluate("!!window.completeWarmup"), errors
        entry.fill("")
        press(0)
        expect(entry).to_have_value(samples[0])
        page.mouse.up()
        expect(mic).to_have_attribute("data-phase","idle")
        entry.focus()
        entry.select_text()
        page.keyboard.press("Backspace")
        expect(entry).to_have_value("")
        expect(entry).to_be_focused()
        press(1)
        expect(mic).to_have_attribute("data-phase","listening")
        page.wait_for_timeout(900)
        assert page.evaluate("dictations===1 && tracks.at(-1).readyState==='live'")
        page.evaluate("completeWarmup()")
        expect(entry).not_to_have_value("",timeout=3500)
        print(browser.name,"iPhone auto, delayed model, interim:",entry.input_value(),flush=True)
        page.wait_for_timeout(2200)
        page.mouse.up()
        stopped()
        expect(mic).to_have_attribute("data-phase","idle")
        expect(entry).to_have_value(samples[1])
        assert not errors and writes==["POST"], (errors,writes)
        print(browser.name, "PASS consecutive presses, send, delayed permission, background, only text sent",flush=True)
        br.close()
