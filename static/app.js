(() => {
  const $ = (id) => document.getElementById(id);
  const avatar = new Avatar($('avatar'));
  window.nspAvatar = avatar;   // handy for debugging in the browser console
  const statusEl = $('status'), caption = $('caption'), logEl = $('log');
  const callBtn = $('callBtn'), muteBtn = $('muteBtn'), stopBtn = $('stopBtn');
  const voiceSel = $('voiceSel'), piperSel = $('piperSel'), engineSel = $('engineSel');
  const rate = $('rate'), pitch = $('pitch'), skin = $('skin');
  const player = new OfflinePlayer();
  const cam = new Camera($('selfVideo')), camBtn = $('camBtn');
  window.nspCam = cam;   // debugging aid

  let cfg = { agent_name: 'NSP', owner_name: 'Boss' };
  let vstat = { tts: { ready: false }, stt: { ready: false } };
  let callOn = false, muted = false, busy = false, speaking = false;
  let listening = false, hearing = false, transcribing = false, looking = false, lastSeeAt = 0;
  let speakToken = 0, captionTimer = null, streamAbort = null, lastTiming = null;

  // ---------- settings ----------
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem('nsp.' + k)) ?? d; } catch { return d; } },
    set: (k, v) => localStorage.setItem('nsp.' + k, JSON.stringify(v)),
  };
  rate.value = store.get('rate', 1); pitch.value = store.get('pitch', 1); skin.value = store.get('skin2', 12);
  engineSel.value = 'auto';
  avatar.setSkin(+skin.value);
  rate.oninput = () => store.set('rate', +rate.value);
  pitch.oninput = () => store.set('pitch', +pitch.value);
  skin.oninput = () => { avatar.setSkin(+skin.value); store.set('skin2', +skin.value); };
  $('panelBtn').onclick = () => { const s = $('side'); s.hidden = !s.hidden; };

  const look = store.get('look', { studio: true, shell: true, hair: false });
  const applyLook = () => { avatar.setLook(look); store.set('look', look); };
  [['optStudio', 'studio'], ['optShell', 'shell'], ['optHair', 'hair']].forEach(([id, key]) => {
    $(id).checked = !!look[key];
    $(id).onchange = () => { look[key] = $(id).checked; applyLook(); };
  });
  applyLook();
  // ---- head model: drawn face or any 3D avatar in models/avatar ----
  const modelSel = $('modelSel');
  fetch('/api/avatars').then((r) => r.json()).then((l) => {
    l.models.forEach((m) => { const o = document.createElement('option'); o.value = m.name; o.textContent = '3D: ' + m.name; modelSel.appendChild(o); });
    modelSel.value = store.get('model', null) || l.default || 'drawn';
  }).catch(() => {});
  modelSel.onchange = () => { store.set('model', modelSel.value); window.dispatchEvent(new CustomEvent('nsp:model', { detail: modelSel.value })); };
  const send3D = () => window.dispatchEvent(new CustomEvent('nsp:3d-toggle', { detail: { hair: $('optHair3').checked, glasses: $('optGlass3').checked } }));
  $('optHair3').onchange = send3D; $('optGlass3').onchange = send3D;
  window.addEventListener('nsp:3d-info', (e) => {
    const i = e.detail, off = !!i.off;
    $('rowHair3').hidden = off || !i.hasHair; $('rowGlass3').hidden = off || !i.hasGlasses;
    $('rowHair2').hidden = !off; $('rowShell').hidden = !(off || i.hasBody === false);
    $('modelInfo').textContent = off ? (i.error ? `3D head failed (${i.error}); using the drawn face.` : '')
      : (i.visemes ? 'Authored lip shapes (visemes) in use.' : 'Lip shapes driven from face blendshapes.');
    if (!off) send3D();
  });

  $('exprSel').onchange = () => avatar.preview($('exprSel').value || null);
  $('mouthSel').onchange = () => avatar.previewViseme($('mouthSel').value || null);

  // pick an expression from what NSP is about to say
  function guessEmotion(t) {
    const s = t.toLowerCase();
    if (/\b(sorry to hear|that sounds (hard|tough|difficult|rough)|i understand|must be (hard|tough)|here for you)\b/.test(s)) return 'empathetic';
    if (/\b(sorry|apolog|sad|unfortunately|regret|miss(ed)? you|lost|passed away|can't reach|went wrong)\b/.test(s)) return 'sad';
    if (/\b(haha|funny|joke|lol|kidding|hilarious)\b/.test(s)) return 'amused';
    if (/\b(wow|amazing|incredible|no way|surpris|unbelievable)\b/.test(s)) return 'surprised';
    if (/\b(difficult|hard|problem|error|trouble|worried|careful|risk|danger|issue|can't|cannot|don't know|not sure)\b/.test(s)) return 'concerned';
    if (/\b(great|awesome|glad|happy|love|nice|congrat|welcome|hello|hi|hey|thanks|thank you|good to|perfect|done|sure)\b/.test(s)) return 'warm';
    if (/\?\s*$/.test(s.trim())) return 'curious';
    return 'neutral';
  }
  const splitSentences = (text) => (text.match(/[^.!?\n]+[.!?]*/g) || [text]).map((s) => s.trim()).filter(Boolean);

  fetch('/api/config').then((r) => r.json()).then((c) => {
    cfg = c;
    $('agentName').textContent = c.agent_name; $('ownerName').textContent = c.owner_name; document.title = c.agent_name;
  }).catch(() => {});

  // ---------- offline voice status ----------
  const offTTS = () => engineSel.value !== 'browser' && !!vstat.tts.ready;
  const offSTT = () => engineSel.value !== 'browser' && !!vstat.stt.ready;

  function updateVoiceInfo() {
    const t = vstat.tts, s = vstat.stt, el = $('voiceInfo');
    const speak = offTTS()
      ? `<b>Piper</b> (offline)${t.alignments === false ? '' : ' with exact lip timing'}`
      : (engineSel.value !== 'browser' && t.loading) ? 'Piper is loading…' : engineSel.value === 'browser' ? 'browser voice' : 'captions only';
    const listen = offSTT() ? `<b>Whisper ${s.model}</b> (offline)`
      : (engineSel.value !== 'browser' && s.loading) ? 'Whisper is loading…' : engineSel.value === 'browser' ? 'browser recognition' : 'Whisper unavailable';
    let note = '';
    if (engineSel.value !== 'browser' && !t.loading && !s.loading && (!t.ready || !s.ready)) {
      note = `<br>Offline voice not ready: ${(!t.ready && t.error) || (!s.ready && s.error) || 'run setup_voices.py'}`;
    }
    el.innerHTML = `Speaking: ${speak}<br>Listening: ${listen}${note}`;
    $('piperRow').hidden = !offTTS(); $('browserRow').hidden = offTTS(); $('pitchRow').hidden = offTTS();
  }
  async function refreshVoiceStatus() {
    try { vstat = await (await fetch('/api/voice/status')).json(); } catch { /* server not ready */ }
    const vs = (vstat.tts && vstat.tts.voices) || [];
    piperSel.innerHTML = '';
    vs.forEach((v) => { const o = document.createElement('option'); o.value = o.textContent = v; piperSel.appendChild(o); });
    const saved = store.get('piper', null);
    piperSel.value = vs.includes(saved) ? saved : (vstat.tts.voice || vs[0] || '');
    if (vstat.stt && vstat.stt.end_silence_ms) mic.endSilenceMs = vstat.stt.end_silence_ms;
    updateVoiceInfo();
    if (callOn && !listening && offSTT()) startRecognition();
    if ((vstat.tts && vstat.tts.loading) || (vstat.stt && vstat.stt.loading)) setTimeout(refreshVoiceStatus, 1500);
  }
  engineSel.onchange = () => {
    updateVoiceInfo();
    if (callOn) { stopRecognition(); startRecognition(); }
  };
  piperSel.onchange = () => { store.set('piper', piperSel.value); say('Hi, this is how I sound now.'); };

  // ---------- browser voices (fallback) ----------
  function loadVoices() {
    const all = speechSynthesis.getVoices();
    if (!all.length) return;
    const list = all.filter((v) => /^en/i.test(v.lang)).concat(all.filter((v) => !/^en/i.test(v.lang)));
    voiceSel.innerHTML = '';
    list.forEach((v) => { const o = document.createElement('option'); o.value = v.name; o.textContent = `${v.name} (${v.lang})`; voiceSel.appendChild(o); });
    const saved = store.get('voice', null);
    const pref = list.find((v) => v.name === saved)
      || list.find((v) => /natural|online/i.test(v.name) && /^en/i.test(v.lang))
      || list.find((v) => /google/i.test(v.name) && /^en/i.test(v.lang)) || list[0];
    if (pref) voiceSel.value = pref.name;
  }
  speechSynthesis.onvoiceschanged = loadVoices; loadVoices();
  voiceSel.onchange = () => { store.set('voice', voiceSel.value); say('Hi, this is how I sound now.'); };
  const currentVoice = () => speechSynthesis.getVoices().find((v) => v.name === voiceSel.value);

  // ---------- ui helpers ----------
  function setStatus() {
    let s = 'Offline', live = false;
    if (callOn) {
      live = true;
      s = muted && !speaking && !busy ? 'Mic muted'
        : speaking ? 'Speaking' : busy ? (looking ? 'Looking' : 'Thinking') : transcribing ? 'Transcribing'
        : hearing ? 'Hearing you' : listening ? 'Listening' : 'Connected';
    }
    statusEl.textContent = s; statusEl.classList.toggle('live', live);
    avatar.setState(speaking ? 'speaking' : (busy && looking) ? 'looking' : (busy || transcribing) ? 'thinking' : (callOn && (listening || hearing)) ? 'listening' : 'idle');
  }
  function showCaption(text, hold = 0, small = false) {
    clearTimeout(captionTimer);
    caption.classList.toggle('small', small);
    caption.textContent = text; caption.classList.toggle('show', !!text);
    if (hold) captionTimer = setTimeout(() => caption.classList.remove('show'), hold);
  }
  function addLog(who, text, seen) {
    const p = document.createElement('p'); p.className = who + (seen ? ' seen' : ''); p.textContent = text;
    logEl.appendChild(p); logEl.scrollTop = logEl.scrollHeight;
    return p;
  }

  // ---------- speech output ----------
  function say(text) { return offTTS() ? sayOffline(text) : sayBrowser(text); }

  function beginSpeaking() { speaking = true; stopRecognition(); setStatus(); stopBtn.disabled = false; }
  function finishSpeaking(token, fallbackText = '') {
    avatar.endSpeech();
    if (token !== speakToken) return;
    speaking = false; stopBtn.disabled = true; setStatus(); showCaption(fallbackText, 0); startRecognition();
  }

  // Piper: audio + exact phoneme timings come from the server; the next sentence is fetched while this one plays.
  async function sayOffline(text) {
    speechSynthesis.cancel(); player.stop();
    const token = ++speakToken;
    const chunks = splitSentences(text), base = guessEmotion(text), r = +rate.value, voiceName = piperSel.value || undefined;
    beginSpeaking();
    const jobs = [];
    const get = (k) => (jobs[k] ||= player.fetch(chunks[k], r, voiceName).catch((e) => ({ error: e })));
    get(0);
    for (let k = 0; k < chunks.length; k++) {
      const sp = await get(k);
      if (token !== speakToken) return;
      if (k + 1 < chunks.length) get(k + 1);
      if (sp.error) { console.warn('Piper unavailable:', sp.error); return sayBrowser(chunks.slice(k).join(' ')); }
      showCaption(chunks[k]);
      const ge = guessEmotion(chunks[k]); avatar.setEmotion(ge !== 'neutral' ? ge : base);
      await player.play(sp, (tl) => avatar.beginSpeech(chunks[k], r, { phonemes: sp.phonemes, dur: sp.dur, clock: tl.clock, level: tl.level }));
      avatar.endSpeech();
      if (token !== speakToken) return;
    }
    finishSpeaking(token);
  }

  function sayBrowser(text) {
    if (engineSel.value !== 'browser') {
      finishSpeaking(++speakToken);
      showCaption(text, 4500);
      return;
    }
    speechSynthesis.cancel(); player.stop();
    const token = ++speakToken;
    const chunks = splitSentences(text), base = guessEmotion(text);
    beginSpeaking();
    let i = 0;
    const next = () => {
      if (token !== speakToken) { avatar.endSpeech(); return; }
      if (i >= chunks.length) return finishSpeaking(token);
      const ct = chunks[i++];
      showCaption(ct);
      const ge = guessEmotion(ct); avatar.setEmotion(ge !== 'neutral' ? ge : base);
      const u = new SpeechSynthesisUtterance(ct);
      const v = currentVoice(); if (v) u.voice = v;
      u.rate = +rate.value; u.pitch = +pitch.value;
      u.onstart = () => avatar.beginSpeech(ct, u.rate);
      u.onboundary = (e) => avatar.syncWord(e.charIndex);
      u.onend = () => { avatar.endSpeech(); next(); };
      u.onerror = () => { avatar.endSpeech(); next(); };
      avatar.beginSpeech(ct, u.rate);
      speechSynthesis.speak(u);
    };
    next();
  }

  // Streaming speech: starts talking at the FIRST sentence while the rest is still being written.
  // Later sentences are turned into speech in the background so there is no gap between them.
  function createSpeechStream() {
    speechSynthesis.cancel(); player.stop();
    const token = ++speakToken;
    const useOff = offTTS(), r = +rate.value, voiceName = piperSel.value || undefined;
    beginSpeaking();
    const items = [], jobs = [];
    let closed = false, wake = null, lastEmotion = 'neutral', started = false;
    const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
    const markStart = () => {
      if (started) return; started = true;
      if (lastTiming) { lastTiming.speech = Math.round(performance.now() - lastTiming.t0); showTiming(); }
    };
    const speakBrowser = (ct) => new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(ct); const v = currentVoice(); if (v) u.voice = v;
      u.rate = r; u.pitch = +pitch.value;
      u.onstart = () => { markStart(); avatar.beginSpeech(ct, u.rate); };
      u.onboundary = (e) => avatar.syncWord(e.charIndex);
      u.onend = () => { avatar.endSpeech(); resolve(); };
      u.onerror = () => { avatar.endSpeech(); resolve(); };
      avatar.beginSpeech(ct, u.rate); speechSynthesis.speak(u);
    });
    (async () => {
      let i = 0;
      for (;;) {
        if (token !== speakToken) return;
        if (i >= items.length) {
          if (closed) break;
          await new Promise((res) => { wake = res; });
          continue;
        }
        const ct = items[i];
        showCaption(ct);
        const ge = guessEmotion(ct); if (ge !== 'neutral') lastEmotion = ge; avatar.setEmotion(lastEmotion);
        let played = false;
        if (useOff) {
          const sp = await jobs[i];
          if (token !== speakToken) return;
          if (!sp.error) {
            await player.play(sp, (tl) => { markStart(); avatar.beginSpeech(ct, r, { phonemes: sp.phonemes, dur: sp.dur, clock: tl.clock, level: tl.level }); });
            avatar.endSpeech(); played = true;
          }
        }
        if (!played && engineSel.value === 'browser') await speakBrowser(ct);
        if (token !== speakToken) return;
        i++;
      }
      const text = items.join(' ');
      const preview = text.length > 240 ? text.slice(0, 210).trimEnd() + '… (full reply in Settings → Conversation)' : text;
      finishSpeaking(token, started ? '' : preview);
    })().catch((err) => {
      console.warn('Speech playback failed:', err);
      finishSpeaking(token, items[items.length - 1] || '');
    });
    return {
      token,
      push(t) { if (token !== speakToken) return; items.push(t); if (useOff) jobs.push(player.fetch(t, r, voiceName).catch((e) => ({ error: e }))); poke(); },
      end() { closed = true; poke(); },
    };
  }

  function showTiming() {
    if (!lastTiming) return;
    window.nspLastTiming = lastTiming;
    const s = (ms) => (ms / 1000).toFixed(1) + ' s';
    $('latInfo').textContent = `Last reply: first words from the brain after ${s(lastTiming.first)}`
      + (lastTiming.speech != null ? `, speaking after ${s(lastTiming.speech)}` : '')
      + (lastTiming.total != null ? `, whole answer written in ${s(lastTiming.total)}` : '') + '.';
  }

  function stopTalking() {
    if (streamAbort) { streamAbort.abort(); streamAbort = null; }
    busy = false; looking = false;
    speakToken++; speechSynthesis.cancel(); player.stop(); avatar.endSpeech();
    speaking = false; stopBtn.disabled = true; showCaption('', 0); setStatus(); startRecognition();
  }

  // ---------- speech input: Whisper (offline) via mic + voice-activity detection ----------
  const mic = new MicVAD({
    onLevel: (l) => $('level').style.setProperty('--lvl', (muted ? 0 : l * 100) + '%'),
    onSpeech: () => { hearing = true; setStatus(); },
    onCancel: () => { hearing = false; setStatus(); },
    onUtterance: async (pcm) => {
      hearing = false; listening = false; transcribing = true; setStatus(); showCaption('…', 0, true);
      let text = '';
      try {
        const r = await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: pcm.buffer });
        const j = await r.json(); text = (j.text || '').trim();
        if (j.error) console.warn('Whisper:', j.error);
      } catch (e) { console.warn('Whisper request failed', e); }
      transcribing = false;
      if (text && callOn) handleUser(text);
      else { showCaption('', 0); setStatus(); startRecognition(); }
    },
  });

  // ---------- speech input: browser recognition (fallback) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recog = null;
  if (SR) {
    recog = new SR();
    recog.lang = 'en-US'; recog.continuous = false; recog.interimResults = true;
    recog.onstart = () => { listening = true; setStatus(); };
    recog.onresult = (e) => {
      let interim = '', final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]; (r.isFinal ? (final += r[0].transcript) : (interim += r[0].transcript));
      }
      if (interim) showCaption(interim, 0, true);
      if (final.trim()) handleUser(final.trim());
    };
    recog.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') micBlocked(); };
    recog.onend = () => { if (!offSTT()) { listening = false; setStatus(); setTimeout(startRecognition, 250); } };
  }
  function micBlocked() {
    showCaption('Microphone blocked. Allow mic access in the address bar, then press Start call again.');
    endCall();
  }

  async function startRecognition() {
    if (!callOn || muted || busy || speaking || transcribing) return;
    if (offSTT()) {
      try { if (!mic.running) await mic.start(); } catch { micBlocked(); return; }
      if (!callOn || muted || busy || speaking || transcribing) return;   // state changed while waiting for the mic
      mic.resume(); listening = true; setStatus();
      return;
    }
    if (engineSel.value !== 'browser') {
      toast(vstat.stt.loading ? 'Whisper is loading…' : 'Whisper unavailable. You can still type.', '', 3500);
      return;
    }
    if (!recog) { toast('Voice input needs Chrome or Edge. You can still type below.'); return; }
    if (listening) return;
    try { recog.start(); } catch { /* already started */ }
  }
  function stopRecognition() {
    if (mic.running) mic.pause();
    if (recog && !offSTT() && listening) { try { recog.abort(); } catch {} }
    listening = false; hearing = false;
  }

  // ---------- camera: NSP can see you ----------
  const SEE = [
    /\b(can|could) you (see|look)\b/, /\bdo you see\b/, /\bwhat (do|can|are) you (see|seeing|looking)\b/,
    /\blook(ing)? at (me|this|my|that|it)\b/, /\b(am i|i am|i'?m) (wearing|holding|doing|putting on|carrying|eating|drinking|looking)\b/,
    /\bwhat am i (wearing|holding|doing|putting on|carrying|eating|drinking)\b/, /\bwhat('?s| is) (this|that|it) (in|that|i)/,
    /\bmy (shirt|t-?shirt|top|hoodie|jacket|sweater|outfit|clothes|dress|hat|cap|face|hair|eyes|beard|glasses|hand|hands|room|desk|background|expression|mood)\b/,
    /\b(shirt|t-?shirt|hoodie|jacket|sweater|outfit|glasses|necklace|earrings?)\b/, /\bbehind me\b/, /\bin (front of you|my hands?)\b/,
    /\bhow (do|does) (i|it) look\b/, /\bhow many (fingers|people|persons)\b/, /\bread (this|that|it)\b/,
    /\bdescribe (me|what you see|the room|my)\b/, /\b(show|showing|shows) you\b/, /\bwho('?s| is) (this|that)\b/,
    /\bwhat colou?r (am i|is my|are my|is this|is that|is the .{1,24}\b(i|in)\b)/,
  ];
  const wantsSight = (t) => SEE.some((r) => r.test(t.toLowerCase()));

  async function setCamera(on) {
    if (on) {
      try { await cam.start(); } catch { showCaption('Camera blocked. Allow camera access in the address bar and try again.', 4000); return false; }
      $('selfview').classList.add('on'); camBtn.classList.add('on'); camBtn.textContent = 'Camera on';
      const where = `your local Ollama vision model (${cfg.vision_model}). Pictures stay on this PC`;
      $('camInfo').innerHTML = `<b>On.</b> A frame is only taken when you ask something visual, and goes to ${where}.`;
      return true;
    }
    cam.stop(); $('selfview').classList.remove('on'); camBtn.classList.remove('on'); camBtn.textContent = 'Camera';
    $('camInfo').textContent = 'Off. Turn it on with the Camera button, then ask things like "what colour is my shirt?"';
    return false;
  }
  camBtn.onclick = () => setCamera(!cam.on);

  // ---------- abilities: results card, toasts, settings, reminders ----------
  const JSONH = { 'Content-Type': 'application/json' };
  const post = (url, body) => fetch(url, { method: 'POST', headers: JSONH, body: JSON.stringify(body || {}) });
  function toast(text, cls = '', ms = 5000) {
    const t = document.createElement('div'); t.className = 'toast ' + cls; t.textContent = text; $('toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  let resTimer = null;
  function showResults(res) {
    const card = $('rescard'), list = $('rlist'); list.innerHTML = '';
    $('rtitle').textContent = res.kind === 'files' ? 'Files found' : 'Web results';
    res.items.forEach((it, i) => {
      const row = document.createElement('div'); row.className = 'res';
      const num = document.createElement('span'); num.className = 'num'; num.textContent = i + 1;
      const txt = document.createElement('div'); txt.className = 'txt';
      const b = document.createElement('b'); b.textContent = it.label; b.title = it.label;
      const sm = document.createElement('small'); sm.textContent = it.detail || '';
      txt.append(b, sm);
      const btn = document.createElement('button'); btn.textContent = 'Open';
      btn.onclick = async () => { const j = await (await post('/api/open', { index: i + 1 })).json(); toast(j.ok ? j.say : j.say, '', 3500); };
      row.append(num, txt, btn); list.appendChild(row);
    });
    card.hidden = false; clearTimeout(resTimer); resTimer = setTimeout(() => { card.hidden = true; }, 90000);
  }
  $('rclose').onclick = () => { $('rescard').hidden = true; };
  function showActions(actions, res) {
    (actions || []).forEach((a) => {
      toast('\u2699 ' + a.summary);
      const p = document.createElement('p'); p.className = 'act'; p.textContent = a.summary; logEl.appendChild(p);
      if (a.tool === 'set_reminder') { maybeAskNotify(); refreshReminders(); }
      if (a.tool === 'cancel_reminder') refreshReminders();
    });
    if (res && res.items && res.items.length) showResults(res);
    logEl.scrollTop = logEl.scrollHeight;
  }

  // settings
  const AB = { abApps: 'apps', abFiles: 'files', abWeb: 'web', abRem: 'reminders' };
  async function loadAbilities() {
    try {
      const j = await (await fetch('/api/abilities')).json();
      Object.entries(AB).forEach(([id, key]) => { $(id).checked = !!j.settings[key]; });
      $('abWeb').disabled = false;
      $('abInfo').textContent = 'Files are searched only in: ' + (j.roots.length ? j.roots.join(', ') : 'no folders found') + '. Secrets such as keys and password files are never touched.';
    } catch { /* server not ready */ }
  }
  Object.entries(AB).forEach(([id, key]) => { $(id).onchange = async () => {
    const box = $(id), value = box.checked;
    box.disabled = true;
    try {
      const saved = await (await post('/api/abilities', { [key]: value })).json();
      if (saved.settings[key] !== value) throw Error();
    } catch { box.checked = !value; showCaption('Setting not saved. Reload to verify.', 4000); }
    finally { box.disabled = false; }
  }; });
  async function refreshReminders() {
    try {
      const j = await (await fetch('/api/reminders')).json(); const box = $('remList'); box.innerHTML = '';
      (j.reminders || []).slice(0, 8).forEach((r) => {
        const row = document.createElement('div'); row.className = 'rem';
        const when = new Date(r.due).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
        const sp = document.createElement('span'); sp.textContent = `${r.message} \u2014 ${when}${r.rec ? ' (repeats)' : ''}`;
        const x = document.createElement('button'); x.textContent = 'Cancel'; x.onclick = async () => { await post('/api/reminders/cancel', { id: r.id }); refreshReminders(); };
        row.append(sp, x); box.appendChild(row);
      });
    } catch { /* ignore */ }
  }

  // reminders arrive over a live connection from the server
  function maybeAskNotify() { try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {} }
  function chime() {
    try {
      player.ensure(); const c = player.ctx, t = c.currentTime;
      [880, 1175].forEach((f, i) => {
        const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; o.connect(g); g.connect(c.destination);
        g.gain.setValueAtTime(0.0001, t + i * 0.18); g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.18 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.5); o.start(t + i * 0.18); o.stop(t + i * 0.18 + 0.55);
      });
    } catch { /* audio not unlocked yet */ }
  }
  function announce(text) {
    const go = () => { if (speaking || busy || transcribing) { setTimeout(go, 800); return; } avatar.setEmotion('warm'); say(text); };
    go();
  }
  function deliverReminder(r) {
    post('/api/reminders/ack', { oid: r.oid });
    const text = r.kind === 'timer' ? r.message : (r.late ? `You missed a reminder: ${r.message}` : `Reminder: ${r.message}`);
    chime(); toast('\u23F0 ' + r.message, 'rem', 12000); addLog('nsp', text);
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification('NSP', { body: r.message }); } catch {}
    announce(text); refreshReminders();
  }
  function connectEvents() {
    const es = new EventSource('/api/events');
    es.addEventListener('reminder', (e) => { try { deliverReminder(JSON.parse(e.data)); } catch (err) { console.warn(err); } });
  }
  loadAbilities(); refreshReminders(); connectEvents();
  $('panelBtn').addEventListener('click', () => { loadAbilities(); refreshReminders(); });

  // ---------- conversation ----------
  async function handleUser(text) {
    if (streamAbort) { streamAbort.abort(); streamAbort = null; busy = false; looking = false; }   // a new message cuts off the previous answer, even before its first words
    if (busy) return;
    stopRecognition(); speechSynthesis.cancel(); player.stop(); speakToken++; speaking = false;
    addLog('me', text); showCaption(text, 0, true);

    // camera on/off by voice or typing
    const lower = text.toLowerCase();
    const cmd = lower.match(/\b(turn|switch) (on|off)\b.{0,20}\bcamera\b/) || lower.match(/\b(open|close|start|stop) (the |my |your )?camera\b/);
    if (cmd) {
      const on = /\b(on|open|start)\b/.test(cmd[0]);
      const ok = await setCamera(on);
      const msg = on ? (ok ? "Camera's on. I can see you now." : "I couldn't open the camera. Please allow it in your browser.") : "Okay, camera's off.";
      addLog('nsp', msg); say(msg); return;
    }

    // decide whether to look: a visual question, a quick follow-up to one, or "always see"
    const command = /^(please )?(remember|forget)\b|\bwhat('?s| is) the (time|date)\b|\bwhat time is it\b/.test(lower);   // handled without the brain's eyes
    const followCue = /^(and|also|what about|how about|now|then|so|okay|ok)\b|\b(it|that|this|these|those|them|one)\b/.test(lower);
    const follow = !command && followCue && Date.now() - lastSeeAt < 60000 && text.split(/\s+/).length <= 8;
    const visual = !command && wantsSight(text);
    let image = null;
    if (cam.on && !command && (visual || follow || $('optAlwaysSee').checked)) image = cam.capture();
    else if (!cam.on && visual) {
      const msg = "I can't see you yet. Turn the camera on with the Camera button, or say turn on the camera, and ask me again.";
      addLog('nsp', msg); say(msg); return;
    }
    window.nspLast = { text, command, followCue, follow, visual, camOn: cam.on, gotImage: !!image, sinceSee: Date.now() - lastSeeAt };   // debugging aid
    if (image) {
      if (visual) lastSeeAt = Date.now();
      looking = true; const sh = $('shutter'); sh.classList.remove('go'); void sh.offsetWidth; sh.classList.add('go');
      const last = logEl.lastElementChild; if (last) last.classList.add('seen');
    }

    busy = true; setStatus();
    const ctrl = new AbortController(); streamAbort = ctrl;
    const t0 = performance.now();
    lastTiming = { t0 };
    let sp = null, logP = null, got = false, doneEv = null, shownActs = 0, shownRes = '';
    const onEvent = (e) => {
      if (e.type === 'sentence') {
        if (!got) {                                          // display text independently of speech
          busy = false; looking = false; lastTiming.first = Math.round(performance.now() - t0);
          logP = addLog('nsp', '');
          try { sp = createSpeechStream(); } catch (err) { console.warn('Speech unavailable:', err); }
          setStatus();
        }
        got = true;
        logP.textContent += (logP.textContent ? ' ' : '') + e.text; logEl.scrollTop = logEl.scrollHeight;
        if (sp) sp.push(e.text); else showCaption(e.text);
      } else if (e.type === 'meta') {
        const acts = (e.actions || []).slice(shownActs); shownActs = (e.actions || []).length;
        const rs = e.results ? JSON.stringify(e.results) : '';
        showActions(acts, rs && rs !== shownRes ? e.results : null); shownRes = rs || shownRes;
      } else if (e.type === 'done') { doneEv = e; }
    };
    try {
      const r = await fetch('/api/chat/stream', { method: 'POST', headers: JSONH, body: JSON.stringify({ message: text, image }), signal: ctrl.signal });
      if (!r.ok || !r.body) throw new Error('bad response');
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line) { try { onEvent(JSON.parse(line)); } catch (err) { console.warn('bad stream line', err); } }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError' && !got) onEvent({ type: 'sentence', text: "I can't reach my server. Is NSP still running on your PC?" });
    }
    if (streamAbort !== ctrl) return;                        // interrupted or replaced: whoever did that owns the state now
    streamAbort = null; busy = false; looking = false;
    if (sp) sp.end(); else { setStatus(); startRecognition(); }
    if (doneEv) { lastTiming.total = doneEv.total_ms; showTiming(); }
  }

  // ---------- mic level for the browser-recognition fallback ----------
  let audioCtx = null, stream = null, raf = 0;
  async function startMeter() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new AudioContext();
      const an = audioCtx.createAnalyser(); an.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.frequencyBinCount);
      const tick = () => {
        an.getByteFrequencyData(buf);
        const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
        $('level').style.setProperty('--lvl', muted ? '0%' : Math.min(100, avg * 1.8) + '%');
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* meter is optional */ }
  }
  function stopMeter() {
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (audioCtx) audioCtx.close();
    stream = audioCtx = null; $('level').style.setProperty('--lvl', '0%');
  }

  // ---------- call controls ----------
  function startCall() {
    callOn = true; muted = false;
    callBtn.textContent = 'End call'; callBtn.classList.add('end');
    muteBtn.disabled = false; muteBtn.textContent = 'Mute mic'; muteBtn.classList.remove('on');
    player.ensure(); maybeAskNotify();                 // audio must be unlocked by a click
    if (offSTT()) mic.start().catch(micBlocked); else startMeter();
    say(`Hi ${cfg.owner_name}. ${cfg.agent_name} here. I'm listening.`);
  }
  function endCall() {
    callOn = false; if (streamAbort) { streamAbort.abort(); streamAbort = null; } speakToken++; speechSynthesis.cancel(); player.stop(); stopRecognition(); stopMeter(); mic.stop();
    speaking = busy = transcribing = looking = false; setCamera(false);
    callBtn.textContent = 'Start call'; callBtn.classList.remove('end');
    muteBtn.disabled = true; stopBtn.disabled = true; showCaption('', 0); setStatus();
  }
  callBtn.onclick = () => (callOn ? endCall() : startCall());
  muteBtn.onclick = () => {
    muted = !muted;
    muteBtn.textContent = muted ? 'Unmute mic' : 'Mute mic'; muteBtn.classList.toggle('on', muted);
    if (muted) stopRecognition(); else startRecognition();
    setStatus();
  };
  stopBtn.onclick = stopTalking;
  $('typeForm').onsubmit = (e) => {
    e.preventDefault(); const v = $('typeBox').value.trim(); if (!v) return;
    $('typeBox').value = '';
    try { player.ensure(); } catch (err) { console.warn('Audio unavailable:', err); }
    if (!callOn) { callOn = true; callBtn.textContent = 'End call'; callBtn.classList.add('end'); muteBtn.disabled = false; }
    handleUser(v);
  };
  $('resetBtn').onclick = async () => { await fetch('/api/reset', { method: 'POST' }); logEl.innerHTML = ''; showCaption('Conversation cleared.', 2000); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') stopTalking(); });

  refreshVoiceStatus();
  setStatus();
})();
