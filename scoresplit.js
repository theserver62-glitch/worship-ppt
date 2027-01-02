// All rectangles are half-open, except the two outer staff lines [s, t].
const median = a => a.sort((x, y) => x - y)[a.length >> 1];
const pause = () => new Promise(resolve => setTimeout(resolve, 0));

function runs(start, end, test, gap = 1) {
  const result = [];
  for (let i = start; i < end; i++) {
    if (!test(i)) continue;
    const last = result.at(-1);
    if (last && i - last[1] < gap) last[1] = i + 1;
    else result.push([i, i + 1]);
  }
  return result;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', {alpha: false});
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  return ctx;
}

// Estimate the paper from the bright end of each tile, ignoring printed ink.
// Tile centres are half a cell from the edges, including on the last row.
function paperGrid(data, w, h) {
  const nx = Math.max(1, Math.round(w/28)), ny = Math.max(1, Math.round(h/28));
  const levels = new Uint8Array(nx*ny), hist = new Uint16Array(256);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      hist.fill(0);
      let n = 0;
      for (let y = Math.floor(j*h/ny); y < Math.floor((j+1)*h/ny); y++) {
        for (let x = Math.floor(i*w/nx); x < Math.floor((i+1)*w/nx); x++) {
          hist[data[y*w+x]]++;
          n++;
        }
      }
      let v = 255, count = hist[v];
      while (count < n*.15) count += hist[--v];
      levels[j*nx+i] = v;
    }
  }
  return {levels,nx,ny};
}

async function balance(data, w, h, {levels,nx,ny}) {
  const line = new Float32Array(nx);
  for (let y = 0; y < h; y++) {
    const v = Math.max(0,Math.min(ny-1,(y+.5)*ny/h-.5)), j = Math.floor(v);
    for (let i = 0; i < nx; i++) {
      const a = levels[j*nx+i], b = levels[Math.min(j+1,ny-1)*nx+i];
      line[i] = a+(b-a)*(v-j);
    }
    for (let x = 0; x < w; x++) {
      const u = Math.max(0,Math.min(nx-1,(x+.5)*nx/w-.5)), i = Math.floor(u);
      const paper = line[i]+(line[Math.min(i+1,nx-1)]-line[i])*(u-i);
      const pos = y*w+x;
      data[pos] = Math.min(255,Math.round(255*data[pos]/Math.max(40,paper)));
    }
    if (y%256 === 255) await pause();
  }
}

// Project narrow vertical strips onto the row axis. Two subpixel phases
// reduce the preference for zero shear caused by linear interpolation.
async function skew(gray,w,h) {
  const strips = 40, cols = Array.from({length:strips}, () => new Float32Array(h));
  for (let x = 0; x < w; x++) {
    const col = cols[Math.floor(x*strips/w)];
    for (let y = 0; y < h; y++) col[y] += Math.max(0,235-gray[y*w+x]);
  }
  const pad = Math.ceil(.04*w)+2, rows = new Float32Array(h+2*pad);
  function score(deg) {
    const slope = Math.tan(deg*Math.PI/180);
    let sum = 0;
    for (const phase of [0,.5]) {
      rows.fill(0);
      for (let i = 0; i < strips; i++) {
        const offset = pad+phase+slope*w*((i+.5)/strips-.5);
        const k = Math.floor(offset), f = offset-k, col = cols[i];
        for (let y = 0; y < h; y++) {
          rows[y+k] += (1-f)*col[y];
          rows[y+k+1] += f*col[y];
        }
      }
      for (const n of rows) sum += n*n;
    }
    return sum;
  }
  let best = 0, peak = score(0);
  for (const step of [20,2]) {
    const radius = step === 20 ? 400 : 20, centre = best;
    for (let i = Math.max(-400,centre-radius); i <= Math.min(400,centre+radius); i += step) {
      const value = score(i/100);
      if (value > peak) { peak = value; best = i; }
    }
    await pause();
  }
  return Math.abs(best) < 6 ? 0 : best/100;
}

function luminance(rgba) {
  const gray = new Uint8Array(rgba.length/4);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4)
    gray[i] = (77*rgba[j]+150*rgba[j+1]+29*rgba[j+2]+128) >> 8;
  return gray;
}

async function prepareScore(source) {
  const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
  const size = Math.max(width,height), scale = Math.min(1,1100/size);
  const pw = Math.max(1,Math.round(width*scale)), ph = Math.max(1,Math.round(height*scale));
  const preview = canvas(pw,ph);
  preview.drawImage(source,0,0,pw,ph);
  const gray = luminance(preview.getImageData(0,0,pw,ph).data);
  const grid = paperGrid(gray,pw,ph);
  const shaded = grid.levels.filter(v => v < 245).length > grid.levels.length*.02;
  if (shaded) await balance(gray,pw,ph,grid);
  const angle = await skew(gray,pw,ph);
  if (!shaded && !angle && size <= 3000) return source;

  const rad = angle*Math.PI/180, sin = Math.abs(Math.sin(rad)), cos = Math.cos(rad);
  const rotatedWidth = width*cos+height*sin, rotatedHeight = height*cos+width*sin;
  const ratio = Math.min(1,3000/Math.max(rotatedWidth,rotatedHeight));
  const w = Math.max(1,Math.round(width*ratio)), h = Math.max(1,Math.round(height*ratio));
  const ctx = canvas(w,h);
  ctx.drawImage(source,0,0,w,h);
  if (shaded) {
    await pause();
    const image = ctx.getImageData(0,0,w,h), data = image.data;
    const pixels = luminance(data);
    await balance(pixels,w,h,grid);
    // Clip the brightest 5% to white and restore contrast lost to blur.
    for (let i = 0; i < pixels.length; i++) {
      data[4*i] = data[4*i+1] = data[4*i+2] = 255-1.25*(242-pixels[i]);
    }
    ctx.putImageData(image,0,0);
  }
  if (!angle) return ctx.canvas;
  await pause();
  const out = canvas(Math.round(rotatedWidth*ratio),Math.round(rotatedHeight*ratio));
  out.translate(out.canvas.width/2,out.canvas.height/2);
  out.rotate(rad);
  out.drawImage(ctx.canvas,-w/2,-h/2);
  return out.canvas;
}

async function readScore(source) {
  const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height;
  const ctx = canvas(w, h);
  ctx.drawImage(source, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h), cover = new Float64Array(h), light = new Float64Array(h);
  const gamma = Uint8Array.from({length: 256}, (_, i) => Math.round(i * i / 255));
  for (let y = 0, i = 0; y < h; y++) {
    let dark = 0, faint = 0;
    for (let x = 0; x < w; x++, i++) {
      const j = 4 * i;
      const v = data[j]-Math.min(data[j+1],data[j+2]) > 22 ? gamma[data[j]] :
        (19595 * gamma[data[j]] + 38470 * gamma[data[j+1]] +
        7471 * gamma[data[j+2]] + 32768) >> 16;
      gray[i] = v;
      if (v < 128) dark++;
      if (v < 200) faint++;
    }
    cover[y] = dark / w;
    light[y] = faint / w;
    if (y % 512 === 511) await pause();
  }
  return {gray, w, h, cover, light};
}

function staves(cover) {
  return runs(0, cover.length, y => cover[y] > .45, 14)
    .map(([s, end]) => [s, end - 1]).filter(([s, t]) => t - s >= 20);
}

// A JPEG can leave just four dark lines. Keep all Python detections, then
// recover only missing systems with five evenly spaced lines in the lighter mask.
function recover(staff, {light,cover}) {
  const result = [...staff];
  for (const [a, b] of staves(light)) {
    if (staff.some(([s, t]) => s <= b && t >= a)) continue;
    const lines = runs(a, b + 1, y => light[y] > .45);
    if (lines.length !== 5) continue;
    const step = (b - a) / 4;
    if (lines.every(([p, q], i) => Math.abs((p + q - 1) / 2 - a - i * step) <= 1.5)) {
      let s = a, t = b;
      if (t-s > 20 && cover[s+1] > .45 && cover[s] < .45) s++;
      if (t-s > 20 && cover[t-1] > .45 && cover[t] < .45) t--;
      result.push([s,t]);
    }
  }
  return result.sort((a, b) => a[0] - b[0]);
}

// Score only long strokes, bridging small JPEG holes. A row can have several
// disjoint runs, e.g. where a slightly tilted line crosses a pixel boundary.
function horizontalLines({w,h,gray}) {
  const rows = [], min = Math.max(10,Math.round(w*.025));
  for (let y = 0; y < h; y++) {
    let strength = 0, left = w, right = 0;
    for (let x = 0; x < w;) {
      if (gray[y*w+x] >= 204) { x++; continue; }
      const start = x;
      let end = x, ink = 0;
      while (x < w && x-end < 2) {
        const v = gray[y*w+x++];
        if (v < 204) { end = x; ink += 255-v; }
      }
      if (end-start < min) continue;
      strength += ink/(255*w);
      left = Math.min(left,start);
      right = end;
    }
    rows.push({y,strength,left,right});
  }
  return rows.filter(({y,strength}) => strength > .045 &&
    strength > rows[y-1]?.strength && strength >= rows[y+1]?.strength);
}

function staffGroups(page) {
  const peaks = horizontalLines(page), groups = [];
  for (let i = 0; i < peaks.length; i++) {
    const first = peaks[i];
    for (let j = i+4; j < peaks.length; j++) {
      const last = peaks[j], step = (last.y-first.y)/4;
      if (step > page.w/36) break;
      if (step < 2.5) continue;
      const lines = [first,last], tolerance = Math.min(.36*step,Math.max(1.35,.18*step));
      for (let k = 1; k < 4; k++) {
        const y = first.y+k*step;
        let best;
        for (let p = i+1; p < j; p++) {
          const line = peaks[p];
          if (Math.abs(line.y-y) <= tolerance && (!best || line.strength > best.strength)) best = line;
        }
        if (best) lines.push(best);
      }
      if (lines.length !== 5) continue;
      const width = Math.min(...lines.map(l => l.right))-Math.max(...lines.map(l => l.left));
      if (width < Math.max(10*step,.1*page.w)) continue;
      const score = lines.reduce((v,l) => v+l.strength,0);
      const left = median(lines.map(l => l.left)), right = median(lines.map(l => l.right));
      if (score < .35 || score < 1.7*(right-left)/page.w) continue;
      groups.push({s:first.y,t:last.y,step,width,score,left,right});
    }
  }
  const chosen = [];
  for (const g of groups.sort((a,b) => b.score-a.score)) {
    if (chosen.some(p => g.s <= p.t+3*p.step && g.t >= p.s-3*p.step)) continue;
    chosen.push(g);
  }
  const typical = median(chosen.map(g => g.score));
  const good = chosen.filter(g => g.score > .38*typical ||
    (g.score > 2.5*(g.right-g.left)/page.w && g.left < page.w*.2));
  // A watermark can obscure one ridge. Require the other four to agree
  // with an established staff in pitch, position and horizontal extent.
  const pitch = median(good.map(g => g.step));
  const width = median(good.map(g => g.right-g.left));
  for (const p of peaks) {
    if (p.strength < typical*.09 || p.right-p.left < .7*width ||
        good.some(g => p.y >= g.s-7*pitch && p.y <= g.t+3*pitch)) continue;
    const matches = [1,2,3,4].map(i => peaks.find(l =>
      Math.abs(l.y-p.y-i*pitch) <= .26*pitch && l.strength > typical*.08 &&
      Math.min(l.right,p.right)-Math.max(l.left,p.left) > .7*width));
    if (matches.filter(Boolean).length < 3) continue;
    const t = matches[3]?.y ?? Math.round(p.y+4*pitch);
    if (t >= page.h) continue;
    good.push({s:p.y,t,step:(t-p.y)/4,width:p.right-p.left,left:p.left,right:p.right});
  }
  return good.sort((a,b) => a.s-b.s);
}

function joinedPair({w,gray}, upper, lower) {
  const x0 = Math.min(upper.left,lower.left);
  for (let x = Math.max(0,x0-4); x <= x0+4; x++) {
    let ink = 0;
    for (let y = upper.t; y < lower.s; y++) if (gray[y*w+x] < 160) ink++;
    if (ink > .9*(lower.s-upper.t)) return true;
  }
  return false;
}

function checkedStaves(page) {
  const groups = staffGroups(page);
  if (groups.length < 2) return null;
  // After deskewing, a steadily drifting left AND right edge indicates
  // sheared bar lines. A vertical slice could cut through the notes.
  const first = groups[0], last = groups.at(-1);
  const drift = last.left-first.left;
  if (groups.length >= 3 && Math.abs(drift) > .02*(last.s-first.s) &&
      Math.abs(last.right-first.right-drift) < .25*Math.abs(drift) &&
      groups.every(g => Math.abs(g.left-first.left-drift*(g.s-first.s)/(last.s-first.s)) < .2*Math.abs(drift))) return null;
  const step = median(groups.map(g => g.step)), width = median(groups.map(g => g.width));
  const detected = recover(staves(page.cover),page), staff = [];
  for (const g of groups) {
    if (Math.abs(g.step-step) > .18*step || g.width < .16*width) return null;
    const match = detected.find(([s,t]) => Math.abs(s-g.s) <= 2 && Math.abs(t-g.t) <= 2);
    staff.push(match ?? [g.s,g.t]);
  }
  if (staff.some(([s],i) => i && (s-staff[i-1][1] < 3*step ||
      s-staff[i-1][1] > 11*4*step))) return null;
  const joins = groups.slice(1).map((g,i) => joinedPair(page,groups[i],g));
  page.extents = groups.map(g => [g.left,g.right]);
  if (joins.some(Boolean)) {
    if (groups.length%2 || !joins.every((v,i) => v === (i%2 === 0))) return null;
    page.extents = page.extents.filter((_,i) => i%2 === 0);
    page.bass = staff.filter((_,i) => i%2);
    return staff.filter((_,i) => i%2 === 0);
  }
  return staff;
}

// Thin stems in a small JPEG can be lighter than the watermark. Look
// for a sustained vertical ridge with lighter paper on both sides.
function restoreStems({gray,w,h,light,extents},staff) {
  const src = gray.slice();
  staff.forEach(([s,t],i) => {
    const sh = t-s, d = Math.round(.14*sh);
    const [left,right] = extents[i];
    const top = Math.max(0,s-Math.round(.65*sh)), bottom = Math.min(h,t+Math.round(.45*sh));
    for (let x = Math.max(left,d); x < Math.min(right,w-d); x++) {
      const ridge = y => {
        const j = y*w+x;
        return src[j] < 208 && Math.min(src[j-d],src[j+d])-src[j] > 28;
      };
      for (const [a,b] of runs(top,bottom,ridge,Math.ceil(.16*sh))) {
        if (b-a < .45*sh) continue;
        for (let y = a; y < b; y++) {
          const j = y*w+x;
          if (src[j] > 210 || src[j] < 96 || light[y] > .65) continue;
          if (src[j] <= src[j-1]+6 && src[j] <= src[j+1]+6) gray[j] = 85;
        }
      }
    }
  });
}

async function scorePage(source) {
  const prepared = await prepareScore(source);
  if (prepared !== source) await pause();
  let page = await readScore(prepared);
  let staff = checkedStaves(page);
  if (!staff || await hasStain(page,staff)) return null;
  const spacing = median(staff.map(([s,t]) => (t-s)/4));
  if (spacing < 5) {
    const k = Math.min(10/spacing,3000/Math.max(page.w,page.h));
    const ctx = canvas(Math.round(page.w*k),Math.round(page.h*k));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prepared,0,0,ctx.canvas.width,ctx.canvas.height);
    const enlarged = await readScore(ctx.canvas);
    const scale = y => Math.round((y+.5)*k-.5);
    staff = staff.map(pair => pair.map(scale));
    enlarged.extents = page.extents.map(pair => pair.map(scale));
    if (page.bass) enlarged.bass = page.bass.map(pair => pair.map(scale));
    restoreStems(enlarged,staff);
    page = enlarged;
  }
  const {gray,w,h,cover,light} = page;
  // A frame can run through every gap. Remove only continuous edge columns.
  const borders = runs(0,w,x => {
    if (x > .1*w && x < .9*w) return false;
    let n = 0;
    for (let y = 0; y < h; y++) if (gray[y*w+x] < 160) n++;
    return n > .8*h;
  });
  for (let y = 0; borders.length && y < h; y++) {
    for (const [l,r] of borders)
      gray.fill(255,y*w+Math.max(0,l-3),y*w+Math.min(w,r+3));
    let dark = 0, faint = 0;
    for (let x = 0; x < w; x++) {
      const i = y*w+x;
      if (gray[i] < 128) dark++;
      if (gray[i] < 200) faint++;
    }
    cover[y] = dark/w;
    light[y] = faint/w;
  }
  return {page,staff};
}

// A shadow fills the spaces between strokes. Test before removing the
// background so a broad patch cannot turn into an opaque block of ink.
async function hasStain({gray,w,h,cover}, staff) {
  const height = staff[0][1]-staff[0][0];
  const n = Math.max(15,Math.round(1.05*height));
  // Ignore solid borders. Keep the tile grid aligned with the original scan.
  let start = 0;
  while (start < h && cover[start] > .95) start++;
  while (h > start && cover[h-1] > .95) h--;
  for (let y = Math.ceil(start/n)*n; y+n <= h; y += n) {
    for (let x = 0; x+n <= w; x += n) {
      // Closely spaced accidentals in the key signature can fill a tile.
      if (x < 2*height && staff.some(([s,t]) => y >= s-.25*height && y+n <= t+.25*height)) continue;
      let mid = 0, white = 0;
      for (let j = y; j < y+n; j++) {
        for (let i = j*w+x; i < j*w+x+n; i++) {
          const value = gray[i];
          if (value >= 60 && value <= 145) mid++;
          if (value > 145) white++;
        }
      }
      // Grey logos in the title are outside the score. A solid black patch
      // still indicates excessively enlarged or distorted print.
      if (mid > .65*n*n ? y+n > staff[0][0]-2*height : white < .04*n*n) return true;
    }
    if (y%(n*12) === 0) await pause();
  }
  return false;
}

