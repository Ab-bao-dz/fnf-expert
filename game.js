(() => {
  // ===== iOS 10 / Safari 10 polyfills =====
  if (!String.prototype.padStart) {
    String.prototype.padStart = function (targetLength, padString) {
      targetLength = targetLength >> 0;
      padString = String(padString || ' ');
      if (this.length >= targetLength) return String(this);
      targetLength = targetLength - this.length;
      if (targetLength > padString.length) {
        padString += padString.repeat
          ? padString.repeat(Math.ceil(targetLength / padString.length))
          : Array(Math.ceil(targetLength / padString.length) + 1).join(padString);
      }
      return padString.slice(0, targetLength) + String(this);
    };
  }
  if (!Object.values) {
    Object.values = function (obj) {
      var keys = Object.keys(obj);
      var vals = [];
      for (var i = 0; i < keys.length; i++) vals.push(obj[keys[i]]);
      return vals;
    };
  }
  if (!Object.entries) {
    Object.entries = function (obj) {
      var keys = Object.keys(obj);
      var out = [];
      for (var i = 0; i < keys.length; i++) out.push([keys[i], obj[keys[i]]]);
      return out;
    };
  }
  // fetch polyfill (iOS < 10.3) — minimal GET text / arraybuffer
  if (typeof window.fetch !== 'function') {
    window.fetch = function (url, opts) {
      opts = opts || {};
      return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest();
        xhr.open(opts.method || 'GET', url, true);
        if (opts.headers) {
          var hs = opts.headers;
          if (typeof hs.forEach === 'function') {
            hs.forEach(function (v, k) { xhr.setRequestHeader(k, v); });
          } else {
            for (var k in hs) if (hs.hasOwnProperty(k)) xhr.setRequestHeader(k, hs[k]);
          }
        }
        xhr.onload = function () {
          var ok = xhr.status >= 200 && xhr.status < 300;
          var headers = {
            get: function (name) { return xhr.getResponseHeader(name); }
          };
          resolve({
            ok: ok,
            status: xhr.status,
            statusText: xhr.statusText,
            headers: headers,
            url: url,
            text: function () { return Promise.resolve(xhr.responseText); },
            arrayBuffer: function () {
              if (xhr.responseType === 'arraybuffer' && xhr.response) {
                return Promise.resolve(xhr.response);
              }
              // fallback: encode responseText (not ideal for binary)
              var s = xhr.responseText || '';
              var buf = new ArrayBuffer(s.length);
              var view = new Uint8Array(buf);
              for (var i = 0; i < s.length; i++) view[i] = s.charCodeAt(i) & 0xff;
              return Promise.resolve(buf);
            },
            json: function () {
              try { return Promise.resolve(JSON.parse(xhr.responseText)); }
              catch (e) { return Promise.reject(e); }
            }
          });
        };
        xhr.onerror = function () { reject(new TypeError('Network request failed')); };
        xhr.onabort = function () { reject(new DOMException('Aborted', 'AbortError')); };
        if (opts.credentials === 'include') xhr.withCredentials = true;
        try { xhr.send(opts.body || null); } catch (e) { reject(e); }
      });
    };
  }

  const KEY = { KeyA:0, ArrowLeft:0, KeyS:1, ArrowDown:1, KeyW:2, ArrowUp:2, KeyD:3, ArrowRight:3 };
  const COL = ['#c24b99', '#00ffff', '#12fa05', '#f9393f'];
  const NOTE_NAMES = ['purple', 'blue', 'green', 'red'];
  const ARROW_NAMES = ['arrowLEFT', 'arrowDOWN', 'arrowUP', 'arrowRIGHT'];
  const CONFIRM_NAMES = ['left confirm', 'down confirm', 'up confirm', 'right confirm'];

  // Hold durations
  const SHORT_HOLD_MS = 550;
  // Fading character + icon: 600 ms after Garcello's last note
  const FADE_DUR_MS = 600;
  // Approximate BPM for icon bounce (works well across the week)
  const APPROX_BPM = 150;
    let camZoom = 1, lastBeat = -1, shakeMag = 0;
  let song = 'headache', chart = null, notes = [];
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let audioCtx = null, bufI = null, bufV = null, srcI = null, srcV = null, audioStartTime = 0, audioPausedAt = 0;
  let useHtmlAudio = false, htmlAudioI = null, htmlAudioV = null;
  let startT = 0, combo = 0, maxC = 0, hits = 0, total = 0, misses = 0, score = 0;
  let hp = 1, state = 'menu', anim = null, speed = 1.4, ended = false;
  const held = new Set();
  let pressAnim = [0, 0, 0, 0];
  let judgment = '', judgmentTimer = 0, judgmentColor = '#fff', judgmentMs = 0;
  let botplayMode = false, practiceMode = false, perfMode = false;

  const canvas = document.getElementById('c');
  // Second arg { alpha:false } is fine on Safari 10; fall back if it throws
  let ctx;
  try {
    ctx = canvas.getContext('2d', { alpha: false });
  } catch (e) {
    ctx = canvas.getContext('2d');
  }
  const $ = id => document.getElementById(id);

  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const shortSide = Math.min(screen.width || 0, screen.height || 0);

  // iPhone 5 / SE (1st gen) = logical 320×568
  const isTinyPhone = isIOS && shortSide > 0 && shortSide <= 320;
  // iPhone 5 class + mọi iOS đời cũ → chế độ siêu nhẹ
  const ultraLow = isTinyPhone || isIOS;
  const lowEnd = ultraLow || (shortSide > 0 && shortSide <= 480);

  // Độ phân giải nội bộ (sprite đã scale nhỏ cho iPhone 5):
  // - iPhone 5 / SE1: 0.50 (~30fps, tiết kiệm GPU/RAM)
  // - iPhone khác: 0.70
  // - PC / máy mạnh: 1.25
  let resScale = isTinyPhone ? 0.50 : (isIOS ? 0.70 : 1.25);
  let layout = { lane: 100, playerStart: 0, recY: 0, W: 0, H: 0 };
  const frameCache = {};
  let atlasIdCounter = 0;

    // Tự tắt đổ bóng trên iPhone để chống lag, chỉ bật trên PC
  let shadowsOn = !isIOS;
  let iconTick = 0;
  let lastFrameTs = 0;


  // (Web Audio API — clock lấy từ audioCtx.currentTime)
  // Options set in start() from Giảm lag panel
  let voicesEnabled = true;
  let optNoBg = false;
  let optNoOpp = false;
  let optNoSprites = false;
  let optNoHp = false;

  let bg = null, fadingBg = null, noteImg = null, noteAtlas = {};
  let charAtlases = {}, charState = 'normal', useDead = false;
  let garAnim = 'idle', bfAnim = 'idle';
  let garAnimStart = 0, bfAnimStart = 0;
  let garAnimUntil = 0, bfAnimUntil = 0;
  // In Nerves, the cough is Garcello's DOWN animation replacement.
  const NERVES_ANIM_FPS = 24;
  let garAnimQueue = [];
  let nervesCoughNoteIds = new Set();
  let bfHoldNote = null;
  let lastSongNote = 0, lastGarNote = 0, songDurationMs = 0, fadingStartedAt = null;
  let tightBarsFrom = -1, tightBarsTo = -1, tightBarsStartedAt = null, tightBarsDone = false;
  let opponentFlash = [0, 0, 0, 0];
  let currentGarIconSrc = '';

   function parseAtlas(xmlText) {
    const frames = {};
    const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
    doc.querySelectorAll('SubTexture').forEach(el => {
      const name = el.getAttribute('name');
      if (!name) return;
      const w = +el.getAttribute('width') || 0;
      const h = +el.getAttribute('height') || 0;
      frames[name] = {
        x: +el.getAttribute('x') || 0,
        y: +el.getAttribute('y') || 0,
        w, h,
        fx: +el.getAttribute('frameX') || 0,
        fy: +el.getAttribute('frameY') || 0,
        fw: +el.getAttribute('frameWidth') || w,
        fh: +el.getAttribute('frameHeight') || h
      };
    });
    return frames;
  }



  // Stable character scale: median of idle frame boxes (fallback: all frames)
  function computeRefSize(frames) {
    const vals = [];
    const idle = [];
    for (const k of Object.keys(frames)) {
      const fr = frames[k];
      const s = Math.max(fr.fw || fr.w, fr.fh || fr.h);
      if (!s) continue;
      vals.push(s);
      if (/idle/i.test(k)) idle.push(s);
    }
    const arr = idle.length ? idle : vals;
    if (!arr.length) return 500;
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)] || 500;
  }

  function getAssetUrl(path) {
    if (window.ASSETS_DATA && window.ASSETS_DATA[path]) return window.ASSETS_DATA[path];
    // Resolve relative to current page (works for GitHub Pages /repo/ and /repo/index.html)
    try {
      return new URL(path, location.href).href;
    } catch (e) {
      return path;
    }
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error(src));
      im.src = getAssetUrl(src);
    });
  }

  function loadAudio(path) {
    // Real MP3 files. iOS Safari needs ArrayBuffer copy before decodeAudioData.
    const url = getAssetUrl(path);
    if (url && url.indexOf('data:') === 0) {
      const b64 = url.split(',')[1];
      if (!b64) return Promise.reject(new Error('bad data url: ' + path));
      const bin = atob(b64);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return decodeAb(buf.buffer, path);
    }
    // file:// : XHR bị chặn — caller sẽ fallback HTMLAudio
    if (location.protocol === 'file:') {
      return Promise.reject(new Error('file-protocol'));
    }
    return new Promise(function (res, rej) {
      function fail(msg) {
        rej(new Error(msg + ' | ' + url));
      }
      function okAb(ab) {
        if (!ab || !ab.byteLength) return fail('empty body');
        decodeAb(ab, path).then(res, rej);
      }
      // 1) XHR (best on old iOS)
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = function () {
        // status 0 can happen on some webviews with local/ok responses
        if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.response)) {
          okAb(xhr.response);
        } else {
          fail('HTTP ' + xhr.status);
        }
      };
      xhr.onerror = function () {
        // 2) fetch fallback
        if (typeof fetch === 'function') {
          fetch(url, { cache: 'no-store' }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.arrayBuffer();
          }).then(okAb).catch(function (e) {
            fail('network/fetch ' + (e && e.message ? e.message : e));
          });
        } else {
          fail('network XHR');
        }
      };
      try {
        xhr.send();
      } catch (e) {
        fail('xhr.send ' + e);
      }
    });
  }

  function decodeAb(ab, path) {
    // Safari detaches the buffer — always pass a copy
    let copy;
    try {
      copy = ab.slice(0);
    } catch (e) {
      const u8 = new Uint8Array(ab);
      copy = (new Uint8Array(u8)).buffer;
    }
    return new Promise(function (res, rej) {
      let done = false;
      const ok = function (buf) { if (!done) { done = true; res(buf); } };
      const fail = function (err) { if (!done) { done = true; rej(err || new Error('decode fail ' + path)); } };
      try {
        const ret = audioCtx.decodeAudioData(copy, ok, fail);
        if (ret && typeof ret.then === 'function') ret.then(ok, fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  function loadHtmlAudio(path) {
    return new Promise(function (res, rej) {
      const a = new Audio();
      a.preload = 'auto';
      // Embedded data URLs keep audio available without external asset files.
      a.src = getAssetUrl(path);
      const done = function () {
        a.oncanplaythrough = null;
        a.onloadeddata = null;
        a.onerror = null;
        res(a);
      };
      a.oncanplaythrough = done;
      a.onloadeddata = done;
      a.onerror = function () {
        rej(new Error('HTMLAudio fail ' + path));
      };
      try { a.load(); } catch (e) { rej(e); }
      // safety timeout
      setTimeout(function () {
        if (a.readyState >= 2) done();
      }, 8000);
    });
  }

  // No async/await — Safari iOS 10 does not support them
  function loadXml(path, embedded) {
    // XML atlases are embedded as plain strings in assets-data.js.
    if (window.ASSETS_DATA && typeof window.ASSETS_DATA[path] === 'string' && window.ASSETS_DATA[path].indexOf('data:') !== 0) {
      return Promise.resolve(window.ASSETS_DATA[path]);
    }
    // Prefer real XML file on disk so atlas matches the PNG we ship.
    // Use XHR first (works on iOS 10.0–10.2 without fetch)
    return new Promise(function (resolve) {
      function finish(text) {
        if (text && text.indexOf('<SubTexture') !== -1) resolve(text);
        else if (embedded) resolve(embedded);
        else resolve(null);
      }
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', path, true);
        xhr.onload = function () {
          if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
            finish(xhr.responseText);
          } else {
            finish(null);
          }
        };
        xhr.onerror = function () {
          // try fetch polyfill if present
          if (typeof fetch === 'function') {
            fetch(path).then(function (r) {
              if (!r.ok) return null;
              return r.text();
            }).then(function (t) { finish(t); }).catch(function () { finish(null); });
          } else {
            finish(null);
          }
        };
        xhr.send();
      } catch (e) {
        finish(null);
      }
    });
  }

  function loadAssets() {
    return loadImage('assets/img/garStage.png').catch(function () { return null; }).then(function (img) {
      bg = img;
      return loadImage('assets/img/fading.png').catch(function () { return null; });
    }).then(function (img) {
      fadingBg = img;
      return loadImage('assets/notes/NOTE_assets.png').catch(function () { return null; });
    }).then(function (img) {
      noteImg = img;

      // Menu background (Garcello vàng)
      var menuBgUrl = getAssetUrl('assets/img/menuBG.png');
      if (menuBgUrl) {
        var menuEl = $('menu');
        if (menuEl) menuEl.style.backgroundImage = 'url(\'' + menuBgUrl + '\')';
      }
      return loadXml('assets/notes/NOTE_assets.xml', window.NOTE_ATLAS_XML);
    }).then(function (noteXml) {
      noteAtlas = noteXml ? parseAtlas(noteXml) : {};
      // Clamp: nếu atlas to hơn PNG (file:// fallback sai) thì dùng embedded đã scale
      if (noteImg && noteImg.naturalWidth) {
        var bad = false;
        var keys = Object.keys(noteAtlas);
        for (var i = 0; i < keys.length; i++) {
          var fr = noteAtlas[keys[i]];
          if (fr.x + fr.w > noteImg.naturalWidth + 2 || fr.y + fr.h > noteImg.naturalHeight + 2) { bad = true; break; }
        }
        if (bad && window.NOTE_ATLAS_XML) {
          console.warn('Note atlas mismatch PNG — using embedded scaled atlas');
          noteAtlas = parseAtlas(window.NOTE_ATLAS_XML);
        }
      }
      if (!Object.keys(noteAtlas).length) console.warn('Note atlas empty — using fallback arrows');

      var charFiles = {
        garNormal: ['garcello/normal.png', 'garcello/normal.xml'],
        garWeak:   ['garcello/weak.png',   'garcello/weak.xml'],
        garDead:   ['garcello/dead.png',   'garcello/dead.xml'],
        bf:        ['bf/bf.png',           null]  // optimized bf.png → dùng atlas nhúng
      };
      var emb = window.CHAR_ATLAS_XML || {};
      var entries = Object.entries(charFiles);
      // Load characters sequentially (safer on low-RAM iOS 10)
      var chain = Promise.resolve();
      for (var ei = 0; ei < entries.length; ei++) {
        (function (key, files) {
          chain = chain.then(function () {
            return loadImage('assets/characters/' + files[0]).then(function (img) {
              var xmlP;
              if (files[1]) {
                xmlP = loadXml('assets/characters/' + files[1], emb[key]);
              } else if (emb[key]) {
                xmlP = Promise.resolve(emb[key]);
              } else {
                xmlP = Promise.resolve(null);
              }
              return xmlP.then(function (xml) {
                if (img && xml) {
                  var frames = parseAtlas(xml);
                  charAtlases[key] = { img: img, frames: frames, refSize: computeRefSize(frames) };
                }
              });
            }).catch(function (e) {
              console.warn('Failed to load', key, e);
            });
          });
        })(entries[ei][0], entries[ei][1]);
      }
      return chain;
    }).then(function () {
      charAtlases.garGhost = charAtlases.garDead; // Dùng chung bộ dữ liệu, tiết kiệm RAM và khớp tên animation

      // Warm-up draw (helps first frame on some browsers)
      try {
        var imgs = [bg, fadingBg, noteImg].concat(Object.values(charAtlases).map(function (c) { return c.img; }));
        for (var i = 0; i < imgs.length; i++) {
          var im = imgs[i];
          if (im && im.complete) ctx.drawImage(im, 0, 0, 1, 1);
        }
      } catch (e) {}
      var hint = $('loadHint');
      if (hint) {
        if (location.protocol === 'file:') {
          hint.textContent = 'Sẵn sàng (local) · chọn bài rồi bấm PLAY';
        } else {
          hint.textContent = 'Sẵn sàng · chọn bài rồi bấm PLAY';
        }
      }
    });
  }

  function framesFor(atlas, prefix) {
    if (!atlas || !atlas.frames) return [];
    if (!atlas._uid) atlas._uid = ++atlasIdCounter;
    const key = atlas._uid + '|' + prefix;
    if (frameCache[key]) return frameCache[key];
    const list = Object.keys(atlas.frames)
      .filter(k => k.startsWith(prefix) && /\d{4}$/.test(k))
      .sort((a, b) => Number(a.slice(-4)) - Number(b.slice(-4)))
      .map(k => atlas.frames[k]);
    frameCache[key] = list;
    return list;
  }

  function garAtlas() {
    if (useDead && charAtlases.garDead) return charAtlases.garDead;
    if (charState === 'ghost') return charAtlases.garGhost;
    if (charState === 'weak') return charAtlases.garWeak;
    return charAtlases.garNormal;
  }

      function setGarAnim(dir, sus = 0, songtimeMs = time()) {
    const anim = dir || 'idle';
    if (garAnim === 'cough' && songtimeMs < garAnimStart + 350 && anim !== 'cough') {
      return;
    }

    garAnimQueue = [];
    garAnim = anim;
    garAnimStart = songtimeMs;

    const holdtime = anim === 'cough' ? 750 : Math.max(SHORT_HOLD_MS, sus > 0 ? sus + 150 : 0);
    garAnimUntil = songtimeMs + holdtime;
  }

  function setBfAnim(dir, miss, note = null) {
    bfAnim = miss ? dir + 'miss' : (dir || 'idle');
    bfAnimStart = performance.now();
    if (!miss && note && note.sus > 0) {
      bfHoldNote = note;
      bfAnimUntil = bfAnimStart + note.sus + 150;
    } else {
      bfHoldNote = null;
      bfAnimUntil = bfAnimStart + SHORT_HOLD_MS;
    }
  }

  function drawCharacter(atlas, prefix, x, y, size, alpha, animStart, isIdle, clockNow = performance.now(), frameRate = 24) {
    if (!atlas || alpha <= 0) return;
    const frames = framesFor(atlas, prefix);
    if (!frames.length) return;

    let frame;
    if (isIdle) {
      frame = frames[Math.floor(performance.now() / 1000 * 24) % frames.length];
    } else {
      const elapsed = Math.max(0, clockNow - animStart);
      const idx = Math.min(frames.length - 1, Math.floor(elapsed / 1000 * frameRate));
      frame = frames[idx];
    }
    // Fixed scale per atlas (idle median) — prevents size jumping between frames/sheets
    const ref = atlas.refSize || Math.max(frame.fw || frame.w, frame.fh || frame.h) || 500;
    drawSpriteFixed(atlas.img, frame, x, y, size, alpha, ref);
  }

  function drawSpriteFixed(img, fr, cx, cy, size, alpha, refSize) {
    if (!img || !fr || alpha <= 0) return;
    if (alpha < 1) ctx.globalAlpha = alpha;
    const scale = size / refSize;
    const dw = fr.w * scale;
    const dh = fr.h * scale;
    ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h,
      cx - dw * 0.5 - (fr.fx || 0) * scale,
      cy - dh * 0.5 - (fr.fy || 0) * scale,
      dw, dh);
    if (alpha < 1) ctx.globalAlpha = 1;
  }

  function drawCharacters(W, H, t) {
    const now = performance.now();

    // Tight bars: chỉ dùng cửa sổ precompute (không runtime detect)
    const isTightBars = (song === 'release' && tightBarsFrom > 0 && t >= tightBarsFrom && t <= tightBarsTo);
    useDead = isTightBars;

    const currentGarAnim = t > garAnimUntil ? 'idle' : garAnim;
    const coughActive = song === 'nerves' && !isTightBars && currentGarAnim === 'cough' && !!charAtlases.garWeak;
    const gar = (isTightBars && charAtlases.garDead) ? charAtlases.garDead
      : (coughActive ? charAtlases.garWeak : garAtlas());

    const isGarIdle = isTightBars ? false : (currentGarAnim === 'idle');
    const activeGarStart = isTightBars ? tightBarsFrom : garAnimStart;

    let garPrefix;
    if (isTightBars) {
      garPrefix = 'garcello coolguy';
    } else if (gar === charAtlases.garDead) {
      const deadPrefixMap = {
        idle:  'garcello idle dance',
        left:  'garcello Sing Note LEFT',
        down:  'garcello Sing Note DOWN',
        up:    'garcello Sing Note UP',
        right: 'garcello Sing Note RIGHT',
        cough: 'garcello Sing Note DOWN'
      };
      garPrefix = deadPrefixMap[currentGarAnim] || deadPrefixMap.idle;
    } else {
      const garPrefixMap = {
        idle:  'idle',
        left:  'left',
        down:  'down',
        up:    'up',
        right: 'right',
        cough: 'cough'
      };
      garPrefix = garPrefixMap[currentGarAnim] || garPrefixMap.idle;
    }


    const bfPrefixMap = {
      idle:      'idle ',
      left:      'joint pose left ',
      down:      'joint pose down ',
      up:        'joint pose up ',
      right:     'joint pose right ',
      leftmiss:  'joint miss left ',
      downmiss:  'joint miss down ',
      upmiss:    'joint miss up ',
      rightmiss: 'joint miss right '
    };
    const isBfIdle = now > bfAnimUntil;
    const bfPrefix = isBfIdle ? 'idle ' : (bfPrefixMap[bfAnim] || 'idle ');

        // Fading: begin fade immediately after Garcello's last note, 600 ms to 0
    let garAlpha = 1;
    if (song === 'fading') {
      if (ended) {
        garAlpha = 0;
      } else if (lastGarNote > 0 && t >= lastGarNote) {
        if (fadingStartedAt === null) fadingStartedAt = now;
        garAlpha = Math.max(0, 1 - (now - fadingStartedAt) / FADE_DUR_MS);
      }
    }

    const garX = W * 0.21, bfX = W * 0.82;
    const baseY = H * 0.62;

    const garFps = isTightBars ? 15 : (song === 'nerves' ? NERVES_ANIM_FPS : 24);
    drawCharacter(gar, garPrefix, garX, baseY, H * 0.68, garAlpha, activeGarStart, isGarIdle, t, garFps);
    drawCharacter(charAtlases.bf, bfPrefix, bfX, baseY + H * 0.055, H * 0.34, 1, bfAnimStart, isBfIdle);

    // Sync Garcello icon opacity with character on Fading
    const iconGar = $('iconGar');
    if (iconGar) {
      iconGar.style.opacity = (song === 'fading') ? String(garAlpha) : '1';
    }
  }


  document.querySelectorAll('.song').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.song').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      song = b.dataset.s;
    };
  });
  
