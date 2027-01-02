// Loaded on demand by splitScore. A failed download may be retried on a later upload.
let loading, engine, session, alphabet, freq, totalLetters;

function unpack(bytes) {
  let pos = 0, key = 0;
  function integer() {
    let v = 0, scale = 1;
    while (pos < bytes.length) {
      const byte = bytes[pos++];
      v += (byte & 127)*scale;
      if (byte < 128) return v;
      scale *= 128;
    }
    throw Error('Incomplete frequency table');
  }
  const map = new Map();
  while (pos < bytes.length) {
    key += integer();
    map.set(key,integer());
  }
  return map;
}

async function init({model,chars,base,wasm}) {
  const ort = await import(new URL('ort.wasm.min.mjs',base).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = new Uint8Array(wasm);
  ort.env.wasm.wasmPaths = base;
  engine = ort;
  alphabet = ['', ...chars.split(/\r?\n/), ' '];
  session = await ort.InferenceSession.create(model,{executionProviders:['wasm']});
}

const workers = [], queue = [];
let idleTimer, resources;

function stop(error) {
  for (const worker of workers) {
    worker.terminate();
    worker.job?.reject(error);
  }
  for (const job of queue) job.reject(error);
  workers.length = queue.length = 0;
  loading = resources = null;
}

// One single-threaded WASM session per worker. Keep the UI responsive and
// share the download across simultaneous lines, even without HTTP caching.
function schedule() {
  clearTimeout(idleTimer);
  const limit = Math.min(8,Math.max(1,Math.floor((navigator.hardwareConcurrency || 2)/2)));
  while (queue.length) {
    let worker = workers.find(w => !w.job);
    if (!worker) {
      if (workers.length >= limit) return;
      worker = new Worker(import.meta.url,{type:'module'});
      workers.push(worker);
      worker.onerror = e => stop(Error(e.message));
      worker.onmessage = ({data}) => {
        if (data.error) return stop(Error(data.error));
        worker.job.resolve(data);
        worker.job = null;
        schedule();
      };
      worker.postMessage(resources);
    }
    worker.job = queue.shift();
    worker.postMessage(worker.job.args);
  }
  if (!workers.some(w => w.job)) idleTimer = setTimeout(stop,60000);
}

if (typeof WorkerGlobalScope !== 'undefined') {
  let ready;
  self.onmessage = async ({data}) => {
    if (data.model) {
      ready = init(data);
      return;
    }
    try {
      await ready;
      const [line,l,r,a,b,compact] = data;
      if (line.sign) {
        self.postMessage(await infer(line,l,r,a,b));
        return;
      }
      const readings = [];
      for (const pad of [.19,.32,.09]) {
        const dy = pad*line.sh, dx = Math.max(dy,.26*line.sh);
        const packed = pad !== .19;
        const tokens = packed ? await infer(compact,-dx,compact.w+dx,a-dy,b+dy) :
          await infer(line,l-dx,r+dx,a-dy,b+dy);
        if (packed) for (const token of tokens) {
          token.x = compact.map[Math.min(compact.w-1,Math.max(0,Math.floor(token.x)))]+.5;
        }
        readings.push(tokens);
        const text = list => list.map(q => q.t).join('');
        if (readings.length === 2 && text(tokens) === text(readings[0]) &&
            tokens.every(q => q.options[0][1] > .9)) break;
      }
      self.postMessage(readings);
    } catch (e) { self.postMessage({error:String(e)}); }
  };
}

async function start(base) {
  const url = name => new URL(name,base).href;
  const get = async name => {
    const response = await fetch(url(name));
    if (!response.ok) throw Error(name);
    return response;
  };
  const [model, chars, data, wasm] = await Promise.all([
    get('korean_PP-OCRv5_rec_mobile.onnx').then(r => r.arrayBuffer()),
    get('글자.txt').then(r => r.text()),
    get('흐름.bin').then(r => r.arrayBuffer()),
    get('ort-wasm-simd-threaded.wasm').then(r => r.arrayBuffer())
  ]);
  resources = {model,chars,base:base.href,wasm};
  freq = unpack(new Uint8Array(data));
  totalLetters = 6000;
  for (const [key,n] of freq) if (key < unit) totalLetters += n;
}

export function loadReader(address = './읽기/') {
  return loading ??= start(new URL(String(address).replace(/\/?$/, '/'),import.meta.url)).catch(error => {
    loading = null;
    throw error;
  });
}

const korean = t => /^[가-힣]$/.test(t);
const punctuation = t => /^[()!?.,~…'“”‘’:;]$/.test(t);
const unit = 16384;
function language(a,b,c) {
  const n = x => freq.get(x) || 0;
  const uni = (n(c)+.5)/totalLetters;
  const bi = b ? (n(b*unit+c)+3*uni)/(n(b)+3) : uni;
  const pair = a*unit+b;
  return Math.log(a ? (n(pair*unit+c)+2*bi)/(n(pair)+2) : bi);
}

// Resample a greyscale crop directly into the three identical BGR planes.
function input({pixels,w,h}, left, right, top, bottom) {
  const width = Math.max(16,Math.round(48*(right-left)/(bottom-top)));
  const plane = width*48, data = new Float32Array(3*plane);
  const at = (x,y) => x < 0 || x >= w || y < 0 || y >= h ? 255 : pixels[y*w+x];
  for (let j = 0; j < 48; j++) {
    const y = top+(j+.5)*(bottom-top)/48-.5, v = Math.floor(y), dy = y-v;
    for (let i = 0; i < width; i++) {
      const x = left+(i+.5)*(right-left)/width-.5, u = Math.floor(x), dx = x-u;
      const a = (1-dx)*at(u,v)+dx*at(u+1,v);
      const b = (1-dx)*at(u,v+1)+dx*at(u+1,v+1);
      data[j*width+i] = (a+(b-a)*dy)/127.5-1;
    }
  }
  data.set(data.subarray(0,plane),plane);
  data.set(data.subarray(0,plane),2*plane);
  return new engine.Tensor('float32',data,[1,3,48,width]);
}

async function infer(line, left, right, top, bottom) {
  const tensor = input(line,left,right,top,bottom);
  const result = await session.run({[session.inputNames[0]]:tensor});
  const out = result[session.outputNames[0]], [,steps,n] = out.dims;
  const data = out.data, ids = [];
  for (let i = 0; i < steps; i++) {
    const offset = i*n;
    let best = 0;
    for (let j = 1; j < n; j++) if (data[offset+j] > data[offset+best]) best = j;
    ids.push(best);
  }
  const tokens = [];
  for (let i = 0, end; i < steps; i = end) {
    const id = ids[i], t = alphabet[id];
    end = i+1;
    while (end < steps && ids[end] === id) end++;
    if (line.sign) {
      if (id) tokens.push({t,p:data[i*n+id]});
      continue;
    }
    if (!id || (!korean(t) && !punctuation(t) && !/^\d$/.test(t))) continue;
    const options = [];
    let min = .001;
    for (let j = 1; j < n; j++) {
      let p = data[i*n+j];
      for (let k = i+1; k < end; k++) p = Math.max(p,data[k*n+j]);
      if (p < min || (j !== id && !korean(alphabet[j]))) continue;
      options.push([alphabet[j],p]);
      options.sort((a,b) => b[1]-a[1]);
      if (options.length > 8) options.pop();
      if (options.length === 8) min = options[7][1];
    }
    if (options.length) tokens.push({t,x:left+(i+end)/2/steps*(right-left),options});
  }
  out.dispose();
  tensor.dispose();
  if (line.sign) return tokens;
  if (/^\d$/.test(tokens[0]?.t)) {
    tokens.shift();
    if (tokens[0]?.t === '.') tokens.shift();
  }
  return tokens.filter(({t}) => !/^\d$/.test(t));
}

function combine(readings,sh,ink) {
  const all = [], weights = [];
  for (const [i,tokens] of readings.entries()) {
    const letters = tokens.filter(q => korean(q.t));
    const mean = letters.reduce((s,q) => s+q.options[0][1],0)/(letters.length || 1);
    weights.push(mean**4*letters.length);
    for (const token of tokens) all.push({...token,i});
  }
  const total = weights.reduce((a,b) => a+b,0);
  if (!total) return [];
  const groups = [];
  for (const q of all.sort((a,b) => a.x-b.x)) {
    const group = groups.at(-1);
    if (group && q.x-group.x < .42*sh && !group.members.some(m => m.i === q.i)) {
      group.members.push(q);
      group.x += (q.x-group.x)/group.members.length;
    } else groups.push({x:q.x,members:[q]});
  }
  let beam = [{score:0,a:0,b:0,chars:[]}];
  for (const {x,members} of groups) {
    const votes = new Map();
    for (const {i,options} of members) {
      for (const [t,p] of options) votes.set(t,(votes.get(t)||0)+p*weights[i]/total);
    }
    const choices = [...votes].sort((a,b) => b[1]-a[1]).slice(0,8);
    const [best,prob] = choices[0];
    if (punctuation(best)) {
      if (prob > .45) for (const state of beam) state.chars.push({t:best,x,p:prob});
      continue;
    }
    if (prob < .14 || (prob < .35 && !ink.slice(Math.max(0,Math.floor(x-.25*sh)),Math.ceil(x+.25*sh)).some(Boolean))) continue;
    const next = [];
    for (const {score,a,b,chars} of beam) {
      for (const [t,p] of choices) {
        if (p < .004 || !korean(t)) continue;
        const c = t.charCodeAt(0)-0xabff;
        next.push({score:score+Math.log(p)+.2*language(a,b,c),a:b,b:c,chars:[...chars,{t,x,p}]});
      }
    }
    beam = next.sort((a,b) => b.score-a.score).slice(0,12);
  }
  return beam[0].chars;
}

// Directions and ending numbers use the same recognizer without the
// Korean language model or removal of leading verse numbers.
export async function readSign({pixels,w,h}, pad = .18) {
  if (!resources) await loadReader();
  const d = h*pad;
  return new Promise((resolve,reject) => {
    queue.push({args:[{pixels,w,h,sign:true},-d,w+d,-d,h+d],resolve,reject});
    schedule();
  });
}

export async function readLine(line) {
  const {pixels,w,h,sh} = line;
  const ink = new Uint16Array(w);
  let l = w, r = 0, a = h, b = 0;
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] >= 155) continue;
    const x = i%w, y = Math.floor(i/w);
    ink[x]++;
    l = Math.min(x,l);
    r = Math.max(x+1,r);
    a = Math.min(y,a);
    b = Math.max(y+1,b);
  }
  if (r <= l || b-a < sh*.25) return [];
  // Remove horizontal extenders for two of the readings and shorten large spaces.
  // The column map puts each CTC centre back under its original note.
  const dashes = [];
  for (let i = l; i < r;) {
    if (!ink[i]) { i++; continue; }
    let end = i+1, top = h, bottom = 0;
    while (end < r && ink[end]) end++;
    if (end-i >= .22*sh) {
      for (let y = a; y < b; y++) for (let x = i; x < end; x++) {
        if (pixels[y*w+x] >= 155) continue;
        top = Math.min(top,y);
        bottom = Math.max(bottom,y+1);
      }
      const x = (i+end)/2;
      if (bottom-top <= .19*sh && end-i >= 1.8*(bottom-top) &&
          Math.abs(top+bottom-a-b) < .45*sh) {
        dashes.push(x);
        ink.fill(0,i,end);
      }
    }
    i = end;
  }
  const map = [];
  for (let i = l; i < r;) {
    if (ink[i]) { map.push(i++); continue; }
    let end = i+1;
    while (end < r && !ink[end]) end++;
    const gap = Math.min(end-i,Math.ceil(.18*sh));
    for (let j = 0; j < gap; j++) map.push(i+Math.floor(j*(end-i)/gap));
    i = end;
  }
  const packed = new Uint8Array(h*map.length);
  for (let y = 0; y < h; y++) for (let j = 0; j < map.length; j++)
    packed[y*map.length+j] = ink[map[j]] ? pixels[y*w+map[j]] : 255;
  const compact = {pixels:packed,w:map.length,h,map};
  if (!resources) await loadReader();
  const readings = await new Promise((resolve,reject) => {
    queue.push({args:[line,l,r,a,b,compact],resolve,reject});
    schedule();
  });
  const chars = combine(readings,sh,ink);
  // The verse digit can disappear in the left crop, leaving just its stop.
  while (chars[0]?.t === '.') chars.shift();
  const letters = chars.filter(c => korean(c.t)).length;
  if (!letters || letters < ink.filter(n => n > .2*sh).length/(2*sh)) return [];
  for (const x of dashes) {
    if (!chars.some(c => Math.abs(c.x-x) < .31*sh)) chars.push({t:'-',x,p:.95});
  }
  return chars.sort((a,b) => a.x-b.x);
}