function cuts(staff, cover, down = false) {
  const h = cover.length;
  if (staff.length < 2) return staff.length ? [[0, h]] : [];
  const mids = [];
  for (let i = 1; i < staff.length; i++) {
    const lo = staff[i-1][1] + 1, [hi, b] = staff[i];
    let y = Math.min(hi - 1, hi - Math.round(.9 * (b - hi))), cut;
    if (down && cover[y] > .002) {
      let z = y;
      const lim = hi - Math.round(.3 * (b - hi));
      while (z < lim && cover[z] > .002) z++;
      while (z + 1 < lim && cover[z+1] <= .002) z++;
      if (cover[z] <= .002) y = z;
    }
    while (y >= lo) {
      if (cover[y] > .002) { y--; continue; }
      let top = y;
      while (top > lo && cover[top-1] <= .002) top--;
      if (y - top + 1 >= 2) { cut = (top + y) >> 1; break; }
      y = top - 1;
    }
    if (cut === undefined) {
      let min = 1;
      for (let j = lo; j < hi; j++) min = Math.min(min, cover[j]);
      const blank = [];
      for (let j = lo; j < hi; j++) if (cover[j] <= min + .002) blank.push(j);
      cut = blank[blank.length >> 1];
    }
    mids.push(cut);
  }
  const above = median(mids.map((m, i) => staff[i+1][0] - m));
  const below = median(mids.map((m, i) => m - staff[i][1]));
  let top = Math.max(0, staff[0][0] - above);
  while (top > 0 && cover[top] > .003) top--;
  return staff.map(([, t], i) => [mids[i-1] ?? top, mids[i] ?? Math.min(h, t + below)]);
}

// Two passes, 8 neighbours. Labels are local to the strip, boxes use page coordinates.
function components(w, start, end, ink) {
  const labels = new Int32Array(w * (end - start)), parent = [0], boxes = [null];
  function root(n) {
    while (parent[n] !== n) {
      parent[n] = parent[parent[n]];
      n = parent[n];
    }
    return n;
  }
  function union(a, b) {
    if (!b) return a;
    if (!a) return b;
    const p = root(a), q = root(b);
    parent[Math.max(p, q)] = Math.min(p, q);
    return Math.min(p, q);
  }
  for (let y = start, i = 0; y < end; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!ink(x, y)) continue;
      let n = x ? labels[i-1] : 0;
      if (y > start) {
        if (x) n = union(n, labels[i-w-1]);
        n = union(n, labels[i-w]);
        if (x + 1 < w) n = union(n, labels[i-w+1]);
      }
      if (!n) { n = parent.length; parent.push(n); }
      labels[i] = n;
    }
  }
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    const id = labels[i] = root(labels[i]), x = i % w, y = start + Math.floor(i / w);
    const b = boxes[id] ??= {id, l:x, r:x, top:y, bottom:y, sx:0, sy:0, n:0};
    b.l = Math.min(x, b.l);
    b.r = Math.max(x, b.r);
    b.bottom = y;
    b.sx += x;
    b.sy += y;
    b.n++;
  }
  return {labels, boxes};
}

// Inspect the original spaces before cleaning. A repeat can have a very
// thin rule, but its dots must be isolated, vertically aligned and paired.
function repeatSigns({w,gray,light}, {s,t,a,pixels,key}) {
  const sh = t-s, signs = [];
  const rules = runs(Math.max(0,key-Math.round(.55*sh)),w,x => {
    let n = 0;
    for (let y = s; y <= t; y++) if (gray[y*w+x] < 175) n++;
    return n >= .88*sh;
  });
  // Compare the two middle spaces with the two empty outer spaces.
  // A blurred dot can touch the adjacent thin bar line.
  const dark = (x,k) => {
    let v = 255;
    for (let y = s+Math.ceil((k+.29)*sh/4); y <= s+(k+.76)*sh/4; y++)
      v = Math.min(v,gray[y*w+x]);
    return v;
  };
  for (const [u,v] of rules) for (const dir of [-1,1]) {
    const x = dir > 0 ? v-1 : u;
    const double = rules.some(([p,q]) => dir > 0 ? q <= u && u-q <= .23*sh : p >= v && p-v <= .23*sh);
    const heavy = double || v-u >= .09*sh;
    if (!heavy && (gray[(s-2)*w+x] < 135 || gray[(t+2)*w+x] < 135)) continue;
    const col = i => x+i*dir;
    const dots = runs(1,Math.ceil(.46*sh),i => {
      const j = col(i);
      if (j < 0 || j >= w) return false;
      const outer = (double && sh <= 34 && dir > 0) ||
          (dir < 0 && w-u < .8*sh && v-u >= .17*sh && sh <= 34) ?
        Math.min(gray[(s+Math.round(sh/8))*w+j],gray[(t-Math.round(sh/8))*w+j]) :
        Math.min(dark(j,0),dark(j,3));
      const inner = Math.max(dark(j,1),dark(j,2));
      return inner < 165 && outer-inner > 58 && outer >= 138;
    });
    for (const [l,r] of dots) {
      const dist = (l+r-1)/2;
      if (r-l < Math.max(1.1,(heavy ? .044 : .075)*sh) || r-l > (double ? .2 : .18)*sh ||
          dist < .065*sh || dist > (heavy ? .39 : .28)*sh) continue;
      const clear = i => Math.min(dark(col(i),1),dark(col(i),2));
      if (Math.max(clear(r),clear(r+1)) < (heavy ? 83 : 190)) continue;
      if (clear(l-1) < 30 || (!double && v-u < .11*sh && clear(l-1) < 120)) continue;
      if (dir < 0 ? u <= key : v < key-.28*sh) continue;
      if (!double && v-u < .12*sh && (clear(r) < 130 || clear(l-1) < 140)) continue;
      if (v-u > .36*sh && clear(r) < 135) continue;
      if (!heavy && (l < 2 || clear(l-1) < 170)) continue;
      if (signs.some(p => p.start === (dir > 0) && Math.abs(p.x-x) < .42*sh)) continue;
      signs.push({x:(u+v-1)>>1,start:dir > 0,heavy});
      for (let y = s+Math.ceil(.27*sh); y < t-.26*sh; y++)
        if (light[y] < .6 && Math.abs(y-s-sh/2) > .042*sh)
          for (let i = l; i < r; i++) pixels[(y-a)*w+col(i)] = 255;
    }
  }
  return signs;
}

function brackets({gray,w}, {s,t,key,a,signs}) {
  const sh = t-s, found = [];
  for (let y = Math.max(0,s-Math.round(2.2*sh)); y < s-.49*sh; y++) {
    for (const [l,r] of runs(Math.max(0,key-Math.round(.6*sh)),w,x => gray[y*w+x] < 185,
        // A one-pixel break can detach the hook from a short, blurred rule.
        (sh <= 34 && y >= a) || (!found.length && signs.some(p => !p.start)) ? 2 : 1)) {
      if (r-l < 1.15*sh || found.some(b => Math.abs(b.l-l) < .3*sh)) continue;
      let bottom = y;
      for (let x = Math.max(0,l-2); x <= l+.14*sh; x++) {
        let k = y+1;
        while (k < s && gray[k*w+x] < 190) k++;
        bottom = Math.max(bottom,k);
      }
      if (bottom-y >= .32*sh && bottom-y < 1.1*sh && bottom >= a-.6*sh)
        found.push({l,r,y,bottom});
    }
  }
  return found.sort((p,q) => p.l-q.l);
}

// A bracket can reveal a missed bar line, e.g. one crossed by a slur.
// Snap to a full-height stroke instead of slicing through a note.
function markBars({gray,w},sys) {
  const {key,edge,s,t,bars,signs,brackets} = sys, sh = t-s;
  const boundaries = bars.map(([l]) => l);
  boundaries.push(edge);
  for (const mark of [...signs,...brackets,...(sys.symbols || [])]) {
    const x = mark.x ?? mark.l;
    const nearest = xs => xs.reduce((p,q) => Math.abs(x-p) <= Math.abs(x-q) ? p : q);
    let at = nearest(boundaries);
    if (Math.abs(at-x) > .72*sh && x > key+.6*sh && x < edge-.6*sh) {
      const lines = runs(Math.floor(x-.55*sh),Math.ceil(x+.55*sh),j => {
        let n = 0;
        for (let y = s; y <= t; y++) if (gray[y*w+j] < 184) n++;
        return n >= .89*sh;
      }).map(([p,q]) => (p+q-1)>>1);
      if (!lines.length) continue;
      at = nearest(lines);
      if (Math.abs(at-nearest(boundaries)) < .5*sh) continue;
      boundaries.push(at);
    }
    if (Math.abs(at-x) <= .72*sh) mark.at = at;
  }
  boundaries.sort((a,b) => a-b);
  for (let i = 1; i < boundaries.length; i++)
    bars[i-1] = [boundaries[i-1],i === boundaries.length-1 ? w : boundaries[i]];
}

function cleanStaff({w, gray, light, cover}, {a, s, t, ly, pixels}) {
  const {labels, boxes} = components(w, a, ly, (x, y) => gray[y*w+x] < 160);
  for (let i = 0; i < labels.length; i++) {
    const b = boxes[labels[i]];
    if (!b || b.bottom < s || b.top > t) pixels[i] = 255;
  }
  // Preserve faint lines through JPEG cleanup, including both outer edges.
  for (const [p,q] of runs(s,t+1,y => light[y] > .65)) {
    let best = p, density = -1;
    for (let y = p; y < q; y++) {
      let sum = 0;
      for (let x = 0; x < w; x++) sum += 255-gray[y*w+x];
      if (sum > density) { best = y; density = sum; }
    }
    if (p === s) best = s;
    else if (q === t+1) best = t;
    for (let x = 0; x < w; x++) {
      const v = gray[best*w+x];
      if (v < 200) pixels[(best-a)*w+x] = 0;
    }
  }
  for (const y of [s-1,t+1]) {
    if (y < a || y >= ly || light[y] <= .65 || cover[y] > .45) continue;
    // A blurred outer rule can fill every gap between a rest and a pickup.
    // Keep stems and heads that continue outside the rule.
    const outside = y === s-1 ? y-1 : y+1;
    for (let x = 0; x < w; x++)
      if (gray[y*w+x] >= 128 || (t-s <= 34 && light[y] > .9 && gray[outside*w+x] > 200))
        pixels[(y-a)*w+x] = 255;
  }
  const sp = (t-s)/4;
  const thick = runs(0, w, x => {
    let n = 0;
    for (let y = s; y <= t; y++) if (gray[y*w+x] < 100) n++;
    return n > .9 * (t-s+1);
  }).filter(([l,r]) => r-l >= Math.max(3, .5*sp));
  if (!thick.length) return;
  const dots = components(w, s, t+1, (x,y) => light[y] <= .3 && gray[y*w+x] < 160);
  function empty(b, c) {
    const mid = s + Math.round(c*sp);
    for (let y = mid-1; y <= mid+1; y++)
      for (let x = b.l; x <= b.r; x++) if (dots.labels[(y-s)*w+x]) return false;
    return true;
  }
  const candidates = dots.boxes.filter(b => {
    if (!b) return false;
    const width = b.r-b.l+1, height = b.bottom-b.top+1;
    return width <= .8*sp && height <= .8*sp && width >= .6*height;
  });
  const erase = new Set();
  for (const p of candidates) {
    if (Math.abs(p.sy/p.n-s-1.5*sp) > .4*sp || !empty(p,.5) ||
        !thick.some(([l,r]) => l-1.5*sp <= p.r+1 && p.l <= r-1+1.5*sp)) continue;
    for (const q of candidates) {
      if (Math.abs(p.sx/p.n-q.sx/q.n) <= 2 && Math.abs(q.sy/q.n-s-2.5*sp) <= .4*sp &&
          empty(q,3.5)) erase.add(p.id).add(q.id);
    }
  }
  for (let i = 0; i < dots.labels.length; i++)
    if (erase.has(dots.labels[i])) pixels[(s-a)*w+i] = 255;
}

// Some scans connect chord text to the top of a beam by one or two pixels.
// Isolate long horizontal strokes before labelling the ink above the staff.
function cleanAbove(sys,{gray,light}) {
  const {w,a,s,t,pixels,key} = sys;
  const sh = t-s, height = s-a;
  if (height < 3) return;
  const beam = new Uint8Array(w*height);
  for (let y = 0; y < height; y++) {
    const off = y*w;
    for (const [l,r] of runs(key,w,x => pixels[off+x] < 160)) {
      if (r-l > 3*sh && y < height-.55*sh) {
        // The top of a repeat ending touches the staff only at its ends.
        pixels.fill(255,off+l,off+r);
        for (const x of [l,r-1]) {
          for (let j = y+1; j < height && pixels[j*w+x] < 160; j++) {
            pixels.fill(255,j*w+Math.max(0,x-1),j*w+Math.min(w,x+2));
          }
        }
      } else if (r-l >= .6*sh) {
        beam.fill(1,off+l,off+r);
      }
    }
  }
  const {labels,boxes} = components(w,0,height,(x,y) =>
    x >= key && !beam[y*w+x] && pixels[y*w+x] < 160);
  for (const b of boxes) {
    if (!b || b.bottom === height-1 || b.top > height-.3*sh ||
        b.r-b.l > 1.6*sh || b.bottom-b.top < .16*sh) continue;
    // A sloping beam can leave a triangular tip above its widest row.
    // Unlike a chord glyph, it joins that row along most of its base.
    let contact = 0;
    for (let x = b.l; x <= b.r; x++) {
      if (labels[b.bottom*w+x] === b.id && beam[(b.bottom+1)*w+x]) contact++;
    }
    if (contact > .85*(b.r-b.l+1) && b.bottom-b.top < .3*sh) continue;
    // Only text above a beam, never a note head or stem below it.
    for (let x = Math.max(key,b.l-2); x <= Math.min(w-1,b.r+2); x++) {
      if (beam[(b.bottom+1)*w+x] || beam[(b.bottom+2)*w+x]) b.erase = true;
      if (beam[(b.top-1)*w+x]) { b.erase = false; break; }
    }
  }
  for (let i = 0; i < labels.length; i++) if (boxes[labels[i]]?.erase) pixels[i] = 255;

  // Follow the contacts with the staff upwards. A chord touching the side
  // of a beam extends outside its two stems. On a single stem it branches
  // out above a narrow neck. Keep the stem and the full span of the beam.
  let base = s;
  while (base > a && light[base-1] > .65) base--;
  const upper = components(w,a,base,(x,y) => x >= key && pixels[(y-a)*w+x] < 160);
  for (const part of upper.boxes) {
    if (!part || base-part.top < .36*sh || part.r-part.l > 3*sh) continue;
    const at = (x,y) => upper.labels[(y-a)*w+x] === part.id;
    const feet = runs(part.l,part.r+1,x => at(x,base-1));
    let left = feet[0]?.[0], right = feet.at(-1)?.[1];
    let top = part.top;
    if (!feet.length) top = base;
    else if (right-left < .23*sh) {
      // A curved flag grows to the right, a slur has a thin, open arch.
      if (part.r-part.l < .16*sh || (part.r-left < .48*sh &&
          left-part.l < .08*sh && base-top < .41*sh)) continue;
      top = base-1;
      while (top > part.top) {
        const row = runs(part.l,part.r+1,x => at(x,top-1));
        if (row.length !== 1 || row[0][1]-row[0][0] > .15*sh ||
            row[0][0] < left-1 || row[0][1] > right+1) break;
        top--;
      }
    } else {
      // A slash or superscript touching a flag is separated by a thin tip.
      const width = right-left;
      let below = 0, peak = 0;
      for (let y = base-1; y > part.top; y--) {
        let n = 0, above = 0;
        for (let x = left; x < right; x++) {
          if (at(x,y)) n++;
          if (at(x,y-1)) above++;
        }
        if (n && n < below && n < above && n <= .42*peak &&
            peak >= .48*width && y > part.top+.14*sh) {
          top = y;
          break;
        }
        if (n <= .1*sh && y < base-.23*sh && above && peak > .46*width) {
          top = y;
          break;
        }
        peak = Math.max(n,peak);
        below = n;
      }
      // Sloping beams can meet a sharp at the low end. Remove a spur
      // only when a clear vertical gap separates it from the beam below.
      const spurEnd = part.l < left-.4*sh ? Math.min(right,left+Math.ceil(.14*sh)) : left;
      for (let x = left; x < spurEnd; x++) {
        if (!at(x,base-1)) continue;
        let y = base-1;
        while (y >= top && at(x,y)) y--;
        if (y < top || base-y > .33*sh) continue;
        for (; y >= top; y--) if (at(x,y)) pixels[(y-a)*w+x] = 255;
      }
      if (part.r-right > .27*sh && width < .5*sh && base-top > .5*sh) {
        // A thick printed chord fused to the top of a downward-stem note.
        for (let y = base-1; y > top; y--) {
          if (runs(left,right,x => at(x,y)).some(([l,r]) => r-l > .65*width)) continue;
          if (base-y > .09*sh) { top = base; break; }
        }
      }
    }
    for (let y = part.top; y <= part.bottom; y++) for (let x = part.l; x <= part.r; x++) {
      if (at(x,y) && (y < top || x < left || x >= right)) pixels[(y-a)*w+x] = 255;
    }
  }

  // The two arcs and numeral of a triplet can be three disconnected
  // components. Restore them together only over three evenly spaced stems.
  const stems = runs(key,w,x => {
    for (let y = s+Math.round(.18*sh); y <= s+.56*sh; y++) if (gray[y*w+x] >= 160) return false;
    return true;
  }).map(([l,r]) => (l+r)>>1);
  sys.triplets = [];
  const y0 = Math.max(a,s-Math.round(.78*sh)), y1 = s-Math.round(.16*sh);
  const col = columns(gray,w,y0,y1);
  for (let i = 2; i < stems.length; i++) {
    const [l,m,r] = stems.slice(i-2,i+1);
    if (r-l < 1.28*sh || r-l > 2.5*sh || Math.abs(l+r-2*m) > .22*sh) continue;
    if (Math.max(...col.slice(m-2,m+3)) < .22*sh || col.slice(l,r).filter(Boolean).length < .72*(r-l)) continue;
    const sides = [...col.slice(l,m-Math.ceil(.25*sh)),...col.slice(m+Math.ceil(.25*sh),r)];
    if (Math.max(...sides) > .2*sh || median(sides) > .15*sh) continue;
    const arc = x => {
      for (let y = y0; y < y1; y++) if (gray[y*w+x] < 160) return y;
      return y1;
    };
    const peak = Math.min(arc(m-1),arc(m),arc(m+1));
    if (arc(l+1) <= peak+.1*sh || arc(r-1) <= peak+.1*sh ||
        arc((l+m)>>1) > s-.35*sh || arc((m+r)>>1) > s-.35*sh) continue;
    const x0 = Math.max(key,l-2), x1 = Math.min(w,r+3);
    for (let y = y0; y < s; y++)
      pixels.set(gray.subarray(y*w+x0,y*w+x1),(y-a)*w+x0);
    sys.triplets.push([x0,x1]);
  }
}

