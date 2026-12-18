// Scene Music (BGM) – SillyTavern extension
// Add moods, keywords and audio links right in the settings panel. No files needed.

const MODULE = 'scene_music_bgm';
const ctx = () => SillyTavern.getContext();

const uid = () => Math.random().toString(36).slice(2, 9);
const mood = (name, keywords, tracks = []) => ({ id: uid(), name, keywords, tracks, weight: 1 });

const DEFAULTS = {
    enabled: true,
    volume: 0.5,
    onUser: true,
    onAI: true,
    scanLength: 800,
    crossfade: 1500,
    minScore: 1,
    cooldown: 15,
    fallback: '',
    shuffle: false,
    loopTrack: false,
    showPlayer: true,
    moods: null,
};

const STARTER = () => [
    mood('battle', ['sword', 'blade', 'fight', 'attack*', 'blood', 'slash*', 'war', 'explosion', 'enemy', 'dagger']),
    mood('romance', ['kiss*', 'love', 'blush*', 'embrace', 'cuddl*', 'caress*', 'hold hands']),
    mood('sad', ['tears', 'cry', 'sob*', 'grief', 'funeral', 'goodbye', 'mourn*', 'lonely']),
    mood('tavern', ['tavern', 'inn', 'ale', 'mug', 'bard', 'cheers', 'tankard']),
    mood('mystery', ['shadow*', 'creep*', 'eerie', 'ghost', 'ancient', 'ruins', 'cave', 'fog']),
    mood('peaceful', ['sunrise', 'meadow', 'birds', 'breeze', 'calm', 'forest', 'quiet morning', 'garden']),
];

let settings;
let current = null;
let currentMood = null;
let lastSwitch = 0;
let errorCount = 0;
let lastScores = '';
const queues = {};
const pos = {};
let seeking = false;

/* ---------- settings ---------- */
function loadSettings() {
    const { extensionSettings } = ctx();
    extensionSettings[MODULE] = Object.assign({}, DEFAULTS, extensionSettings[MODULE] || {});
    settings = extensionSettings[MODULE];
    if (!Array.isArray(settings.moods)) settings.moods = STARTER();
}
const save = () => ctx().saveSettingsDebounced();
const getMood = id => settings.moods.find(m => m.id === id);
const splitKeywords = s => s.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
const splitLinks = s => s.split('\n').map(x => x.trim()).filter(x => /^https?:\/\//i.test(x));

/* ---------- keyword matching ---------- */
function buildRegex(kw) {
    kw = String(kw).trim();
    if (!kw) return null;
    const wild = kw.endsWith('*');
    if (wild) kw = kw.slice(0, -1);
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`(?<![\\p{L}\\p{N}])${esc}${wild ? '[\\p{L}\\p{N}]*' : ''}(?![\\p{L}\\p{N}])`, 'giu');
}

function scoreText(text) {
    const scores = {};
    for (const m of settings.moods) {
        if (!m.tracks.length) continue;
        let hits = 0;
        for (const kw of m.keywords) {
            const re = buildRegex(kw);
            if (re) hits += (text.match(re) || []).length;
        }
        if (hits) scores[m.id] = hits * (m.weight || 1);
    }
    return scores;
}

/* ---------- playback ---------- */
function fixUrl(url) {
    if (/dropbox\.com/i.test(url)) return url.replace(/([?&])dl=0/, '$1raw=1').replace(/^(https?:\/\/www\.dropbox\.com\/[^?]+)$/, '$1?raw=1');
    return url;
}

