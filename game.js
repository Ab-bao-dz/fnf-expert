(() => {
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
  let startT = 0, combo = 0, maxC = 0, hits = 0, total = 0, misses = 0;
  let hp = 1, state = 'menu', anim = null, speed = 1.4, ended = false;
  const held = new Set();
  let pressAnim = [0, 0, 0, 0];
  let judgment = '', judgmentTimer = 0, judgmentColor = '#fff';
  let botplayMode = false, practiceMode = false, perfMode = false;

  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d', { alpha: false });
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
    return (window.ASSETS_DATA && window.ASSETS_DATA[path]) ? window.ASSETS_DATA[path] : path;
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error(src));
      im.src = getAssetUrl(src);
    });
  }

  // Nhạc embed hoàn toàn trong JS (audio-*.js) — không còn file MP3.
  // iOS 10 / iPhone 5: load từng bài khi chơi để tiết kiệm RAM.
  const audioScriptLoaded = {};
  function loadAudioScript(songName) {
    const short = (songName || '').replace(/-expert$/, '');
    if (audioScriptLoaded[short]) return Promise.resolve();
    const src = 'audio-' + short + '.js';
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = function () { audioScriptLoaded[short] = true; res(); };
      s.onerror = function () { rej(new Error('Không tải được ' + src)); };
      document.head.appendChild(s);
    });
  }

  function loadAudio(path) {
    // Ưu tiên ASSETS_DATA (base64 trong audio-*.js). Không còn file MP3.
    const url = getAssetUrl(path);
    if (url && url.indexOf('data:') === 0) {
      const b64 = url.split(',')[1];
      if (!b64) return Promise.reject(new Error('bad data url: ' + path));
      // atob + Uint8Array — tương thích iOS 10 Safari
      const bin = atob(b64);
      const len = bin.length;
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
      // Giải phóng chuỗi base64 sau khi decode để giảm áp lực RAM trên iPhone 5
      try {
        if (window.ASSETS_DATA && window.ASSETS_DATA[path]) {
          delete window.ASSETS_DATA[path];
        }
      } catch (e) {}
      return new Promise(function (res, rej) {
        try {
          audioCtx.decodeAudioData(buf.buffer, res, rej);
        } catch (err) {
          rej(err);
        }
      });
    }
    // Fallback (nếu còn file): XHR cho iOS 10
    return new Promise(function (res, rej) {
      const done = function (ab) {
        try {
          audioCtx.decodeAudioData(ab, res, rej);
        } catch (err) {
          rej(err);
        }
      };
      if (typeof fetch === 'function') {
        fetch(url).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + path);
          return r.arrayBuffer();
        }).then(done).catch(rej);
      } else {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) done(xhr.response);
          else rej(new Error('HTTP ' + xhr.status + ' ' + path));
        };
        xhr.onerror = function () { rej(new Error('network ' + path)); };
        xhr.send();
      }
    });
  }

  async function loadXml(path, embedded) {
    // Prefer real XML file on disk so atlas matches the PNG we ship.
    try {
      const r = await fetch(path);
      if (r.ok) {
        const t = await r.text();
        if (t && t.indexOf('<SubTexture') !== -1) return t;
      }
    } catch (e) {}
    if (embedded) return embedded;
    return null;
  }

  async function loadAssets() {
    bg = await loadImage('assets/img/garStage.png').catch(() => null);
    fadingBg = await loadImage('assets/img/fading.png').catch(() => null);
    noteImg = await loadImage('assets/notes/NOTE_assets.png').catch(() => null);

    // Menu background (Garcello vàng)
    const menuBgUrl = getAssetUrl('assets/img/menuBG.png');
    if (menuBgUrl) {
      const menuEl = $('menu');
      if (menuEl) menuEl.style.backgroundImage = 'url(\'' + menuBgUrl + '\')';
    }
    const noteXml = await loadXml('assets/notes/NOTE_assets.xml', window.NOTE_ATLAS_XML);
    noteAtlas = noteXml ? parseAtlas(noteXml) : {};
    if (!Object.keys(noteAtlas).length) console.warn('Note atlas empty — using fallback arrows');

     const charFiles = {
      garNormal: ['garcello/normal.png', 'garcello/normal.xml'],
      garWeak:   ['garcello/weak.png',   'garcello/weak.xml'],
      garDead:   ['garcello/dead.png',   'garcello/dead.xml'],
      bf:        ['bf/bf.png',           null]  // optimized bf.png → dùng atlas nhúng
    };
    const emb = window.CHAR_ATLAS_XML || {};
    for (const [key, files] of Object.entries(charFiles)) {
      try {
        const img = await loadImage('assets/characters/' + files[0]);
        let xml = null;
        if (files[1]) {
          xml = await loadXml('assets/characters/' + files[1], emb[key]);
        } else if (emb[key]) {
          xml = emb[key];
        }
        if (img && xml) {
          const frames = parseAtlas(xml);
          charAtlases[key] = { img, frames, refSize: computeRefSize(frames) };
        }
      } catch (e) {
        console.warn('Failed to load', key, e);
      }
    }
    charAtlases.garGhost = charAtlases.garDead; // Dùng chung bộ dữ liệu, tiết kiệm RAM và khớp tên animation

    // Warm-up draw (helps first frame on some browsers)
    try {
      const imgs = [bg, fadingBg, noteImg, ...Object.values(charAtlases).map(c => c.img)];
      for (const im of imgs) {
        if (im && im.complete) ctx.drawImage(im, 0, 0, 1, 1);
      }
    } catch (e) {}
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
  
  // Giảm lag panel: bấm mới mở
  const lagBtn = $('lagBtn');
  const lagPanel = $('lagPanel');
  if (lagBtn && lagPanel) {
    lagBtn.onclick = () => {
      const nowHidden = lagPanel.classList.toggle('hidden');
      lagBtn.classList.toggle('open', !nowHidden);
      lagBtn.textContent = nowHidden ? 'Giảm lag ▾' : 'Giảm lag ▴';
    };
  }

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

  // Bản này khóa độ khó ở Expert, không còn lựa chọn Easy/Normal/Hard.
  function isNightmare() { return false; }
  function isExpert() { return true; }
  function chartKey() { return song + '-expert'; }
  function songFolder() { return song + '-expert'; }



  // iconGrid.png = 1500×900 (10 cột × 6 hàng, mỗi ô 150×150)
  // Tọa độ (col, row) 0-based:
  // BF normal/lose:        (0,0) / (1,0)
  // Garcello Headache:     (4,2) / (5,2)
  // Garcello Nerves:       (6,2) / (7,2)
  // Garcello Ghost:        (8,2) / (9,2)
  const ICON_CELL = 150;
  const ICON_DISPLAY = 78;
  const ICON_SCALE = ICON_DISPLAY / ICON_CELL; // 0.52
  const ICON_GRID_W = 1500 * ICON_SCALE; // 780
  const ICON_GRID_H = 900 * ICON_SCALE;  // 468

  function iconPos(col, row) {
    return (-col * ICON_DISPLAY) + 'px ' + (-row * ICON_DISPLAY) + 'px';
  }

  function getGarIconCell(losing) {
    if (song === 'headache') return losing ? [5, 2] : [4, 2];
    if (song === 'nerves') return losing ? [7, 2] : [6, 2];
    // release / fading = ghost
    return losing ? [9, 2] : [8, 2];
  }

  function updateHpIcons(forceReset) {
    const iconGar = $('iconGar');
    const iconBf = $('iconBf');
    const hpEl = $('hp');
    if (!iconGar || !iconBf || !hpEl) return;

    const gridUrl = getAssetUrl('assets/icons/iconGrid.png');
    if (forceReset || currentGarIconSrc !== gridUrl) {
      currentGarIconSrc = gridUrl;
      iconGar.style.backgroundImage = 'url(\'' + gridUrl + '\')';
      iconBf.style.backgroundImage = 'url(\'' + gridUrl + '\')';
      iconGar.style.backgroundSize = ICON_GRID_W + 'px ' + ICON_GRID_H + 'px';
      iconBf.style.backgroundSize = ICON_GRID_W + 'px ' + ICON_GRID_H + 'px';
      iconGar.style.backgroundRepeat = 'no-repeat';
      iconBf.style.backgroundRepeat = 'no-repeat';
    }

    const bfPercent = Math.max(0, Math.min(100, (hp / 2) * 100));
    $('hpfill').style.width = bfPercent + '%';

    const barW = hpEl.offsetWidth ? (window._barW = hpEl.offsetWidth) : (window._barW || 340);
    const dividerX = barW * (1 - bfPercent / 100);

    const iconHalf = 39;
    const garLeft = Math.max(-24, Math.min(barW - iconHalf * 2 - 16, dividerX - iconHalf * 1.75));
    const bfLeft = Math.max(36, Math.min(barW - iconHalf + 16, dividerX - iconHalf * 0.15));

    iconGar.style.left = garLeft + 'px';
    iconBf.style.left = bfLeft + 'px';

    const bfLosing = bfPercent < 20;
    const garLosing = bfPercent > 80;
    iconBf.classList.toggle('lose', bfLosing);
    iconGar.classList.toggle('lose', garLosing);

    // Cắt đúng ô từ iconGrid
    const garCell = getGarIconCell(garLosing);
    const bfCell = bfLosing ? [1, 0] : [0, 0];
    iconGar.style.backgroundPosition = iconPos(garCell[0], garCell[1]);
    iconBf.style.backgroundPosition = iconPos(bfCell[0], bfCell[1]);

    // Icon nảy nhẹ theo camZoom (beat)
    const iconScale = 0.95 + (camZoom - 1) * 2.5;
    iconGar.style.transform = 'scale(' + iconScale + ')';
    iconGar.style.webkitFilter = '';
    iconGar.style.filter = '';
    iconBf.style.transform = 'scaleX(-1) scale(' + iconScale + ')';
  }


  function start() {
    botplayMode = $('botplay').checked;
    practiceMode = $('practice').checked;
    // Giảm lag panel options (tick = bỏ)
    optNoBg = !!($('optNoBg') && $('optNoBg').checked);
    optNoOpp = !!($('optNoOpp') && $('optNoOpp').checked);
    optNoSprites = !!($('optNoSprites') && $('optNoSprites').checked);
    optNoHp = !!($('optNoHp') && $('optNoHp').checked);
    voicesEnabled = !($('optNoVoices') && $('optNoVoices').checked);
    // Any lag option → lighter render
    perfMode = optNoSprites || optNoHp; // used by existing char/HP skip paths
    if (optNoBg || optNoSprites || optNoHp || !voicesEnabled || optNoOpp) {
      shadowsOn = false;
      resize();
    }
    const hpEl = $('hp');
    if (hpEl) hpEl.style.display = optNoHp ? 'none' : '';
    const k = chartKey();
    chart = window.CHARTS[k];
    if (!chart) {
      alert('Không tìm thấy chart: ' + k + '\nHãy kiểm tra chart Expert trong chart-data.js.');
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
    hp = 1;
    ended = false;
    pressAnim = [0,0,0,0];
    judgment = ''; judgmentTimer = 0; judgmentColor = '#fff';
    opponentFlash = [0,0,0,0];
        camZoom = 1;
    lastBeat = -1;
    shakeMag = 0;

    // Immediate health-bar + icon reset to center
    hud();
    updateHpIcons(true);

    stop();
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const base = 'assets/songs/' + songFolder() + '/';
    const hint = $('loadHint');
    if (hint) hint.textContent = 'Đang tải nhạc JS… (' + song + ')';

    // 1) Load script base64 của bài (nếu chưa) → 2) decode Inst (+ Voices)
    loadAudioScript(songFolder()).then(function () {
      const decodes = [
        loadAudio(base + 'Inst.mp3'),
        voicesEnabled ? loadAudio(base + 'Voices.mp3') : Promise.resolve(null)
      ];
      return Promise.all(decodes);
    }).then(function (arr) {
      const decodedI = arr[0];
      const decodedV = arr[1];
      bufI = decodedI;
      bufV = decodedV;
      if (bufI && bufI.duration) songDurationMs = bufI.duration * 1000;

      $('menu').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('resu').classList.add('hidden');
      $('pause').classList.add('hidden');
      let flag = (botplayMode ? 'BOTPLAY' : '') + (botplayMode && practiceMode ? ' · ' : '') + (practiceMode ? 'PRACTICE' : '');
      if (optNoBg) flag = (flag ? flag + ' · ' : '') + 'NO BG';
      if (!voicesEnabled) flag = (flag ? flag + ' · ' : '') + 'NO VOICES';
      if (optNoOpp) flag = (flag ? flag + ' · ' : '') + 'NO OPP';
      if (optNoSprites) flag = (flag ? flag + ' · ' : '') + 'NO SPRITES';
      if (optNoHp) flag = (flag ? flag + ' · ' : '') + 'NO HP';
      $('modeflag').textContent = flag;
      begin(0);
    }).catch(function (err) {
      alert('Lỗi tải/giải mã nhạc: ' + (err && err.message ? err.message : err));
      if (hint) hint.textContent = 'Lỗi tải nhạc. Thử lại.';
    });
  }

  function begin(offsetSec = 0) {
    state = 'playing';
    lastFrameTs = 0;
    if (srcI) { try { srcI.stop(); } catch (e) {} srcI = null; }
    if (srcV) { try { srcV.stop(); } catch (e) {} srcV = null; }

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
      if (bd <= 45) { judgment = 'SICK!'; judgmentColor = '#72f7ff'; }
      else if (bd <= 90) { judgment = 'GOOD'; judgmentColor = '#8dff75'; }
      else { judgment = 'BAD'; judgmentColor = '#ffb45e'; }
      judgmentTimer = 42;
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
        judgment = 'SICK!'; judgmentColor = '#72f7ff'; judgmentTimer = 42;
        hp = Math.min(2, hp + 0.035);
        hud();
        continue;
      }
      if (n.isP && t > n.t + 160) {
        n.miss = true;
        setBfAnim(['left','down','up','right'][n.d], true);
        misses++;
        combo = 0;
        judgment = 'MISS'; judgmentColor = '#ff5364'; judgmentTimer = 42;
        hp = Math.max(0, hp - 0.12);
        hud();
        if (hp <= 0 && !practiceMode) end(false);
      }
    }
  }

  function hud() {
    // Health bar only – Score / Accuracy / Combo remain hidden
    updateHpIcons(false);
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

    // Throttle HUD icon position updates (skip entirely in perfMode)
    iconTick++;
    if (!optNoHp && !perfMode && (!lowEnd || (iconTick % 4) === 0)) updateHpIcons(false);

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
      ctx.font = lowEnd ? 'bold 28px sans-serif' : 'bold 42px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = judgmentColor;
      if (shadowsOn) { ctx.shadowColor = '#000'; ctx.shadowBlur = 6; }
      ctx.globalAlpha = Math.min(1, judgmentTimer / 12);
      ctx.fillText(judgment, W / 2, H * 0.62);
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
    // No score / accuracy display
    $('rscore').textContent = '';
    $('racc').textContent = practiceMode ? 'PRACTICE MODE' : (ok ? 'Nice!' : 'Try again');
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    audioPausedAt = Math.max(0, audioCtx.currentTime - audioStartTime);
    stop();
    cancelAnimationFrame(anim);
    $('pause').classList.remove('hidden');
  }

  function resume() {
    if (state !== 'paused') return;
    $('pause').classList.add('hidden');
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    begin(audioPausedAt);
  }

  function stop() {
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


  // ========== TEST MODE ==========
  let testActive = false;
  let testLevel = 'headache';
  let testWho = 'gar'; // 'gar' | 'bf'
  let testBufV = null;
  let testVoiceSrc = null;
  let testHitboxes = { gar: null, bf: null };

  // Approximate voice cue offsets (seconds) inside each song's Voices.mp3
  // Tuned for typical Garcello week layouts; direction uses short slices + pitch.
  const TEST_VOICE = {
    headache: { dirBase: 12.0, dirStep: 2.5, slice: 0.45 },
    nerves:   { dirBase: 18.0, dirStep: 2.8, slice: 0.45, cough: 42.0, coughDur: 1.2 },
    release:  { dirBase: 20.0, dirStep: 3.0, slice: 0.45, tight: 98.5, tightDur: 2.2 },
    fading:   { dirBase: 15.0, dirStep: 2.5, slice: 0.45, tight: 60.0, tightDur: 1.8 }
  };
  const DIR_PITCH = { left: 0.92, down: 0.96, up: 1.06, right: 1.10, idle: 1.0 };

  function testStopVoice() {
    if (testVoiceSrc) {
      try { testVoiceSrc.stop(); testVoiceSrc.disconnect(); } catch (e) {}
      testVoiceSrc = null;
    }
  }

  function testPlaySlice(offsetSec, durationSec, rate) {
    if (!testBufV || !audioCtx) return;
    testStopVoice();
    if (audioCtx.state === 'suspended') {
      try { audioCtx.resume(); } catch (e) {}
    }
    const src = audioCtx.createBufferSource();
    src.buffer = testBufV;
    src.playbackRate.value = rate || 1;
    const gain = audioCtx.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(audioCtx.destination);
    const start = Math.max(0, Math.min(offsetSec, testBufV.duration - 0.05));
    const dur = Math.min(durationSec || 0.5, Math.max(0.05, testBufV.duration - start));
    try {
      src.start(0, start, dur);
      testVoiceSrc = src;
      src.onended = () => { if (testVoiceSrc === src) testVoiceSrc = null; };
    } catch (e) {
      console.warn('test voice', e);
    }
  }

  function testUpdateSpecialBtns() {
    const cough = $('testCough');
    const tight = $('testTight');
    if (cough) cough.classList.toggle('hidden', !(testLevel === 'nerves' && testWho === 'gar'));
    // Tight bars chỉ hiện trong map Release
    if (tight) tight.classList.toggle('hidden', !(testLevel === 'release' && testWho === 'gar'));
  }

  function testApplyLevel() {
    testLevel = (document.querySelector('.test-lv.active') || {}).dataset?.lv || testLevel;
    song = testLevel;
    if (song === 'headache') charState = 'normal';
    else if (song === 'nerves') charState = 'weak';
    else charState = 'ghost';
    useDead = false;
    garAnim = 'idle';
    bfAnim = 'idle';
    garAnimStart = performance.now();
    bfAnimStart = performance.now();
    garAnimUntil = 0;
    bfAnimUntil = 0;
    tightBarsFrom = -1;
    tightBarsTo = -1;
    tightBarsStartedAt = null;
    tightBarsDone = false;
    fadingStartedAt = null;

    if (!audioCtx) audioCtx = new AudioCtx();
    const base = 'assets/songs/' + testLevel + '-expert/';
    const st = $('testStatus');
    if (st) st.textContent = 'Đang nạp Voices JS (' + testLevel + ')…';
    loadAudioScript(testLevel + '-expert').then(function () {
      return loadAudio(base + 'Voices.mp3');
    }).then(function (buf) {
      testBufV = buf;
      if (st) st.textContent = 'Level: ' + testLevel + ' · Voices OK · Ai diễn: ' + (testWho === 'gar' ? 'Garcello' : 'BF');
      testUpdateSpecialBtns();
    }).catch(function (err) {
      testBufV = null;
      if (st) st.textContent = 'Lỗi Voices: ' + (err && err.message ? err.message : err);
    });
    testUpdateSpecialBtns();
  }

  function testTriggerDir(dir) {
    const now = performance.now();
    if (testWho === 'gar') {
      if (dir === 'idle') {
        garAnim = 'idle';
        garAnimStart = now;
        garAnimUntil = 0;
      } else {
        setGarAnim(dir, 0, now);
        // force immediate (setGarAnim may queue)
        garAnim = dir;
        garAnimStart = now;
        garAnimUntil = now + 550;
        garAnimQueue = [];
      }
    } else {
      if (dir === 'idle') {
        bfAnim = 'idle';
        bfAnimStart = now;
        bfAnimUntil = 0;
        bfHoldNote = null;
      } else {
        setBfAnim(dir, false, null);
      }
    }
    const cfg = TEST_VOICE[testLevel] || TEST_VOICE.headache;
    const dirs = ['left', 'down', 'up', 'right', 'idle'];
    const idx = Math.max(0, dirs.indexOf(dir));
    const off = (cfg.dirBase || 10) + idx * (cfg.dirStep || 2.5);
    const rate = DIR_PITCH[dir] || 1;
    testPlaySlice(off, cfg.slice || 0.45, rate);
    const st = $('testStatus');
    if (st) st.textContent = (testWho === 'gar' ? 'Gar' : 'BF') + ' · ' + dir + ' · pitch ' + rate.toFixed(2);
  }

  function testTriggerSpecial(kind) {
    const now = performance.now();
    const cfg = TEST_VOICE[testLevel] || {};
    if (kind === 'cough' && testLevel === 'nerves') {
      testWho = 'gar';
      document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
      if ($('testWhoGar')) $('testWhoGar').classList.add('active');
      garAnim = 'cough';
      garAnimStart = now;
      garAnimUntil = now + 1200;
      garAnimQueue = [];
      testPlaySlice(cfg.cough || 40, cfg.coughDur || 1.2, 1);
      if ($('testStatus')) $('testStatus').textContent = 'Cough (Nerves Voices)';
    } else if (kind === 'tight' && testLevel === 'release') {
      testWho = 'gar';
      document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
      if ($('testWhoGar')) $('testWhoGar').classList.add('active');
      // Drive tight bars window from "now" using performance clock mapped in test loop
      tightBarsFrom = 1;
      tightBarsTo = 1801;
      tightBarsStartedAt = 1;
      useDead = true;
      testPlaySlice(cfg.tight || 90, cfg.tightDur || 2.0, 1);
      if ($('testStatus')) $('testStatus').textContent = 'Tight bars · 15 FPS · Voices line';
      // auto clear after pose
      setTimeout(() => {
        if (!testActive) return;
        useDead = false;
        tightBarsFrom = -1;
        tightBarsTo = -1;
        garAnim = 'idle';
        garAnimStart = performance.now();
      }, 2000);
    }
    testUpdateSpecialBtns();
  }

  function testLoop() {
    if (!testActive) return;
    anim = requestAnimationFrame(testLoop);
    resize();
    const W = canvas.width, H = canvas.height;
    // Fake song time for tight bars: ms since pose start stored in tightBarsStartedAt as 0-based
    let tClock = performance.now();
    let t = 0;
    if (tightBarsFrom >= 0 && tightBarsTo > tightBarsFrom) {
      // map elapsed real time into [tightBarsFrom, tightBarsTo]
      if (!testLoop._tightT0) testLoop._tightT0 = tClock;
      t = (tClock - testLoop._tightT0);
      if (t > tightBarsTo + 100) {
        useDead = false;
        tightBarsFrom = -1;
        testLoop._tightT0 = null;
        t = 0;
      }
    } else {
      testLoop._tightT0 = null;
      t = 0;
    }

    // Background
    if (testLevel === 'fading' && fadingBg) {
      try { ctx.drawImage(fadingBg, 0, 0, W, H); } catch (e) { ctx.fillStyle = '#2a1020'; ctx.fillRect(0, 0, W, H); }
    } else if (bg) {
      try { ctx.drawImage(bg, 0, 0, W, H); } catch (e) { ctx.fillStyle = '#1a1025'; ctx.fillRect(0, 0, W, H); }
    } else {
      ctx.fillStyle = '#1a1025';
      ctx.fillRect(0, 0, W, H);
    }

    // Draw both characters via existing drawer (uses song, charState, tightBars*)
    const prevSong = song;
    // tight-bars pose only triggers when song==='release' in drawCharacters
    song = (useDead && tightBarsFrom > 0) ? 'release' : testLevel;
    drawCharacters(W, H, t);
    song = prevSong;

    // Store hitboxes for tap-to-select (approximate from draw positions)
    const garX = W * 0.21, bfX = W * 0.82, baseY = H * 0.62;
    testHitboxes.gar = { x: garX, y: baseY, r: H * 0.28 };
    testHitboxes.bf = { x: bfX, y: baseY + H * 0.055, r: H * 0.18 };

    // Highlight selected actor
    const hb = testHitboxes[testWho];
    if (hb) {
      ctx.save();
      ctx.strokeStyle = testWho === 'gar' ? '#8aff4a' : '#4ac0ff';
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(hb.x, hb.y - H * 0.12, hb.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function enterTestMode() {
    stop();
    cancelAnimationFrame(anim);
    testActive = true;
    state = 'test';
    document.body.classList.add('test-active');
    $('menu').classList.add('hidden');
    $('game').classList.remove('hidden');
    $('testMode').classList.remove('hidden');
    $('resu').classList.add('hidden');
    $('pause').classList.add('hidden');
    const hpEl = $('hp');
    if (hpEl) hpEl.style.display = 'none';
    // sync level buttons with current song default
    document.querySelectorAll('.test-lv').forEach(b => {
      b.classList.toggle('active', b.dataset.lv === testLevel);
    });
    testApplyLevel();
    resize();
    cancelAnimationFrame(anim);
    anim = requestAnimationFrame(testLoop);
  }

  function exitTestMode() {
    testActive = false;
    testStopVoice();
    testBufV = null;
    useDead = false;
    tightBarsFrom = -1;
    tightBarsTo = -1;
    document.body.classList.remove('test-active');
    cancelAnimationFrame(anim);
    menu();
    $('testMode').classList.add('hidden');
  }

  // Wire UI
  if ($('testBtn')) $('testBtn').onclick = enterTestMode;
  if ($('testBack')) $('testBack').onclick = exitTestMode;
  if ($('testApply')) $('testApply').onclick = testApplyLevel;

  document.querySelectorAll('.test-lv').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.test-lv').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      testLevel = btn.dataset.lv;
      testUpdateSpecialBtns();
    };
  });
  if ($('testWhoGar')) $('testWhoGar').onclick = () => {
    testWho = 'gar';
    document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
    $('testWhoGar').classList.add('active');
    testUpdateSpecialBtns();
    if ($('testStatus')) $('testStatus').textContent = 'Ai diễn: Garcello';
  };
  if ($('testWhoBf')) $('testWhoBf').onclick = () => {
    testWho = 'bf';
    document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
    $('testWhoBf').classList.add('active');
    testUpdateSpecialBtns();
    if ($('testStatus')) $('testStatus').textContent = 'Ai diễn: Boyfriend';
  };
  document.querySelectorAll('.test-dir').forEach(btn => {
    btn.onclick = () => testTriggerDir(btn.dataset.dir);
  });
  if ($('testCough')) $('testCough').onclick = () => testTriggerSpecial('cough');
  if ($('testTight')) $('testTight').onclick = () => testTriggerSpecial('tight');

  // Tap characters on canvas in test mode
  canvas.addEventListener('pointerdown', function (e) {
    if (!testActive) return;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (canvas.width / rect.width);
    const y = (e.clientY - rect.top) * (canvas.height / rect.height);
    function hit(hb) {
      if (!hb) return false;
      const dx = x - hb.x, dy = y - (hb.y - canvas.height * 0.12);
      return dx * dx + dy * dy <= hb.r * hb.r;
    }
    if (hit(testHitboxes.gar)) {
      testWho = 'gar';
      document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
      if ($('testWhoGar')) $('testWhoGar').classList.add('active');
      testUpdateSpecialBtns();
    } else if (hit(testHitboxes.bf)) {
      testWho = 'bf';
      document.querySelectorAll('.test-who-btn').forEach(b => b.classList.remove('active'));
      if ($('testWhoBf')) $('testWhoBf').classList.add('active');
      testUpdateSpecialBtns();
    }
  }, false);

  // Keyboard in test mode
  document.addEventListener('keydown', function (e) {
    if (!testActive) return;
    if (e.code === 'Escape') { exitTestMode(); return; }
    const map = { KeyA: 'left', ArrowLeft: 'left', KeyS: 'down', ArrowDown: 'down',
      KeyW: 'up', ArrowUp: 'up', KeyD: 'right', ArrowRight: 'right', KeyI: 'idle' };
    if (map[e.code]) {
      e.preventDefault();
      testTriggerDir(map[e.code]);
    }
    if (e.code === 'KeyC') testTriggerSpecial('cough');
    if (e.code === 'KeyT') testTriggerSpecial('tight');
  }, true);



  // ========== DEV UNLOCK (5 taps title + password + eye + kick easter egg) ==========
  const DEV_PASS = 'garcelloremakevsbf';
  let titleTapCount = 0;
  let titleTapTimer = null;
  let devUnlocked = false;

  function showDevTools() {
    devUnlocked = true;
    const bp = $('botplayWrap');
    if (bp) {
      bp.classList.remove('hidden');
      bp.style.display = '';
    }
    const tb = $('testBtn');
    if (tb) {
      tb.classList.remove('hidden');
      tb.style.display = '';
    }
    const st = $('loadHint');
    if (st) st.textContent = 'Dev tools đã mở (Botplay + Test Mode)';
  }

  function openDevPassModal() {
    const m = $('devUnlock');
    if (!m) return;
    m.classList.remove('hidden');
    m.style.display = '';
    m.style.zIndex = '99999';
    m.style.pointerEvents = 'auto';

    const inp = $('devPass');
    const err = $('devPassErr');
    if (err) {
      err.classList.add('hidden');
      err.textContent = '';
    }

    if (inp && !document.getElementById('devPassEye')) {
      const eye = document.createElement('button');
      eye.id = 'devPassEye';
      eye.type = 'button';
      eye.textContent = '👁';
      eye.title = 'Hiện/Ẩn mật khẩu';
      eye.style.cssText = 'margin-left:6px; padding:4px 8px; background:#222; color:#aaa; border:1px solid #555; border-radius:4px; cursor:pointer; font-size:15px;';
      eye.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        const isPass = inp.type === 'password';
        inp.type = isPass ? 'text' : 'password';
        eye.style.color = isPass ? '#0ff' : '#aaa';
      };
      inp.parentNode.insertBefore(eye, inp.nextSibling);
    }

    if (inp) {
      inp.type = 'password';
      inp.value = '';
      inp.style.borderColor = '';
      inp.onkeydown = function (e) {
        e.stopPropagation();
        if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); tryDevPassword(); }
        if (e.key === 'Escape' || e.keyCode === 27) { e.preventDefault(); closeDevPassModal(); }
      };
      setTimeout(() => inp.focus(), 50);
    }

    // Tự động bắt dính nút OK và nút Hủy bên trong hộp thoại
    const btns = Array.from(m.querySelectorAll('button')).filter(b => b.id !== 'devPassEye');
    btns.forEach((b, idx) => {
      b.type = 'button';
      const txt = (b.textContent || '').toLowerCase();
      if (b.id === 'devPassCancel' || txt.includes('hủy') || txt.includes('cancel') || idx === 1) {
        b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); closeDevPassModal(); };
      } else {
        b.onclick = function (e) { e.preventDefault(); e.stopPropagation(); tryDevPassword(); };
      }
    });
  }

  function closeDevPassModal() {
    const m = $('devUnlock');
    if (m) {
      m.classList.add('hidden');
      m.style.display = 'none';
    }
  }

  function tryDevPassword() {
    const inp = $('devPass');
    const err = $('devPassErr');
    const val = (inp && inp.value) ? inp.value.trim() : '';

    if (val === DEV_PASS) {
      if (inp) inp.style.borderColor = '#12fa05';
      if (err) {
        err.classList.remove('hidden');
        err.style.display = 'block';
        err.style.color = '#12fa05';
        err.textContent = '✔ Đúng mật khẩu!';
      }
      setTimeout(() => {
        closeDevPassModal();
        showDevTools();
      }, 450);
    } else {
      if (inp) inp.style.borderColor = '#f9393f';
      if (err) {
        err.classList.remove('hidden');
        err.style.display = 'block';
        err.style.color = '#f9393f';
        err.textContent = '✖ Sai mật khẩu!';
      }
      setTimeout(() => {
        try { if (audioCtx) audioCtx.close(); } catch (e) {}
        document.body.innerHTML = `
          <div style="position:fixed;inset:0;background:#070a09;color:#45f59b;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:monospace;text-align:center;padding:24px;z-index:999999;">
            <div style="font-size:48px;color:#f9393f;margin-bottom:10px;">✖</div>
            <h2 style="margin:0 0 10px;letter-spacing:2px;">ACCESS DENIED</h2>
            <p style="color:#a8e6cf;font-style:italic;max-width:340px;line-height:1.5;">"Nice try, little man... but you're not supposed to be here."</p>
            <span style="margin-top:18px;font-size:12px;color:#555;">[Connection Terminated]</span>
          </div>`;
      }, 650);
    }
  }

  const menuTitle = $('menuTitle');
  if (menuTitle) {
    menuTitle.addEventListener('click', function (e) {
      if (devUnlocked) return;
      if (state !== 'menu') return;
      titleTapCount++;
      if (titleTapTimer) clearTimeout(titleTapTimer);
      titleTapTimer = setTimeout(() => { titleTapCount = 0; }, 2000);
      if (titleTapCount >= 5) {
        titleTapCount = 0;
        openDevPassModal();
      }
    }, false);
  }

  loadAssets().catch(console.error);
})();