function barLines({w, h, gray, light}, {s,t,faint}) {
  const full = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    if (gray[Math.max(0,s-4)*w+x] < 128 || gray[Math.min(h-1,t+4)*w+x] < 128) continue;
    let n = 0;
    for (let y = s; y <= t; y++) {
      const v = gray[y*w+x];
      if (faint && v >= 200) { n = 0; break; }
      if (v < (faint ? 160 : 128)) n++;
    }
    if (n > .95*(t-s+1)) full[x] = 1;
  }
  const lines = [];
  for (const [l,r] of runs(0, w, x => full[x], 3)) {
    let sum = 0, count = 0;
    for (let x = l; x < r; x++) if (full[x]) { sum += x; count++; }
    let c = Math.floor(sum/count);
    if (!full[c]) c = full.lastIndexOf(1,r-1);
    // A note stem often stops just short of the fourth pixel outside the staff.
    const extendsPast = y => y >= 0 && y < h && light[y] < .7 &&
      [c-1,c,c+1].some(x => x >= 0 && x < w && gray[y*w+x] < 100);
    if (extendsPast(s-1) || extendsPast(t+1) ||
        (light[t+1] > .7 && extendsPast(t+2))) continue;
    let wide = 0, joined = 0;
    for (let y = Math.max(0,s-2); y <= Math.min(h-1,t+2); y++) {
      if (light[y] > .7 || gray[y*w+c] >= 160) continue;
      let p = c, q = c;
      while (p > 0 && gray[y*w+p-1] < 160) p--;
      while (q+1 < w && gray[y*w+q+1] < 160) q++;
      if (q-p+1 >= Math.max(6,.17*(t-s))) {
        if (light[y] <= .3) wide++;
        joined++;
      }
    }
    // In a dense beam group, even note heads can cover over 30% of a row.
    const tolerance = Math.max(2,.07*(t-s));
    if (wide <= tolerance && joined < 2*tolerance) lines.push(c);
  }
  return lines;
}

function afterKey({w, cover, light, gray}, {s,t,a,ly}, first) {
  const sh = t-s, col = new Uint16Array(w);
  for (let y = Math.max(a,s-8); y < ly; y++) {
    if (cover[y] > .45 || light[y] > .3) continue;
    for (let x = 0; x < w; x++) if (gray[y*w+x] < 128) col[x]++;
  }
  const start = col.findIndex(n => n);
  if (start < 0) return 0;
  const from = start + Math.round(1.1*sh);
  const gaps = runs(start, Math.floor(w*.3), x => !col[x]);
  const clef = gaps.find(([l,r]) => l-start >= .5*sh && l <= from && r-l > .52*sh);
  if (clef && !first) return clef[0];
  let key = gaps.find(([l,r]) => r-Math.max(l,from) >= 4)?.[0] ?? 0;
  // Closely printed accidentals can leave only one white column before the meter.
  if (!key || key-start > 2.35*sh) key = gaps.find(([l]) => l >= from)?.[0] ?? 0;
  if (!first || !key) return key;
  const [meter] = runs(key, Math.floor(w*.3), x => col[x], 2);
  if (!meter) return key;
  const [l,r] = meter;
  if (l-key > .6*sh || r-l < .23*sh || r-l > .58*sh) return key;
  // A stacked time signature fills the top and bottom spaces, unlike a single note.
  let rows = 0, top = t, bottom = s;
  for (let y = s; y <= t; y++) {
    if (cover[y] > .7) continue;
    let n = 0;
    for (let x = l; x < r; x++) if (gray[y*w+x] < 128) n++;
    if (n >= 2) { rows++; top = Math.min(top,y); bottom = y; }
  }
  return rows >= .4*sh && bottom-top >= .65*sh ? r : key;
}

function lyricBands({w,bass}, sys) {
  const {s,t,a,b,ly,key,pixels} = sys;
  const sh = t-s, count = new Uint32Array(b-a);
  for (let y = ly; y < b; y++) {
    for (let x = key; x < w; x++) if (pixels[(y-a)*w+x] < 128) count[y-a]++;
  }
  // A fine-print footer can be wider and darker than the lyric above it.
  // Exclude it from both the OCR input and the image fallback.
  const strips = runs(ly,b,y => count[y-a] > .002*w,2);
  const footer = strips.at(-1);
  if (!sys.next && !bass && strips.length > 1 && footer) {
    const [p,q] = footer;
    if (p-t > 1.35*sh && q-p < .39*sh && Math.max(...count.slice(p-a,q-a)) > .16*w) {
      count.fill(0,p-a);
      pixels.fill(255,(p-a)*w);
    }
  }
  // Count broad horizontal bands, ignoring beams, slurs and thin ending brackets.
  const bands = runs(ly, b, y => count[y-a] > w*(bass ? .04 : .018), bass ? 1 : 2)
    .filter(([p,q]) => q-p >= .32*sh && q-t >= .85*sh);
  // A response at the right edge may not reach the full-line threshold.
  // Check the spacing and alignment before the next staff's chord symbols.
  if (sys.next && !bass) {
    for (let i = 1; i < strips.length; i++) {
      const [p,q] = strips[i-1], [l,r] = strips[i], chord = strips[i+1]?.[0];
      if (p-t < .4*sh || q-p < .4*sh || l-q > .24*sh ||
          r-l < .7*(q-p) || r-l > 1.25*(q-p)) continue;
      const index = bands.findIndex(v => Math.abs(v[1]-q) <= 2);
      if (index < 0) continue;
      const ink = columns(pixels,w,l-a,r-a), start = ink.findIndex(Boolean);
      if (start < .65*w || ink.filter(Boolean).length < .45*sh ||
          !columns(pixels,w,p-a,q-a).slice(start).some(Boolean)) continue;
      if (chord && sys.next-chord < 1.75*sh && chord-r >= .14*sh) {
        pixels.fill(255,(chord-a)*w);
        count.fill(0,chord-a);
      }
      bands.splice(index+1, bands.length, [l,r]);
      break;
    }
  }
  // Adjacent verses can touch. Look for two rows of glyphs with a trough
  // between them, measuring backwards from the bottom to skip low notes.
  if (bands.length === 1) {
    const [p,q] = bands[0];
    if (q-p > 1.15*sh && q-t > 1.75*sh) {
      const start = Math.max(p+Math.round(.48*sh),q-Math.round(.82*sh));
      let mid = start;
      for (let y = start; y < q-.49*sh; y++)
        if (count[y-a] < count[mid-a]) mid = y;
      const height = q-mid;
      if (mid-t > 1.02*sh && count[mid-a] < .1*w)
        bands.splice(0,1,[Math.max(p,mid-height),mid],[mid,q]);
    }
    // A last syllable on its own may not reach the page-wide threshold.
    // Require matching ink directly above it, at a normal verse spacing.
    if (bands.length === 1 && b-q > .45*sh) {
      for (const [l,r] of runs(q,b,y => count[y-a] > .08*sh)) {
        if (l-q < .12*sh || l-q > .45*sh || r-l < .34*sh || r-l > .85*sh) continue;
        let best = 0;
        for (let gap = Math.round(.6*sh); gap <= sh; gap++) {
          let hits = 0, ink = 0;
          for (let y = l; y < r; y++) for (let x = key; x < w; x++) {
            if (pixels[(y-a)*w+x] >= 128) continue;
            ink++;
            if (pixels[(y-a-gap)*w+x] < 128) hits++;
          }
          if (hits > .1*sh*sh) best = Math.max(best,hits/ink);
        }
        if (best > .7) {
          bands.splice(0,1,[Math.max(p,q-Math.round(.6*sh)),q],[l,r]);
          break;
        }
      }
    }
  }
  sys.hasLyrics = bands.length > 0;
  sys.textTop = bands.length ? Math.max(ly,bands[0][0]-2) : ly;
  if (bands.length < 2) return [];
  const height = median(bands.slice(1).map(([p,q]) => q-p));
  if (height > (bass ? 1.1 : .95)*sh) return [];
  const result = [];
  for (let [p,q] of bands) {
    if (q-p < .65*height) continue;
    if (q-p > 1.3*height) p = Math.max(p,q-Math.max(height,Math.round(.56*sh)));
    if (result.length && p-result.at(-1)[1] > .75*sh) break;
    if (p-t < .28*sh) continue;
    // Restore the thin rows at the top and bottom of letters.
    for (let k = 0; k < 2 && p > ly && count[p-a-1] && count[p-a-1] <= .018*w; k++) p--;
    for (let k = 0; k < 2 && q < b && count[q-a] && count[q-a] <= .018*w; k++) q++;
    result.push([p,q]);
  }
  for (let i = 1; i < result.length; i++) {
    if (result[i][0] < result[i-1][1])
      result[i][0] = result[i-1][1] = Math.round((result[i][0]+result[i-1][1])/2);
  }
  if (result.length > 1) sys.textTop = result[0][0];
  return result.length > 1 ? result : [];
}

function columns(pixels, w, start, end) {
  const col = new Uint16Array(w);
  for (let y = start; y < end; y++)
    for (let x = 0; x < w; x++) if (pixels[y*w+x] < 128) col[x]++;
  return col;
}

// Printed repeat instructions sometimes sit below a final whole rest. Require
// a single short horizontal rectangle in the second space and a detached
// block of text, so an isolated syllable or a sustained dash stays intact.
function cleanEnding({light}, {w,s,t,a,b,bars,pixels}) {
  const sh = t-s, last = bars.at(-1)[0];
  if (bars.length < 2) return;
  let right = w;
  while (right > last && pixels[(s-a)*w+right-1] >= 160) right--;
  const margin = Math.round(.45*sh);
  let l = right, r = last, n = 0;
  for (let y = s; y <= t; y++) {
    if (light[y] > .65) continue;
    for (let x = last+margin; x < right-margin; x++) {
      if (pixels[(y-a)*w+x] >= 128) continue;
      if (y < s+.24*sh || y > s+.51*sh) return;
      l = Math.min(l,x);
      r = Math.max(r,x);
      n++;
    }
  }
  if (r-l < .3*sh || r-l > .75*sh || n < .04*sh*sh) return;
  const ink = columns(pixels,w,t+4-a,b-a);
  const left = lyricX(ink,last);
  if (ink.slice(left).filter(v => v).length < 1.5*sh) return;
  for (let y = t+4; y < b; y++) pixels.fill(255,(y-a)*w+left,(y-a+1)*w);
}

function lyricX(ink, x) {
  if (!ink[x]) return x;
  const lo = Math.max(1,x-60), hi = Math.min(ink.length-2,x+61);
  let best = x, dist = Infinity;
  for (const [l,r] of runs(lo,hi,i => !ink[i])) {
    const mid = (l+r-1) >> 1;
    if (r-l >= 3 && Math.abs(x-mid) < dist) { best = mid; dist = Math.abs(x-mid); }
  }
  return best;
}

function versePixels(sys, verse) {
  const {pixels,w,a,ly,bands,bars} = sys;
  if (!bands.length) return pixels;
  const [top,end] = bands[0], [p,q] = bands[verse] ?? bands[0];
  const out = pixels.slice();
  out.fill(255,(end-a)*w);
  if (p === top) return out;

  // Replace only the sung part of each measure. The chorus can start halfway
  // through the last measure with two verses, even before the next bar line.
  const first = columns(pixels,w,top-a,end-a), other = columns(pixels,w,p-a,q-a);
  for (const [l,r] of bars) {
    const x0 = l === bars[0][0] ? 0 : lyricX(other,l);
    const x1 = r === bars.at(-1)[1] ? w : lyricX(other,r);
    let last = x1-1;
    while (last >= x0 && !other[last]) last--;
    if (last < x0) continue;
    const left = x0 === 0 ? 0 : lyricX(first,l);
    const right = x1 === w ? w : lyricX(first,r);
    let until = right;
    if (last + (end-top) < right) {
      until = lyricX(first,last + Math.round(.5*(end-top)));
      if (until <= last) until = right;
    }
    for (let y = 0; y < Math.max(q-p,end-top); y++) {
      const dest = (top-a+y)*w;
      out.fill(255, dest+left, dest+until);
      if (y < q-p) {
        const src = (p-a+y)*w;
        out.set(pixels.subarray(src+x0,src+last+1),dest+x0);
      }
    }
  }
  // Low notes and slurs can descend into the first lyric band. Preserve
  // components entering from above without copying the first verse with them.
  const lower = components(w,ly,end,(x,y) => pixels[(y-a)*w+x] < 160);
  const preserve = part => part && part.top < top-1 && part.bottom < end-2;
  let next = top;
  for (const part of lower.boxes) {
    if (preserve(part) && part.r >= sys.key) next = Math.max(next,part.bottom+3);
  }
  next = Math.min(next,sys.b-Math.max(end-top,q-p));
  if (next > top) {
    out.copyWithin((next-a)*w,(top-a)*w);
    out.fill(255,(top-a)*w,(next-a)*w);
  }
  for (let i = (top-ly)*w; i < lower.labels.length; i++) {
    const part = lower.boxes[lower.labels[i]];
    if (!preserve(part)) continue;
    const j = (ly-a)*w+i;
    out[j] = Math.min(out[j],pixels[j]);
  }
  return out;
}

// A tightly spaced pickup may be joined to the time signature. Check for
// a low note head or ledger line crossing the proposed left cut.
function protectPickup({w,gray,light}, {s,t,b}, left, key) {
  const sh = t-s;
  const from = Math.max(left+Math.round(sh),key-Math.round(.9*sh));
  const until = Math.min(w,key+Math.round(.4*sh));
  let edge = key;
  for (let y = t+1; y < Math.min(b,t+.48*sh); y++) {
    if (light[y] > .55) continue;
    for (const [l,r] of runs(from,until,x => gray[y*w+x] < 120)) {
      if (r-l >= .25*sh && r >= key-.18*sh) edge = Math.min(edge,l);
    }
  }
  return edge;
}