const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|mp4|ogg|oga|opus|wav|flac|weba|webm)(?:$|[?#])/i;
function mimeFor(url) {
    const ext = (url.match(AUDIO_EXT) || [])[1]?.toLowerCase();
    return ({ m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg',
        ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg; codecs=opus', wav: 'audio/wav', flac: 'audio/flac',
        weba: 'audio/webm', webm: 'audio/webm' })[ext] || '';
}

function nextTrack(m, fresh) {
    if (settings.shuffle) {
        if (fresh) delete queues[m.id];
        if (!queues[m.id] || !queues[m.id].length) {
            const q = [...m.tracks].sort(() => Math.random() - 0.5);
            if (current?.mood === m.id && q.length > 1 && q[0] === current.track) q.push(q.shift());
            queues[m.id] = q;
        }
        return queues[m.id].shift();
    }
    if (fresh || pos[m.id] === undefined) pos[m.id] = 0;
    const t = m.tracks[pos[m.id] % m.tracks.length];
    pos[m.id] = (pos[m.id] + 1) % m.tracks.length;
    return t;
}

function fadeTo(audio, target, ms, after) {
    const start = audio.volume, t0 = performance.now();
    const timer = setInterval(() => {
        const p = Math.min(1, (performance.now() - t0) / Math.max(ms, 1));
        audio.volume = Math.max(0, Math.min(1, start + (target - start) * p));
        if (p >= 1) { clearInterval(timer); after?.(); }
    }, 50);
}

function retire(old) {
    if (!old) return;
    fadeTo(old.audio, 0, settings.crossfade, () => { old.audio.pause(); old.audio.removeAttribute('src'); old.audio.load(); });
}

function play(id, opts = {}) {
    const m = getMood(id);
    if (!m || !m.tracks.length) { toastr.info('That mood has no audio links yet.', 'Scene Music'); return; }
    const track = nextTrack(m, !opts.advance);
    const audio = new Audio(fixUrl(track));
    audio.volume = 0;
    audio.loop = !!settings.loopTrack;
    const entry = { audio, mood: m.id, track };

    audio.addEventListener('ended', () => { if (current === entry) play(m.id, { advance: true }); });
    audio.addEventListener('error', () => {
        console.warn('[SceneMusic] failed to load', track);
        if (current !== entry) return;
        const mime = mimeFor(track);
        if (mime && !audio.canPlayType(mime) && !entry.warned) {
            entry.warned = true;
            toastr.warning(`This browser can't play ${mime} files. Try another browser or convert the file to .mp3.`, 'Scene Music');
        }
        if (++errorCount > m.tracks.length) {
            toastr.warning(`Couldn't play any link for "${m.name}". Use direct audio links (.mp3, .m4a, .aac, .ogg, .wav, .flac).`, 'Scene Music');
            stop();
        } else play(m.id, { advance: true });
    });
    for (const ev of ['timeupdate', 'play', 'pause', 'loadedmetadata', 'durationchange']) {
        audio.addEventListener(ev, () => { if (current === entry) updatePlayer(); });
    }

    const old = current;
    current = entry;
    currentMood = m.id;
    lastSwitch = Date.now();

    audio.play().then(() => {
        errorCount = 0;
        fadeTo(audio, settings.volume, settings.crossfade);
        retire(old);
        setStatus();
    }).catch(err => {
        if (err?.name === 'NotAllowedError') toastr.info('Browser blocked autoplay – click the page, then send another message.', 'Scene Music');
        else console.warn('[SceneMusic] play() failed', err);
        retire(old);
    });
    setStatus();
}

function togglePause() {
    if (!current) return;
    if (current.audio.paused) { current.audio.volume = settings.volume; current.audio.play().catch(() => {}); }
    else current.audio.pause();
}

function nextSong() {
    if (currentMood) play(currentMood, { advance: true });
}

function stop() {
    retire(current);
    current = null;
    currentMood = null;
    setStatus();
}

/* ---------- message handling ---------- */
function onMessage(id) {
    if (!settings.enabled) return;
    const chat = ctx().chat;
    const msg = (typeof id === 'number' && chat[id]) || chat[chat.length - 1];
    if (!msg || msg.is_system) return;

    let text = String(msg.mes || '').replace(/<[^>]*>/g, ' ');
    if (settings.scanLength > 0) text = text.slice(-settings.scanLength);

    const scores = scoreText(text);
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    lastScores = ranked.length ? ranked.map(([k, v]) => `${getMood(k)?.name}:${Math.round(v * 10) / 10}`).join(', ') : 'no matches';

    let target = null;
    if (ranked.length && ranked[0][1] >= settings.minScore) target = ranked[0][0];
    else if (!currentMood && settings.fallback && getMood(settings.fallback)) target = settings.fallback;

    if (target && target !== currentMood) {
        if (currentMood && (Date.now() - lastSwitch) < settings.cooldown * 1000) lastScores += ' (cooldown)';
        else play(target);
    }
    setStatus();
}

/* ---------- UI ---------- */
function setStatus() {
    updatePlayer();
    const el = $('#scenemusic_status');
    if (!el.length) return;
    const m = current && getMood(current.mood);
    const now = m ? `${m.name} – ${current.track.split('/').pop().split('?')[0]}` : 'nothing';
    el.empty().append('Now playing: ', $('<b>').text(now), '<br>', 'Last scan: ', document.createTextNode(lastScores || '–'));
}

const fmt = t => (!isFinite(t) || t < 0) ? '0:00' : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

function buildPlayer() {
    $('body').append(`
    <div id="scenemusic_player" style="display:none">
      <div class="sm-title" id="sm_title"></div>
      <div class="sm-seekrow">
        <span id="sm_cur">0:00</span>
        <input type="range" id="sm_seek" min="0" max="1000" value="0">
        <span id="sm_dur">0:00</span>
      </div>
      <div class="sm-btns">
        <div class="menu_button" id="sm_pause" title="Play / pause"><i class="fa-solid fa-pause"></i></div>
        <div class="menu_button" id="sm_next" title="Next song"><i class="fa-solid fa-forward-step"></i></div>
        <div class="menu_button" id="sm_loop" title="Loop this track"><i class="fa-solid fa-repeat"></i></div>
        <div class="menu_button" id="sm_stop" title="Stop"><i class="fa-solid fa-stop"></i></div>
      </div>
    </div>`);

    $('#sm_pause').on('click', togglePause);
    $('#sm_next').on('click', nextSong);
    $('#sm_stop').on('click', stop);
    $('#sm_loop').on('click', () => {
        settings.loopTrack = !settings.loopTrack;
        if (current) current.audio.loop = settings.loopTrack;
        save(); updatePlayer();
    });
    $('#sm_seek')
        .on('pointerdown touchstart', () => { seeking = true; })
        .on('input', function () {
            if (!current) return;
            const d = current.audio.duration;
            if (!isFinite(d)) return;
            current.audio.currentTime = (Number(this.value) / 1000) * d;
            $('#sm_cur').text(fmt(current.audio.currentTime));
        })
        .on('change pointerup touchend', () => { seeking = false; });
}

function updatePlayer() {
    const box = $('#scenemusic_player');
    if (!box.length) return;
    if (!current || !settings.showPlayer || !settings.enabled) { box.hide(); return; }
    box.css('display', 'flex');
    const m = getMood(current.mood);
    const a = current.audio;
    $('#sm_title').text(`${m?.name || 'mood'} – ${decodeURIComponent(current.track.split('/').pop().split('?')[0])}`);
    $('#sm_pause i').attr('class', a.paused ? 'fa-solid fa-play' : 'fa-solid fa-pause');
    $('#sm_loop').toggleClass('sm-active', !!settings.loopTrack);
    const finite = isFinite(a.duration) && a.duration > 0;
    $('#sm_seek').prop('disabled', !finite);
    $('#sm_dur').text(finite ? fmt(a.duration) : '--:--');
    if (!seeking) {
        $('#sm_cur').text(fmt(a.currentTime));
        $('#sm_seek').val(finite ? Math.round((a.currentTime / a.duration) * 1000) : 0);
    }
}

function refreshFallbackList() {
    const sel = $('#scenemusic_fallback');
    if (!sel.length) return;
    sel.empty().append('<option value="">(none – keep silent)</option>');
    for (const m of settings.moods) sel.append($('<option>').val(m.id).text(m.name || '(unnamed)'));
    sel.val(settings.fallback);
}

function renderMoods() {
    const box = $('#scenemusic_moods').empty();
    for (const m of settings.moods) {
        const el = $(`
        <div class="scenemusic-mood">
          <div class="scenemusic-mood-head">
            <input class="text_pole sm-name" placeholder="Mood name (e.g. battle)">
            <div class="menu_button sm-test" title="Test play"><i class="fa-solid fa-play"></i></div>
            <div class="menu_button sm-del" title="Delete mood"><i class="fa-solid fa-trash"></i></div>
          </div>
          <small>Keywords (comma separated, * = wildcard)</small>
          <textarea class="text_pole sm-kw" rows="2" placeholder="sword, fight, attack*, ..."></textarea>
          <small>Audio links (one per line, direct .mp3/.m4a/.ogg/.wav)</small>
          <textarea class="text_pole sm-tr" rows="3" placeholder="https://example.com/battle.m4a"></textarea>
        </div>`);
        el.find('.sm-name').val(m.name).on('input', function () { m.name = this.value; save(); refreshFallbackList(); });
        el.find('.sm-kw').val(m.keywords.join(', ')).on('input', function () { m.keywords = splitKeywords(this.value); save(); });
        el.find('.sm-tr').val(m.tracks.join('\n')).on('input', function () { m.tracks = splitLinks(this.value); delete queues[m.id]; save(); });
        el.find('.sm-test').on('click', () => { errorCount = 0; play(m.id); });
        el.find('.sm-del').on('click', () => {
            if (!confirm(`Delete mood "${m.name || 'unnamed'}"?`)) return;
            if (currentMood === m.id) stop();
            settings.moods = settings.moods.filter(x => x.id !== m.id);
            if (settings.fallback === m.id) settings.fallback = '';
            save(); renderMoods(); refreshFallbackList();
        });
        box.append(el);
    }
}

function buildUI() {
    const html = `
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>Scene Music (BGM)</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <label class="checkbox_label"><input type="checkbox" id="scenemusic_enabled"><span>Enabled</span></label>
        <div class="scenemusic-row"><span>Volume</span><input type="range" id="scenemusic_volume" min="0" max="1" step="0.01"><span id="scenemusic_volume_val"></span></div>
        <label class="checkbox_label"><input type="checkbox" id="scenemusic_onUser"><span>Check after my message</span></label>
        <label class="checkbox_label"><input type="checkbox" id="scenemusic_onAI"><span>Check after AI reply</span></label>
        <div class="scenemusic-row"><span>Scan last N characters</span><input type="number" class="text_pole" id="scenemusic_scanLength" min="0" step="50" style="width:90px"></div>
        <div class="scenemusic-row"><span>Min keyword hits</span><input type="number" class="text_pole" id="scenemusic_minScore" min="1" step="1" style="width:70px"></div>
        <div class="scenemusic-row"><span>Cooldown between changes (s)</span><input type="number" class="text_pole" id="scenemusic_cooldown" min="0" step="1" style="width:70px"></div>
        <div class="scenemusic-row"><span>Crossfade (ms)</span><input type="number" class="text_pole" id="scenemusic_crossfade" min="0" step="100" style="width:90px"></div>
        <div class="scenemusic-row"><span>Default mood</span><select id="scenemusic_fallback" class="text_pole"></select></div>
        <label class="checkbox_label"><input type="checkbox" id="scenemusic_shuffle"><span>Shuffle playlist (off = play in listed order)</span></label>
        <label class="checkbox_label"><input type="checkbox" id="scenemusic_showPlayer"><span>Show mini player (seek, pause, next, loop)</span></label>
        <div class="scenemusic-status" id="scenemusic_status"></div>
        <hr>
        <b>Moods</b>
        <div id="scenemusic_moods"></div>
        <div class="menu_button" id="scenemusic_add"><i class="fa-solid fa-plus"></i> Add mood</div>
      </div>
    </div>`;
    $('#extensions_settings2').append(html);

    const bindCheck = k => $(`#scenemusic_${k}`).prop('checked', settings[k]).on('input', function () { settings[k] = this.checked; save(); });
    const bindNum = k => $(`#scenemusic_${k}`).val(settings[k]).on('input', function () { settings[k] = Number(this.value) || 0; save(); });
    ['enabled', 'onUser', 'onAI', 'shuffle', 'showPlayer'].forEach(bindCheck);
    $('#scenemusic_showPlayer, #scenemusic_enabled').on('input', updatePlayer);
    ['scanLength', 'minScore', 'cooldown', 'crossfade'].forEach(bindNum);

    $('#scenemusic_enabled').on('input', function () { if (!this.checked) stop(); });
    $('#scenemusic_volume').val(settings.volume).on('input', function () {
        settings.volume = Number(this.value);
        $('#scenemusic_volume_val').text(Math.round(settings.volume * 100) + '%');
        if (current) current.audio.volume = settings.volume;
        save();
    });
    $('#scenemusic_volume_val').text(Math.round(settings.volume * 100) + '%');
    $('#scenemusic_fallback').on('change', function () { settings.fallback = this.value; save(); });
    $('#scenemusic_add').on('click', () => {
        settings.moods.push(mood('', []));
        save(); renderMoods(); refreshFallbackList();
        $('#scenemusic_moods .sm-name').last().trigger('focus');
    });

    renderMoods();
    refreshFallbackList();
    setStatus();
}

/* ---------- init ---------- */
jQuery(() => {
    loadSettings();
    buildUI();
    buildPlayer();
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.MESSAGE_SENT, id => { if (settings.onUser) onMessage(id); });
    eventSource.on(eventTypes.MESSAGE_RECEIVED, id => { if (settings.onAI) onMessage(id); });
    eventSource.on(eventTypes.CHAT_CHANGED, () => stop());
});
