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

function nextTrack(m) {
    if (!queues[m.id] || !queues[m.id].length) {
        const q = [...m.tracks].sort(() => Math.random() - 0.5);
        if (current?.mood === m.id && q.length > 1 && q[0] === current.track) q.push(q.shift());
        queues[m.id] = q;
    }
    return queues[m.id].shift();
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

function play(id) {
    const m = getMood(id);
    if (!m || !m.tracks.length) { toastr.info('That mood has no audio links yet.', 'Scene Music'); return; }
    const track = nextTrack(m);
    const audio = new Audio(fixUrl(track));
    audio.volume = 0;
    audio.loop = m.tracks.length === 1;
    const entry = { audio, mood: m.id, track };

    audio.addEventListener('ended', () => { if (current === entry) play(m.id); });
    audio.addEventListener('error', () => {
        console.warn('[SceneMusic] failed to load', track);
        if (current !== entry) return;
        if (++errorCount > m.tracks.length) {
            toastr.warning(`Couldn't play any link for "${m.name}". Use direct audio links (.mp3, .ogg, .wav).`, 'Scene Music');
            stop();
        } else play(m.id);
    });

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
    const el = $('#scenemusic_status');
    if (!el.length) return;
    const m = current && getMood(current.mood);
    const now = m ? `${m.name} – ${current.track.split('/').pop().split('?')[0]}` : 'nothing';
    el.empty().append('Now playing: ', $('<b>').text(now), '<br>', 'Last scan: ', document.createTextNode(lastScores || '–'));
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
          <small>Audio links (one per line, direct .mp3/.ogg/.wav)</small>
          <textarea class="text_pole sm-tr" rows="3" placeholder="https://example.com/battle.mp3"></textarea>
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
        <div class="scenemusic-row">
          <div class="menu_button" id="scenemusic_skip">Skip track</div>
          <div class="menu_button" id="scenemusic_stop">Stop</div>
        </div>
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
    ['enabled', 'onUser', 'onAI'].forEach(bindCheck);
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
    $('#scenemusic_stop').on('click', stop);
    $('#scenemusic_skip').on('click', () => { if (currentMood) play(currentMood); });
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
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.MESSAGE_SENT, id => { if (settings.onUser) onMessage(id); });
    eventSource.on(eventTypes.MESSAGE_RECEIVED, id => { if (settings.onAI) onMessage(id); });
    eventSource.on(eventTypes.CHAT_CHANGED, () => stop());
});