function system(page, [s,t], [a,b], first, commonKey, extent, next) {
  const {w,gray,h,cover,light} = page, ly = Math.min(h,t+4);
  const faint = cover[s] <= .45 || cover[t] <= .45;
  const sys = {s,t,a,b,w,ly,faint,next,light,edge:extent?.[1] ?? w,pixels:gray.slice(a*w,b*w)};
  sys.original = gray.subarray(a*w,b*w);
  sys.paired = !!page.bass;
  cleanStaff(page,sys);
  const lines = barLines(page,sys);
  let key = afterKey(page,sys,first);
  // A first note very close to the clef can hide the four-column gap.
  if (!first && commonKey && key > commonKey && key < commonKey+1.5*(t-s)) {
    key = commonKey;
  }
  if (extent) {
    const [left] = extent, sh = t-s;
    // Some continuation staves start with just a thin rule and no clef.
    let clef = false;
    for (let y = s; y <= t && !clef; y++) {
      if (light[y] > .45) continue;
      for (let x = left+Math.ceil(.1*sh); x < left+.52*sh; x++)
        if (gray[y*w+x] < 128) clef = true;
    }
    if (!clef) key = left;
    else {
      key = protectPickup(page,sys,left,key);
      if (commonKey && key < commonKey && commonKey-key < sh && key-left >= .8*sh) {
        // Only advance over accidentals repeated at the beginning of other
        // lines when there is no descending stem or head in the gap.
        let low = false;
        for (let y = t+2; y < Math.min(b,t+.46*sh); y++) {
          if (light[y] > .55) continue;
          for (let x = key; x < commonKey; x++) if (gray[y*w+x] < 128) low = true;
        }
        if (!low && commonKey-left < 2.25*sh) key = commonKey;
      }
    }
  }
  if (first && commonKey && Math.abs(key-commonKey) < .18*(t-s)) {
    // A meter fused to the following rest may not have a white column.
    // Both numerals must have substantial, vertically aligned strokes.
    const sh = t-s;
    const ink = x => {
      let u = 0, v = 0;
      for (let y = s; y <= t; y++) if (light[y] < .65 && gray[y*w+x] < 145) {
        if (y < s+.5*sh) u++;
        else v++;
      }
      return Math.min(u,v);
    };
    const [meter] = runs(key,key+Math.round(.7*sh),x => ink(x) >= .075*sh,3);
    if (meter) {
      const [l,r] = meter;
      if (l-key < .3*sh && r-l >= .22*sh && r-l <= .55*sh &&
          Array.from({length:r-l},(_,i) => ink(l+i)).filter(n => n >= .13*sh).length >= .13*sh)
        key = r;
    }
  }
  // Trim narrow fragments up to the first clear gap, never past a low note.
  if (extent) {
    const sh = t-s;
    const [gap] = runs(key,Math.round(key+.48*sh),x => {
      for (let y = s-Math.round(.22*sh); y < t+.4*sh; y++)
        if (light[y] < .65 && gray[y*w+x] < 145) return false;
      return true;
    }).filter(([l,r]) => r-l >= .07*sh);
    if (gap && gap[0]-key < .22*sh) key = gap[0];
  }
  sys.key = key;
  sys.signs = repeatSigns(page,sys);
  sys.brackets = brackets(page,sys);
  cleanAbove(sys,page);
  // A faint line may end before its last notes. Use this estimate only
  // to avoid an extra break at the final rule, never to crop the pixels.
  let edge = Math.min(w,extent?.[1] ?? w);
  while (edge > key && gray[s*w+edge-1] >= 200 && gray[t*w+edge-1] >= 200) edge--;
  const edges = [key,...lines.filter(c => c > key && c < edge &&
    !sys.triplets?.some(([l,r]) => c >= l && c < r)),edge];
  const bars = sys.bars = [];
  for (let i = 1; i < edges.length; i++) {
    if (edges[i]-edges[i-1] > .6*(t-s)) bars.push([edges[i-1],edges[i]]);
  }
  if (!bars.length) bars.push([key,w]);
  bars[0][0] = key;
  for (let i = 1; i < bars.length; i++) bars[i-1][1] = bars[i][0];
  bars.at(-1)[1] = w;
  if (extent) {
    // Scanner borders beyond the ends of all five rules.
    for (let y = s; y <= t; y++) {
      const off = (y-a)*w;
      for (const [l,r] of runs(extent[1]+2,w,x => sys.pixels[off+x] < 160))
        if (r-l <= .1*(t-s)) sys.pixels.fill(255,off+l,off+r);
    }
  }
  cleanEnding(page,sys);
  sys.bands = lyricBands(page,sys);
  return sys;
}

// Label from the staff down, so a stem or slur entering the text can be
// kept on the music layer even when its bounding box overlaps a syllable.
function separate(sys) {
  const {w,a,t,s,ly,b,key,pixels,bands} = sys, sh = t-s;
  const {labels,boxes} = components(w,ly,b,(x,y) => pixels[(y-a)*w+x] < 160);
  const left = Math.max(0,Math.floor(key-.7*sh));
  const [start,end] = bands[0] ?? [Math.max(ly,sys.textTop),b];
  const profile = new Float32Array(b-ly);
  for (const part of boxes) {
    if (!part || part.l < left || part.top <= ly || part.bottom >= end ||
        part.bottom < start || part.bottom < t+.72*sh) continue;
    const h = part.bottom-part.top+1, width = part.r-part.l+1;
    if (h < .2*sh || h > 1.1*sh || width > 4*sh) continue;
    for (let y = part.top; y <= part.bottom; y++) profile[y-ly] += Math.min(width,sh);
  }
  const peak = Math.max(...profile);
  const ranges = runs(ly,end,y => profile[y-ly] > .25*peak,2);
  const mass = ([p,q]) => profile.slice(p-ly,q-ly).reduce((u,v) => u+v,0);
  let [top,bottom] = ranges.sort((u,v) => mass(v)-mass(u))[0] ?? [start,end];
  // When the majority of letters have detached final consonants the profile
  // can peak on just the lower half. Recover the full line from row density.
  const counts = y => {
    let n = 0;
    for (let x = left; x < w; x++) if (pixels[(y-a)*w+x] < 160) n++;
    return n;
  };
  const dense = runs(start,end,y => counts(y) > .04*w,2)
    .filter(([p,q]) => q-p > .3*sh && q > t+.8*sh);
  const main = dense.find(([p,q]) => p <= bottom && q >= top);
  if (main) {
    bottom = Math.max(bottom,main[1]);
    top = Math.min(top,Math.max(main[0],Math.round(bottom-.73*sh)));
  }
  if (bands.length) top = Math.min(top,start+1);
  const cut = Math.max(ly,Math.floor(top-.14*sh));
  const music = pixels.slice(), rows = bands.length ? bands : [[cut,b]];
  const lines = rows.map(([p,q]) => ({
    pixels:new Uint8Array(w*(q-p)).fill(255),w,h:q-p,sh
  }));
  const keep = new Set();
  for (const part of boxes) {
    if (!part) continue;
    // Boxed section labels just before the next clef can sit alongside
    // pickup lyrics. Ignore the frame and its contents on the left margin.
    if (part.l < left && part.r < key && part.r-part.l > 1.25*sh &&
        part.bottom-part.top < sh && part.top > t+.55*sh) {
      let horizontal = 0;
      for (const y of [part.top,part.bottom])
        for (let x = part.l; x <= part.r; x++)
          if (labels[(y-ly)*w+x] === part.id) horizontal++;
      if (horizontal > 1.7*(part.r-part.l)) {
        for (let y = part.top; y <= part.bottom; y++) {
          pixels.fill(255,(y-a)*w+part.l,(y-a)*w+part.r+1);
          music.fill(255,(y-a)*w+part.l,(y-a)*w+part.r+1);
        }
        continue;
      }
    }
    if (part.bottom < top-1 || part.top < top-.16*sh || part.top <= ly+1)
      keep.add(part.id);
    // A thin descending stem may extend down beside the last syllable.
    if (part.bottom > top+.22*sh && part.bottom <= top+.4*sh) {
      let tail = 0;
      for (let x = part.l; x <= part.r; x++)
        if (labels[(part.bottom-ly)*w+x] === part.id) tail++;
      part.stem = tail <= Math.max(1,.07*sh) && part.top <= ly+1;
    }
  }
  let index = 0;
  for (let y = ly; y < b; y++) {
    while (index < rows.length && rows[index][1] <= y) index++;
    for (let x = 0; x < w; x++) {
      const pos = (y-a)*w+x, id = labels[(y-ly)*w+x];
      if (!id || !keep.has(id) || (y >= top && !boxes[id].stem && boxes[id].bottom > top+.22*sh)) {
        music[pos] = 255;
        if (index < rows.length && y >= rows[index][0] && x >= left &&
            (index || y <= bottom+.15*sh))
          lines[index].pixels[(y-rows[index][0])*w+x] = pixels[pos];
      }
    }
  }
  return {music,lines};
}

async function recognize(systems) {
  const reader = await import('./lyricread.js');
  await reader.loadReader();
  const results = await Promise.all(systems.map(async sys => {
    const {music,lines} = separate(sys);
    const readings = await Promise.all(lines.map(line => reader.readLine(line)));
    return {music,readings};
  }));
  systems.forEach((sys,i) => Object.assign(sys,results[i]));
}

function words(sys,verse) {
  const first = sys.readings?.[0];
  if (!first) return [];
  const other = sys.readings[verse];
  if (!verse || !other) return first;
  if (!other.length) return [];
  // A short second verse can share the beginning or the chorus with verse one.
  const sh = sys.t-sys.s;
  const l = other[0].x > .65*sys.w ? other[0].x :
    sys.bars.find(([a,b]) => other[0].x >= a && other[0].x < b)?.[0] ?? 0;
  // An empty pickup in verse two is silence, not a shared opening phrase.
  const opening = l === sys.bars[0][1] && l-sys.key < 1.7*sh ? [] :
    first.filter(c => c.x < l && c.x < other[0].x-.55*sh);
  return [...opening,...other,
    ...first.filter(c => c.x > other.at(-1).x+.85*sh)];
}

// Place centres between lower and upper bounds propagated from each end.
function arrange(chars,width,size) {
  // Paperlogy 7 Bold advances are 792/900 em for Hangul and 385/900 for '-'.
  const half = chars.map(c => size*(/[가-힣…]/.test(c.t) ? .46 : /[?~]/.test(c.t) ? .35 : .24));
  const high = [];
  for (let j = chars.length-1; j >= 0; j--) {
    high[j] = Math.min(chars[j].x+size/2,j+1 === chars.length ?
      width-half[j] : high[j+1]-half[j]-half[j+1]);
  }
  const result = [];
  for (let j = 0; j < chars.length; j++) {
    const low = Math.max(chars[j].x-size/2,j ?
      result[j-1][1]+half[j-1]+half[j] : half[j]);
    if (low > high[j]+.001) return null;
    result.push([chars[j].t,Math.max(low,Math.min(chars[j].x,high[j]))]);
  }
  return result;
}

// All coordinates here are in source pixels relative to the system crop.
// Use the original grey levels for the rules: cleanStaff has darkened some
// of them for segmentation. Estimate the paper under each crossing from
// the rest of that scanline, then interpolate only across the dark band.
function liftRules(sys, music) {
  const {s,t,a,b,w,key,original} = sys, h = b-a, step = (t-s)/4;
  const ink = new Uint8Array(w*h), base = new Uint8Array(h);
  const hist = new Uint32Array(256), end = Math.min(w,sys.edge);
  const lo = Math.max(0,s-a-Math.ceil(step)), hi = Math.min(h,t-a+Math.ceil(step));
  for (let y = lo; y < hi; y++) {
    hist.fill(0);
    for (let x = key; x < end; x++) hist[original[y*w+x]]++;
    let n = .63*(end-key), j = 0;
    while (j < 255 && (n -= hist[j]) > 0) j++;
    base[y] = 255-j;
  }
  const bands = [], rule = new Uint8Array(h);
  for (let i = 0; i < 5; i++) {
    const mid = s-a+i*step;
    let y = Math.round(mid);
    for (let j = Math.ceil(mid-.38*step); j <= mid+.38*step; j++)
      if (base[j] > base[y]) y = j;
    let l = y, r = y+1;
    const threshold = Math.max(53,.41*base[y]);
    while (l > lo && base[l-1] >= threshold && y-l < .34*step) l--;
    while (r < hi && base[r] >= threshold && r-y <= .39*step) r++;
    rule.fill(1,l,r);
    let mass = 0, sum = 0;
    for (let j = l; j < r; j++) { sum += (j+.5)*base[j]; mass += base[j]; }
    bands.push({l,r,cy:mass ? sum/mass : y+.5});
  }
  const top = bands[0].cy, d = (bands[4].cy-top)/4;
  for (let j = 0; j < music.length; j++) {
    if (music[j] < 255) ink[j] = 255-original[j];
    else if (original[j] >= 160 && original[j] < 225 &&
        (music[j-1] < 160 || music[j+1] < 160 || music[j-w] < 160 || music[j+w] < 160))
      ink[j] = 255-original[j];
  }
  for (const {l,r} of bands) {
    for (let x = key; x < w; x++) {
      const u = ink[(l-1)*w+x] || 0, v = ink[r*w+x] || 0;
      for (let y = l; y < r; y++) {
        const j = y*w+x, f = (y-l+1)/(r-l+1);
        const surplus = (ink[j]-base[y]-23)*230/Math.max(65,255-base[y]);
        const bridge = Math.min(u,v)+.39*(u*(1-f)+v*f-Math.min(u,v));
        ink[j] = Math.min(ink[j],Math.max(0,surplus,bridge));
      }
    }
  }
  // Folds, watermark and local changes in print weight can leave a
  // second, pale stripe beside the rule. Compare paper on both sides.
  const reach = Math.round(1.12*d);
  for (const {l,r} of bands) {
    for (let y = Math.max(0,l-1); y <= Math.min(r,h-1); y++) {
      const off = y*w;
      for (let x = key; x < w; x++) {
        const j = off+x;
        if (!ink[j] || ink[j] >= 174) continue;
        const flank = Math.max(original[off+Math.max(key,x-reach)],original[off+Math.min(w-1,x+reach)]);
        if ((flank < 194 && original[j] >= flank-28 || ink[j] <= 128 && !rule[y] && base[y] > 58) &&
            ink[j-w] < 134 && ink[j+w] < 134)
          ink[j] = Math.min(ink[j],58);
      }
    }
  }
  return {w,h,key,d,top,rule,ink,bands,base,paired:sys.paired};
}

// Look for a narrow continuous ridge. Require exposed shaft between the
// broad ends, so a rest, accidental or note head alone cannot be a stem.
function shafts({w,h,key,d,top,ink,rule}) {
  const candidates = [], delta = Math.max(2,Math.round(.46*d));
  for (let x = key; x < w; x++) {
    let l = -1, r = -1, n = 0, narrow = 0, weight = 0;
    for (let y = Math.max(0,Math.floor(top-3.6*d)); y <= h; y++) {
      const j = y*w+x;
      if (y < h && (ink[j] >= 76 || ink[j] >= 39 && ink[j] > Math.max(ink[j-delta],ink[j+delta])+25)) {
        if (l < 0) l = y;
        r = y+1;
        if (!rule[y]) {
          n++;
          if ((x < key+delta || ink[j-delta] < 88) &&
              (x+delta >= w || ink[j+delta] < 88)) {
            narrow++;
            weight += ink[j];
          }
        }
      } else if (l >= 0 && (y === h || (!rule[y] && y-r >= .33*d))) {
        if (r-l >= 2.48*d && n >= .78*d && narrow >= .28*d &&
            l < top+4.6*d && r > top-.6*d) {
          const prev = candidates.at(-1);
          if (prev && prev.r === x && Math.min(prev.bottom,r)-Math.max(prev.top,l) > 1.5*d) {
            prev.r++;
            if (weight > prev.weight) Object.assign(prev,{top:l,bottom:r,weight});
          } else candidates.push({l:x,r:x+1,top:l,bottom:r,weight});
        }
        l = -1; n = narrow = weight = 0;
      }
    }
  }
  return candidates.filter(c => c.r-c.l <= .85*d).map(c => ({...c,x:(c.l+c.r)/2}));
}

// A head protrudes to the left of an upward stem or the right of a
// downward one. Measure that protrusion row by row, away from the shaft.
function stemHeads(plan, stem, dir) {
  const {w,h,d,top,ink,key,rule} = plan, sx = stem.x;
  const tip = dir > 0 ? stem.bottom : stem.top;
  const start = Math.max(0,Math.floor(tip-(dir > 0 ? 2.65 : .35)*d));
  const end = Math.min(h,Math.ceil(tip+(dir > 0 ? .35 : 2.65)*d));
  const rows = [];
  for (let y = start; y < end; y++) {
    let span = 0, mass = 0, opposite = 0;
    for (let k = Math.ceil(.24*d); k <= 2.25*d; k++) {
      const x = Math.floor(sx-dir*k), j = y*w+x;
      if (x < key || x >= w) break;
      if (ink[j] > 118) {
        if (!span || k-span <= .52*d+1) span = k;
        if (k <= 1.32*d) mass += ink[j]/255;
      }
      if (k < .94*d && ink[y*w+Math.floor(sx+dir*k)] > 120) opposite++;
    }
    rows[y] = {span,mass,opposite};
  }
  const groups = runs(start,end,y => rows[y].span >= .66*d && rows[y].mass >= .21*d,
    Math.max(2,Math.round(.34*d)));
  const heads = [];
  for (const [l,r] of groups) {
    if (r-l < .48*d || r-l > 2.62*d) continue;
    const widths = [];
    let area = 0, other = 0;
    for (let j = l; j < r; j++) {
      const row = rows[j];
      if (row.span >= .66*d) widths.push(row.span);
      area += row.mass;
      other += row.opposite;
    }
    if (area < .24*d*d || other > .53*area || !widths.length) continue;
    const width = median(widths)+.1*d;
    if (width < .75*d || width > 2.1*d) continue;
    const split = plan.paired && r-l > 1.85*d && width < 1.95*d && area > 1.42*d*d;
    for (const [p,q] of split ? [[l,(l+r)/2],[(l+r)/2,r]] : [[l,r]]) {
      let sum = 0, weight = 0;
      for (let j = Math.ceil(p); j < q; j++) {
        const m = rows[j].mass**2;
        sum += m*(j+.5); weight += m;
      }
      const cy = split || !weight ? (p+q)/2 : sum/weight, x = sx-dir*(width/2-.04*d);
      const step = Math.round(2*(cy-top)/d), y = top+step*d/2;
      if (step < -6 || step > 14 || Math.abs(cy-tip) > 2.26*d) continue;
      // Only infer an opening from light source pixels, never from an
      // erased staff line. Ambiguous rings stay on the raster layer.
      let light = 0, core = 0, dark = 0;
      for (let j = Math.floor(p); j < q; j++) {
        for (let i = Math.floor(x-.34*d); i <= x+.34*d; i++) {
          if (Math.abs(j+.5-cy+.42*(i+.5-x)) > .22*d) continue;
          const v = plan.original[j*w+i];
          if (v > 157 && !rule[j]) light++;
          if (v < 75) dark++;
          core++;
        }
      }
      const open = light >= Math.max(2,.22*core) && area < .87*d*d;
      const certain = (open || (core && dark >= .78*core && !light)) &&
        q-p < 1.98*d && width <= 1.99*d && area > .32*d*d;
      heads.push({x,y,cy,step,width,l:p,r:q,open,certain,area,dir,stem});
    }
  }
  return heads;
}