$('play').onclick = start;
  $('res').onclick = resume;
  $('rst').onclick = () => { stop(); start(); };
  $('men').onclick = menu;
  $('again').onclick = () => { stop(); start(); };
  $('back').onclick = menu;

  function resize() {
    const vw = innerWidth || document.documentElement.clientWidth || 320;
    const vh = innerHeight || document.documentElement.clientHeight || 480;
    // Cap internal resolution for lag reduction on weak / small screens
    const sw = Math.max(1, Math.floor(vw * resScale));
    const sh = Math.max(1, Math.floor(vh * resScale));
    if (canvas.width !== sw || canvas.height !== sh) {
      canvas.width = sw;
      canvas.height = sh;
    }
    canvas.style.width = vw + 'px';
    canvas.style.height = vh + 'px';
    // Precompute lane layout in canvas pixel space
    layout.W = sw;
    layout.H = sh;
    layout.lane = Math.min(112 * resScale, sw * 0.19, sh * 0.19);
    layout.playerStart = (sw - layout.lane * 4) / 2;
    layout.recY = sh * 0.80;
    // Note approach time is independent of H (see scroll calculation in loop)
    // Slightly sharper on low-res internal buffer
    ctx.imageSmoothingEnabled = resScale >= 1;
  }
  let resizeTimer = null;
  addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 80);
  });
  resize();

        addEventListener('keydown', e => {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (state === 'playing') pause();
      else if (state === 'paused') resume();
      return;
    }
    if (e.code === 'Enter' && state === 'menu') {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      start();
      return;
    }
    const d = KEY[e.code];
    if (d === undefined || held.has(e.code)) return;
    held.add(e.code);
    if (state === 'playing') hit(d);
  });
  addEventListener('keyup', e => {
    held.delete(e.code);
    const d = KEY[e.code];
    if (d !== undefined && bfHoldNote && bfHoldNote.d === d && !botplayMode) {
      bfHoldNote = null;
      bfAnimUntil = 0;
    }
  });


  // Touch: multi-finger, larger hit zones (full bottom area), works on iPhone 5+
  const touchLane = Object.create(null); // touchId -> lane

  function clientToLane(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const w = rect.width || 1;
    const h = rect.height || 1;
    // Accept taps in lower 55% of screen for easier mobile play
    if (y < h * 0.42) return -1;
    const laneW = Math.min(w * 0.24, h * 0.22, 120);
    const left = (w - laneW * 4) / 2;
    // Expand hit box slightly beyond visual lanes
    const pad = laneW * 0.08;
    if (x < left - pad || x >= left + laneW * 4 + pad) return -1;
    return Math.max(0, Math.min(3, Math.floor((x - left) / laneW)));
  }

  function onTouchStart(e) {
    if (e.cancelable) e.preventDefault();
    // Unlock audio on first gesture (iOS)
    if (audioCtx && audioCtx.state === 'suspended') {
      try { audioCtx.resume(); } catch (err) {}
    }
    if (state === 'menu') return;
    if (state !== 'playing') return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const tch = e.changedTouches[i];
      const d = clientToLane(tch.clientX, tch.clientY);
      if (d < 0) continue;
      touchLane[tch.identifier] = d;
      held.add('touch' + d);
      hit(d);
    }
  }
  function onTouchEnd(e) {
    if (e.cancelable) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const tch = e.changedTouches[i];
      const d = touchLane[tch.identifier];
      if (d === undefined) continue;
      delete touchLane[tch.identifier];
      // Only release held if no other finger still on same lane
      let still = false;
      for (const k in touchLane) { if (touchLane[k] === d) { still = true; break; } }
      if (!still) {
        held.delete('touch' + d);
        if (bfHoldNote && bfHoldNote.d === d && !botplayMode) {
          bfHoldNote = null;
          bfAnimUntil = 0;
        }
      }
    }
  }
  canvas.addEventListener('touchstart', onTouchStart, false);
  canvas.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, false);
  canvas.addEventListener('touchend', onTouchEnd, false);
  canvas.addEventListener('touchcancel', onTouchEnd, false);

  function isNightmare() { return false; }
  function isExpert() { return true; }
  function chartKey() {
    // Always Expert charts
    return song + '-expert';
  }
  function songFolder() {
    // Expert audio paths: assets/songs/<song>-expert/
    return song + '-expert';
  }

  // Load embedded audio JS (audio-headache.js etc.) on demand
  const _audioScriptLoaded = {};
  function loadAudioScript(songName) {
    const short = (songName || '').replace(/-expert$/, '');
    if (_audioScriptLoaded[short]) return Promise.resolve();
    const src = 'audio-' + short + '.js';
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.onload = function () {
        _audioScriptLoaded[short] = true;
        resolve();
      };
      s.onerror = function () {
        reject(new Error('Không tải được ' + src));
      };
      document.head.appendChild(s);
    });
  }



  // iconGrid.png = 1500×900 (10 cột × 6 hàng, mỗi ô 150×150)
  // Tọa độ (col, row) 0-based:
  // BF normal/lose:        (0,0) / (1,0)
  // Garcello Headache:     (4,2) / (5,2)
  // Garcello Nerves:       (6,2) / (7,2)
  // Garcello Ghost:        (8,2) / (9,2)
  const ICON_CELL = 150;
  const ICON_DISPLAY = 90; // khớp CSS .hp-icon
  const ICON_SCALE = ICON_DISPLAY / ICON_CELL;
  const ICON_GRID_W = Math.round(1500 * ICON_SCALE);
  const ICON_GRID_H = Math.round(900 * ICON_SCALE);

  function iconPos(col, row) {
    // Dùng số nguyên px — tránh subpixel làm vỡ sprite trên iOS
    var x = -Math.round(col * ICON_DISPLAY);
    var y = -Math.round(row * ICON_DISPLAY);
    return x + 'px ' + y + 'px';
  }

  function getGarIconCell(losing) {
    if (song === 'headache') return losing ? [5, 2] : [4, 2];
    if (song === 'nerves') return losing ? [7, 2] : [6, 2];
    // release / fading = ghost
    return losing ? [9, 2] : [8, 2];
  }

  function updateHpIcons(forceReset) {
    var iconGar = $('iconGar');
    var iconBf = $('iconBf');
    var hpEl = $('hp');
    var fillEl = $('hpfill');
    if (!iconGar || !iconBf || !hpEl || !fillEl) return;

    var gridUrl = getAssetUrl('assets/icons/iconGrid.png');
    if (forceReset || currentGarIconSrc !== gridUrl) {
      currentGarIconSrc = gridUrl;
      iconGar.style.backgroundImage = 'url(\'' + gridUrl + '\')';
      iconBf.style.backgroundImage = 'url(\'' + gridUrl + '\')';
      iconGar.style.backgroundSize = ICON_GRID_W + 'px ' + ICON_GRID_H + 'px';
      iconBf.style.backgroundSize = ICON_GRID_W + 'px ' + ICON_GRID_H + 'px';
      iconGar.style.backgroundRepeat = 'no-repeat';
      iconBf.style.backgroundRepeat = 'no-repeat';
      // iOS đôi khi cần set lại width/height inline
      iconGar.style.width = ICON_DISPLAY + 'px';
      iconGar.style.height = ICON_DISPLAY + 'px';
      iconBf.style.width = ICON_DISPLAY + 'px';
      iconBf.style.height = ICON_DISPLAY + 'px';
    }

    var bfPercent = Math.max(0, Math.min(100, (hp / 2) * 100));
    fillEl.style.width = bfPercent + '%';

    var barW = hpEl.offsetWidth || window._barW || 400;
    if (hpEl.offsetWidth) window._barW = hpEl.offsetWidth;

    // Vạch chia HP (mép trái phần xanh dương = phía BF)
    var dividerX = barW * (1 - bfPercent / 100);

    // FNF gốc: 2 icon CÙNG HÀNG, chồng lên nhau quanh vạch chia
    // iconOffset ~ 26 trên icon 150px → scale theo ICON_DISPLAY
    var iconHalf = ICON_DISPLAY / 2;
    var iconOffset = Math.round(ICON_DISPLAY * (26 / 150)); // ~16 với icon 90
    // Garcello (opponent) bên trái, BF (player, flip) bên phải — overlap mạnh
    var garLeft = Math.round(dividerX - (ICON_DISPLAY - iconOffset));
    var bfLeft  = Math.round(dividerX - iconOffset);

    var minL = Math.round(-iconHalf);
    var maxL = Math.round(barW - iconHalf);
    if (garLeft < minL) garLeft = minL;
    if (bfLeft  > maxL) bfLeft  = maxL;

    iconGar.style.left = garLeft + 'px';
    iconBf.style.left  = bfLeft  + 'px';
    iconGar.style.top = '50%';
    iconBf.style.top  = '50%';
    iconGar.style.marginTop = (-iconHalf) + 'px';
    iconBf.style.marginTop  = (-iconHalf) + 'px';

    var bfLosing = bfPercent < 20;
    var garLosing = bfPercent > 80;

    // Cắt đúng ô từ iconGrid
    var garCell = getGarIconCell(garLosing);
    var bfCell = bfLosing ? [1, 0] : [0, 0];
    iconGar.style.backgroundPosition = iconPos(garCell[0], garCell[1]);
    iconBf.style.backgroundPosition = iconPos(bfCell[0], bfCell[1]);

    // Nảy nhẹ theo beat — BF lật ngang nhìn về Garcello
    var iconScale = 0.95 + (camZoom - 1) * 2.5;
    if (iconScale < 0.9) iconScale = 0.9;
    if (iconScale > 1.15) iconScale = 1.15;
    var garTx = 'scale(' + iconScale + ')';
    var bfTx = 'scaleX(-1) scale(' + iconScale + ')';
    iconGar.style.webkitTransform = garTx;
    iconGar.style.transform = garTx;
    iconBf.style.webkitTransform = bfTx;
    iconBf.style.transform = bfTx;
  }


  function start() {
    botplayMode = $('botplay') ? $('botplay').checked : false;
    practiceMode = $('practice') ? $('practice').checked : false;
    // Giữ nền + nốt; TẮT sprite nhân vật (theo yêu cầu — nhẹ máy / iOS 10)
    optNoBg = false;
    optNoOpp = false;
    optNoSprites = true;
    optNoHp = false;
    voicesEnabled = true;
    perfMode = true; // không vẽ character atlas
    const hpEl = $('hp');
    if (hpEl) hpEl.style.display = '';
    const k = chartKey();
    chart = window.CHARTS[k];
    if (!chart) {
      alert('Không tìm thấy chart: ' + k + '\nHãy chọn độ khó khác hoặc thêm chart vào chart-data.js.');
      return;
    }
    const s = chart.song;
    speed = s.speed || 1.4;
    notes = [];
    total = 0;
    lastSongNote = 0;
    lastGarNote = 0;
    songDurationMs = 0;
    fadingStartedAt = null;
    useDead = false;
    tightBarsFrom = -1;
    tightBarsTo = -1;
    tightBarsStartedAt = null;
    tightBarsDone = false;
    currentGarIconSrc = '';

    // State mapping
    if (song === 'headache') charState = 'normal';
    else if (song === 'nerves') charState = 'weak';
    else charState = 'ghost'; // release + fading

    garAnim = bfAnim = 'idle';
    garAnimQueue = [];
    garAnimStart = bfAnimStart = performance.now();
    garAnimUntil = bfAnimUntil = 0;
    bfHoldNote = null;

        for (const sec of s.notes) {
      const must = !!sec.mustHitSection;
      const rawList = sec.sectionNotes || [];
      
      const byTime = new Map();
      for (const n of rawList) {
        const t = Math.round(n[0]);
        if (!byTime.has(t)) byTime.set(t, new Set());
        byTime.get(t).add((n[1] | 0) % 4);
      }

      for (const n of rawList) {
        const raw = n[1] | 0;
        const d = raw % 4;
        const sus = n[2] || 0;
        const isP = isExpert() ? (must ? (raw >= 4) : (raw < 4)) : (must ? (raw < 4) : (raw >= 4));
        
        notes.push({ t: n[0], d, sus, hit: false, miss: false, isP });
        if (n[0] > lastSongNote) lastSongNote = n[0];
        if (!isP && n[0] > lastGarNote) lastGarNote = n[0];
        if (isP) total++;

        // Chế độ NIGHTMARE: Biến nốt đơn thành đôi, nốt giữ dài thành giữ đôi
        if (isNightmare() && isP) {
          const usedDirs = byTime.get(Math.round(n[0]));
          if (usedDirs && usedDirs.size === 1) {
            const pairMap = { 0: 3, 1: 2, 2: 1, 3: 0 };
            const d2 = pairMap[d];
            usedDirs.add(d2);
            notes.push({ t: n[0], d: d2, sus: sus, hit: false, miss: false, isP: true });
            total++;
          }
        }
      }
    }

    notes.sort((a, b) => a.t - b.t);
    // Only the charted DOWN notes at the three intended Nerves cues become coughs:
    // first opponent DOWN, the isolated run of five DOWN notes near 0:35,
    // and the later isolated DOWN near 1:05. Other DOWN notes remain normal.
    nervesCoughNoteIds = new Set();
    if (song === 'nerves') {
      const opp = notes.filter(n => !n.isP).sort((a, b) => a.t - b.t);
      const downs = opp.filter(n => n.d === 1);
      if (downs.length) nervesCoughNoteIds.add(downs[0]);
      // Find the five-note DOWN-only run closest to 35 seconds.
      let bestRun = null, bestDist = Infinity;
      for (let i = 0; i <= opp.length - 5; i++) {
        const run = opp.slice(i, i + 5);
        if (!run.every(n => n.d === 1)) continue;
        const span = run[4].t - run[0].t;
        if (span < 2500 || span > 6500) continue;
        const dist = Math.abs(run[0].t - 35000);
        if (dist < bestDist) { bestDist = dist; bestRun = run; }
      }
      if (bestRun) bestRun.forEach(n => nervesCoughNoteIds.add(n));
      // Last isolated DOWN cue nearest 65 seconds, excluding the five-note run.
      const later = downs.filter(n => n.t >= 55000 && n.t <= 75000 && !nervesCoughNoteIds.has(n));
      if (later.length) {
        later.sort((a, b) => Math.abs(a.t - 65000) - Math.abs(b.t - 65000));
        nervesCoughNoteIds.add(later[0]);
      }
    }
    songDurationMs = lastSongNote + 3000;

    // "Tight bars, little man!" — fully auto from chart (all difficulties)
    // Scan opponent notes, pick the longest quiet gap after 40s, place coolguy pose
    // in the later part of that gap. Works for Easy/Normal/Hard/Expert without hardcoding.
    tightBarsFrom = -1;
    tightBarsTo = -1;
    tightBarsStartedAt = null;
    tightBarsDone = false;
    if (song === 'release') {
      const oppNotes = notes.filter(n => !n.isP).sort((a, b) => a.t - b.t);
      let bestGap = 0, bestFrom = -1, bestTo = -1;
      for (let i = 0; i < oppNotes.length - 1; i++) {
        const gapStart = oppNotes[i].t + (oppNotes[i].sus || 0);
        const gapEnd = oppNotes[i + 1].t;
        const gap = gapEnd - gapStart;
        if (gapStart < 40000 || gap < 2500) continue;
        if (lastSongNote > 0 && gapStart > lastSongNote * 0.92) continue;
        if (gap > bestGap) {
          bestGap = gap;
          bestFrom = gapStart;
          bestTo = gapEnd;
        }
      }
      if (bestFrom > 0) {
        const poseLen = 1800;
        if (isExpert()) {
          tightBarsFrom = Math.max(0, bestFrom + 500);
          tightBarsTo = Math.min(bestTo - 50, tightBarsFrom + poseLen);
        } else {
          tightBarsTo = bestTo - 50;
          tightBarsFrom = Math.max(bestFrom + 200, tightBarsTo - poseLen);
        }
        console.log('[Tight bars] auto:', (tightBarsFrom/1000).toFixed(2) + 's –', (tightBarsTo/1000).toFixed(2) + 's',
          '| quiet gap', Math.round(bestGap) + 'ms @', (bestFrom/1000).toFixed(1) + 's');
      }
    }

    combo = maxC = hits = misses = 0;
    score = 0;
    hp = 1;
    ended = false;
    pressAnim = [0,0,0,0];
    judgment = ''; judgmentTimer = 0; judgmentColor = '#fff'; judgmentMs = 0;
    opponentFlash = [0,0,0,0];
        camZoom = 1;
    lastBeat = -1;
    shakeMag = 0;

    // Immediate health-bar + icon reset to center
    hud();
    updateHpIcons(true);

    stop();
    const base = 'assets/songs/' + songFolder() + '/';
    const hint = $('loadHint');
    if (hint) hint.textContent = 'Đang tải nhạc…';
    const playBtn = $('play');
    if (playBtn) playBtn.disabled = true;

    function goPlay(flagExtra) {
      if (playBtn) playBtn.disabled = false;
      if (hint) hint.textContent = 'Sẵn sàng · chọn bài rồi bấm PLAY';
      $('menu').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('resu').classList.add('hidden');
      $('pause').classList.add('hidden');
      let flag = (botplayMode ? 'BOTPLAY' : '') + (botplayMode && practiceMode ? ' · ' : '') + (practiceMode ? 'PRACTICE' : '');
      if (flagExtra) flag = (flag ? flag + ' · ' : '') + flagExtra;
      $('modeflag').textContent = flag;
      begin(0);
    }

    function tryHtmlAudio() {
      useHtmlAudio = true;
      bufI = null; bufV = null;
      return loadHtmlAudio(base + 'Inst.mp3').then(function (a) {
        htmlAudioI = a;
        if (a.duration && isFinite(a.duration)) songDurationMs = a.duration * 1000;
        if (!voicesEnabled) return null;
        return loadHtmlAudio(base + 'Voices.mp3').catch(function () { return null; });
      }).then(function (v) {
        htmlAudioV = v;
        goPlay(v ? '' : 'NO VOICES');
      });
    }

    function tryWebAudio() {
      useHtmlAudio = false;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        try { audioCtx.resume(); } catch (e) {}
      }
      return loadAudio(base + 'Inst.mp3').then(function (decodedI) {
        bufI = decodedI;
        if (bufI && bufI.duration) songDurationMs = bufI.duration * 1000;
        const loadV = voicesEnabled
          ? loadAudio(base + 'Voices.mp3').catch(function () { return null; })
          : Promise.resolve(null);
        return loadV;
      }).then(function (decodedV) {
        bufV = decodedV;
        goPlay(decodedV ? '' : 'NO VOICES');
      });
    }

    // Load audio-*.js first (embedded base64), then decode
    loadAudioScript(songFolder()).then(function () {
      const chain = (location.protocol === 'file:')
        ? tryHtmlAudio()
        : tryWebAudio().catch(function (err) {
            console.warn('WebAudio fail, try HTMLAudio', err);
            return tryHtmlAudio();
          });
      return chain;
    }).catch(function (err) {
      console.error(err);
      if (playBtn) playBtn.disabled = false;
      if (hint) hint.textContent = 'Lỗi tải nhạc — thử lại';
      alert('Lỗi tải nhạc: ' + (err && err.message ? err.message : err) + '\nPath: ' + base + 'Inst.mp3\n\nNếu mở file local: giữ nguyên folder assets cạnh index.html.\nGitHub Pages: mở URL https://... không mở file từ Downloads.');
    });
  }

  function begin(offsetSec = 0) {
    state = 'playing';
    lastFrameTs = 0;
    if (srcI) { try { srcI.stop(); } catch (e) {} srcI = null; }
    if (srcV) { try { srcV.stop(); } catch (e) {} srcV = null; }

    if (useHtmlAudio && htmlAudioI) {
      try {
        htmlAudioI.pause();
        htmlAudioI.currentTime = offsetSec || 0;
        if (htmlAudioV) {
          htmlAudioV.pause();
          htmlAudioV.currentTime = offsetSec || 0;
        }
        const p = htmlAudioI.play();
        if (p && p.catch) p.catch(function () {});
        if (htmlAudioV) {
          const p2 = htmlAudioV.play();
          if (p2 && p2.catch) p2.catch(function () {});
        }
        htmlAudioI.onended = function () { if (state === 'playing' && !ended) end(true); };
      } catch (e) { console.error(e); }
      anim = requestAnimationFrame(loop);
      return;
    }

    srcI = audioCtx.createBufferSource();
    srcI.buffer = bufI;
    srcI.connect(audioCtx.destination);
    srcI.onended = () => { if (state === 'playing' && !ended) end(true); };

    if (bufV && voicesEnabled) {
      srcV = audioCtx.createBufferSource();
      srcV.buffer = bufV;
      srcV.connect(audioCtx.destination);
    }

    audioStartTime = audioCtx.currentTime - offsetSec + 0.05;
    srcI.start(audioStartTime, offsetSec);
    if (srcV) srcV.start(audioStartTime, offsetSec);
    anim = requestAnimationFrame(loop);
  }

  function time() {
    if (state === 'paused') return audioPausedAt * 1000;
    if (useHtmlAudio && htmlAudioI) {
      return (htmlAudioI.currentTime || 0) * 1000;
    }
    if (audioCtx && bufI) return (audioCtx.currentTime - audioStartTime) * 1000;
    return performance.now() - startT;
  }

  function syncVoices() {}


  function hit(d) {
    const t = time();
    const win = 160;
    let best = null, bd = 999;
    for (const n of notes) {
      if (!n.isP || n.hit || n.miss) continue;
      if (n.d !== d) continue;
      const df = Math.abs(n.t - t);
      if (df < win && df < bd) { best = n; bd = df; }
    }
    pressAnim[d] = 10;
    if (best) {
      best.hit = true;
      setBfAnim(['left','down','up','right'][d], false, best);
      hits++; combo++;
      if (combo > maxC) maxC = combo;
      judgmentMs = Math.round(bd);
      if (bd <= 45) { judgment = 'SICK!'; judgmentColor = '#72f7ff'; score += 350; }
      else if (bd <= 90) { judgment = 'GOOD'; judgmentColor = '#8dff75'; score += 200; }
      else { judgment = 'BAD'; judgmentColor = '#ffb45e'; score += 100; }
      judgmentTimer = 48;
      hp = Math.min(2, hp + (judgment === 'BAD' ? 0.01 : 0.035));
      hud();
    }
  }

  function checkMissAndAuto(t) {
    for (const n of notes) {
      if (n.hit || n.miss) continue;
      if (!n.isP && t >= n.t - 25) {
        n.hit = true;
        n.oppTriggered = true;
        if (!optNoOpp) {
          const garDirection = (song === 'nerves' && nervesCoughNoteIds.has(n))
            ? 'cough' : ['left','down','up','right'][n.d];
          setGarAnim(garDirection, n.sus || 0, t);
          opponentFlash[n.d] = Math.max(opponentFlash[n.d], 135);
        }
        continue;
      }
      if (n.isP && botplayMode && t >= n.t) {
        n.hit = true;
        setBfAnim(['left','down','up','right'][n.d], false, n);
        hits++; combo++;
        if (combo > maxC) maxC = combo;
        judgment = 'SICK!'; judgmentColor = '#72f7ff'; judgmentMs = 0; judgmentTimer = 48;
        score += 350;
        hp = Math.min(2, hp + 0.035);
        hud();
        continue;
      }
      if (n.isP && t > n.t + 160) {
        n.miss = true;
        setBfAnim(['left','down','up','right'][n.d], true);
        misses++;
        combo = 0;
        judgment = 'MISS'; judgmentColor = '#ff5364'; judgmentMs = 0; judgmentTimer = 48;
        hp = Math.max(0, hp - 0.12);
        hud();
        if (hp <= 0 && !practiceMode) end(false);
      }
    }
  }

  function ensureHudStats() {
    var el = $('hudStats');
    if (el) return el;
    var game = $('game');
    if (!game) return null;
    el = document.createElement('div');
    el.id = 'hudStats';
    el.className = 'hud-stats';
    el.textContent = 'Score: 0 | Misses: 0 | Health: 50';
    game.appendChild(el);
    return el;
  }

  function hud() {
    updateHpIcons(false);
    var el = ensureHudStats();
    if (!el) return;
    var healthPct = Math.round(Math.max(0, Math.min(100, (hp / 2) * 100)));
    el.textContent = 'Score: ' + score + ' | Misses: ' + misses + ' | Health: ' + healthPct;
    el.style.display = 'block';
  }


  // Simple arrow when NOTE_assets fails to load (no local server / file://)
  function drawFallbackArrow(x, y, size, dir, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    const rot = [Math.PI, Math.PI / 2, -Math.PI / 2, 0][dir];
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    const s = size;
    ctx.beginPath();
    ctx.moveTo(s * 0.55, 0);
    ctx.lineTo(-s * 0.15, -s * 0.45);
    ctx.lineTo(-s * 0.15, -s * 0.18);
    ctx.lineTo(-s * 0.55, -s * 0.18);
    ctx.lineTo(-s * 0.55, s * 0.18);
    ctx.lineTo(-s * 0.15, s * 0.18);
    ctx.lineTo(-s * 0.15, s * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawSprite(img, fr, cx, cy, size, alpha) {
    if (!img || !fr || alpha <= 0) return;
    if (alpha < 1) ctx.globalAlpha = alpha;
    const scale = size / Math.max(fr.fw || fr.w, fr.fh || fr.h);
    const dw = fr.w * scale;
    const dh = fr.h * scale;
    ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h,
      cx - dw * 0.5 - (fr.fx || 0) * scale,
      cy - dh * 0.5 - (fr.fy || 0) * scale,
      dw, dh);
    if (alpha < 1) ctx.globalAlpha = 1;
  }

  function loop() {
    if (state !== 'playing') return;

    // Cap to ~30 FPS on ultraLow / lowEnd — halves GPU work on iPhone 5 class
    const nowTs = performance.now();
    if (lowEnd) {
      const minDt = ultraLow ? 33 : 22; // ~30fps / ~45fps
      if (lastFrameTs && nowTs - lastFrameTs < minDt) {
        anim = requestAnimationFrame(loop);
        return;
      }
      lastFrameTs = nowTs;
    }

    const t = time();
    // Rare drift check only (seeking too often makes vocals stutter)
    if (!ultraLow && (iconTick & 127) === 0) syncVoices(false);
    checkMissAndAuto(t);

    for (let i = 0; i < 4; i++) {
      if (pressAnim[i] > 0) pressAnim[i]--;
      if (opponentFlash[i] > 0) opponentFlash[i] = Math.max(0, opponentFlash[i] - (lowEnd ? 28 : 17));
      if (i === 0 && judgmentTimer > 0) judgmentTimer--;
    }

    // Luôn cập nhật icon HP (kể cả perfMode) — đây là thứ thay sprite khi tắt nhân vật
    iconTick++;
    if (!optNoHp && (!lowEnd || (iconTick % 3) === 0)) updateHpIcons(false);

    const W = layout.W || canvas.width, H = layout.H || canvas.height;

    // Camera zoom + RUNG màn hình theo bass (mỗi 4 beat)
    const bpm = (chart && chart.song && chart.song.bpm) ? chart.song.bpm : APPROX_BPM;
    const beatMs = 60000 / bpm;
    const curBeat = Math.floor(t / beatMs);
    if (curBeat > lastBeat) {
      lastBeat = curBeat;
      if (curBeat % 4 === 0) {
        camZoom += 0.03; // Zoom nhẹ hơn
        shakeMag = 3.5;  // Rung nhẹ hơn (trước là 7)
      }
    }
    camZoom += (1 - camZoom) * 0.14;

    let sx = 0, sy = 0;
    if (shakeMag > 0.15) {
      sx = (Math.random() - 0.5) * 2 * shakeMag;
      sy = (Math.random() - 0.5) * 2 * shakeMag;
      shakeMag *= 0.75; // Giảm nhanh hơn
    } else {
      shakeMag = 0;
    }

    // HUD (#hp) giữ nguyên — không rung, tránh mất translateX(-50%) và lệch vị trí
    // (chỉ canvas: nền, nhân vật, nốt, mũi tên mới chịu shake + zoom)

    // Clear nền
    ctx.fillStyle = song === 'fading' ? '#0a0812' : '#12101a';
    ctx.fillRect(0, 0, W, H);

    // Áp dụng rung + zoom cho TOÀN BỘ canvas (nền, nhân vật, nốt nhạc, mũi tên)
    ctx.save();
    ctx.translate(W / 2 + sx, H / 2 + sy);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-W / 2, -H / 2);

    // Hiện Background kể cả trên iPhone (chỉ tắt khi tích Bỏ BG)
    if (!optNoBg) {
      if (song === 'fading' && fadingBg && fadingBg.complete && fadingBg.naturalWidth) {
        const scale = Math.max(W / fadingBg.width, H / fadingBg.height);
        const bw = fadingBg.width * scale, bh = fadingBg.height * scale;
        ctx.drawImage(fadingBg, (W - bw)/2, (H - bh)/2, bw, bh);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(0, 0, W, H);
      } else if (bg && bg.complete && bg.naturalWidth) {
        const scale = Math.max(W / bg.width, H / bg.height);
        const bw = bg.width * scale, bh = bg.height * scale;
        ctx.drawImage(bg, (W - bw)/2, (H - bh)/2, bw, bh);
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.fillRect(0, 0, W, H);
      }
    }

    // Characters — vẽ mọi frame (không bỏ cách frame trên iOS)
    if (!optNoSprites && !perfMode) {
      drawCharacters(W, H, t);
    }

    const lane = layout.lane || Math.min(112, W * 0.19, H * 0.19);
    const playerStart = layout.playerStart != null ? layout.playerStart : (W - lane * 4) / 2;
    const recY = layout.recY || H * 0.80;
    // Time-based scroll: approach time (ms from top of screen → receptor) is constant
    // regardless of canvas height / window size. Notes appear with the same lead time
    // on small screens so reaction window stays fair (no longer “faster” when window shrinks).
    // Reference ~950 ms at speed 1.0 (matches original feel on ~720–800 px tall screens).
    const approachMs = 950 / Math.max(0.5, speed);
    const scroll = recY / approachMs;

    // Opponent mini receptors (top-left) — hidden when optNoOpp
    if (!optNoOpp) {
      const mini = Math.min(31, W * 0.045);
      for (let i = 0; i < 4; i++) {
        const ox = 24 + i * (mini + 5) + mini/2;
        const oy = 34;
        const pressed = opponentFlash[i] > 0;
        const fr = pressed
          ? (noteAtlas[CONFIRM_NAMES[i] + '0000'] || noteAtlas[ARROW_NAMES[i] + '0000'])
          : noteAtlas[ARROW_NAMES[i] + '0000'];
        if (fr && noteImg) {
          if (pressed) {
            if (shadowsOn) { ctx.save(); ctx.shadowColor = COL[i]; ctx.shadowBlur = 12; }
            drawSprite(noteImg, fr, ox, oy, mini * 1.12, 1);
            if (shadowsOn) ctx.restore();
          } else {
            drawSprite(noteImg, fr, ox, oy, mini, 0.55);
          }
        }
      }
    }

    // Player receptors
    for (let i = 0; i < 4; i++) {
      const x = playerStart + i * lane + lane / 2;
      let pressed = pressAnim[i] > 0 || held.has('touch' + i);
      if (!pressed) {
        for (const c of held) {
          if (KEY[c] === i) { pressed = true; break; }
        }
      }

      const arrFr = noteAtlas[ARROW_NAMES[i] + '0000'];
      if (arrFr && noteImg) {
        drawSprite(noteImg, arrFr, x, recY, lane * 0.94, pressed ? 0.28 : 0.88);
      } else {
        drawFallbackArrow(x, recY, lane * 0.4, i, pressed ? COL[i] : '#555', pressed ? 1 : 0.7);
      }
      if (pressed) {
        const ci = Math.min(3, Math.floor((10 - pressAnim[i]) / 2.5));
        const conf = noteAtlas[CONFIRM_NAMES[i] + String(ci).padStart(4,'0')] ||
                     noteAtlas[CONFIRM_NAMES[i] + '0000'];
        if (conf && noteImg) drawSprite(noteImg, conf, x, recY, lane * 1.08, 1);
        else drawFallbackArrow(x, recY, lane * 0.48, i, COL[i], 1);
      } else if (arrFr && noteImg) {
        const colFr = noteAtlas[NOTE_NAMES[i] + '0000'];
        if (colFr) drawSprite(noteImg, colFr, x, recY, lane * 0.78, 0.35);
      }
    }

    // Judgment text
    if (judgmentTimer > 0 && judgment) {
      ctx.save();
      // Giữa màn hình — dễ nhìn
      const jx = W * 0.5;
      const jy = H * 0.38;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = Math.min(1, judgmentTimer / 14);
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 10;
      ctx.font = lowEnd ? 'bold 30px sans-serif' : 'bold 44px system-ui, sans-serif';
      ctx.fillStyle = judgmentColor;
      ctx.fillText(judgment, jx, jy);
      if (judgment !== 'MISS') {
        ctx.font = lowEnd ? 'bold 18px sans-serif' : 'bold 24px system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.globalAlpha = Math.min(0.95, judgmentTimer / 14);
        ctx.fillText((judgmentMs > 0 ? judgmentMs : 0) + ' ms', jx, jy + (lowEnd ? 26 : 34));
      }
      ctx.restore();
    }

    // Notes — only draw player (BF) notes on the main receptors.
    // Opponent (Garcello) notes are handled exclusively via the mini receptors + flash.
    // Tight culling + early continue to reduce lag when many notes are off-screen.
    const yMin = -80;
    const yMax = H + 100;
    for (const n of notes) {
      if (!n.isP || n.miss) continue;
      // Skip notes that are still far in the future (not yet near the top of the screen)
      const timeToHit = n.t - t;
      if (timeToHit > approachMs + 200) break;
      // Skip notes already way past the receptor
      if (timeToHit < -400 && !n.sus) continue;

      const y = recY - timeToHit * scroll;
      const x = playerStart + n.d * lane + lane / 2;
      const colFr = noteAtlas[NOTE_NAMES[n.d] + '0000'];

      if (n.sus > 0) {
        const endY = recY - (n.t + n.sus - t) * scroll;
        // Only stroke if any part of the sustain is visible
        if (y >= yMin || endY <= yMax) {
          ctx.save();
          ctx.strokeStyle = COL[n.d];
          ctx.lineWidth = lane * 0.24;
          ctx.lineCap = 'round';
          if (shadowsOn) { ctx.shadowColor = COL[n.d]; ctx.shadowBlur = 6; }
          ctx.globalAlpha = n.hit ? 0.78 : 0.72;
          if (n.hit) {
            if (endY < recY) {
              ctx.beginPath();
              ctx.moveTo(x, recY);
              ctx.lineTo(x, Math.max(endY, -30));
              ctx.stroke();
            }
          } else {
            ctx.beginPath();
            ctx.moveTo(x, Math.min(y, recY));
            ctx.lineTo(x, Math.max(endY, -30));
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      if (!n.hit && y >= yMin && y <= yMax) {
        if (colFr && noteImg) {
          drawSprite(noteImg, colFr, x, y, lane * 0.78, 1);
        } else {
          // Fallback when atlas/png missing (file:// without server)
          drawFallbackArrow(x, y, lane * 0.42, n.d, COL[n.d], 1);
        }
      }
    }

    ctx.restore();

    if ((notes.length && t > notes[notes.length - 1].t + 3000) || (bufI && t >= songDurationMs)) {
      if (!ended) end(true);
    }
    anim = requestAnimationFrame(loop);
  }

  function end(ok) {
    ended = true;
    state = 'res';
    cancelAnimationFrame(anim);
    stop();
    // Force Garcello icon fully transparent on Fading clear
    const iconGar = $('iconGar');
    if (iconGar && song === 'fading') iconGar.style.opacity = '0';
    $('resu').classList.remove('hidden');
    $('rtitle').textContent = ok && hp > 0 ? 'SONG CLEAR!' : 'GAME OVER';
    var acc = total > 0 ? Math.round((hits / total) * 1000) / 10 : 0;
    if ($('rscore')) $('rscore').textContent = 'Score: ' + score + '  |  Misses: ' + misses;
    if ($('racc')) $('racc').textContent = practiceMode ? 'PRACTICE MODE' : ('Accuracy: ' + acc + '%  ·  Max Combo: ' + maxC);
    var hs = $('hudStats');
    if (hs) hs.style.display = 'none';
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    if (useHtmlAudio && htmlAudioI) {
      audioPausedAt = Math.max(0, htmlAudioI.currentTime || 0);
    } else if (audioCtx) {
      audioPausedAt = Math.max(0, audioCtx.currentTime - audioStartTime);
    } else {
      audioPausedAt = 0;
    }
    stop();
    cancelAnimationFrame(anim);
    $('pause').classList.remove('hidden');
  }

  function resume() {
    if (state !== 'paused') return;
    $('pause').classList.add('hidden');
    if (useHtmlAudio) {
      begin(audioPausedAt);
      return;
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    begin(audioPausedAt);
  }

  function stop() {
    if (htmlAudioI) { try { htmlAudioI.pause(); htmlAudioI.onended = null; } catch (e) {} }
    if (htmlAudioV) { try { htmlAudioV.pause(); } catch (e) {} }
    if (srcI) { try { srcI.stop(); srcI.disconnect(); } catch (e) {} srcI = null; }
    if (srcV) { try { srcV.stop(); srcV.disconnect(); } catch (e) {} srcV = null; }
  }

  function menu() {
    stop();
    cancelAnimationFrame(anim);
    state = 'menu';
    $('game').classList.add('hidden');
    $('menu').classList.remove('hidden');
    $('resu').classList.add('hidden');
    $('pause').classList.add('hidden');
    const hpEl = $('hp');
    if (hpEl) {
      hpEl.style.display = '';
      hpEl.style.transform = ''; // restore CSS translateX(-50%)
    }
    var hs = $('hudStats');
    if (hs) hs.style.display = 'none';
  }


  // Cho phép chạy ngầm và tự resume AudioContext khi quay lại tab
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state === 'playing') {
      if (audioCtx && audioCtx.state === 'suspended') {
        try { audioCtx.resume(); } catch (e) {}
      }
    }
  });

  // Chỉ chạy vòng lặp phụ trên PC khi chuyển tab để tiết kiệm pin và CPU cho iPhone
  if (!isIOS) {
    setInterval(function () {
      if (document.hidden && state === 'playing') {
        const t = time();
        checkMissAndAuto(t);
        if ((notes.length && t > notes[notes.length - 1].t + 3000) || (bufI && t >= songDurationMs)) {
          if (!ended) end(true);
        }
      }
    }, 100);
  }


  loadAssets().catch(console.error);
})();
