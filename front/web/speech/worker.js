import { createOnlineRecognizer, initASRModule, OnlineRecognizerTypes } from './index.js';

// Only the public gzip model is persisted. WebKit can discard a worker's
// Cache Storage on navigation, so use a versioned entry in IndexedDB.
const modelName = 'zh-20250401.bin';
function modelStore(blob) {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('baby-speech',1);
    open.onupgradeneeded = () => open.result.createObjectStore('models');
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(Error('Speech cache blocked'));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('models',blob ? 'readwrite' : 'readonly');
        const store = tx.objectStore('models');
        const request = blob ? store.put(blob,modelName) : store.get(modelName);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

async function readModel() {
  try {
    const cached = await modelStore();
    if (cached) return await decompress(new Response(cached));
  } catch { /* Private browsing or invalid entry. Continue with a fresh copy. */ }
  const result = await fetch(new URL(modelName,import.meta.url));
  if (!result.ok || result.redirected) throw Error('Speech asset unavailable');
  const compressed = result.clone().blob().catch(() => null);
  const weights = await decompress(result);
  compressed.then(blob => blob && modelStore(blob)).catch(() => {});
  return weights;
}

async function decompress(result) {
  // Measure the downloaded gzip bytes, not the much larger decoded weights.
  const total = Number(result.headers.get('content-length')) || 20010922;
  let bytes = 0, last = -1;
  const meter = new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      const progress = Math.min(99,Math.floor(bytes * 100 / total));
      if (progress !== last) self.postMessage({progress});
      last = progress;
      controller.enqueue(chunk);
    },
    flush() { self.postMessage({progress:100}); }
  });
  const data = new Response(result.body.pipeThrough(meter).pipeThrough(new DecompressionStream('gzip')));
  return new Uint8Array(await data.arrayBuffer());
}

async function load() {
  const [runtime, model, tokens] = await Promise.all([
    initASRModule(), readModel(),
    fetch(new URL('tokens.txt',import.meta.url)).then(async response => {
      if (!response.ok) throw Error('Speech vocabulary unavailable');
      return new Uint8Array(await response.arrayBuffer());
    }),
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