// A large white centre can divide a half note into two disconnected
// crescents. Require a closed outline around actual white pixels.
function halfHead(plan,stem,dir) {
  const {d,w,top,ink,original,rule} = plan;
  const tip = dir > 0 ? stem.bottom : stem.top;
  const body = dir > 0 ? stem.top : stem.bottom;
  if (Math.abs(tip-body) < 2.92*d) return;
  const l = Math.max(0,Math.floor(tip-(dir > 0 ? 1.8 : .64)*d));
  const r = Math.min(plan.h,Math.ceil(tip+(dir > 0 ? .64 : 1.8)*d));
  let best;
  for (const width of [1.23*d,1.65*d]) {
    const x = stem.x-dir*width*.5;
    const i0 = Math.round(x-.25*width), i1 = Math.round(x+.25*width);
    const profile = [];
    for (let j = l; j < r; j++) {
      let n = 0;
      for (let i = i0; i < i1; i++) if (ink[j*w+i] > 105) n++;
      if (n >= .23*width) profile.push(j);
    }
    if (!profile.length) continue;
    const p = profile[0], q = profile.at(-1)+1, cy = (p+q)/2;
    if ((q-p) < .74*d || q-p > 1.88*d || Math.abs(tip-cy) > .99*d) continue;
    let hole = 0, side = 0, edge = 0;
    for (let j = p; j < q; j++) {
      const other = stem.x-dir*.93*width;
      for (let i = Math.floor(other-.14*width); i <= other+.14*width; i++)
        if (ink[j*w+i] > 112) side++;
      if (rule[j]) continue;
      for (let i = i0; i < i1; i++) {
        if (original[j*w+i] >= 146 && Math.abs(j+.5-cy+.44*(i+.5-x)) < .26*width) hole++;
        if (ink[j*w+i] > 120) edge++;
      }
    }
    if (hole < Math.max(2,.054*d*d) || side < .085*d*d || edge < .12*d*d) continue;
    const step = Math.round(2*(cy-top)/d);
    if (step < -4 || step > 14) continue;
    best = {x,y:top+step*d/2,cy,step,width,l:p,r:q,open:true,certain:true,area:.52*d*d,dir,stem};
  }
  return best;
}

function engrave(sys,music) {
  const plan = liftRules(sys,music);
  const {d,top} = plan;
  plan.original = sys.original;
  const stems = plan.stems = [], heads = plan.heads = [], bars = plan.bars = [];
  const lines = shafts(plan);
  for (const stem of lines) {
    if (lines.some(other => other !== stem && Math.abs(stem.x-other.x) < .5*d &&
        Math.min(stem.bottom,other.bottom)-Math.max(stem.top,other.top) > 2*d &&
        other.weight >= stem.weight && (other.weight > stem.weight || other.x < stem.x))) continue;
    const both = [];
    for (const dir of [1,-1]) {
      const found = stemHeads(plan,stem,dir);
      const tip = dir > 0 ? stem.bottom : stem.top;
      let near = found.filter(h => h.width >= .76*d && h.area > .27*d*d &&
        (h.width > 1.04*d || h.r-h.l < .94*d) &&
        h.r-h.l >= .55*d && Math.abs(h.cy-tip) < (h.area > .82*d*d ? 2.05 : 1.2)*d &&
        stem.bottom-stem.top > 2.8*d &&
        (dir > 0 ? h.cy-stem.top : stem.bottom-h.cy) >= 2.28*d)
        .sort((a,b) => Math.abs(a.cy-tip)-Math.abs(b.cy-tip))[0];
      if (!near || !near.certain && near.area < .84*d*d) {
        const ring = halfHead(plan,stem,dir);
        if (ring) { near = ring; found.push(near); }
      }
      // The outer edge of a flag may run almost parallel to a real
      // shaft. It has a much larger bulge at the opposite end.
      if (near && !found.some(h => h.area > 1.65*near.area && Math.abs(h.cy-near.cy) > 1.58*d))
        both.push({dir,near,found});
    }
    const bar = Math.abs(stem.top-top) < .48*d && Math.abs(stem.bottom-top-4*d) < .48*d;
    const quality = h => h.area/Math.max(1,(h.width/d/1.52)**3);
    both.sort((a,b) => quality(b.near)-quality(a.near));
    const known = bar && sys.bars.some(([l]) => Math.abs(stem.x-l) < .31*d);
    if (!known && both.length && (both.length === 1 || quality(both[0].near) > 1.25*quality(both[1].near)) &&
        (!bar || both[0].near.width < 1.97*d)) {
      const {dir,near,found} = both[0];
      if (plan.paired && near.step <= 0 && dir > 0 && stem.top < top-1.65*d) continue;
      if (!plan.paired && near.r-near.l < .73*d && near.width > 1.04*d &&
          lines.some(s => Math.abs(s.x-near.x) < .54*d && s !== stem &&
            s.bottom-s.top > stem.bottom-stem.top && s.top <= near.cy && s.bottom >= near.cy)) continue;
      if (near.r-near.l > 1.92*d && !plan.paired) near.certain = false;
      if (!near.certain && near.width < 1.05*d && stem.r-stem.l > .35*d) continue;
      const group = found.filter(h => h === near || plan.paired && h.area > .53*d*d &&
        Math.abs(h.cy-near.cy) < 1.85*d && h.open === near.open);
      Object.assign(stem,{dir,near,group});
      stems.push(stem);
      heads.push(...group);
    } else if (known || bar && stem.weight > 300*d && !both.length) bars.push(stem);
  }
  // In two voices a single head can have stems on both sides.
  for (let i = 1; i < stems.length; i++) {
    const a = stems[i-1], b = stems[i];
    if (a.dir !== -1 || b.dir !== 1 || a.near.step !== b.near.step ||
        Math.abs(a.near.x-b.near.x) > .46*d) continue;
    a.shared = b.shared = (a.x+b.x)/2;
    if (a.near.certain && b.near.certain) a.near.duplicate = true;
    else a.near.certain = b.near.certain = false;
  }
  // Some prints use heads far taller than a staff space: learn the usual size.
  const tall = heads.filter(head => head.certain && !head.open).map(({x,cy}) => {
    const i = Math.round(x), dark = j => plan.original[j*plan.w+i] < 128;
    let l = Math.round(cy), r = l;
    while (r-l < 3*d && dark(l-1)) l--;
    while (r-l < 3*d && dark(r+1)) r++;
    return (r-l+1)/d;
  }).sort((a,b) => a-b);
  plan.size = d*Math.min(1.75,Math.max(1,tall[Math.floor(.35*tall.length)] ?? 1));
  heads.forEach(head => settle(plan,head));
  // Two stacked heads measured as one blob: keep the print.
  for (const a of heads) for (const b of heads)
    if (a !== b && a.stem === b.stem && a.real && Math.abs(a.real-b.real) < .6*d) a.certain = b.certain = false;
  // New heads beside many oversized printed ones look worse than either alone.
  const solid = heads.filter(head => !head.open);
  if (solid.filter(head => head.certain).length < (plan.size > 1.3*d ? .8 : .5)*solid.length)
    for (const head of heads) head.certain = false;
  findBeams(plan);
  replaceInk(plan);
  protectSymbols(plan,sys);
  return plan;
}

// Erasing the ruled lines shifts the centre of a head that touches one, so
// measure the height again on the scan itself. A head that does not stand
// clearly on one line or space keeps its original outline.
function settle(plan,head) {
  if (!head.certain) return;
  // Bold print joins a head to the next line; a darker limit parts them.
  if ([128,90].some(limit => measure(plan,head,limit))) return;
  head.certain = false;
}

function measure(plan,head,limit) {
  const {w,h,d,top,original,rule,size} = plan, {x,cy,width} = head;
  const dark = (i,j) => i >= 0 && i < w && j >= 0 && j < h && original[j*w+i] < limit;
  const centres = [], sizes = [];
  let count = 0;
  for (let i = Math.round(x-.24*width); i <= x+.24*width; i++) {
    count++;
    let l, r;
    if (head.open) {
      // Outer rims: a ruled row followed by white is only the staff line.
      const rim = dir => {
        for (let j = Math.round(cy+dir*(.5*size+.3*d)); dir*(j-cy) > .2*d; j -= dir) {
          if (!dark(i,j)) continue;
          let n = 0;
          while (dark(i,j-dir*n)) n++;
          if (rule[j] && rule[j-dir*(n-1)] && n < .2*d) { j -= dir*(n-1); continue; }
          return j;
        }
      };
      l = rim(-1); r = rim(1);
      if (l == null || r == null) continue;
      r++;
    } else {
      let j = Math.round(cy);
      if (!dark(i,j)) continue;
      l = j; r = j+1;
      while (dark(i,l-1)) l--;
      while (dark(i,r)) r++;
      // A ruled line touching the edge is not part of the head.
      for (let n = 0; n < .25*d && rule[l]; n++) l++;
      for (let n = 0; n < .25*d && rule[r-1]; n++) r--;
    }
    if (r-l > size+.6*d || r-l < .5*d) continue;
    centres.push((l+r)/2); sizes.push(r-l);
  }
  if (centres.length < .6*count) return false;
  const real = centres.reduce((a,b) => a+b,0)/centres.length;
  const step = Math.round(2*(real-top)/d), y = top+step*d/2;
  head.real = real; head.size = median(sizes)/d;
  if (Math.abs(real-y) > .17*d || Math.abs(step-head.step) > 1) return false;
  // A beam, flag or rest is dark beyond the outline of a head, and the
  // outline must fit here better than half a space higher or lower.
  const fit = at => {
    let full = 0, inside = 0, spill = 0, outside = 0;
    for (let j = Math.floor(at-.9*size); j <= at+.9*size; j++) for (let i = Math.floor(x-width); i <= x+width; i++) {
      const dx = i+.5-x, dy = j+.5-at+.3*dx;
      const r = Math.hypot(dx/(.5*width),dy/(.46*size));
      if (head.open ? r > .72 && r < 1 : r < .85) { inside++; if (dark(i,j)) full++; }
      else if (r > 1.3 && r < 1.8 && !rule[j] && (!head.stem || Math.abs(i+.5-head.stem.x) > .3*d)) {
        outside++;
        if (dark(i,j)) spill++;
      }
    }
    return [full/inside,outside ? spill/outside : 0];
  };
  const [full,spill] = fit(y), score = full-spill;
  const other = Math.max(...[-.5,.5].map(k => fit(y+k*d)).map(([f,o]) => f-o));
  if (spill > (head.open ? .17 : .21) || score < other+(head.open ? .3 : .1) || full < .75 || head.size > size/d+.45) return false;
  Object.assign(head,{step,y});
  return true;
}

// Whole notes and some very thin half notes survive as isolated rings.
// Check both sides of the eye against the scan to avoid turning rests
// or an opening left by staff removal into notes.
function protectSymbols(plan,sys) {
  const {w,h,d,key,top,rest,original,heads,ink,stems,bars,beams} = plan;
  const {boxes,labels} = components(w,0,h,(x,y) => x >= key && ink[y*w+x] >= 110);
  for (const b of boxes) {
    if (!b) continue;
    const width = b.r-b.l+1, height = b.bottom-b.top+1;
    const x = (b.l+b.r+1)/2, cy = (b.top+b.bottom+1)/2;
    const step = Math.round(2*(cy-top)/d), y = top+step*d/2;
    const copy = value => {
      for (let j = b.top; j <= b.bottom; j++) for (let i = b.l; i <= b.r; i++) {
        const k = j*w+i;
        if (labels[k] === b.id) rest[k] = value ?? ink[k];
      }
    };
    if (b.bottom < top-.46*d && width < 1.38*d && height < 2.5*d &&
        !stems.some(s => Math.abs(s.x-x) < .32*d && Math.abs(s.tip-cy) < .45*d) &&
        !sys.triplets?.some(([l,r]) => l <= x && x <= r) &&
        !beams.some(b => b.a.x-d <= x && x <= b.b.x+d) &&
        !heads.some(h => Math.abs(h.x-x) < d && Math.abs(h.cy-cy) < d)) {
      // Chord fragments disconnected above the staff, including marks
      // connected to a ruled row only through its pale fringe.
      copy(0);
      for (let j = b.top; j <= b.bottom; j++) for (let i = b.l; i <= b.r; i++)
        if (labels[j*w+i] === b.id) ink[j*w+i] = 0;
      continue;
    }
    // No detached symbol may disappear inside a head or beam mask.
    if (Math.max(width,height) >= .36*d && width < 6*d && height < 3*d &&
        !heads.some(h => h.certain && Math.abs(h.x-x) < .78*d && Math.abs(h.cy-cy) < .62*d) &&
        !bars.some(bar => Math.abs(bar.x-x) < .3*d) &&
        !stems.some(s => Math.abs(s.x-x) < .28*d && s.top <= cy && cy <= s.bottom) &&
        !beams.some(b => b.a.x-.3*d <= x && x <= b.b.x+.3*d &&
          Math.abs(cy-(b.y0+b.y1+b.dir*b.size)/2) < .92*d)) copy();
    if (width < 1.42*d || width > 2.44*d || height < .76*d || height > 1.56*d ||
        width < 1.27*height || heads.some(h => Math.abs(h.x-x) < 1.18*d && Math.abs(h.cy-cy) < 1.95*d) ||
        b.n < .48*d*d || step < -4 || step > 12 || Math.abs(cy-y) > .21*d) continue;
    let hole = 0, left = 0, right = 0, above = 0, below = 0;
    for (let j = b.top; j <= b.bottom; j++) for (let i = b.l; i <= b.r; i++) {
      const dx = (i+.5-x)/width, dy = (j+.5-cy)/height;
      if (Math.abs(dx) < .19 && Math.abs(dy) < .28 && original[j*w+i] > 153) {
        let up = j, down = j;
        while (up >= b.top && labels[up*w+i] !== b.id) up--;
        while (down <= b.bottom && labels[down*w+i] !== b.id) down++;
        if (up >= b.top && down <= b.bottom) hole++;
      }
      if (labels[j*w+i] !== b.id) continue;
      if (dx < -.2) left++;
      if (dx > .2) right++;
      if (dy < -.24) above++;
      if (dy > .24) below++;
    }
    if (hole < .052*d*d || Math.min(left,right,above,below) < .09*d*d ||
        Math.min(left,right) < .52*Math.max(left,right)) continue;
    heads.push({x,y,cy,step,width,open:true,certain:true,whole:true});
    copy(0);
  }
}

// Follow parallel cross sections of the grey image between two shafts.
// A beam must extend across the gap, including its middle. A second
// stripe needs an actual light trough, also in very small JPEGs.
function findBeams(plan) {
  const {w,d,stems,original,base} = plan;
  const beams = plan.beams = [];
  for (let i = 1; i < stems.length; i++) {
    const a = stems[i-1], b = stems[i], dir = a.dir;
    const dx = b.x-a.x;
    if (dir !== b.dir || dx < 1.45*d || dx > 7*d || a.near.open || b.near.open ||
        plan.bars.some(c => c.x > a.x && c.x < b.x)) continue;
    const y0 = dir > 0 ? a.top : a.bottom, y1 = dir > 0 ? b.top : b.bottom;
    if (Math.abs(y1-y0) > 1.6*d || Math.abs(y1-y0) > .42*dx) continue;
    const l = Math.ceil(a.x+.33*d), r = Math.floor(b.x-.33*d);
    const profile = [], first = -Math.ceil(.82*d);
    for (let j = first; j < 1.68*d; j++) {
      let dark = 0, n = 0, sum = 0;
      for (let x = l; x < r; x++) {
        const y = Math.floor(y0+(y1-y0)*(x+.5-a.x)/dx+dir*(j+.5));
        const v = 255-original[y*w+x] || 0;
        if (v > 124) dark++;
        if (v > base[y]+39) n++;
        sum += v;
      }
      profile.push({j,dark:dark/(r-l),n:n/(r-l),v:sum/(r-l)});
    }
    const bands = runs(0,profile.length,k => profile[k].dark > .79 && profile[k].v > 153 &&
      (profile[k].n > .38 || profile[k].v > 243));
    const start = bands.findIndex(([p,q]) => profile[p].j <= .56*d && q-p >= .19*d &&
      profile.slice(p,q).filter(v => v.n > .69).length >= .15*d);
    if (start < 0 || plan.paired && !bands.some(([p,q]) =>
        profile.slice(p,q).some(v => v.n > .8 && v.v > 222))) continue;
    let [p,q] = bands[start], next = bands[start+1];
    if (next && next[0]-q < .52*d && next[1]-p < 1.7*d && next[1]-next[0] >= .18*d &&
        profile.slice(...next).some(v => v.n > .58)) q = next[1];
    if (q-p > 1.74*d) continue;
    let gap = -1, depth = 12;
    for (let k = p+Math.ceil(.29*d); k < q-.26*d; k++) {
      const peak = list => Math.max(...list.map(v => v.v));
      const diff = Math.min(peak(profile.slice(p,k)),peak(profile.slice(k+1,q)))-profile[k].v;
      if (diff > depth) { gap = k; depth = diff; }
    }
    const offset = dir*(first+p), size = q-p;
    let supported = 0;
    for (let x = l; x < r; x++) {
      const y = y0+offset+(y1-y0)*(x+.5-a.x)/dx;
      for (let j = 0; j < size; j++) {
        if (plan.ink[Math.floor(y+dir*(j+.5))*w+x] >= 96) { supported++; break; }
      }
    }
    if (supported < .72*(r-l)) continue;
    const beam = {a,b,y0:y0+offset,y1:y1+offset,size,dir,double:gap >= 0};
    beams.push(beam);
    a.beamed = b.beamed = true;
  }
  // Use one straight primary edge through adjacent spans only if all
  // three measured tips lie within the same thin strip.
  for (let i = 1; i < beams.length; i++) {
    const a = beams[i-1], b = beams[i];
    if (a.b !== b.a) continue;
    const middle = a.y0+(b.y1-a.y0)*(a.b.x-a.a.x)/(b.b.x-a.a.x);
    if (Math.max(Math.abs(middle-a.y1),Math.abs(middle-b.y0)) < .28*d)
      a.y1 = b.y0 = middle;
  }
}

