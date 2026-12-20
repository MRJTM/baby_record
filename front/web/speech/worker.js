import { createOnlineRecognizer, initASRModule, OnlineRecognizerTypes } from './index.js';

async function readAsset(name, compressed = false) {
  const result = await fetch(new URL(name, import.meta.url));
  if (!result.ok) throw Error('Speech asset unavailable');
  const data = compressed ? new Response(result.body.pipeThrough(new DecompressionStream('gzip'))) : result;
  return new Uint8Array(await data.arrayBuffer());
}

async function load() {
  const [runtime, model, tokens] = await Promise.all([
    initASRModule(), readAsset('zh-20250401.bin',true), readAsset('tokens.txt'),
  ]);
  runtime.FS_createDataFile('/', 'encoder.onnx', model, true, false, true);
  runtime.FS_createDataFile('/', 'tokens.txt', tokens, true, false, true);
  const recognizer = createOnlineRecognizer(runtime, {
    type: OnlineRecognizerTypes.Zipformer2CTC, modelConfig: { debug:0 }, enableEndpoint:0,
  });
  if (!recognizer.handle) throw Error('Cannot load speech model');
  let stream, current, rate, previous;
  self.onmessage = ({data:{id, action, samples, sampleRate}}) => {
    if (action === 'start') {
      stream?.free();
      current = id;
      rate = sampleRate;
      stream = recognizer.createStream();
      previous = '';
      return;
    }
    if (id !== current || !stream) return;
    if (action === 'cancel') {
      stream.free();
      stream = null;
      return;
    }
    const final = action === 'stop';
    if (final) {
      // Flush the right context of the last chunk without recording more audio.
      stream.acceptWaveform(rate,new Float32Array(Math.ceil(rate * .8)));
      stream.inputFinished();
    } else stream.acceptWaveform(rate, samples);
    if (!final && !recognizer.isReady(stream)) return;
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const text = recognizer.getResult(stream).text.trim()
      .replace(/^(?:包包|宝包)(?=今天|刚才|现在|昨晚|换了|睡了|喝了)/,'宝宝')
      .replace(/(?:[平瓶评][味喂位胃为]|评委)(?=了?[零一二两三四五六七八九十百\d]+毫升)/g,'瓶喂');
    if (final || text !== previous) self.postMessage({id, text, final});
    previous = text;
    if (final) {
      stream.free();
      stream = null;
    }
  };
  self.postMessage({ready:true});
}
load().catch(() => self.postMessage({failed:true}));