function replaceInk(plan) {
  const {d,w,h,ink,stems,bars,beams,heads,top,key} = plan;
  const rest = plan.rest = ink.slice();
  function erase(x0,y0,x1,y1) {
    const l = Math.max(key,Math.round(x0)), r = Math.min(w,Math.round(x1));
    for (let y = Math.max(0,Math.round(y0)); y < Math.min(h,Math.round(y1)); y++)
      rest.fill(0,y*w+l,y*w+r);
  }
  for (const bar of bars) {
    // Leave horizontal crossings (ties, brackets) intact.
    for (let j = bar.top; j < bar.bottom; j++) {
      const side = Math.ceil(.38*d);
      if (ink[j*w+bar.l-side] > 105 && ink[j*w+bar.r+side] > 105) continue;
      erase(bar.l-.1*d,j,bar.r+.1*d,j+1);
    }
  }
  for (const s of stems) {
    const up = s.dir > 0;
    const y = s.near.cy;
    let tip = up ? s.top : s.bottom;
    if (plan.paired && !s.beamed && (y-tip)*s.dir > 4.47*d) {
      const end = y-s.dir*4*d;
      erase(s.x-.6*d,Math.min(tip,end)-.1*d,s.x+.6*d,Math.max(tip,end)+.1*d);
      tip = end;
    }
    const min = Math.min(y,tip), max = Math.max(y,tip);
    // At a free stem end leave the flag itself on the greyscale layer.
    for (let j = min|0; j < max; j++) {
      if (!s.near.certain && Math.abs(j+.5-y) < .85*d) continue;
      if (plan.paired && Math.abs(j+.5-y) < 2.35*d && rest[j*w+Math.floor(s.x-s.dir*.8*d)] > 116) continue;
      let l = s.l, r = s.r;
      while (l > key && rest[j*w+l-1] > 62 && s.x-l < .46*d) l--;
      while (r < w && rest[j*w+r] > 62 && r-s.x < .46*d) r++;
      if (s.x-l >= .46*d && !s.beamed) l = Math.floor(s.x);
      erase(l,j,r-s.x >= .46*d && !s.beamed ? s.x : r,j+1);
    }
    s.end = s.near.certain ? s.near.y : y;
    s.tip = tip;
  }
  for (const b of beams) {
    const {a,dir,y0,y1,size} = b, end = b.b;
    a.tip = y0+dir*.19*d; end.tip = y1+dir*.19*d;
    for (let i = Math.floor(a.x-.35*d); i < end.x+.35*d; i++) {
      const y = y0+(y1-y0)*(i+.5-a.x)/(end.x-a.x);
      erase(i,Math.min(y,y+dir*size)-.29*d,i+1,Math.max(y,y+dir*size)+.29*d);
    }
  }
  for (const head of heads) {
    if (!head.certain) continue;
    const {x,l,r,width,step} = head;
    const extra = Math.min(.25*d,.14*width);
    const half = head.real ? plan.size/2 : 0, mid = head.real ?? head.cy;
    erase(x-width/2-extra,Math.min(l,mid-half)-.24*d,x+width/2+extra,Math.max(r,mid+half)+.24*d);
    if (Math.abs(step-4) >= 6) {
      const sign = step > 4 ? 1 : -1;
      head.ledger = [];
      for (let k = 6; k <= Math.abs(step-4); k += 2) {
        const y = top+(2+sign*k/2)*d;
        const spans = [];
        for (let j = Math.round(y-.27*d); j < y+.27*d; j++) {
          let left = Math.floor(x), right = left;
          while (left > key && ink[j*w+left-1] > 94) left--;
          while (right < w && ink[j*w+right] > 94) right++;
          if (right-left > Math.max(width+.12*d,1.56*d) && right-left < 3.66*d &&
              Math.abs((left+right)/2-x) < .57*d) spans.push([left,j,right]);
        }
        if (spans.length) {
          for (const [a,j,b] of spans) erase(a-.08*d,j-.16*d,b+.08*d,j+1+.16*d);
          head.ledger.push([y,Math.min(...spans.map(s => s[0])),Math.max(...spans.map(s => s[2]))]);
        } else head.ledger.push([y,x-.95*d,x+.95*d]);
      }
    }
  }
}

function drawShapes(ctx,plan,left,right) {
  const {top,d,bars,heads,stems,beams} = plan;
  ctx.fillStyle = 'black';
  for (const bar of bars) {
    if (bar.x < left-d || bar.x > right+d) continue;
    const width = bar.r-bar.l > .53*d ? .41*d : .145*d;
    ctx.fillRect(bar.x-width/2,top,width,4*d);
  }
  for (const s of stems) {
    if (s.x < left-d || s.x > right+d) continue;
    const x = s.shared === undefined ? s.x : s.shared+s.dir*.56*d;
    ctx.fillRect(x-.052*d,Math.min(s.end,s.tip),.104*d,Math.abs(s.end-s.tip));
  }
  for (const {a,b,y0,y1,size,dir,double} of beams) {
    if (b.x < left || a.x > right) continue;
    const thickness = double ? .43*d : size > 1.04*d ? .95*d : .49*d;
    for (const offset of double ? [0,.73*d] : [0]) {
      ctx.beginPath();
      ctx.moveTo(a.x-.052*d,y0+dir*offset);
      ctx.lineTo(b.x+.052*d,y1+dir*offset);
      ctx.lineTo(b.x+.052*d,y1+dir*(offset+thickness));
      ctx.lineTo(a.x-.052*d,y0+dir*(offset+thickness));
      ctx.fill();
    }
  }
  for (const head of heads) {
    if (!head.certain || head.duplicate || head.x < left-2*d || head.x > right+2*d) continue;
    const {y,stem,dir,open} = head;
    if (head.whole) {
      ctx.beginPath();
      ctx.ellipse(head.x,y,.84*d,.52*d,0,0,2*Math.PI);
      ctx.moveTo(head.x+.34*d,y);
      ctx.ellipse(head.x,y,.34*d,.43*d,-.38,0,2*Math.PI);
      ctx.fill('evenodd');
      continue;
    }
    const x = stem.shared ?? stem.x-dir*.56*d;
    for (const [yy,l,r] of head.ledger ?? []) ctx.fillRect(l,yy-.06*d,r-l,.12*d);
    ctx.beginPath();
    ctx.ellipse(x,y,.68*d,.46*d,-.53,0,2*Math.PI);
    if (open) {
      ctx.moveTo(x+.52*d*Math.cos(.53),y-.52*d*Math.sin(.53));
      ctx.ellipse(x,y,.52*d,.23*d,-.53,0,2*Math.PI);
    }
    ctx.fill('evenodd');
  }
}

// Keep the music cut on the bar line, but move the lyric cut into a space.
function piece(sys, l, r, editable) {
  const {w,s,t,a,b,ink,bars} = sys;
  const verse = editable ? sys.music : sys.verse;
  const first = l === bars[0][0];
  const left = first || sys.cuts?.has(l) ? l : Math.max(0,l-1);
  const right = sys.cuts?.has(r) ? r : Math.min(w,r+2);
  const x0 = first ? Math.max(0,l-Math.round(.7*(t-s))) : lyricX(ink,l);
  const x1 = r === bars.at(-1)[1] ? w : lyricX(ink,r);
  const split = editable ? b-a : sys.textTop-a;
  const chars = editable ? sys.words.filter(c => (first || c.x >= l) && c.x < r) : [];
  const begin = y => y < split || (first && y+a < t+.5*(t-s)) ? left : x0;
  let xMin = w, xMax = -1, yMin = b-a, yMax = -1;
  for (let y = 0; y < b-a; y++) {
    const start = begin(y), end = y < split ? right : x1;
    for (let x = start; x < end; x++) {
      if (verse[y*w+x] >= 191) continue;
      xMin = Math.min(xMin,x);
      xMax = Math.max(xMax,x);
      yMin = Math.min(yMin,y);
      yMax = y;
    }
  }
  if (xMax < xMin) return null;
  const width = xMax-xMin+1, height = yMax-yMin+1;
  // Both outer scanlines are included. Their outermost pixel indices differ by 85.
  const scale = Math.min(4,86/(t-s+1));
  const plan = sys.drawing;
  const above = Math.max((s-a-yMin)*scale,(plan.top-yMin)*21/plan.d+2);
  const below = Math.max((yMax+1-s+a)*scale,(yMax+1-plan.top)*21/plan.d+4);
  return {width:width*scale, top:above, bottom:below,
    chars:chars.map(c => ({...c,x:(c.x-xMin)*scale})), draw(ctx,x,y,k) {
    const raw = canvas(width,height);
    const img = raw.createImageData(width,height);
    img.data.fill(255);
    for (let j = yMin; j <= yMax; j++) {
      const start = Math.max(xMin,begin(j));
      const end = Math.min(xMax+1,j < split ? right : x1);
      for (let i = start; i < end; i++) {
        const v = verse[j*w+i], pos = ((j-yMin)*width+i-xMin)*4;
        img.data[pos] = img.data[pos+1] = img.data[pos+2] = v;
      }
    }
    raw.putImageData(img,0,0);
    const sx = scale*k, sy = 21*k/plan.d;
    const line = y+above*k;
    const origin = line-plan.top*sy;
    const end = x+width*sx;
    const layer = img;
    for (let j = yMin; j <= yMax; j++) {
      for (let i = xMin; i <= xMax; i++) {
        const pos = ((j-yMin)*width+i-xMin)*4, index = j*w+i;
        let v = 255;
        if (i >= left && i < right) v -= plan.rest[index];
        if (!editable && j >= split && !plan.ink[index])
          v = Math.min(v,layer.data[pos]);
        layer.data[pos] = layer.data[pos+1] = layer.data[pos+2] = v;
      }
    }
    raw.putImageData(layer,0,0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x,y,width*sx,(above+below)*k);
    ctx.clip();
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(raw.canvas,x,origin+yMin*sy,width*sx,height*sy);
    sharpenStrip(ctx,x,y,width*sx,(above+below)*k);
    ctx.beginPath();
    ctx.rect(x+(left-xMin)*sx,y,(right-left)*sx,(above+below)*k);
    ctx.clip();
    ctx.translate(x-xMin*sx,origin);
    ctx.scale(sx,sy);
    drawShapes(ctx,plan,left,right);
    ctx.restore();
    return [x+(Math.max(left,xMin)-xMin)*sx,end,line];
  }};
}

// Apply contrast after interpolation, only to the remaining greyscale
// symbols. Do not threshold the antialiased vector strokes.
function sharpenStrip(ctx,x,y,w,h) {
  const scale = ctx.getTransform().a;
  const left = Math.floor(x*scale), top = Math.floor(y);
  const strip = ctx.getImageData(left,top,Math.ceil((x+w)*scale)-left,Math.ceil(y+h)-top);
  const data = new Uint32Array(strip.data.buffer);
  for (let i = 0; i < data.length; i++) {
    const v = data[i]&255;
    if (v !== 255) data[i] = 0xff000000 | 0x10101*Math.max(0,Math.min(255,128+(v-146)*2.65|0));
  }
  ctx.putImageData(strip,left,top);
}

function layout(bars,maxW,editable = bars.some(({sys}) => sys.words.length),fit = false) {
  const two = bars.length > 1;
  const groups = [];
  for (const bar of bars) {
    const prev = groups.at(-1);
    if (prev && prev.pass === bar.pass && prev.sys === bar.sys && prev.r === bar.l) prev.r = bar.r;
    else groups.push({...bar});
  }
  const parts = groups.map(({sys,l,r}) => piece(sys,l,r,editable && sys.words.length > 0));
  const pieces = parts.filter(Boolean);
  const top = Math.max(0,...pieces.map(p => p.top));
  let height = top + Math.max(0,...pieces.map(p => p.bottom));
  let width = pieces.reduce((n,p) => n+p.width,0) + (pieces.length-1)*8;
  let offset = 0, size = 75, positions;
  const chars = [];
  for (const p of pieces) {
    chars.push(...p.chars.map(c => ({...c,x:c.x+offset})));
    offset += p.width+8;
  }
  let margin = 0, stretch = 1;
  if (editable && chars.length) {
    // Reserve the outer half glyph and a quarter em of breathing space
    // beyond the first/last centre before attempting to tighten a row.
    margin = Math.max(0,.75*size-chars[0].x);
    width += margin+Math.max(0,chars.at(-1).x+.75*size-width);
    for (const c of chars) c.x += margin;
  }
  // Fit only the extended row horizontally. Keep staff height and choose
  // the lyric size after scaling the note anchors, never below 56 px.
  if ((fit || (!two && editable && width*56 > maxW*size)) && width > maxW) {
    stretch = maxW/width;
    for (const c of chars) c.x *= stretch;
    width = maxW;
  }
  if (editable && chars.length) {
    while (size >= 56 && !(positions = arrange(chars,width,size))) size--;
    if (!positions) {
      // Very dense printing needs extra horizontal room even at 56 px.
      // Scale notes and their anchors together, keeping staff height fixed.
      size = 56;
      for (let k = 1.02; k*width <= maxW && k <= (two ? 1.2 : 2); k += .02) {
        positions = arrange(chars.map(c => ({x:c.x*k,t:c.t})),width*k,size);
        if (positions) { stretch = k; width *= k; break; }
      }
      if (!positions && !two) return layout(bars,maxW,false);
    }
  }
  const baseline = height+8+size*880/900;
  if (positions) height = Math.ceil(baseline+size*180/900);
  return {width,height,crowded:chars.length && !positions,render(k) {
    const w = Math.round(width*k), h = Math.round(height*k);
    const ctx = canvas(w,h);
    ctx.scale(stretch,1);
    let x = margin*k;
    let start, end, line;
    for (const p of pieces) {
      const [left,right,staff] = p.draw(ctx,x,(top-p.top)*k,k);
      start ??= left;
      end = right;
      line = staff;
      x += (p.width+8)*k;
    }
    ctx.fillStyle = 'black';
    for (let i = 0; i < 5; i++) ctx.fillRect(start,line+(21*i-.9)*k,end-start,1.8*k);
    const lyrics = positions ? {size:size*k,lines:[{y:baseline*k,
      chars:positions.map(([t,x]) => [t,x*k])}]} : null;
    return {canvas:ctx.canvas,w,h,lyrics,doubt:lyrics ?
      chars.filter(c => c.p < .4 && /^[가-힣]$/.test(c.t)).map(c => c.t) : []};
  }};
}

// A safe interior cut contains only the five rules, through the full
// height of the music (including flags, slurs and detached triplet marks).
function pickup({sys,l,r},jump) {
  const {s,t,a,b,w,light,music,words,key} = sys, sh = t-s;
  const compact = sh <= 34 && (jump || sys.bands.length < 2);
  if (!music || (r === w && !jump && !compact)) return;
  const before = words.filter(c => c.x < r && /[가-힣]/.test(c.t));
  const next = words.find(c => c.x >= r && /[가-힣]/.test(c.t));
  if (!before.length) return;
  if ((jump || r === w) ? Math.min(r,sys.edge)-before.at(-1).x > 1.6*sh :
      !next || next.x-before.at(-1).x > 1.7*sh) return;
  const isRest = (left,right) => {
    let top = t, bottom = s;
    for (let y = a; y < b; y++) {
      if (y >= s && y <= t && light[y] >= .65) continue;
      for (let x = left; x < right; x++) if (music[(y-a)*w+x] <= 150) {
        top = Math.min(top,y);
        bottom = Math.max(bottom,y);
      }
    }
    return top > s+(compact ? .05 : .15)*sh && bottom < t-(compact ? .05 : .1)*sh &&
      bottom-top > .22*sh;
  };
  for (let n = 1; n <= Math.min(3,before.length); n++) {
    const first = before.at(-n).x, prev = before.at(-n-1)?.x;
    if (first < l) break;
    if (!jump && prev === undefined && l === key && r-l < 2.1*sh) return l;
    if (prev === undefined || first-prev < (compact ? .9 : 1.25)*sh) continue;
    const start = Math.max(l,Math.ceil(prev+(compact ? .1 : .32)*sh));
    const stop = Math.floor(first+.2*sh);
    const busy = x => {
      for (let y = a; y < b; y++)
        if ((y < s || y > t || light[y] < .65) && music[(y-a)*w+x] <= 150) return true;
      return false;
    };
    const groups = runs(start,stop,busy);
    const note = groups.at(-1), rest = groups.at(-2);
    if (!note || note[1] < first-.12*sh) continue;
    // Blurring may join a rest to the pickup. Include the rest rather
    // than cutting through the ink between it and the first note.
    if (note[0] < first-.55*sh) {
      if (compact && rest && first-note[0] <= .8*sh && isRest(note[0],first-.36*sh))
        return (rest[1]+note[0])>>1;
      continue;
    }
    const gap = rest?.[1] ?? start;
    if (gap >= note[0] || gap <= l) continue;
    // Three syllables after a wide gap can be a dotted note's own bar (hymn 50): need a rest, not a dot.
    // An eighth rest lies in the middle spaces, with no stem or ledger.
    let isolated = (jump || r !== w) && (n < 3 || (rest?.[0] > start && rest[1]-rest[0] >= .2*sh)) &&
      note[0]-gap > .85*sh;
    if (rest && rest[1]-rest[0] >= .2*sh && rest[1]-rest[0] <= .64*sh &&
        isRest(rest[0],gap)) isolated = true;
    if (isolated) return (gap+note[0])>>1;
  }
}

function onlyRest({sys,l,r}) {
  const {s,t,w,a,edge,light,music} = sys, sh = t-s;
  if (!music) return false;
  const start = l+Math.ceil(.19*sh), end = Math.min(edge,r)-Math.ceil(.36*sh);
  let centre = 0, outer = 0;
  for (let y = s; y <= t; y++) {
    if (light[y] > .65) continue;
    for (let x = start; x < end; x++) if (music[(y-a)*w+x] <= 150) {
      if (y < s+.24*sh || y > s+.74*sh) outer++;
      else centre++;
    }
  }
  // The small count printed over a multi-measure rest can touch the top rule.
  return centre > .02*sh*sh && (!outer || (centre > .35*sh*sh && outer < .1*sh*sh));
}

function joinContinuations(plans) {
  for (let i = plans.length-1; i >= 0; i--) {
    const bars = plans[i].bars;
    const chars = bars.flatMap(({sys,l,r}) => sys.words.filter(c =>
      (l === sys.key || c.x >= l) && c.x < r));
    const shortEnd = chars.length === 1 && bars.length === 1 && bars[0].r === bars[0].sys.w &&
      plans[i-1]?.bars.at(-1).sys === bars[0].sys && plans[i].row.width < 420;
    if (chars.length ? !shortEnd && chars.some(c => c.t !== '-') : !bars.every(onlyRest)) continue;
    // A held note already sharing a slide with sung text needs no reflow.
    if (!shortEnd && chars.length) {
      const mate = plans[i%2 ? i-1 : i+1];
      if (mate?.bars.some(({sys,l,r}) => sys.words.some(c =>
          c.x >= l && c.x < r && /[가-힣]/.test(c.t)))) continue;
    }
    for (const j of [i-1,i+1]) {
      const target = plans[j];
      if (!target || (chars.length && j > i) || target.bars[0].pass !== bars[0].pass ||
          plans[Math.max(i,j)].bars[0].newPhrase) continue;
      const merged = j < i ? [...target.bars,...bars] : [...bars,...target.bars];
      const row = layout(merged,target.maxW);
      // Keep extended instrumental breaks at normal scale. Bring the last
      // sung measure down with the rests if the entire run won't fit.
      if (!chars.length && j < i && row.width > target.maxW*1.25 && target.bars.length > 1) {
        const head = target.bars.slice(0,-1), tail = [target.bars.at(-1),...bars];
        const left = layout(head,target.maxW);
        let right = layout(tail,plans[i].maxW);
        if (right.width > plans[i].maxW && right.width <= 1.2*plans[i].maxW)
          right = layout(tail,plans[i].maxW,true,true);
        if (!left.crowded && !right.crowded && right.width <= plans[i].maxW &&
            right.height <= plans[i].maxH && !onlyRest(tail[0])) {
          Object.assign(target,{bars:head,row:left});
          Object.assign(plans[i],{bars:tail,row:right});
          break;
        }
      }
      if (row.width > target.maxW*(shortEnd ? 1 : 1.32)) continue;
      const fitted = row.width <= target.maxW ? row : layout(merged,target.maxW,true,true);
      if (fitted.crowded || fitted.height > target.maxH) continue;
      target.bars = merged;
      target.row = fitted;
      plans.splice(i,1);
      break;
    }
  }
}

function signCrop({gray,w,h},l,r,a,b) {
  l = Math.max(0,Math.round(l));
  r = Math.min(w,Math.round(r));
  a = Math.max(0,Math.round(a));
  b = Math.min(h,Math.round(b));
  const pixels = new Uint8Array((r-l)*(b-a));
  for (let y = a; y < b; y++) pixels.set(gray.subarray(y*w+l,y*w+r),(y-a)*(r-l));
  return {pixels,w:r-l,h:b-a};
}

function directionBoxes({gray,w,h},sys) {
  const {s,t,key,edge} = sys, sh = t-s, groups = [];
  for (const [a,b] of [[Math.max(0,s-Math.ceil(1.32*sh)),s],
                        [t+1,Math.min(h,t+Math.ceil(2.15*sh))]]) {
    if (a >= b) continue;
    const {boxes} = components(w,a,b,(x,y) => x >= key-.8*sh && gray[y*w+x] < 153);
    const parts = boxes.filter(p => p && p.top > a && p.bottom < b-1 &&
      p.bottom-p.top < .94*sh && p.r-p.l < 2*sh && p.n >= 2).sort((p,q) => p.l-q.l);
    for (const p of parts) {
      if (p.r < edge-8*sh && !sys.brackets.length && !sys.signs.some(m => m.start)) continue;
      const row = groups.find(g => p.l >= g.l && p.l-g.r < .24*sh &&
        p.top <= g.bottom && p.bottom >= g.top && Math.max(p.bottom,g.bottom)-Math.min(p.top,g.top) < .83*sh);
      if (!row) groups.push({...p});
      else {
        row.r = Math.max(row.r,p.r);
        row.top = Math.min(row.top,p.top);
        row.bottom = Math.max(row.bottom,p.bottom);
      }
    }
  }
  return groups.filter(p => (p.r >= edge-2*sh || sys.brackets.some(b => Math.abs(b.l-p.r) < sh) ||
      // Fine can end a phrase immediately before a new repeat mid-system.
      (p.bottom < s && sys.signs.some(m => m.start && Math.abs(m.x-p.r) < .5*sh)) ||
      (p.r >= edge-5*sh && p.r-p.l > 1.55*sh)) &&
    !sys.readings?.some((cs,i) => sys.bands[i] && p.top < sys.bands[i][1] && p.bottom >= sys.bands[i][0] &&
      cs.some(c => c.x >= p.l && c.x <= p.r && /[가-힣]/.test(c.t))) &&
    p.r-p.l >= .53*sh && p.r-p.l < 4.5*sh &&
    p.bottom-p.top >= .2*sh && p.bottom-p.top <= .77*sh && p.r-p.l >= 1.48*(p.bottom-p.top));
}

async function directions(page,systems) {
  const {readSign} = await import('./lyricread.js');
  await Promise.all(systems.map(async sys => {
    const sh = sys.t-sys.s;
    sys.directions = systems.slice(-3).includes(sys) || sys.brackets.length ||
      sys.signs.length ? directionBoxes(page,sys) : [];
    await Promise.all([...sys.brackets,...sys.directions].map(async box => {
      const crop = box.y ? signCrop(page,box.l+.09*sh,Math.min(box.r,box.l+1.24*sh),
        box.y+.08*sh,box.bottom+.025*sh) :
        signCrop(page,box.l,box.r+1,box.top,box.bottom+1);
      const tokens = await readSign(crop);
      box.text = tokens.map(t => t.t).join('');
      box.p = tokens.reduce((n,t) => n+t.p,0)/(tokens.length || 1);
    }));
    if (sys === systems.at(-1) && sys.brackets.length && sys.brackets.at(-1).bottom >= sys.s-.3*sh) {
      const l = Math.max(sys.brackets.at(-1).l,sys.edge-2.9*sh);
      const tokens = await readSign(signCrop(page,l,sys.edge,sys.s-.46*sh,sys.s));
      sys.directions.push({l,r:sys.edge,text:tokens.map(t => t.t).join(''),
        p:tokens.reduce((n,t) => n+t.p,0)/(tokens.length || 1)});
    }
    await recoverUpbeat(page,sys,readSign);
  }));
}

// An isolated word under the final upbeat may sit lower than the
// other lyrics. At an opening repeat a low note can touch the first
// syllable, leaving it out of the lyric layer but present in later verses.
async function recoverUpbeat(page,sys,readSign) {
  const {s,t,a,b,w,signs,readings,bands,music} = sys, sh = t-s;
  const line = readings[0];
  if (!line?.length) return;
  for (const {start,x} of signs) {
    let l,r,top,bottom;
    if (start && bands.length > 1) {
      const c = readings[1]?.find(c => c.x > x && /[가-힣]/.test(c.t));
      if (!c || c.x-x > 1.35*sh || line.some(q => Math.abs(q.x-c.x) < .48*sh)) continue;
      l = Math.floor(c.x-.32*sh);
      r = Math.ceil(c.x+.49*sh);
      top = bands[0][0]-Math.round(.09*sh);
      bottom = bands[0][1]+1;
    } else if (!start && !bands.length && x-line.at(-1).x > 1.7*sh) {
      const from = Math.max(t+4,Math.floor(t+.52*sh));
      if (from >= b) continue;
      const boxes = components(w,from,b,(j,y) => j > x-1.32*sh && j < x && page.gray[y*w+j] < 150).boxes;
      const glyph = boxes.find(p => p && p.top > from && p.bottom-p.top > .38*sh &&
        p.bottom-p.top < .86*sh && p.r-p.l > .25*sh && p.r-p.l < .8*sh);
      if (!glyph) continue;
      l = glyph.l-1; r = glyph.r+2; top = glyph.top-1; bottom = glyph.bottom+2;
    } else continue;
    const crop = signCrop(page,l,r,top,bottom);
    const tokens = await readSign(crop,.22);
    const [token] = tokens;
    if (tokens.length !== 1 || !/^[가-힣]$/.test(token.t)) continue;
    if (token.p < .8) {
      if (!start || token.p < .15) continue;
      const check = await readSign(crop,.16);
      if (check.length !== 1 || check[0].t !== token.t) continue;
    }
    line.push({...token,x:(l+r)/2});
    line.sort((p,q) => p.x-q.x);
    for (let y = Math.max(top,a); y < Math.min(bottom,b); y++)
      music.fill(255,(y-a)*w+Math.max(0,l),(y-a)*w+Math.min(w,r));
  }
}

// Compare the two loops and slash of a segno, or the ring and cross
// of a coda. Normalize the connected ink to a small grid of densities.
function symbols({gray,w},sys) {
  const {s,t,key} = sys, sh = t-s, a = Math.max(0,s-Math.ceil(1.45*sh));
  const {boxes,labels} = components(w,a,s,(x,y) => x > key-.75*sh && gray[y*w+x] < 155);
  const shapes = {
    segno:['...####..','..##..##.','..#...#..','#.####..#','#########','...#..##.','.##...##.','.######..','...##....'],
    tall:['.###...##','##.###.#.','##..###..','.#######.','.#.####..','.#######.','..####.##','.#..##.##','##...###.'],
    coda:['....#....','...###...','..#.#.#..','.##.#.##.','#########','.##.#.##.','..#.#.#..','...###...','....#....']
  };
  const found = [];
  for (const p of boxes) {
    if (!p || p.bottom >= s-1) continue;
    const width = p.r-p.l+1, height = p.bottom-p.top+1;
    if (width < .35*sh || width > .78*sh || height < .34*sh || height > .85*sh) continue;
    const matches = Object.keys(shapes).map(name => {
      let score = 0;
      for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) {
        const x = p.l+Math.floor((i+.5)*width/9), y = p.top+Math.floor((j+.5)*height/9);
        if ((labels[(y-a)*w+x] === p.id) === (shapes[name][j][i] === '#')) score++;
      }
      return {name,score,x:(p.l+p.r)/2,y:p.top};
    });
    const best = matches.sort((a,b) => b.score-a.score)[0];
    if (best.score >= (best.name === 'coda' ? 72 : 64)) found.push(best);
  }
  return found;
}

// On a small staff a tie just outside the rules can hide a bar line.
// Recheck long, densely sung measures for a narrow stroke spanning every
// space. Require sung notes on both sides to avoid splitting off a stem.
function recoverTiedBars({gray,w,light},sys) {
  const {s,t,edge,bars,readings} = sys, sh = t-s;
  if (sh > 34 || !readings?.length) return;
  const thin = x => {
    for (let y = s; y <= t; y++) {
      if (gray[y*w+x] >= 128) return false;
      if (light[y] > .65 || y < s+2 || y > t-2) continue;
      let p = x, q = x;
      while (p > 0 && gray[y*w+p-1] < 160) p--;
      while (q+1 < w && gray[y*w+q+1] < 160) q++;
      if (q-p+1 > Math.max(3,.14*sh)) return false;
    }
    return true;
  };
  for (let i = bars.length-1; i >= 0; i--) {
    const [l,r] = bars[i], end = Math.min(r,edge);
    if (end-l < 6*sh) continue;
    const notes = readings[0].filter(c => l <= c.x && c.x < r && /[가-힣]/.test(c.t));
    if (notes.length < 6) continue;
    const from = Math.ceil(Math.max(l+2*sh,notes[2].x));
    const to = Math.min(end-2*sh,notes.at(-3).x);
    const lines = runs(from,to,thin);
    if (lines.length !== 1) continue;
    const x = (lines[0][0]+lines[0][1]-1)>>1;
    bars.splice(i,1,[l,x],[x,r]);
  }
}

function navigation(page,systems) {
  const cues = [];
  for (const sys of systems) for (const box of sys.directions || []) {
    const text = box.text.replace(/\s/g,'').toLowerCase();
    const kind = /d\.s\b|d\.s\./.test(text) ? 'ds' : /d\.c\b|d\.c\./.test(text) ? 'dc' :
      /^fine/.test(text) ? 'fine' : /coda/.test(text) ? 'coda' : null;
    if (!kind || box.p < .52) continue;
    cues.push({sys,kind,text,x:box.r+1});
  }
  const hasJump = cues.some(c => c.kind === 'ds' || c.kind === 'coda');
  let open;
  for (const sys of systems) {
    recoverTiedBars(page,sys);
    if (hasJump) sys.symbols = symbols(page,sys);
    // A flagged stem can resemble a thin repeat. Do not let one
    // displace a confirmed double rule before its matching end.
    sys.signs = sys.signs.filter(mark => {
      if (mark.start && !mark.heavy && open?.heavy) return false;
      open = mark.start ? mark : null;
      return true;
    });
    sys.brackets = sys.brackets.filter(b => b.r-b.l > 2.2*(sys.t-sys.s) ||
      /^[|I]?[1-4]|^I\./.test(b.text) || !b.text);
    if (sys.signs.length || sys.brackets.length || sys.symbols?.length) markBars(page,sys);
  }
  return cues;
}

function route(ms,cues) {
  const rule = {tail:[]};
  const nearestEnd = ({sys,x}) => {
    let best = -1;
    ms.forEach((m,i) => {
      if (sys === m.sys && (best < 0 || Math.abs(m.at-x) < Math.abs(ms[best].at-x))) best = i;
    });
    return best;
  };
  for (const cue of cues) cue.i = nearestEnd(cue);
  const fine = cues.find(c => c.kind === 'fine');
  const dc = cues.find(c => c.kind === 'dc');
  const ds = cues.find(c => c.kind === 'ds');
  const segno = ms.findIndex(m => m.symbol && m.symbol !== 'coda');
  const coda = ms.findIndex(m => m.symbol === 'coda');
  if (dc && dc.i < ms.length-1 && dc.text.includes('fine')) rule.strophe = dc.i;
  if (fine && dc && dc.i === ms.length-1 && fine.i < dc.i && dc.text.includes('fine'))
    rule.tail.push([0,fine.i]);
  if (ds && fine && segno >= 0 && segno <= fine.i && fine.i < ds.i &&
      !ms.slice(0,segno).some((m,i) => m.start && !ms.slice(i).some(b => b.end))) {
    rule.tail.push([segno,fine.i]);
    ms[fine.i].fine = true;
  }
  if (ds && dc && ds.text.includes('coda') && coda >= 0 && coda < dc.i && dc.i < ds.i)
    rule.tail.push([coda,dc.i]);
  // A D.C. in the first ending replays the whole opening including
  // its internal repeats. On the return take the second ending.
  if (dc && ms[dc.i+1]?.volta?.includes(2)) {
    const first = ms.findLastIndex((m,i) => i <= dc.i && m.volta?.includes(1));
    if (first >= 0 && !ms.slice(first,dc.i+1).some(m => m.end)) {
      rule.reprise = {first,last:dc.i};
      if (ds && ds.i > dc.i && segno >= 0 && segno < first) rule.tail.push([segno,dc.i]);
    }
  }
  const third = ms.findIndex(m => m.volta?.includes(3));
  if (ds && third > 0 && segno >= 0 && cues.some(c => c.kind === 'ds' && c.i === third-1)) {
    const first = ms.findIndex((m,i) => i >= segno && m.volta?.includes(1));
    if (first > segno && first < third) {
      rule.strophe = third-1;
      const shared = ms[third-1].volta;
      // Numbered endings can direct a series of returns to the segno.
      // After the last numbered return, take the coda instead.
      if (shared?.includes(2) && shared.includes(4) && cues.some(c => c.kind === 'coda')) {
        rule.tail.push([segno,first-1],[third,ms.length-1],[segno,first-1],
          [third-1,third-1],[segno,first-1]);
      } else rule.tail.push([segno,first-1],[third,ms.length-1]);
      rule.stop = true;
    }
  }
  // A bridge with its own repeat and fewer verses follows the last
  // strophe. Include its leading pickup before the opening repeat bar.
  if (rule.strophe == null) {
    const n = Math.max(...ms.map(m => m.count));
    // A missing opening sign can be recovered when a new two-line
    // passage follows several shared bars and has two distinct endings.
    const verseEnd = ms.findLastIndex(m => m.count === n);
    const pair = ms.findIndex((m,i) => i > verseEnd && m.count === 2);
    if (n > 2 && pair > verseEnd+2 && ms.slice(pair).some(m => m.volta?.includes(2)) &&
        !ms.slice(0,pair).some(m => m.start || m.end)) ms[pair].start = true;
    const bridge = ms.findIndex((m,i) => m.start && i > 0 && ms.slice(i).some(b => b.end) &&
      ms.slice(i).some(b => b.count > 1) && ms.slice(i).every(b => b.count < n));
    if (bridge > 1 && !ms.slice(0,bridge).some(m => m.end)) rule.strophe = bridge-2;
  }
  return rule;
}

function scoreMeasures(systems) {
  const measures = [];
  for (const sys of systems) {
    for (const [l,r] of sys.bars) {
      const contains = c => (l === sys.key || c.x >= l) && c.x < r;
      const has = sys.readings ? sys.readings.map(cs => cs.some(c => contains(c) && /[가-힣]/.test(c.t))) :
        sys.bands.map(([a,b]) => columns(sys.pixels,sys.w,a-sys.a,b-sys.a).slice(l,r).some(n => n > 2));
      const at = r === sys.w ? sys.edge : r;
      const bracket = sys.brackets.find(b => b.at === l);
      const symbol = sys.symbols?.find(p => p.at === l)?.name;
      const start = sys.signs.some(p => p.start && p.at === l);
      const end = sys.signs.some(p => !p.start && p.at === at);
      const count = Math.max(1,has.lastIndexOf(true)+1);
      measures.push({sys,l,r,at,has,count,start,end,bracket,symbol});
    }
  }
  // The two hooks may be on different systems. Use their order if the
  // digit is obscured by a chord, but never infer a jump from a lone hook.
  let first;
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i], b = m.bracket;
    if (!b) continue;
    const digits = b.text?.replace(/^[|I](?=\d)/,'').replace(/^I\./,'1.').match(/^([1-4])(?:[.,]([34]))?/);
    const label = digits && b.p > .45 ? digits.slice(1).filter(Boolean).map(Number) : [];
    if (label[0] === 3) { m.volta = label; continue; }
    if (first != null && label[0] !== 1 && (measures[i-1].end ||
        (label[0] === 2 && (measures[first].volta || measures[first].sys !== m.sys)))) {
      measures[first].volta ??= [1];
      m.volta = label.length ? label : [2];
      if (!m.sys.directions?.some(d => /D\.C\./i.test(d.text) && Math.abs(d.r-m.l) < m.sys.t-m.sys.s))
        measures[i-1].end = true;
      first = null;
    } else if (label[0] === 2 && measures[i-1]?.end) m.volta = label;
    else {
      first = i;
      if (label[0] === 1) m.volta = label;
      // A single scanline can join adjacent ending brackets across
      // the double bar. Use the end repeat to separate the two spans.
      else if (!label.length && m.end && b.r > m.at+(m.sys.t-m.sys.s) &&
               measures[i+1]?.sys === m.sys && !measures[i+1].bracket) {
        m.volta = [1];
        measures[i+1].volta = [2];
        first = null;
      }
    }
  }
  return measures;
}

// Each entry names a source measure, lyric row, pass and optional next
// lyric row for an upbeat after the last rest. A jump always starts a pass.
function unfold(ms,rule = {}) {
  const sections = [], inside = new Map(), picks = new Set();
  let lo = 0;
  for (const [i,m] of ms.entries()) {
    if (m.start) lo = i;
    if (!m.end) continue;
    const sec = {a:lo,b:i};
    sections.push(sec);
    for (let j = lo; j <= i; j++) inside.set(j,sec);
    lo = i+1;
  }
  for (const [k,sec] of sections.entries()) {
    const {a,b} = sec;
    let tail = b+1;
    while (tail < (sections[k+1]?.a ?? ms.length) && ms[tail].volta) tail++;
    const span = ms.slice(a,tail);
    sec.top = Math.max(0,...span.flatMap(m => m.volta || []));
    sec.times = Math.max(2,sec.top,...span.map(m => m.count));
    const prev = ms[a-1];
    if (prev && ms[a].start && prev.sys === ms[a].sys &&
        prev.r-prev.l < median(span.map(m => m.at-m.l))) picks.add(a-1);
  }
  const last = rule.strophe ?? ms.length-1;
  // A short second line in the middle of a song can have its own
  // pickup and repeat, even if the closing dots faded in the scan.
  // Keep opening verses with a shared chorus as whole-song passes.
  const verses = ms.slice(0,last+1).map((m,i) =>
    inside.has(i) || picks.has(i) || m.volta ? 1 : m.count);
  const a = verses.indexOf(2), b = verses.lastIndexOf(2);
  const local = a > 0 && b < last && 2*(b-a+1) < verses.length &&
    (ms[a].start || ms[a].symbol === 'segno' || ms[a].sys !== ms[0].sys) &&
    verses.every((n,i) => n === (a <= i && i <= b ? 2 : 1));
  if (local) {
    const sec = {a,b,times:2,local:true};
    for (let i = a; i <= b; i++) inside.set(i,sec);
  }
  const outer = local ? 1 : Math.max(1,...verses);
  const seq = [];
  let pass = 0;
  function walk(a,b,q,returning = false) {
    let cur, p = 1;
    for (let i = a; i <= b; i++) {
      const m = ms[i], sec = inside.get(i);
      // D.S. skips ordinary repeats but still sings both lyric lines.
      if (returning && !(sec && sec.a >= a && sec.b <= b && m.count > 1)) {
        seq.push({i,v:0,pass});
        continue;
      }
      if (sec && sec !== cur) { cur = sec; p = 1; }
      if (m.volta && cur && (sec || i === cur.b+1) && !m.volta.includes(Math.min(p,cur.top))) {
        while (i < b && !ms[i].end && !ms[i+1].volta) i++;
        continue;
      }
      const v = (sec || m.volta) && cur ? p-1 : q;
      const jump = sec && i === sec.b && p < sec.times;
      seq.push({i,v:m.has[v] ? v : 0,pass,next:jump ? p : null,local:sec?.local});
      if (jump) { p++; pass++; i = cur.a-1; }
    }
    pass++;
  }
  if (rule.reprise) {
    walk(0,rule.reprise.last,0);
    walk(0,rule.reprise.first-1,0);
    walk(rule.reprise.last+1,last,0);
  } else for (let q = 0; q < outer; q++) {
    walk(0,last,q);
    if (q+1 < outer && seq.length) seq.at(-1).next = q+1;
  }
  if (!rule.stop && last+1 < ms.length) walk(last+1,ms.length-1,0);
  for (const [a,b] of rule.tail || []) walk(a,b,0,true);
  return seq;
}

// End the vocal system before a chordal fill leading into a repeat.
// Keep the full scan for engraving: its pixel stride never changes.
function vocalSystems(scans) {
  return scans.map((sys,i) => {
    const next = scans[i+1];
    if (!next?.signs.some(p => p.start && p.at === next.key) ||
        !sys.readings?.some(cs => cs.length) || sys.textTop >= sys.b ||
        sys.signs.some(p => !p.start) || sys.brackets.length) return sys;
    const bars = sys.bars.slice();
    while (bars.length > 1) {
      const [l,r] = bars.at(-1);
      if (sys.readings.some(cs => cs.some(c => c.x >= l)) || onlyRest({sys,l,r})) break;
      // An unrecognised dash still holds a note. Check the actual ink too.
      const ink = columns(sys.pixels,sys.w,sys.textTop-sys.a,sys.b-sys.a);
      if (ink.subarray(l,r).some(n => n)) break;
      bars.pop();
    }
    if (bars.length === sys.bars.length) return sys;
    const w = bars.at(-1)[1];
    return {...sys,scan:sys,bars,w,edge:w};
  });
}

function sungBars(ms,seq) {
  const cache = new Map();
  const bars = [];
  for (const {i,v,pass,next,local} of seq) {
    const {sys:source,l,r,at,has} = ms[i];
    if (!cache.has(source)) cache.set(source,[]);
    const views = cache.get(source);
    let sys = views[v];
    if (!sys) {
      const scan = source.scan ?? source;
      source.drawing ??= engrave(scan,scan.music ?? separate(scan).music);  // 절마다 다시 그리지 않게 원본 단에 둔다
      const verse = versePixels(scan,v);
      const ink = columns(verse,scan.w,scan.textTop-scan.a,scan.b-scan.a);
      sys = views[v] = {...source,verse,ink,words:words(source,v),w:scan.w,cuts:new Set()};
    }
    if (next != null && has[next] && source.readings) {
      const sh = sys.t-sys.s;
      const tail = source.readings[next].filter(c => c.x >= l && c.x < r && /[가-힣]/.test(c.t));
      const lead = tail[0]?.x;
      if (tail.length && tail.length <= 3 && lead > at-3*sh &&
          (lead-l > 1.45*sh || lead > (l+at)/2)) {
        sys = {...sys,words:[...sys.words.filter(c => c.x < lead-.45*sh),...tail,
          ...sys.words.filter(c => c.x >= r)]};
      }
    }
    const prev = bars.at(-1);
    const restart = ms[i].start && (ms[i-1]?.fine || !!ms[i-1]?.sys.scan);
    const newPhrase = restart || (local && (prev?.pass !== pass || !prev.local)) ||
      (prev?.local && !local);
    bars.push({sys,l,r,pass,local,newPhrase,restart,ending:!!ms[i].volta});
  }
  return bars;
}

// A repeat after an interlude or Fine is a separate sung phrase. Balance
// short lines across its slides, keeping the ending with its lead-in.
function phraseBreaks(bars) {
  const syllables = ({sys,l,r}) => sys.words.filter(c =>
    (l === sys.key || c.x >= l) && c.x < r && /[가-힣]/.test(c.t)).length;
  for (let i = 0; i < bars.length; i++) {
    if (!bars[i].restart) continue;
    let end = i+1;
    while (end < bars.length && bars[end].pass === bars[i].pass && !bars[end].newPhrase) end++;
    if (!bars[end-1].ending) continue;
    const n = end-i, count = bars.slice(i,end).reduce((sum,b) => sum+syllables(b),0);
    // Aim for eight syllables per line, two to four measures per slide.
    const pages = Math.max(Math.ceil(n/4),Math.min(Math.floor(n/2),Math.ceil(count/16)));
    for (let j = 0; j < pages; j++) {
      const start = i+Math.round(j*n/pages), stop = i+Math.round((j+1)*n/pages);
      bars[start].newPhrase = true;
      if (stop-start === 3 || (stop-start === 2 && !bars[start+1].ending))
        bars[start].single = true;
    }
  }
  // Keep a held final note on the line that sings its syllable.
  for (let i = 3; i <= bars.length; i++) {
    if ((bars[i]?.newPhrase || (i === bars.length && bars[i-3].newPhrase)) &&
        !syllables(bars[i-1]) && syllables(bars[i-2]))
      bars[i-3].single = true;
  }
}

async function paginate(bars) {
  phraseBreaks(bars);
  const slides = [];
  const plans = [];
  let rows = [];
  for (let i = 0; i < bars.length;) {
    if (bars[i].newPhrase) rows = [];
    const maxW = rows.length ? 1464 : 1760;
    const maxH = rows.length ? 748-28-rows[0].h : 748;
    const next = bars[i+1];
    let n = next?.pass === bars[i].pass && !next.newPhrase && !bars[i].local && !bars[i].single ? 2 : 1;
    let row = layout(bars.slice(i,i+n),maxW);
    if (n === 2 && (row.crowded || row.width > maxW || row.height > maxH)) {
      n = 1;
      row = layout([bars[i]],maxW);
    }
    if (rows.length && (row.width > maxW || row.height > maxH)) {
      rows = [];
      continue;
    }
    i += n;
    if (!row.height) continue;
    plans.push({bars:bars.slice(i-n,i),row,maxW,maxH});
    rows.push({h:Math.round(row.height)});
    if (rows.length === 2) rows = [];
    if (i % 6 < n) await pause();
  }
  for (let i = 1; i < plans.length; i++) {
    const prev = plans[i-1], next = plans[i], bar = prev.bars.at(-1);
    const cut = pickup(bar,bar.pass !== next.bars[0].pass || next.bars[0].newPhrase);
    if (!cut || (bar.l === cut && prev.bars.length === 1)) continue;
    const head = prev.bars.slice(0,-1);
    if (cut > bar.l) head.push({...bar,r:cut});
    const tail = [{...bar,l:cut,newPhrase:next.bars[0].newPhrase},...next.bars];
    if (cut > bar.l) bar.sys.cuts.add(cut);
    const left = layout(head,prev.maxW), right = layout(tail,next.maxW);
    if (left.crowded || right.crowded || left.width > prev.maxW || right.width > next.maxW ||
        left.height > prev.maxH || right.height > next.maxH) {
      bar.sys.cuts.delete(cut);
      continue;
    }
    Object.assign(prev,{bars:head,row:left});
    Object.assign(next,{bars:tail,row:right});
  }
  joinContinuations(plans);
  rows = [];
  for (const {row,bars} of plans) {
    if (bars[0].newPhrase) rows = [];
    if (rows.length && (row.width > 1464 || rows[0].h+28+row.height > 748)) rows = [];
    const maxW = rows.length ? 1464 : 1760;
    if (!rows.length) slides.push({rows});
    rows.push(row.render(Math.min(1,maxW/row.width,748/row.height)));
    if (rows.length === 2) rows = [];
  }
  return slides;
}

async function systemsFor(page,staff) {
  const bounds = cuts(staff,page.cover), lower = cuts(staff,page.cover,true);
  const systems = [];
  const keys = staff.slice(1).map(([s,t],i) =>
    afterKey(page,{s,t,a:bounds[i+1][0],ly:Math.min(page.h,t+4)},false));
  const commonKey = median(keys);
  for (let i = 0; i < staff.length; i++) {
    const [s,t] = staff[i], bound = bounds[i];
    if (page.bass) {
      const sh = t-s;
      bound[0] = Math.max(0,s-Math.round(.88*sh));
      bound[1] = page.bass[i][0]-Math.round(.45*sh);
      systems.push(system(page,staff[i],bound,i === 0,commonKey,page.extents?.[i]));
      continue;
    }
    // Use cuts(down=True) where a closely spaced second verse straddles the search row.
    if (i+1 < staff.length && bound[1]-t < 1.3*(t-s) && lower[i][1]-t < 2.1*(t-s)) {
      bound[1] = bounds[i+1][0] = lower[i][1];
    }
    const sh = t-s, next = staff[i+1]?.[0] ?? page.h;
    // A cut in the whitespace between verses (or between stems and lyrics)
    // leaves another dense text band well above the next staff's chord names.
    for (const [p,q] of runs(bound[1],next,y => page.cover[y] > .018,2)) {
      if (q-p < .38*sh || p-bound[1] > .39*sh ||
          (staff[i+1] ? next-q < .8*sh : p-t > 1.55*sh && p > bound[1]+.1*sh)) break;
      if (Math.max(...page.cover.subarray(p,q)) < .105) break;
      bound[1] = Math.min(next,q+1);
    }
    if (staff[i+1]) bounds[i+1][0] = bound[1];
    const sys = system(page,staff[i],bound,i === 0,commonKey,page.extents?.[i],staff[i+1]?.[0]);
    const last = sys.bands.at(-1);
    if (last && staff[i+1] && next-last[1] < .76*sh && next-last[0] < 1.22*sh) {
      sys.bands.pop();
      sys.b = last[0];
      sys.pixels = sys.pixels.slice(0,(sys.b-sys.a)*sys.w);
      bounds[i+1][0] = sys.b;
    }
    systems.push(sys);
    if (page.w > 1200 || i % 2 === 1) await pause();
  }
  return systems;
}

/** Split an ImageBitmap or decoded HTMLImageElement into 1920 × 1080 slide rows. */
export async function splitScore(source) {
  const score = await scorePage(source);
  if (!score) return null;
  const {page,staff} = score;
  const scans = await systemsFor(page,staff);
  if (!scans.some(sys => sys.bars.length > 1 || sys.hasLyrics)) return null;
  try {
    await recognize(scans);
    await directions(page,scans);
  } catch (error) {
    console.warn('가사를 읽지 못해 그림으로 넣습니다.',error);
  }
  const cues = navigation(page,scans);
  const systems = vocalSystems(scans);
  const measures = scoreMeasures(systems);
  const sequence = unfold(measures,route(measures,cues));
  const slides = await paginate(sungBars(measures,sequence));
  return slides.length ? slides : null;
}
