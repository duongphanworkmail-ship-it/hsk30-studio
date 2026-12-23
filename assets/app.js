(async function () {
  'use strict';

  function showFatal(err) {
    const ws = document.getElementById('workspace') || document.body;
    ws.innerHTML = `<div class="card err-bg">
      <strong>Không thể tải dữ liệu bài học:</strong>
      <p style="font-size:13px;margin:8px 0;">Nếu bạn mở trực tiếp file HTML từ ổ cứng (<code>file://</code>), trình duyệt sẽ chặn <code>fetch()</code>. Hãy deploy lên web (GitHub Pages / Cloudflare Pages / Netlify) hoặc chạy <code>python3 -m http.server</code>.</p>
      <pre style="white-space:pre-wrap;font-size:12px;margin:0;">${String(err && err.message || err)}</pre>
    </div>`;
  }

  try {
    const [lessonsRes, driveRes, localRes] = await Promise.all([
      fetch('./data/lessons.json'),
      fetch('./data/drive_ids.json'),
      fetch('./data/local_audio.json')
    ]);
    if (!lessonsRes.ok) throw new Error(`HTTP ${lessonsRes.status} khi tải lessons.json`);
    const LESSONS = await lessonsRes.json();
    const DRIVE_IDS = driveRes.ok ? await driveRes.json() : {};
    const LOCAL_AUDIO = new Set(localRes.ok ? await localRes.json() : []);
    const STORAGE_KEY = 'hsk30_studio_web_v1';

    const defaultState = {
      theme: (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light',
      activeView: 'lesson',
      lessonId: LESSONS[0]?.id || 'hsk1-b1',
      levelFilter: 'ALL',
      lessonSearch: '',
      tab: 'overview',
      vocabMode: 'list',
      exType: 'd1',
      showPinyin: true,
      toneColors: true,
      speechRate: 1.0,
      selectedVoiceURI: '',
      showTranslations: true,
      vocabSearch: '',
      vocabFilter: 'all',
      dictSearch: '',
      dictLevel: 'ALL',
      dictFilter: 'all',
      flashIdx: 0,
      flashFlipped: false,
      mastered: {},
      exAnswers: {},
      exChecked: {},
      activeSlot: null,
      quiz: null
    };

    let state = loadState();

    function loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...defaultState };
        const saved = JSON.parse(raw);
        const validLid = LESSONS.some(l => l.id === saved.lessonId) ? saved.lessonId : defaultState.lessonId;
        return {
          ...defaultState,
          theme: saved.theme || defaultState.theme,
          lessonId: validLid,
          showPinyin: saved.showPinyin !== undefined ? saved.showPinyin : true,
          toneColors: saved.toneColors !== undefined ? saved.toneColors : true,
          speechRate: saved.speechRate || 1.0,
          selectedVoiceURI: saved.selectedVoiceURI || '',
          mastered: saved.mastered || {},
          exAnswers: saved.exAnswers || {},
          exChecked: saved.exChecked || {}
        };
      } catch (e) {
        return { ...defaultState };
      }
    }

    function saveState() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          theme: state.theme,
          lessonId: state.lessonId,
          showPinyin: state.showPinyin,
          toneColors: state.toneColors,
          speechRate: state.speechRate,
          selectedVoiceURI: state.selectedVoiceURI,
          mastered: state.mastered,
          exAnswers: state.exAnswers,
          exChecked: state.exChecked
        }));
      } catch (e) {}
    }

    function applyTheme() {
      document.documentElement.classList.toggle('dark', state.theme === 'dark');
      const btn = document.getElementById('toggle-theme-btn');
      if (btn) btn.textContent = state.theme === 'dark' ? '☀️ Sáng' : '🌙 Tối';
    }

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function stripAccents(s) {
      return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    }

    function normalizeZh(s) {
      return String(s || '').replace(/[\s\u3000,，。！？?!、；;：:.""''（）()【】\[\]—\-·…]/g, '').trim();
    }

    function lvBadgeClass(lv) {
      if (lv === 'HSK 1') return 'lv-hsk1';
      if (lv === 'HSK 2') return 'lv-hsk2';
      if (lv === 'HSK 3') return 'lv-hsk3';
      if (lv === 'HSK 4A') return 'lv-hsk4a';
      return 'lv-hsk4b';
    }

    function hasLocalAudio(trackId) { return LOCAL_AUDIO.has(trackId); }
    function localAudioUrl(trackId) { return `./audio/${trackId}.mp3`; }
    function driveUrl(trackId) {
      const id = DRIVE_IDS[trackId];
      return id ? `https://drive.google.com/file/d/${id}/view` : null;
    }

    function toast(msg) {
      const box = document.getElementById('toast-container');
      const el = document.createElement('div');
      el.className = 'toast-item';
      el.textContent = msg;
      box.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }

    // ================= 1. STUDIO MP3 STREAMING PLAYER (ALL 95 LOCAL TRACKS) =================
    const studioAudio = new Audio();
    const sliceAudio = new Audio();
    let activeTrackId = null;
    let sliceStopTimer = null;

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    function stopAllAudio() {
      try { studioAudio.pause(); } catch (e) {}
      try { sliceAudio.pause(); } catch (e) {}
      if (sliceStopTimer) { clearTimeout(sliceStopTimer); sliceStopTimer = null; }
      try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    }

    function playStudioTrack(trackId, title) {
      if (!hasLocalAudio(trackId)) {
        const u = driveUrl(trackId);
        if (u) { window.open(u, '_blank', 'noopener'); return; }
        toast('Không tìm thấy file audio gốc cho mục này.');
        return;
      }
      try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
      try { sliceAudio.pause(); } catch (e) {}

      const bar = document.getElementById('studio-player-bar');
      const titleEl = document.getElementById('sp-title');
      const playBtn = document.getElementById('sp-play-btn');

      if (activeTrackId === trackId && !studioAudio.paused) {
        studioAudio.pause(); playBtn.textContent = '▶ Tiếp tục'; return;
      }
      if (activeTrackId !== trackId) {
        activeTrackId = trackId;
        studioAudio.src = localAudioUrl(trackId);
      }
      studioAudio.playbackRate = state.speechRate;
      titleEl.textContent = title || trackId;
      bar.classList.remove('hidden');
      playBtn.textContent = '⏸ Tạm dừng';
      studioAudio.play().catch(() => toast('Hãy bấm nút Phát trên thanh nghe phía trên.'));
    }

    function playStudioSlice(trackId, startSec, endSec) {
      if (!hasLocalAudio(trackId)) return false;
      stopAllAudio();
      if (sliceAudio.dataset.tid !== trackId) {
        sliceAudio.src = localAudioUrl(trackId);
        sliceAudio.dataset.tid = trackId;
      }
      const startAt = Math.max(0, Number(startSec) || 0);
      const durMs = Math.max(250, ((Number(endSec) - startAt) / state.speechRate) * 1000);
      const triggerPlay = () => {
        sliceAudio.currentTime = startAt;
        sliceAudio.playbackRate = state.speechRate;
        sliceAudio.play().catch(() => {});
        sliceStopTimer = setTimeout(() => { try { sliceAudio.pause(); } catch (e) {} }, durMs + 70);
      };
      if (sliceAudio.readyState >= 1) triggerPlay();
      else sliceAudio.addEventListener('loadedmetadata', triggerPlay, { once: true });
      return true;
    }

    studioAudio.addEventListener('timeupdate', () => {
      const seek = document.getElementById('sp-seek'), timeEl = document.getElementById('sp-time');
      if (studioAudio.duration) {
        seek.max = studioAudio.duration; seek.value = studioAudio.currentTime;
        timeEl.textContent = `${fmtTime(studioAudio.currentTime)} / ${fmtTime(studioAudio.duration)}`;
      }
    });
    studioAudio.addEventListener('ended', () => { document.getElementById('sp-play-btn').textContent = '↻ Nghe lại'; });
    document.getElementById('sp-play-btn').addEventListener('click', () => {
      if (studioAudio.paused) {
        studioAudio.playbackRate = state.speechRate; studioAudio.play().catch(() => {});
        document.getElementById('sp-play-btn').textContent = '⏸ Tạm dừng';
      } else { studioAudio.pause(); document.getElementById('sp-play-btn').textContent = '▶ Tiếp tục'; }
    });
    document.getElementById('sp-seek').addEventListener('input', (e) => { studioAudio.currentTime = Number(e.target.value); });
    document.getElementById('sp-close-btn').addEventListener('click', () => {
      studioAudio.pause(); document.getElementById('studio-player-bar').classList.add('hidden');
    });

    // ================= 2. STRICT MAINLAND PUTONGHUA (zh-CN) TTS =================
    let zhCNVoices = [];

    function isMainlandMandarinVoice(v) {
      const lang = (v.lang || '').toLowerCase().replace('_', '-');
      const name = (v.name || '').toLowerCase();
      if (lang.includes('hk') || lang.includes('tw') || lang.includes('mo') || lang.includes('yue')) return false;
      if (name.includes('cantonese') || name.includes('粵') || name.includes('粤') || name.includes('hong kong') || name.includes('taiwan') || name.includes('sinji') || name.includes('sin-ji') || name.includes('mei-jia') || name.includes('meijia') || name.includes('yating') || name.includes('hsiaochen')) return false;
      return lang === 'zh-cn' || lang === 'cmn-hans-cn' || lang === 'zh-hans-cn' || lang === 'zh-hans';
    }

    function scorePutonghuaVoice(v) {
      const n = (v.name || '').toLowerCase();
      if (n.includes('xiaoxiao')) return 100;
      if (n.includes('yunxi')) return 95;
      if (n.includes('google') && (n.includes('普通话') || n.includes('mandarin') || n.includes('china'))) return 92;
      if (n.includes('tingting') || n.includes('ting-ting')) return 88;
      if (n.includes('xiaoyi') || n.includes('huihui') || n.includes('kangkang')) return 82;
      if (n.includes('natural') || n.includes('neural')) return 90;
      return 50;
    }

    function refreshVoices() {
      try {
        if (!('speechSynthesis' in window)) return;
        const all = window.speechSynthesis.getVoices() || [];
        zhCNVoices = all.filter(isMainlandMandarinVoice).sort((a, b) => scorePutonghuaVoice(b) - scorePutonghuaVoice(a));
        const sel = document.getElementById('voice-select');
        if (!sel) return;
        if (!zhCNVoices.length) { sel.innerHTML = `<option value="">TTS zh-CN: Chưa cài (dùng Audio gốc)</option>`; return; }
        if (!state.selectedVoiceURI || !zhCNVoices.some(v => v.voiceURI === state.selectedVoiceURI)) state.selectedVoiceURI = zhCNVoices[0].voiceURI;
        sel.innerHTML = zhCNVoices.map(v =>
          `<option value="${esc(v.voiceURI)}" ${v.voiceURI === state.selectedVoiceURI ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`
        ).join('');
      } catch (e) {}
    }

    try { if ('speechSynthesis' in window) { refreshVoices(); window.speechSynthesis.onvoiceschanged = refreshVoices; } } catch (e) {}

    function extractPureChinese(raw) {
      let s = String(raw || '')
        .replace(/\([^)]*\)/g, '').replace(/（[^）]*）/g, '')
        .replace(/^[A-Za-z0-9\s]+[:：]\s*/, '').replace(/^[\u4e00-\u9fff]{1,4}\s*[:：]\s*/, '');
      return s.replace(/[^\u4e00-\u9fff，。！？、；：""''《》0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function speakZh(text) {
      const clean = extractPureChinese(text);
      if (!clean) return;
      if (!('speechSynthesis' in window)) { toast('Trình duyệt không hỗ trợ TTS. Hãy dùng 🎙 Audio gốc SGK.'); return; }
      refreshVoices();
      if (!zhCNVoices.length) { toast('Thiết bị chưa cài giọng Phổ thông (zh-CN). Hãy bấm 🎙 Audio gốc SGK để nghe chuẩn Bắc Kinh!'); return; }
      stopAllAudio();
      try {
        const utt = new SpeechSynthesisUtterance(clean);
        utt.voice = zhCNVoices.find(v => v.voiceURI === state.selectedVoiceURI) || zhCNVoices[0];
        utt.lang = 'zh-CN';
        utt.rate = state.speechRate;
        window.speechSynthesis.speak(utt);
      } catch (e) { toast('Không thể phát TTS lúc này.'); }
    }

    // ================= 3. COMPACT SYLLABLE TONE RENDERER =================
    function detectToneChar(syl) {
      const sl = String(syl || '').toLowerCase();
      if (/[āēīōūǖ]/.test(sl)) return 1;
      if (/[áéíóúǘńḿ]/.test(sl)) return 2;
      if (/[ǎěǐǒǔǚň]/.test(sl)) return 3;
      if (/[àèìòùǜǹ]/.test(sl)) return 4;
      return 0;
    }

    function renderZhPy(text, pyStr) {
      const raw = String(text || '');
      if (!state.showPinyin || !pyStr) return esc(raw);
      const syls = String(pyStr).trim().split(/\s+/).filter(Boolean);
      if (!syls.length) return esc(raw);
      let idx = 0, out = '';
      for (const ch of raw) {
        if (/[\u4e00-\u9fff]/.test(ch) && idx < syls.length) {
          const syl = syls[idx++];
          const cls = state.toneColors ? `tone-${detectToneChar(syl)}` : 'text-muted';
          out += `<ruby class="py-r">${esc(ch)}<rt class="${cls}">${esc(syl)}</rt></ruby>`;
        } else {
          out += esc(ch);
        }
      }
      return out;
    }

    function renderZhPyCursor(seg, syls, cursor) {
      const raw = String(seg || '');
      if (!state.showPinyin || !syls || !syls.length) return esc(raw);
      let out = '';
      for (const ch of raw) {
        if (/[\u4e00-\u9fff]/.test(ch) && cursor.i < syls.length) {
          const syl = syls[cursor.i++];
          const cls = state.toneColors ? `tone-${detectToneChar(syl)}` : 'text-muted';
          out += `<ruby class="py-r">${esc(ch)}<rt class="${cls}">${esc(syl)}</rt></ruby>`;
        } else {
          out += esc(ch);
        }
      }
      return out;
    }

    function renderPinyinInlineBtn() {
      return `<button type="button" class="inline-pinyin-toggle btn ${state.showPinyin ? 'btn-primary' : ''}">Pinyin: ${state.showPinyin ? 'Đang bật' : 'Đang tắt'}</button>`;
    }

    function renderCompactSyllables(scStr, fallbackPy) {
      if (!state.showPinyin) return '';
      if (scStr) {
        return scStr.split('|').map(tok => {
          if (!tok) return '';
          if (tok[0] === '~') return esc(tok.slice(1));
          const tone = tok[tok.length - 1];
          const text = tok.slice(0, -1);
          if (!state.toneColors) return `<span class="text-muted">${esc(text)}</span>`;
          return `<span class="tone-${tone}" style="font-weight:600;">${esc(text)}</span>`;
        }).join('');
      }
      return `<span class="text-muted">${esc(fallbackPy || '')}</span>`;
    }

    function renderToneLegend() {
      if (!state.toneColors) return '';
      return `
        <div class="tone-legend">
          <span class="text-muted" style="font-weight:600;">Màu 4 thanh điệu:</span>
          <span class="tone-1" style="font-weight:600;">● Thanh 1 (55 · ā)</span>
          <span class="tone-2" style="font-weight:600;">● Thanh 2 (35 · á)</span>
          <span class="tone-3" style="font-weight:600;">● Thanh 3 (214 · ǎ)</span>
          <span class="tone-4" style="font-weight:600;">● Thanh 4 (51 · à)</span>
          <span class="tone-0" style="font-weight:600;">● Thanh nhẹ (a)</span>
        </div>
      `;
    }

    function renderAudioActionButton(trackId, title, primaryStyle) {
      if (hasLocalAudio(trackId)) {
        return `<button type="button" data-studio-track="${trackId}" data-studio-title="${esc(title)}"
          class="studio-play-btn btn ${primaryStyle ? 'btn-primary' : ''}">
          🎙 Phát Audio gốc SGK
        </button>`;
      }
      const u = driveUrl(trackId);
      if (u) {
        return `<a href="${esc(u)}" target="_blank" rel="noopener"
          class="btn ${primaryStyle ? 'btn-primary' : ''}">
          🎙 Audio gốc FLTRP (Drive) ↗
        </a>`;
      }
      return '';
    }

    function getLesson() { return LESSONS.find(l => l.id === state.lessonId) || LESSONS[0]; }
    function getExStore(lid, type) {
      if (!state.exAnswers[lid]) state.exAnswers[lid] = {};
      if (!state.exAnswers[lid][type]) state.exAnswers[lid][type] = {};
      return state.exAnswers[lid][type];
    }
    function isChecked(lid, type) { return !!(state.exChecked[lid] && state.exChecked[lid][type]); }
    function setChecked(lid, type, val) {
      if (!state.exChecked[lid]) state.exChecked[lid] = {};
      state.exChecked[lid][type] = val; saveState();
    }

    function isD1Correct(q, userVal) {
      const expectedParts = q.a.split('/').map(s => s.trim()).filter(Boolean);
      const userArr = Array.isArray(userVal) ? userVal : [userVal || ''];
      if (expectedParts.length > 1) return expectedParts.every((exp, idx) => normalizeZh(userArr[idx]) === normalizeZh(exp));
      const u = normalizeZh(userArr[0]);
      if (!u) return false;
      return [q.a, ...(q.alt || [])].map(normalizeZh).includes(u);
    }

    function calcLessonScore(lesson) {
      const lid = lesson.id;
      let correct = 0, total = 0;
      const d1Ans = (state.exAnswers[lid] && state.exAnswers[lid].d1) || {};
      lesson.ex.d1.q.forEach(q => { total++; if (isChecked(lid, 'd1') && isD1Correct(q, d1Ans[q.n])) correct++; });
      const d2Ans = (state.exAnswers[lid] && state.exAnswers[lid].d2) || {};
      lesson.ex.d2.forEach(q => { total++; if (isChecked(lid, 'd2') && d2Ans[q.n] === q.a) correct++; });
      const d3Ans = (state.exAnswers[lid] && state.exAnswers[lid].d3) || {};
      lesson.ex.d3.forEach(q => {
        total++;
        const built = Array.isArray(d3Ans[q.n]) ? d3Ans[q.n].map(i => q.pts[i]).join('') : '';
        if (isChecked(lid, 'd3') && normalizeZh(built) === normalizeZh(q.a)) correct++;
      });
      const d4Ans = (state.exAnswers[lid] && state.exAnswers[lid].d4) || {};
      lesson.ex.d4.forEach(q => { total++; if (isChecked(lid, 'd4') && normalizeZh(d4Ans[q.n]) === normalizeZh(q.a)) correct++; });
      return { correct, total, pct: total ? Math.round((correct / total) * 100) : 0 };
    }

    function calcGlobalStats() {
      const totalVocab = LESSONS.reduce((s, l) => s + l.voc.length, 0);
      const masteredCount = Object.values(state.mastered).filter(Boolean).length;
      let totalCorrect = 0, totalAuto = 0;
      LESSONS.forEach(l => { const sc = calcLessonScore(l); totalCorrect += sc.correct; totalAuto += sc.total; });
      return { totalVocab, masteredCount, totalCorrect, totalAuto };
    }

    // ================= HEADER & SIDEBAR =================
    function syncHeaderButtons() {
      applyTheme();
      document.getElementById('toggle-pinyin-btn').textContent = `Pinyin: ${state.showPinyin ? 'Bật' : 'Tắt'}`;
      document.getElementById('toggle-tone-btn').textContent = `Màu thanh điệu: ${state.toneColors ? 'Bật' : 'Tắt'}`;
      document.getElementById('toggle-speed-btn').textContent = `🔊 ${state.speechRate.toFixed(2).replace(/\.00$/, '.0')}x`;
      const totalVocab = LESSONS.reduce((s, l) => s + l.voc.length, 0);
      document.getElementById('open-dict-btn').textContent = state.activeView === 'dict' ? '← Quay lại bài học' : `Từ điển (${totalVocab.toLocaleString('vi-VN')})`;
    }

    function renderSidebar() {
      const gs = calcGlobalStats();
      document.getElementById('global-stats').innerHTML = `
        <div class="stat-box">
          <div class="text-muted">Từ đã thuộc</div>
          <div class="stat-val">${gs.masteredCount}<span class="text-muted" style="font-size:12px;font-weight:400;">/${gs.totalVocab}</span></div>
        </div>
        <div class="stat-box">
          <div class="text-muted">Bài tập đúng</div>
          <div class="stat-val">${gs.totalCorrect}<span class="text-muted" style="font-size:12px;font-weight:400;">/${gs.totalAuto}</span></div>
        </div>
      `;

      document.querySelectorAll('.level-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.level === state.levelFilter);
      });

      const list = document.getElementById('lesson-list');
      const sq = stripAccents(state.lessonSearch);
      const filtered = LESSONS.filter(l => {
        if (state.levelFilter !== 'ALL' && l.lv !== state.levelFilter) return false;
        if (!sq) return true;
        return l.zh.includes(state.lessonSearch.trim()) || stripAccents(l.vi).includes(sq) || `bai ${l.num}`.includes(sq);
      });

      if (!filtered.length) {
        list.innerHTML = `<div style="padding:16px;text-align:center;font-size:12px;" class="text-muted">Không tìm thấy bài học phù hợp.</div>`;
        return;
      }

      list.innerHTML = filtered.map(l => {
        const active = state.activeView === 'lesson' && l.id === state.lessonId;
        const sc = calcLessonScore(l);
        const masteredInLesson = l.voc.filter(v => state.mastered[`${l.id}::${v.h}`]).length;
        return `
          <button type="button" data-lesson-id="${l.id}" class="lesson-item ${active ? 'active' : ''}">
            <div class="lesson-item-top">
              <span class="badge ${lvBadgeClass(l.lv)}">${l.lv} · Bài ${l.num}</span>
              <span class="text-muted" style="font-size:12px;font-variant-numeric:tabular-nums;">${sc.pct}%</span>
            </div>
            <div class="hanzi lesson-item-zh">${esc(l.zh)}</div>
            <div class="lesson-item-vi">${esc(l.vi)}</div>
            <div class="progress-row">
              <div class="progress-track"><div class="progress-fill" style="width:${sc.pct}%;"></div></div>
              <span class="text-muted" style="font-size:11px;font-variant-numeric:tabular-nums;">${masteredInLesson}/${l.voc.length} từ</span>
            </div>
          </button>
        `;
      }).join('');
    }

    // ================= WORKSPACE =================
    function renderWorkspace() {
      const ws = document.getElementById('workspace');
      if (state.activeView === 'dict') { ws.innerHTML = renderDictionaryView(); return; }

      const lesson = getLesson();
      const lIdx = LESSONS.findIndex(l => l.id === lesson.id);
      const prevL = lIdx > 0 ? LESSONS[lIdx - 1] : null;
      const nextL = lIdx < LESSONS.length - 1 ? LESSONS[lIdx + 1] : null;
      const sc = calcLessonScore(lesson);
      const totalEx = lesson.ex.d1.q.length + lesson.ex.d2.length + lesson.ex.d3.length + lesson.ex.d4.length + lesson.ex.d5.length + 2;

      const tabs = [
        { id: 'overview', label: 'Bài khóa & Audio gốc' },
        { id: 'vocab', label: `Từ vựng (${lesson.voc.length})` },
        { id: 'grammar', label: `Ngữ pháp (${lesson.grm.length})` },
        { id: 'exercise', label: `Bài tập (${totalEx})` },
        { id: 'quiz', label: 'Kiểm tra nhanh' }
      ];

      let bodyHtml = '';
      if (state.tab === 'overview') bodyHtml = renderOverviewTab(lesson);
      else if (state.tab === 'vocab') bodyHtml = renderVocabTab(lesson);
      else if (state.tab === 'grammar') bodyHtml = renderGrammarTab(lesson);
      else if (state.tab === 'exercise') bodyHtml = renderExerciseTab(lesson);
      else if (state.tab === 'quiz') bodyHtml = renderQuizTab(lesson);

      ws.innerHTML = `
        <section class="card">
          <div class="banner-top">
            <div style="min-width:0;">
              <div class="flex-row" style="margin-bottom:6px;">
                <span class="badge ${lvBadgeClass(lesson.lv)}">${esc(lesson.lv)} · Bài ${lesson.num}</span>
                <span class="text-muted" style="font-size:12px;">${esc(lesson.src)}</span>
              </div>
              <div class="flex-row">
                <h2 class="hanzi lesson-title-zh ${state.showPinyin ? 'has-py' : ''}">${renderZhPy(lesson.zh, lesson.py)}</h2>
                <button type="button" data-speak="${esc(lesson.zh)}" title="Đọc tiêu đề (TTS zh-CN)" class="speak-btn btn btn-sm">🔊 TTS zh-CN</button>
              </div>
              <p class="lesson-title-vi">${esc(lesson.vi)}</p>
            </div>
            <div class="score-pill">
              <div style="text-align:right;">
                <div class="text-muted" style="font-size:12px;">Tiến độ bài tập</div>
                <div style="font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;">${sc.correct} / ${sc.total} câu đúng</div>
              </div>
              <div class="score-ring">${sc.pct}%</div>
            </div>
          </div>

          <div class="banner-nav">
            <div class="tab-strip">
              ${tabs.map(t => `<button type="button" data-tab="${t.id}" class="tab-btn pill ${state.tab === t.id ? 'active' : ''}">${t.label}</button>`).join('')}
            </div>
            <div class="flex-row">
              ${prevL ? `<button type="button" data-lesson-id="${prevL.id}" class="lesson-item btn btn-sm" style="width:auto;padding:5px 10px;">← Bài trước</button>` : ''}
              ${nextL ? `<button type="button" data-lesson-id="${nextL.id}" class="lesson-item btn btn-sm" style="width:auto;padding:5px 10px;">Bài tiếp →</button>` : ''}
            </div>
          </div>
        </section>
        <div id="tab-content" class="card-stack">${bodyHtml}</div>
      `;
    }

    // ================= TAB 1: OVERVIEW =================
    function renderToneSvg(lesson) {
      return `
        <section class="card card-stack">
          <div class="flex-between">
            <div>
              <h3 style="margin:0;font-size:16px;font-weight:700;">Luyện 4 Thanh điệu chuẩn Bắc Kinh (SBT New HSK 1 · tr.002–003)</h3>
              <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Phát trực tiếp <strong>Audio gốc FLTRP</strong> chuẩn giọng Phổ thông để luyện đúng cao độ 55 · 35 · 214 · 51.</p>
            </div>
            <div class="flex-row">
              ${lesson.toneAudio ? renderAudioActionButton(lesson.toneAudio, 'SBT HSK 1 Bài 1 — Luyện Ngữ âm & 4 Thanh điệu (语音.mp3)', true) : ''}
              ${lesson.rhymeAudio ? renderAudioActionButton(lesson.rhymeAudio.id, lesson.rhymeAudio.title, false) : ''}
            </div>
          </div>
          <div class="tone-grid">
            ${[
              { name: 'Thanh 1 (55)', zh: '妈', py: 'mā', ex: 'ā · ē · dā · kē', vi: 'Cao và phẳng (mức 5→5)', path: 'M 15 20 L 85 20', col: 'var(--error)' },
              { name: 'Thanh 2 (35)', zh: '麻', py: 'má', ex: 'á · é · ér · dá · ké', vi: 'Đi lên rõ (mức 3→5)', path: 'M 15 52 L 85 20', col: 'var(--success)' },
              { name: 'Thanh 3 (214)', zh: '马', py: 'mǎ', ex: 'ǎ · ě · ěr · dǎ · kě', vi: 'Xuống thấp rồi lên (2→1→4)', path: 'M 15 68 L 48 85 L 85 36', col: 'var(--chart-1)' },
              { name: 'Thanh 4 (51)', zh: '骂', py: 'mà', ex: 'à · è · èr · dà · kè', vi: 'Xuống dứt khoát (mức 5→1)', path: 'M 15 20 L 85 85', col: 'var(--warning)' }
            ].map(t => `
              <div class="sub-card" style="display:flex;flex-direction:column;gap:6px;">
                <div class="flex-between">
                  <span style="font-size:12px;font-weight:700;color:${t.col};">${t.name}</span>
                  <button type="button" data-speak="${t.zh}" title="Đọc mẫu (TTS zh-CN)" class="speak-btn btn btn-sm">🔊</button>
                </div>
                <svg viewBox="0 0 100 100" style="width:100%;height:80px;">
                  <line x1="12" y1="20" x2="92" y2="20" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1"/>
                  <line x1="12" y1="52" x2="92" y2="52" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1"/>
                  <line x1="12" y1="85" x2="92" y2="85" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1"/>
                  <text x="1" y="24" font-size="12" fill="var(--muted-foreground)">5</text>
                  <text x="1" y="56" font-size="12" fill="var(--muted-foreground)">3</text>
                  <text x="1" y="88" font-size="12" fill="var(--muted-foreground)">1</text>
                  <path d="${t.path}" fill="none" stroke="${t.col}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <div class="flex-row" style="align-items:baseline;">
                  <span class="hanzi" style="font-size:20px;font-weight:700;">${t.zh}</span>
                  <span style="font-size:14px;font-weight:700;color:${t.col};">${t.py}</span>
                </div>
                <div style="font-size:12px;font-family:monospace;color:${t.col};">${t.ex}</div>
                <div class="text-muted" style="font-size:12px;">${t.vi}</div>
              </div>
            `).join('')}
          </div>
          <div class="sub-card" style="font-size:12px;">
            <div style="font-weight:700;margin-bottom:4px;">Quy tắc biến điệu (变调) khớp với Audio gốc SGK:</div>
            <div class="text-muted">• Hai <strong>Thanh 3</strong> liền nhau (vd: <strong>你好 nǐ hǎo</strong>) → âm tiết đầu đọc thành <strong>Thanh 2 (ní hǎo)</strong> nhưng Pinyin vẫn viết dấu Thanh 3.</div>
            <div class="text-muted">• Chữ <strong>不 (bù)</strong> trước <strong>Thanh 4</strong> biến thành <strong>Thanh 2 (bú)</strong>: 不客气 (bú kèqi), 不是 (bú shì).</div>
          </div>
        </section>
      `;
    }

    function splitBilingualLine(line) {
      const m = line.match(/^(.+?)\s*\(([^()]*[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ][^()]*)\)\s*$/i);
      if (m) return { zh: m[1].trim(), vi: m[2].trim() };
      return /[\u4e00-\u9fff]/.test(line) ? { zh: line, vi: '' } : { zh: '', vi: line };
    }

    function renderOverviewTab(lesson) {
      const objHtml = `
        <section class="card">
          <h3 class="sidebar-label" style="margin:0 0 10px;">I. Mục tiêu bài học</h3>
          <ul style="margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px;">
            ${lesson.obj.map(o => `
              <li style="display:flex;align-items:flex-start;gap:10px;font-size:14px;">
                <span style="margin-top:7px;width:7px;height:7px;border-radius:50%;background:var(--primary);flex-shrink:0;"></span>
                <span>${esc(o)}</span>
              </li>
            `).join('')}
          </ul>
        </section>
      `;

      const toneHtml = lesson.toneChart ? renderToneSvg(lesson) : '';

      const rhymeHtml = lesson.rhymeAudio ? `
        <section class="card flex-between">
          <div style="display:flex;flex-direction:column;gap:4px;">
            <span class="badge studio-badge" style="width:fit-content;">🎙 ${esc(lesson.rhymeAudio.title)}</span>
            <div class="hanzi" style="font-size:17px;font-weight:700;">${esc(lesson.rhymeAudio.zh)}</div>
            ${state.showPinyin ? `<div class="text-muted" style="font-size:13px;">${esc(lesson.rhymeAudio.py)}</div>` : ''}
            <div class="text-muted" style="font-size:12px;">${esc(lesson.rhymeAudio.vi)}</div>
          </div>
          ${renderAudioActionButton(lesson.rhymeAudio.id, lesson.rhymeAudio.title, true)}
        </section>
      ` : '';

      const hasInPageAudio = lesson.dlg.some(d => d.audio && hasLocalAudio(d.audio));
      const dlgHtml = `
        <section class="card-stack">
          <div class="flex-between">
            <div>
              <h3 style="margin:0;font-size:16px;font-weight:700;">Hội thoại & Bài khóa (课文)</h3>
              <p class="text-muted" style="margin:2px 0 0;font-size:12px;">${hasInPageAudio ? 'Nhúng sẵn <strong>🎙 Audio gốc FLTRP (giọng Bắc Kinh chuẩn)</strong> phát trực tiếp ngay trong trang.' : 'Mỗi bài khóa gắn trực tiếp <strong>🎙 Audio gốc FLTRP (Drive)</strong> + nút đọc TTS zh-CN từng câu.'}</p>
            </div>
            <div class="flex-row">
              ${renderPinyinInlineBtn()}
              <button type="button" id="toggle-trans-btn" class="btn">${state.showTranslations ? 'Ẩn bản dịch tiếng Việt' : 'Hiện bản dịch tiếng Việt'}</button>
            </div>
          </div>
          ${lesson.dlg.map(d => `
            <article class="card card-stack">
              <div class="section-head">
                <h4 style="margin:0;font-size:15px;font-weight:700;">${esc(d.title)}</h4>
                ${d.audio ? renderAudioActionButton(d.audio, `${lesson.lv} Bài ${lesson.num} — ${d.title}`, true) : ''}
              </div>
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${d.lines.map((line, li) => {
                  const p = splitBilingualLine(line);
                  const linePy = (d.lpy && d.lpy[li]) || '';
                  if (p.zh) {
                    return `
                      <div class="sub-card flex-start-between">
                        <div style="min-width:0;">
                          <div class="hanzi ${state.showPinyin && linePy ? 'has-py' : ''}" style="font-size:16px;font-weight:500;line-height:1.6;">${renderZhPy(p.zh, linePy)}</div>
                          ${p.vi && state.showTranslations ? `<div class="text-muted" style="font-size:13px;margin-top:3px;">${esc(p.vi)}</div>` : ''}
                        </div>
                        <button type="button" data-speak="${esc(p.zh)}" title="Đọc câu đơn lẻ (TTS zh-CN)" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button>
                      </div>
                    `;
                  }
                  return state.showTranslations ? `<div class="sub-card text-muted" style="border-style:dashed;font-size:13px;">${esc(p.vi)}</div>` : '';
                }).join('')}
              </div>
              ${d.notes && d.notes.length ? `
                <div class="note-box">
                  <div style="font-weight:700;color:var(--primary);margin-bottom:4px;">Phân tích trọng tâm & Ghi chú</div>
                  ${d.notes.map(n => `<p style="margin:3px 0;">${esc(n)}</p>`).join('')}
                </div>
              ` : ''}
            </article>
          `).join('')}
        </section>
      `;

      return objHtml + toneHtml + dlgHtml + rhymeHtml;
    }

    // ================= TAB 2: VOCABULARY & FLASHCARDS =================
    function renderVocabAudioBtn(v, label) {
      if (v.at && hasLocalAudio(v.at[0])) {
        return `<button type="button" data-slice-tid="${v.at[0]}" data-slice-s="${v.at[1]}" data-slice-e="${v.at[2]}" title="Phát Audio gốc FLTRP của từ này"
          class="slice-play-btn btn btn-sm studio-badge" style="border-color:var(--success);">
          🎙${label ? ' ' + label : ''}
        </button>`;
      }
      return `<button type="button" data-speak="${esc(v.h)}" title="Nghe đọc TTS zh-CN" class="speak-btn btn btn-sm">
        🔊${label ? ' ' + label : ''}
      </button>`;
    }

    function renderVocabTab(lesson) {
      const q = stripAccents(state.vocabSearch);
      const filtered = lesson.voc.filter(v => {
        const key = `${lesson.id}::${v.h}`;
        const m = !!state.mastered[key];
        if (state.vocabFilter === 'mastered' && !m) return false;
        if (state.vocabFilter === 'unmastered' && m) return false;
        if (!q) return true;
        return v.h.includes(state.vocabSearch.trim()) || stripAccents(v.p).includes(q) || stripAccents(v.m).includes(q);
      });

      const masteredCount = lesson.voc.filter(v => state.mastered[`${lesson.id}::${v.h}`]).length;
      const studioVocabStrip = lesson.vocabTracks && lesson.vocabTracks.length ? `
        <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:8px;">
          <div class="flex-between">
            <span style="font-size:12px;font-weight:700;">🎙 Audio gốc Từ mới SGK (${lesson.lv} · Bài ${lesson.num} — Giọng Bắc Kinh FLTRP)</span>
            <span class="text-muted" style="font-size:12px;">${hasLocalAudio(lesson.vocabTracks[0]?.id) ? 'Phát trực tiếp trong trang' : 'Mở trực tiếp từ Google Drive'}</span>
          </div>
          <div class="flex-row">
            ${lesson.vocabTracks.map(t => {
              if (hasLocalAudio(t.id)) {
                return `<button type="button" data-studio-track="${t.id}" data-studio-title="${lesson.lv} Bài ${lesson.num} — ${esc(t.label)}" class="studio-play-btn btn">▶ ${esc(t.label)}</button>`;
              }
              const u = driveUrl(t.id);
              return u ? `<a href="${esc(u)}" target="_blank" rel="noopener" class="btn">🎙 ${esc(t.label)} ↗</a>` : '';
            }).join('')}
          </div>
        </div>
      ` : '';

      const controls = `
        ${studioVocabStrip}
        <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
          <div class="flex-between">
            <div class="flex-row">
              <button type="button" data-vmode="list" class="vmode-btn pill ${state.vocabMode === 'list' ? 'active' : ''}">Danh sách từ</button>
              <button type="button" data-vmode="flashcard" class="vmode-btn pill ${state.vocabMode === 'flashcard' ? 'active' : ''}">Flashcard lật thẻ</button>
            </div>
            <div class="flex-row" style="flex:1;justify-content:flex-end;">
              <input id="vocab-search-input" type="text" value="${esc(state.vocabSearch)}" placeholder="Tìm chữ Hán, Pinyin, nghĩa Việt..." class="input-ctrl" style="min-width:190px;max-width:260px;flex:1;" />
              <select id="vocab-filter-select" class="select-ctrl">
                <option value="all" ${state.vocabFilter==='all'?'selected':''}>Tất cả (${lesson.voc.length})</option>
                <option value="unmastered" ${state.vocabFilter==='unmastered'?'selected':''}>Chưa thuộc (${lesson.voc.length - masteredCount})</option>
                <option value="mastered" ${state.vocabFilter==='mastered'?'selected':''}>Đã thuộc (${masteredCount})</option>
              </select>
            </div>
          </div>
          ${renderToneLegend()}
        </div>
      `;

      if (state.vocabMode === 'flashcard') {
        const deck = filtered.length ? filtered : lesson.voc;
        if (state.flashIdx >= deck.length) state.flashIdx = 0;
        const card = deck[state.flashIdx];
        const key = `${lesson.id}::${card.h}`;
        const isM = !!state.mastered[key];
        return controls + `
          <div class="flash-wrap">
            <div class="flex-between text-muted" style="font-size:12px;">
              <span>Thẻ ${state.flashIdx + 1} / ${deck.length} · ${esc(card.c)}</span>
              <span>Nhấn vào thẻ hoặc phím Space để lật</span>
            </div>
            <div class="card-flip-scene">
              <div id="flashcard-el" class="card-flip-inner ${state.flashFlipped ? 'is-flipped' : ''}">
                <div class="card-flip-face card-flip-front">
                  <span class="pos-tag" style="margin-bottom:14px;">${esc(card.t || 'Từ vựng')}</span>
                  <div class="hanzi" style="font-size:52px;font-weight:700;line-height:1.15;margin-bottom:10px;">${esc(card.h)}</div>
                  ${state.showPinyin ? `<div style="font-size:20px;margin-bottom:8px;">${renderCompactSyllables(card.sc, card.p)}</div>` : '<div class="text-muted" style="font-size:12px;margin-bottom:8px;">(Pinyin đang ẩn — bấm thẻ để xem)</div>'}
                  ${card.sd ? `<div class="sub-card text-muted" style="font-size:12px;padding:5px 10px;margin-bottom:12px;">${esc(card.sd)}</div>` : '<div style="height:10px;"></div>'}
                  ${renderVocabAudioBtn(card, card.at ? 'Nghe Audio gốc' : 'Nghe phát âm')}
                </div>
                <div class="card-flip-face card-flip-back">
                  <div style="display:flex;flex-direction:column;gap:12px;">
                    <div class="section-head">
                      <div>
                        <span class="hanzi" style="font-size:24px;font-weight:700;margin-right:8px;">${esc(card.h)}</span>
                        <span style="font-size:16px;">${renderCompactSyllables(card.sc, card.p)}</span>
                      </div>
                      ${renderVocabAudioBtn(card, '')}
                    </div>
                    <div>
                      <div class="sidebar-label">Nghĩa tiếng Việt</div>
                      <div style="font-size:18px;font-weight:700;margin-top:2px;">${esc(card.m)}</div>
                    </div>
                    ${card.sd ? `<div class="sub-card warn-bg" style="font-size:12px;padding:7px 10px;">💡 ${esc(card.sd)}</div>` : ''}
                    ${card.u ? `<div><div class="sidebar-label">Cách dùng</div><div style="font-size:13px;margin-top:2px;">${esc(card.u)}</div></div>` : ''}
                    ${card.e ? `<div class="sub-card flex-start-between"><div style="font-size:13px;"><strong>Ví dụ:</strong> <span class="hanzi">${esc(card.e)}</span></div><button type="button" data-speak="${esc(card.e)}" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button></div>` : ''}
                  </div>
                </div>
              </div>
            </div>
            <div class="flex-between">
              <button type="button" id="flash-prev" class="btn btn-lg">← Thẻ trước</button>
              <button type="button" data-master-key="${esc(key)}" class="master-btn btn btn-lg ${isM ? 'ok-bg text-ok' : ''}">${isM ? '✓ Đã thuộc từ này' : 'Đánh dấu đã thuộc'}</button>
              <button type="button" id="flash-next" class="btn btn-lg btn-primary">Thẻ tiếp →</button>
            </div>
          </div>
        `;
      }

      if (!filtered.length) return controls + `<div class="card text-muted" style="text-align:center;padding:32px;">Không tìm thấy từ vựng phù hợp.</div>`;

      return controls + `
        <div class="vocab-grid">
          ${filtered.map(v => {
            const key = `${lesson.id}::${v.h}`;
            const isM = !!state.mastered[key];
            return `
              <div class="card" style="padding:15px;display:flex;flex-direction:column;gap:8px;${isM ? 'border-color:var(--success);' : ''}">
                <div class="flex-start-between">
                  <div class="flex-row" style="align-items:baseline;">
                    <span class="hanzi" style="font-size:24px;font-weight:700;">${esc(v.h)}</span>
                    ${state.showPinyin ? `<span style="font-size:15px;">${renderCompactSyllables(v.sc, v.p)}</span>` : ''}
                    ${v.t ? `<span class="pos-tag">${esc(v.t)}</span>` : ''}
                  </div>
                  <div class="flex-row" style="flex-shrink:0;">
                    ${renderVocabAudioBtn(v, '')}
                    <button type="button" data-master-key="${esc(key)}" class="master-btn btn btn-sm ${isM ? 'ok-bg text-ok' : ''}">${isM ? '✓ Thuộc' : 'Học'}</button>
                  </div>
                </div>
                <div style="font-size:14px;font-weight:600;">${esc(v.m)}</div>
                ${v.sd ? `<div class="sub-card text-muted" style="font-size:12px;padding:6px 10px;">💡 ${esc(v.sd)}</div>` : ''}
                ${v.u ? `<p class="text-muted" style="margin:0;font-size:12px;">${esc(v.u)}</p>` : ''}
                ${v.e ? `
                  <div style="padding-top:8px;border-top:1px solid var(--border);" class="flex-start-between">
                    <span class="hanzi" style="font-size:12px;"><strong class="text-muted">VD:</strong> ${esc(v.e)}</span>
                    <button type="button" data-speak="${esc(v.e)}" title="Đọc câu ví dụ (TTS zh-CN)" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // ================= TAB 3: GRAMMAR =================
    function renderGrammarTab(lesson) {
      return `
        <div class="card-stack">
          <div class="flex-between">
            <span class="text-muted" style="font-size:12px;">Bật/tắt Pinyin cho các ví dụ ngữ pháp tiếng Trung:</span>
            ${renderPinyinInlineBtn()}
          </div>
          ${lesson.grm.map((g, i) => `
            <section class="card card-stack">
              <div class="section-head" style="justify-content:flex-start;">
                <span class="grammar-num">${i + 1}</span>
                <h3 style="margin:0;font-size:15px;font-weight:700;">${esc(g.title.replace(/^\d+\.\s*/, ''))}</h3>
              </div>
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${g.details.map((line, di) => {
                  const isFormula = /^(Cấu trúc|Công thức|Phân biệt|Lưu ý|Định nghĩa|Ý nghĩa)/i.test(line);
                  const hasZh = /[\u4e00-\u9fff]{2,}/.test(line);
                  const linePy = (g.dpy && g.dpy[di]) || '';
                  return `
                    <div class="${isFormula ? 'sub-card' : ''} flex-start-between" style="font-size:13px;${isFormula ? 'font-weight:500;' : 'padding-left:6px;'}">
                      <span class="hanzi ${state.showPinyin && linePy ? 'has-py' : ''}">${renderZhPy(line, linePy)}</span>
                      ${hasZh ? `<button type="button" data-speak="${esc(line)}" title="Đọc ví dụ tiếng Trung (TTS zh-CN)" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button>` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            </section>
          `).join('')}
        </div>
      `;
    }

    // ================= TAB 4: EXERCISES (7 TYPES) =================
    function renderExerciseTab(lesson) {
      const ex = lesson.ex;
      const types = [
        { id: 'd1', name: `1. Điền từ (${ex.d1.q.length})` },
        { id: 'd2', name: `2. Trắc nghiệm (${ex.d2.length})` },
        { id: 'd3', name: `3. Sắp xếp câu (${ex.d3.length})` },
        { id: 'd4', name: `4. Sửa lỗi sai (${ex.d4.length})` },
        { id: 'd5', name: `5. Dịch câu (${ex.d5.length})` },
        { id: 'd6', name: '6. Dịch Trung→Việt' },
        { id: 'd7', name: '7. Dịch Việt→Trung' }
      ];

      const subNav = `
        <div class="card flex-between" style="padding:10px 12px;gap:10px;">
          <div class="tab-strip" style="flex:1;min-width:0;">
            ${types.map(t => `<button type="button" data-extype="${t.id}" class="extype-btn pill ${state.exType === t.id ? 'active' : ''}">${t.name}</button>`).join('')}
          </div>
          ${renderPinyinInlineBtn()}
        </div>
      `;

      let content = '';
      if (state.exType === 'd1') content = renderD1(lesson);
      else if (state.exType === 'd2') content = renderD2(lesson);
      else if (state.exType === 'd3') content = renderD3(lesson);
      else if (state.exType === 'd4') content = renderD4(lesson);
      else if (state.exType === 'd5') content = renderD5(lesson);
      else if (state.exType === 'd6') content = renderDialogueTrans(lesson, 'd6', 'Dạng 6: Dịch đoạn hội thoại (Trung → Việt)');
      else if (state.exType === 'd7') content = renderDialogueTrans(lesson, 'd7', 'Dạng 7: Dịch đoạn hội thoại (Việt → Trung)');

      return subNav + content;
    }

    function renderExActionBar(lesson, type, scoreText) {
      return `
        <div class="card flex-between" style="padding:14px 16px;">
          <div style="font-size:13px;font-weight:600;">${scoreText}</div>
          <div class="flex-row">
            <button type="button" data-ex-action="reset" data-ext="${type}" class="ex-action-btn btn">Làm lại phần này</button>
            <button type="button" data-ex-action="reveal" data-ext="${type}" class="ex-action-btn btn">Hiện đáp án</button>
            <button type="button" data-ex-action="check" data-ext="${type}" class="ex-action-btn btn btn-primary">Chấm điểm</button>
          </div>
        </div>
      `;
    }

    function renderD1(lesson) {
      const store = getExStore(lesson.id, 'd1'), checked = isChecked(lesson.id, 'd1');
      const items = lesson.ex.d1.q, wb = lesson.ex.d1.wb;
      const usedWords = new Set();
      Object.values(store).forEach(v => { if (Array.isArray(v)) v.forEach(x => x && usedWords.add(x)); else if (v) usedWords.add(v); });
      let correctCount = 0;
      if (checked) items.forEach(q => { if (isD1Correct(q, store[q.n])) correctCount++; });

      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">Dạng 1: Điền từ vào chỗ trống</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Bấm vào chỗ trống để chọn vị trí, sau đó bấm một từ trong ngân hàng từ bên dưới (hoặc bấm lại chỗ trống để xóa).</p>
          </div>
          <div class="word-bank">
            ${wb.map(w => `
              <button type="button" data-wb-word="${esc(w.w)}" class="wb-chip hanzi ${usedWords.has(w.w) ? 'used' : ''} ${state.showPinyin && w.p ? 'chip-py' : ''}">
                ${state.showPinyin && w.p && w.p.trim().split(/\s+/).length === (w.w.match(/[\u4e00-\u9fff]/g) || []).length ? renderZhPy(w.w, w.p) : `${esc(w.w)}${state.showPinyin && w.p ? ` <span class="text-muted" style="font-size:12px;font-weight:400;">${esc(w.p)}</span>` : ''}`}
              </button>
            `).join('')}
          </div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${items.map(q => {
              const blanks = q.q.split(/_{3,}/), expectedParts = q.a.split('/').map(s => s.trim()).filter(Boolean);
              const userVal = store[q.n], userArr = Array.isArray(userVal) ? userVal : [userVal || ''];
              const ok = checked && isD1Correct(q, userVal);
              const qSyls = q.qpy ? String(q.qpy).trim().split(/\s+/).filter(Boolean) : [];
              const cursor = { i: 0 };

              let sentenceHtml = '';
              blanks.forEach((seg, bi) => {
                sentenceHtml += renderZhPyCursor(seg, qSyls, cursor);
                if (bi < blanks.length - 1) {
                  const val = userArr[bi] || '';
                  const isAct = state.activeSlot && state.activeSlot.qNum === q.n && state.activeSlot.blankIdx === bi;
                  const slotCls = checked
                    ? (normalizeZh(val) === normalizeZh(expectedParts[bi] || q.a) || (q.alt || []).map(normalizeZh).includes(normalizeZh(val)) ? 'slot-ok' : 'slot-bad')
                    : (isAct ? 'active-slot' : '');
                  sentenceHtml += `<button type="button" data-slot-q="${q.n}" data-slot-b="${bi}" class="blank-slot hanzi ${slotCls}">${val ? esc(val) : '______'}</button>`;
                }
              });

              let fullSent = (() => { let bi = 0; return q.q.replace(/_{3,}/g, () => expectedParts[bi++] || q.a); })();
              return `
                <div class="sub-card ${checked ? (ok ? 'ok-bg' : 'err-bg') : ''}" style="display:flex;flex-direction:column;gap:6px;">
                  <div class="hanzi ${state.showPinyin && q.qpy ? 'has-py' : ''}" style="font-size:15px;line-height:1.9;">
                    <span class="text-muted" style="font-size:12px;font-weight:700;margin-right:6px;">${q.n}.</span>${sentenceHtml}
                  </div>
                  ${checked ? `
                    <div class="flex-between" style="font-size:12px;">
                      <span class="${ok ? 'text-ok' : 'text-err'}" style="font-weight:600;">
                        ${ok ? '✓ Chính xác!' : `✗ Đáp án đúng: ${esc(q.a)} ${q.p ? '(' + esc(q.p) + ')' : ''}`}
                      </span>
                      <button type="button" data-speak="${esc(fullSent)}" class="speak-btn btn btn-sm">🔊 Nghe câu</button>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, 'd1', checked ? `Kết quả Dạng 1: ${correctCount} / ${items.length} câu đúng` : `Đã chọn ${items.filter(q => { const v = store[q.n]; return Array.isArray(v) ? v.some(Boolean) : !!v; }).length} / ${items.length} câu`)}
      `;
    }

    function renderD2(lesson) {
      const store = getExStore(lesson.id, 'd2'), checked = isChecked(lesson.id, 'd2'), items = lesson.ex.d2;
      let correctCount = 0;
      if (checked) items.forEach(q => { if (store[q.n] === q.a) correctCount++; });
      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">Dạng 2: Chọn đáp án đúng</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Chọn phương án phù hợp nhất để hoàn thiện câu tiếng Trung.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${items.map(q => {
              const sel = store[q.n] || '', ok = checked && sel === q.a;
              return `
                <div class="sub-card ${checked ? (ok ? 'ok-bg' : 'err-bg') : ''}" style="display:flex;flex-direction:column;gap:10px;">
                  <div class="hanzi ${state.showPinyin && q.qpy ? 'has-py' : ''}" style="font-size:15px;font-weight:500;">
                    <span class="text-muted" style="font-size:12px;font-weight:700;margin-right:6px;">${q.n}.</span>${renderZhPy(q.q, q.qpy)}
                  </div>
                  <div class="mcq-grid">
                    ${q.o.map(([k, txt, optPy]) => {
                      const isSel = sel === k, isRight = k === q.a;
                      let cls = '';
                      if (checked) { if (isRight) cls = 'ok-bg'; else if (isSel) cls = 'err-bg'; }
                      else if (isSel) cls = 'selected';
                      return `
                        <button type="button" data-mcq-q="${q.n}" data-mcq-opt="${k}" class="mcq-opt ${cls} ${state.showPinyin && optPy ? 'chip-py' : ''}">
                          <strong style="flex-shrink:0;">${k}.</strong><span class="hanzi">${renderZhPy(txt, optPy)}</span>
                        </button>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, 'd2', checked ? `Kết quả Dạng 2: ${correctCount} / ${items.length} câu đúng` : `Đã chọn ${Object.keys(store).length} / ${items.length} câu`)}
      `;
    }

    function renderD3(lesson) {
      const store = getExStore(lesson.id, 'd3'), checked = isChecked(lesson.id, 'd3'), items = lesson.ex.d3;
      let correctCount = 0;
      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">Dạng 3: Sắp xếp thành câu hoàn chỉnh</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Bấm lần lượt vào các mảnh từ để ghép thành câu đúng. Bấm vào mảnh đã ghép để đưa lại xuống dưới.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:14px;">
            ${items.map(q => {
              const picked = Array.isArray(store[q.n]) ? store[q.n] : [];
              const built = picked.map(idx => q.pts[idx]).join('');
              const ok = checked && normalizeZh(built) === normalizeZh(q.a);
              if (ok) correctCount++;
              return `
                <div class="sub-card ${checked ? (ok ? 'ok-bg' : 'err-bg') : ''}" style="display:flex;flex-direction:column;gap:10px;">
                  <div class="flex-between">
                    <span class="text-muted" style="font-size:12px;font-weight:700;">Câu ${q.n}</span>
                    <button type="button" data-reorder-clear="${q.n}" class="reorder-clear text-muted" style="font-size:12px;text-decoration:underline;">Xóa xếp lại</button>
                  </div>
                  <div class="reorder-tray">
                    ${picked.length ? picked.map((pIdx, pos) => {
                      const ptPy = (q.ppy && q.ppy[pIdx]) || '';
                      return `<button type="button" data-reorder-remove-q="${q.n}" data-reorder-pos="${pos}" class="reorder-placed hanzi ${state.showPinyin && ptPy ? 'chip-py' : ''}">${renderZhPy(q.pts[pIdx], ptPy)}</button>`;
                    }).join('') : `<span style="font-size:12px;color:var(--placeholder);padding:0 4px;">Bấm các thẻ từ bên dưới để ghép câu...</span>`}
                  </div>
                  <div class="flex-row">
                    ${q.pts.map((part, idx) => {
                      const ptPy = (q.ppy && q.ppy[idx]) || '';
                      return `<button type="button" data-reorder-add-q="${q.n}" data-reorder-idx="${idx}" ${picked.includes(idx) ? 'disabled' : ''} class="reorder-chip hanzi ${state.showPinyin && ptPy ? 'chip-py' : ''}">${renderZhPy(part, ptPy)}</button>`;
                    }).join('')}
                  </div>
                  ${checked ? `
                    <div class="flex-between" style="font-size:12px;">
                      <span class="hanzi ${ok ? 'text-ok' : 'text-err'} ${state.showPinyin && q.apy ? 'has-py' : ''}" style="font-weight:600;">${ok ? '✓ Chính xác!' : `✗ Đáp án đúng: ${renderZhPy(q.a, q.apy)}`}</span>
                      <button type="button" data-speak="${esc(q.a)}" class="speak-btn btn btn-sm">🔊</button>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, 'd3', checked ? `Kết quả Dạng 3: ${correctCount} / ${items.length} câu đúng` : `Đã ghép ${items.filter(q => (store[q.n] || []).length === q.pts.length).length} / ${items.length} câu`)}
      `;
    }

    function renderD4(lesson) {
      const store = getExStore(lesson.id, 'd4'), checked = isChecked(lesson.id, 'd4'), items = lesson.ex.d4;
      let correctCount = 0;
      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">Dạng 4: Tìm và sửa lỗi sai</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Mỗi câu có 1 lỗi ngữ pháp hoặc dùng từ. Ô nhập liệu đã điền sẵn câu gốc để bạn chỉnh sửa trực tiếp.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${items.map(q => {
              const val = store[q.n] !== undefined ? store[q.n] : q.w;
              const ok = checked && normalizeZh(val) === normalizeZh(q.a);
              if (ok) correctCount++;
              return `
                <div class="sub-card ${checked ? (ok ? 'ok-bg' : 'err-bg') : ''}" style="display:flex;flex-direction:column;gap:8px;">
                  <div style="font-size:12px;" class="text-muted"><strong>Câu ${q.n} (Câu sai):</strong> <span class="hanzi ${state.showPinyin && q.wpy ? 'has-py' : ''}" style="font-size:15px;color:var(--foreground);font-weight:500;">${renderZhPy(q.w, q.wpy)}</span></div>
                  <input type="text" data-d4-q="${q.n}" value="${esc(val)}" class="d4-input input-ctrl hanzi" style="width:100%;background:var(--card);" />
                  ${checked ? `
                    <div style="font-size:12px;display:flex;flex-direction:column;gap:4px;">
                      <div class="flex-between">
                        <span class="hanzi ${ok ? 'text-ok' : 'text-err'} ${state.showPinyin && q.apy ? 'has-py' : ''}" style="font-weight:600;">${ok ? '✓ Sửa chính xác!' : `✗ Câu đúng: ${renderZhPy(q.a, q.apy)}`}</span>
                        <button type="button" data-speak="${esc(q.a)}" class="speak-btn btn btn-sm">🔊</button>
                      </div>
                      ${q.exp ? `<div class="text-muted">💡 Giải thích: ${esc(q.exp)}</div>` : ''}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, 'd4', checked ? `Kết quả Dạng 4: ${correctCount} / ${items.length} câu đúng` : `Sửa trực tiếp vào ô văn bản rồi bấm Chấm điểm`)}
      `;
    }

    function renderD5(lesson) {
      const store = getExStore(lesson.id, 'd5'), checked = isChecked(lesson.id, 'd5'), items = lesson.ex.d5;
      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">Dạng 5: Dịch câu (Việt → Trung)</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Tự dịch sang chữ Hán sau đó bấm "Chấm điểm" hoặc "Hiện đáp án" để đối chiếu.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${items.map(q => {
              const val = store[q.n] || '', sim = checked ? calcCharOverlap(val, q.a) : 0;
              return `
                <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;">
                  <div style="font-size:14px;font-weight:500;"><span class="text-muted" style="font-size:12px;font-weight:700;margin-right:6px;">${q.n}.</span>${esc(q.vi)}</div>
                  <textarea rows="2" data-d5-q="${q.n}" placeholder="Nhập câu dịch tiếng Trung của bạn..." class="d5-input textarea-ctrl hanzi" style="background:var(--card);">${esc(val)}</textarea>
                  ${checked ? `
                    <div class="card" style="padding:10px 12px;font-size:12px;">
                      <div class="flex-between" style="margin-bottom:4px;">
                        <span style="font-weight:700;color:var(--primary);">Đáp án gợi ý ${val.trim() ? `(độ khớp ký tự: ${sim}%)` : ''}:</span>
                        <button type="button" data-speak="${esc(q.a)}" class="speak-btn btn btn-sm">🔊 Nghe</button>
                      </div>
                      <div class="hanzi ${state.showPinyin && q.apy ? 'has-py' : ''}" style="font-size:15px;font-weight:500;">${renderZhPy(q.a, q.apy)}</div>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, 'd5', checked ? 'Đã hiển thị đáp án gợi ý để đối chiếu' : `Đã viết ${items.filter(q => (store[q.n] || '').trim()).length} / ${items.length} câu`)}
      `;
    }

    function calcCharOverlap(a, b) {
      const na = normalizeZh(a), nb = normalizeZh(b);
      if (!na || !nb) return 0;
      const setB = new Set([...nb]);
      let match = 0;
      for (const ch of na) if (setB.has(ch)) match++;
      return Math.min(100, Math.round((match / Math.max(na.length, nb.length)) * 100));
    }

    function renderDialogueTrans(lesson, key, title) {
      const data = lesson.ex[key], store = getExStore(lesson.id, key), checked = isChecked(lesson.id, key), isZhSrc = key === 'd6';
      return `
        <section class="card card-stack">
          <div>
            <h3 style="margin:0;font-size:15px;font-weight:700;">${title}</h3>
            <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Dịch từng lượt hội thoại, sau đó bấm "Hiện đáp án" để so sánh cách diễn đạt tự nhiên nhất.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${data.s.map((line, i) => {
              const srcPy = isZhSrc && data.spy ? data.spy[i] : '';
              const ansPy = !isZhSrc && data.apy ? data.apy[i] : '';
              return `
                <div class="sub-card" style="display:flex;flex-direction:column;gap:8px;">
                  <div class="flex-start-between">
                    <div class="${isZhSrc ? 'hanzi' : ''} ${isZhSrc && state.showPinyin && srcPy ? 'has-py' : ''}" style="font-size:${isZhSrc ? '15px' : '14px'};font-weight:500;">${isZhSrc ? renderZhPy(line, srcPy) : esc(line)}</div>
                    ${isZhSrc ? `<button type="button" data-speak="${esc(line)}" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button>` : ''}
                  </div>
                  <textarea rows="2" data-dt-key="${key}" data-dt-idx="${i}" placeholder="${isZhSrc ? 'Nhập bản dịch tiếng Việt...' : 'Nhập bản dịch tiếng Trung...'}" class="dt-input textarea-ctrl ${isZhSrc ? '' : 'hanzi'}" style="background:var(--card);">${esc(store[i] || '')}</textarea>
                  ${checked && data.a[i] ? `
                    <div class="card" style="padding:10px 12px;font-size:12px;">
                      <div class="flex-between" style="margin-bottom:4px;">
                        <span style="font-weight:700;color:var(--primary);">Bản dịch mẫu:</span>
                        ${!isZhSrc ? `<button type="button" data-speak="${esc(data.a[i])}" class="speak-btn btn btn-sm">🔊</button>` : ''}
                      </div>
                      <div class="${isZhSrc ? '' : 'hanzi'} ${!isZhSrc && state.showPinyin && ansPy ? 'has-py' : ''}" style="font-size:${isZhSrc ? '13px' : '15px'};">${isZhSrc ? esc(data.a[i]) : renderZhPy(data.a[i], ansPy)}</div>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
        ${renderExActionBar(lesson, key, checked ? 'Đã mở bản dịch mẫu' : 'Hoàn thành bản dịch rồi bấm Hiện đáp án')}
      `;
    }

    // ================= TAB 5: MINI-TEST =================
    function createQuiz(lesson, scope) {
      const poolLessons = scope === 'all' ? LESSONS : (scope === 'level' ? LESSONS.filter(l => l.lv === lesson.lv) : [lesson]);
      const allVocab = poolLessons.flatMap(l => l.voc.map(v => ({ ...v, lessonName: `${l.lv} B${l.num}` })));
      const allMcq = poolLessons.flatMap(l => l.ex.d2.map(q => ({ ...q, lessonName: `${l.lv} B${l.num}` })));
      const questions = [];
      const nVoc = scope === 'all' ? 8 : 5, nMcq = scope === 'all' ? 7 : 5;

      [...allVocab].sort(() => Math.random() - 0.5).slice(0, nVoc).forEach((v, idx) => {
        const distractors = allVocab.filter(x => x.h !== v.h).sort(() => Math.random() - 0.5).slice(0, 3);
        const askZhToVi = idx % 2 === 0;
        const opts = [v, ...distractors].sort(() => Math.random() - 0.5);
        questions.push({
          id: `v-${idx}`, badge: `${v.lessonName} · Từ vựng`,
          prompt: askZhToVi ? `Nghĩa của từ “${v.h}” là gì?` : `Từ tiếng Trung nào mang nghĩa “${v.m}”?`,
          promptPy: askZhToVi ? v.p : '',
          promptZhOnly: askZhToVi ? v.h : '',
          speakText: v.h, audioSlice: v.at || null,
          options: opts.map((o, oi) => ({
            key: String.fromCharCode(65 + oi),
            label: askZhToVi ? o.m : o.h,
            optPy: askZhToVi ? '' : o.p,
            optSc: askZhToVi ? '' : o.sc,
            isCorrect: o.h === v.h
          })),
          chosen: null
        });
      });

      [...allMcq].sort(() => Math.random() - 0.5).slice(0, nMcq).forEach((m, idx) => {
        questions.push({
          id: `m-${idx}`, badge: `${m.lessonName} · Ngữ pháp & Vận dụng`,
          prompt: m.q, promptPy: m.qpy || '', speakText: '', audioSlice: null,
          options: m.o.map(([k, txt, optPy]) => ({ key: k, label: txt, optPy: optPy || '', isCorrect: k === m.a })),
          chosen: null
        });
      });

      const titleMap = {
        lesson: `Kiểm tra nhanh · ${lesson.lv} Bài ${lesson.num}`,
        level: `Đề kiểm tra cấp độ ${lesson.lv} (10 câu trộn toàn bộ cấp độ)`,
        all: 'Đề tổng hợp toàn bộ New HSK 3.0 (HSK 1 → HSK 4B · 15 câu)'
      };
      state.quiz = { scope, title: titleMap[scope], questions, submitted: false };
    }

    function renderQuizTab(lesson) {
      if (!state.quiz) {
        return `
          <section class="card" style="text-align:center;padding:32px 20px;display:flex;flex-direction:column;align-items:center;gap:14px;">
            <div class="brand-seal hanzi" style="width:48px;height:48px;font-size:22px;background:color-mix(in srgb, var(--primary) 14%, transparent);color:var(--primary);">测</div>
            <div style="max-width:480px;">
              <h3 style="margin:0;font-size:17px;font-weight:700;">Kiểm tra nhanh (Trộn ngẫu nhiên từ vựng & ngữ pháp)</h3>
              <p class="text-muted" style="margin:6px 0 0;font-size:13px;">Chọn phạm vi kiểm tra theo bài hiện tại, theo cả cấp độ ${lesson.lv}, hoặc tổng hợp cả 68 bài từ HSK 1 đến HSK 4B.</p>
            </div>
            <div class="flex-row" style="justify-content:center;">
              <button type="button" data-start-quiz="lesson" class="start-quiz-btn btn btn-lg btn-primary">Đề Bài ${lesson.num} (${lesson.lv})</button>
              <button type="button" data-start-quiz="level" class="start-quiz-btn btn btn-lg">Đề cấp độ ${lesson.lv}</button>
              <button type="button" data-start-quiz="all" class="start-quiz-btn btn btn-lg">Đề tổng hợp HSK 1→4B</button>
            </div>
          </section>
        `;
      }

      const qz = state.quiz;
      const right = qz.questions.filter(q => q.chosen && q.options.find(o => o.key === q.chosen)?.isCorrect).length;
      return `
        <section class="card card-stack">
          <div class="section-head">
            <div>
              <h3 style="margin:0;font-size:15px;font-weight:700;">${esc(qz.title)}</h3>
              <p class="text-muted" style="margin:2px 0 0;font-size:12px;">${qz.submitted ? `Kết quả: ${right} / ${qz.questions.length} câu đúng (${Math.round(right / qz.questions.length * 100)}%)` : 'Chọn đáp án cho từng câu rồi bấm Nộp bài'}</p>
            </div>
            <div class="flex-row">
              ${renderPinyinInlineBtn()}
              <button type="button" data-start-quiz="${qz.scope}" class="start-quiz-btn btn">Đề mới</button>
              ${!qz.submitted ? `<button type="button" id="submit-quiz-btn" class="btn btn-primary">Nộp bài</button>` : ''}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${qz.questions.map((q, qi) => {
              const selOpt = q.options.find(o => o.key === q.chosen);
              const isOk = qz.submitted && selOpt && selOpt.isCorrect;
              const promptRendered = q.promptZhOnly
                ? `${esc(q.prompt)}${state.showPinyin && q.promptPy ? ` <span class="text-muted" style="font-size:13px;">(${esc(q.promptPy)})</span>` : ''}`
                : renderZhPy(q.prompt, q.promptPy);
              return `
                <div class="sub-card ${qz.submitted ? (isOk ? 'ok-bg' : 'err-bg') : ''}" style="display:flex;flex-direction:column;gap:10px;">
                  <div class="flex-start-between">
                    <div>
                      <span class="pos-tag">${esc(q.badge)}</span>
                      <div class="hanzi ${!q.promptZhOnly && state.showPinyin && q.promptPy ? 'has-py' : ''}" style="font-size:15px;font-weight:500;margin-top:6px;">${qi + 1}. ${promptRendered}</div>
                    </div>
                    ${q.audioSlice && hasLocalAudio(q.audioSlice[0])
                      ? `<button type="button" data-slice-tid="${q.audioSlice[0]}" data-slice-s="${q.audioSlice[1]}" data-slice-e="${q.audioSlice[2]}" class="slice-play-btn btn btn-sm studio-badge" style="border-color:var(--success);flex-shrink:0;">🎙</button>`
                      : (q.speakText ? `<button type="button" data-speak="${esc(q.speakText)}" class="speak-btn btn btn-sm" style="flex-shrink:0;">🔊</button>` : '')}
                  </div>
                  <div class="quiz-grid">
                    ${q.options.map(o => {
                      let cls = '';
                      if (qz.submitted) { if (o.isCorrect) cls = 'ok-bg'; else if (q.chosen === o.key) cls = 'err-bg'; }
                      else if (q.chosen === o.key) cls = 'selected';
                      const optHtml = o.optSc
                        ? `${esc(o.label)}${state.showPinyin ? ` <span style="font-size:12px;">(${renderCompactSyllables(o.optSc, o.optPy)})</span>` : ''}`
                        : renderZhPy(o.label, o.optPy);
                      return `<button type="button" data-quiz-qi="${qi}" data-quiz-key="${o.key}" class="quiz-opt ${cls} ${!o.optSc && state.showPinyin && o.optPy ? 'chip-py' : ''}"><strong>${o.key}.</strong><span class="hanzi">${optHtml}</span></button>`;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      `;
    }

    // ================= GLOBAL DICTIONARY =================
    function renderDictionaryView() {
      const q = stripAccents(state.dictSearch);
      const allEntries = LESSONS.flatMap(l => l.voc.map(v => ({ ...v, lid: l.id, lv: l.lv, num: l.num, key: `${l.id}::${v.h}` })));
      const filtered = allEntries.filter(e => {
        if (state.dictLevel !== 'ALL' && e.lv !== state.dictLevel) return false;
        const m = !!state.mastered[e.key];
        if (state.dictFilter === 'mastered' && !m) return false;
        if (state.dictFilter === 'unmastered' && m) return false;
        if (!q) return true;
        return e.h.includes(state.dictSearch.trim()) || stripAccents(e.p).includes(q) || stripAccents(e.m).includes(q);
      });

      return `
        <section class="card card-stack">
          <div class="flex-between">
            <div>
              <h2 style="margin:0;font-size:18px;font-weight:700;">Từ điển toàn bộ New HSK 3.0 (HSK 1 → HSK 4B)</h2>
              <p class="text-muted" style="margin:2px 0 0;font-size:12px;">Tra cứu không dấu theo Pinyin (vd: <code>kaoya</code>, <code>qianzheng</code>), chữ Hán hoặc tiếng Việt.</p>
            </div>
            <span class="badge soft-badge">${filtered.length.toLocaleString('vi-VN')} / ${allEntries.length.toLocaleString('vi-VN')} từ</span>
          </div>
          ${renderToneLegend()}
          <div class="flex-row">
            <input id="dict-search-input" type="text" value="${esc(state.dictSearch)}" placeholder="Nhập chữ Hán, Pinyin hoặc nghĩa Việt..." class="input-ctrl" style="flex:1;min-width:200px;" />
            <select id="dict-level-select" class="select-ctrl">
              <option value="ALL" ${state.dictLevel==='ALL'?'selected':''}>Mọi cấp độ</option>
              <option value="HSK 1" ${state.dictLevel==='HSK 1'?'selected':''}>HSK 1</option>
              <option value="HSK 2" ${state.dictLevel==='HSK 2'?'selected':''}>HSK 2</option>
              <option value="HSK 3" ${state.dictLevel==='HSK 3'?'selected':''}>HSK 3</option>
              <option value="HSK 4A" ${state.dictLevel==='HSK 4A'?'selected':''}>HSK 4A</option>
              <option value="HSK 4B" ${state.dictLevel==='HSK 4B'?'selected':''}>HSK 4B</option>
            </select>
            <select id="dict-filter-select" class="select-ctrl">
              <option value="all" ${state.dictFilter==='all'?'selected':''}>Tất cả trạng thái</option>
              <option value="unmastered" ${state.dictFilter==='unmastered'?'selected':''}>Chưa thuộc</option>
              <option value="mastered" ${state.dictFilter==='mastered'?'selected':''}>Đã thuộc</option>
            </select>
          </div>
          <div class="table-wrap">
            <table class="dict-table">
              <thead>
                <tr>
                  <th>Chữ Hán</th>
                  <th>Pinyin (tách âm tiết)</th>
                  <th>Nghĩa tiếng Việt</th>
                  <th class="hide-sm-cell">Bài học</th>
                  <th style="text-align:right;">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.slice(0, 120).map(e => {
                  const isM = !!state.mastered[e.key];
                  return `
                    <tr>
                      <td class="hanzi" style="font-size:18px;font-weight:700;white-space:nowrap;">${esc(e.h)}</td>
                      <td style="white-space:nowrap;">${renderCompactSyllables(e.sc, e.p)}</td>
                      <td>
                        <div style="font-weight:500;">${esc(e.m)}</div>
                        ${e.sd ? `<div class="text-muted" style="font-size:12px;">💡 ${esc(e.sd)}</div>` : ''}
                      </td>
                      <td class="hide-sm-cell" style="white-space:nowrap;">
                        <button type="button" data-jump-lesson="${e.lid}" class="jump-lesson-btn badge ${lvBadgeClass(e.lv)}">${e.lv} · B${e.num}</button>
                      </td>
                      <td style="text-align:right;white-space:nowrap;">
                        ${renderVocabAudioBtn(e, '')}
                        <button type="button" data-master-key="${esc(e.key)}" class="master-btn btn btn-sm ${isM ? 'ok-bg text-ok' : ''}">${isM ? '✓' : 'Học'}</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
            ${filtered.length > 120 ? `<div class="text-muted" style="font-size:12px;text-align:center;padding-top:12px;">Đang hiển thị 120 / ${filtered.length.toLocaleString('vi-VN')} kết quả. Hãy nhập từ khóa hoặc lọc cấp độ để xem thêm.</div>` : ''}
          </div>
        </section>
      `;
    }

    function renderAll() { syncHeaderButtons(); renderSidebar(); renderWorkspace(); }

    function toggleDrawer(open) {
      document.getElementById('sidebar').classList.toggle('is-open', open);
      document.getElementById('drawer-backdrop').classList.toggle('hidden', !open);
    }

    // ================= EVENTS =================
    document.getElementById('mobile-menu-btn').addEventListener('click', () => toggleDrawer(true));
    document.getElementById('close-drawer-btn').addEventListener('click', () => toggleDrawer(false));
    document.getElementById('drawer-backdrop').addEventListener('click', () => toggleDrawer(false));

    document.getElementById('toggle-theme-btn').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark'; saveState(); applyTheme();
    });
    document.getElementById('toggle-pinyin-btn').addEventListener('click', () => { state.showPinyin = !state.showPinyin; saveState(); renderAll(); });
    document.getElementById('toggle-tone-btn').addEventListener('click', () => { state.toneColors = !state.toneColors; saveState(); renderAll(); });
    document.getElementById('toggle-speed-btn').addEventListener('click', () => {
      state.speechRate = state.speechRate === 1.0 ? 0.75 : 1.0;
      studioAudio.playbackRate = state.speechRate;
      saveState(); syncHeaderButtons();
      toast(`Tốc độ phát: ${state.speechRate === 0.75 ? '0.75x (Chậm dễ nghe thanh điệu)' : '1.0x (Chuẩn)'}`);
    });
    document.getElementById('voice-select').addEventListener('change', (e) => {
      state.selectedVoiceURI = e.target.value; saveState(); toast('Đã đổi giọng đọc Phổ thông (zh-CN).');
    });
    document.getElementById('open-dict-btn').addEventListener('click', () => {
      state.activeView = state.activeView === 'dict' ? 'lesson' : 'dict'; renderAll();
    });

    document.addEventListener('click', (e) => {
      const studioBtn = e.target.closest('.studio-play-btn');
      if (studioBtn) { e.stopPropagation(); playStudioTrack(studioBtn.dataset.studioTrack, studioBtn.dataset.studioTitle); return; }

      const sliceBtn = e.target.closest('.slice-play-btn');
      if (sliceBtn) { e.stopPropagation(); playStudioSlice(sliceBtn.dataset.sliceTid, sliceBtn.dataset.sliceS, sliceBtn.dataset.sliceE); return; }

      const speakBtn = e.target.closest('.speak-btn');
      if (speakBtn) { e.stopPropagation(); speakZh(speakBtn.dataset.speak); return; }

      const lvBtn = e.target.closest('.level-btn');
      if (lvBtn) { state.levelFilter = lvBtn.dataset.level; renderSidebar(); return; }

      const lessonBtn = e.target.closest('.lesson-item');
      if (lessonBtn) {
        state.lessonId = lessonBtn.dataset.lessonId; state.activeView = 'lesson';
        state.flashIdx = 0; state.flashFlipped = false; state.activeSlot = null; state.quiz = null;
        saveState(); toggleDrawer(false); renderAll(); window.scrollTo({ top: 0, behavior: 'smooth' }); return;
      }

      const jumpBtn = e.target.closest('.jump-lesson-btn');
      if (jumpBtn) { state.lessonId = jumpBtn.dataset.jumpLesson; state.activeView = 'lesson'; state.tab = 'vocab'; saveState(); renderAll(); return; }

      const tabBtn = e.target.closest('.tab-btn');
      if (tabBtn) { state.tab = tabBtn.dataset.tab; renderWorkspace(); return; }

      if (e.target.closest('#toggle-trans-btn')) { state.showTranslations = !state.showTranslations; renderWorkspace(); return; }
      if (e.target.closest('.inline-pinyin-toggle')) { state.showPinyin = !state.showPinyin; saveState(); renderAll(); return; }

      const vmBtn = e.target.closest('.vmode-btn');
      if (vmBtn) { state.vocabMode = vmBtn.dataset.vmode; state.flashFlipped = false; renderWorkspace(); return; }

      if (e.target.closest('#flashcard-el')) {
        state.flashFlipped = !state.flashFlipped;
        document.getElementById('flashcard-el').classList.toggle('is-flipped', state.flashFlipped); return;
      }
      if (e.target.closest('#flash-prev')) {
        const l = getLesson(); state.flashIdx = (state.flashIdx - 1 + l.voc.length) % l.voc.length; state.flashFlipped = false; renderWorkspace(); return;
      }
      if (e.target.closest('#flash-next')) {
        const l = getLesson(); state.flashIdx = (state.flashIdx + 1) % l.voc.length; state.flashFlipped = false; renderWorkspace(); return;
      }

      const mBtn = e.target.closest('.master-btn');
      if (mBtn) { const k = mBtn.dataset.masterKey; state.mastered[k] = !state.mastered[k]; saveState(); renderSidebar(); renderWorkspace(); return; }

      const extBtn = e.target.closest('.extype-btn');
      if (extBtn) { state.exType = extBtn.dataset.extype; state.activeSlot = null; renderWorkspace(); return; }

      const slotBtn = e.target.closest('.blank-slot');
      if (slotBtn) {
        const lesson = getLesson(); if (isChecked(lesson.id, 'd1')) return;
        const qNum = Number(slotBtn.dataset.slotQ), bIdx = Number(slotBtn.dataset.slotB);
        const store = getExStore(lesson.id, 'd1');
        const cur = Array.isArray(store[qNum]) ? [...store[qNum]] : [store[qNum] || ''];
        if (cur[bIdx]) { cur[bIdx] = ''; store[qNum] = cur; saveState(); }
        state.activeSlot = { qNum, blankIdx: bIdx }; renderWorkspace(); return;
      }

      const wbBtn = e.target.closest('.wb-chip');
      if (wbBtn) {
        const lesson = getLesson(); if (isChecked(lesson.id, 'd1')) return;
        const word = wbBtn.dataset.wbWord, store = getExStore(lesson.id, 'd1');
        let target = state.activeSlot;
        if (!target) {
          for (const q of lesson.ex.d1.q) {
            const numBlanks = Math.max(1, q.q.split(/_{3,}/).length - 1);
            const arr = Array.isArray(store[q.n]) ? store[q.n] : [store[q.n] || ''];
            for (let b = 0; b < numBlanks; b++) { if (!arr[b]) { target = { qNum: q.n, blankIdx: b }; break; } }
            if (target) break;
          }
        }
        if (target) {
          const arr = Array.isArray(store[target.qNum]) ? [...store[target.qNum]] : [store[target.qNum] || ''];
          arr[target.blankIdx] = word; store[target.qNum] = arr; state.activeSlot = null; saveState(); renderWorkspace();
        }
        return;
      }

      const mcqBtn = e.target.closest('.mcq-opt');
      if (mcqBtn) {
        const lesson = getLesson(); if (isChecked(lesson.id, 'd2')) return;
        getExStore(lesson.id, 'd2')[Number(mcqBtn.dataset.mcqQ)] = mcqBtn.dataset.mcqOpt; saveState(); renderWorkspace(); return;
      }

      const rAdd = e.target.closest('.reorder-chip');
      if (rAdd) {
        const lesson = getLesson(); if (isChecked(lesson.id, 'd3')) return;
        const qNum = Number(rAdd.dataset.reorderAddQ), idx = Number(rAdd.dataset.reorderIdx), store = getExStore(lesson.id, 'd3');
        if (!Array.isArray(store[qNum])) store[qNum] = [];
        if (!store[qNum].includes(idx)) store[qNum].push(idx);
        saveState(); renderWorkspace(); return;
      }
      const rRem = e.target.closest('.reorder-placed');
      if (rRem) {
        const lesson = getLesson(); if (isChecked(lesson.id, 'd3')) return;
        const store = getExStore(lesson.id, 'd3');
        if (Array.isArray(store[Number(rRem.dataset.reorderRemoveQ)])) store[Number(rRem.dataset.reorderRemoveQ)].splice(Number(rRem.dataset.reorderPos), 1);
        saveState(); renderWorkspace(); return;
      }
      const rClr = e.target.closest('.reorder-clear');
      if (rClr) {
        const lesson = getLesson(); getExStore(lesson.id, 'd3')[Number(rClr.dataset.reorderClear)] = [];
        setChecked(lesson.id, 'd3', false); renderWorkspace(); return;
      }

      const actBtn = e.target.closest('.ex-action-btn');
      if (actBtn) {
        const lesson = getLesson(), type = actBtn.dataset.ext, action = actBtn.dataset.exAction;
        if (action === 'check' || action === 'reveal') {
          setChecked(lesson.id, type, true); renderSidebar(); renderWorkspace();
          toast(action === 'check' ? 'Đã chấm điểm!' : 'Đã hiển thị toàn bộ đáp án để đối chiếu.');
        } else if (action === 'reset') {
          if (state.exAnswers[lesson.id]) state.exAnswers[lesson.id][type] = {};
          setChecked(lesson.id, type, false); state.activeSlot = null; renderSidebar(); renderWorkspace();
          toast('Đã đặt lại phần bài tập này.');
        }
        return;
      }

      const sqBtn = e.target.closest('.start-quiz-btn');
      if (sqBtn) { createQuiz(getLesson(), sqBtn.dataset.startQuiz); renderWorkspace(); return; }

      const qOpt = e.target.closest('.quiz-opt');
      if (qOpt && state.quiz && !state.quiz.submitted) {
        state.quiz.questions[Number(qOpt.dataset.quizQi)].chosen = qOpt.dataset.quizKey; renderWorkspace(); return;
      }
      if (e.target.closest('#submit-quiz-btn') && state.quiz) { state.quiz.submitted = true; renderWorkspace(); return; }
    });

    document.addEventListener('input', (e) => {
      if (e.target.id === 'lesson-search-input') { state.lessonSearch = e.target.value; renderSidebar(); return; }
      if (e.target.id === 'vocab-search-input') {
        state.vocabSearch = e.target.value; renderWorkspace();
        const el = document.getElementById('vocab-search-input'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        return;
      }
      if (e.target.id === 'dict-search-input') {
        state.dictSearch = e.target.value; renderWorkspace();
        const el = document.getElementById('dict-search-input'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        return;
      }
      if (e.target.classList.contains('d4-input')) { getExStore(getLesson().id, 'd4')[Number(e.target.dataset.d4Q)] = e.target.value; saveState(); return; }
      if (e.target.classList.contains('d5-input')) { getExStore(getLesson().id, 'd5')[Number(e.target.dataset.d5Q)] = e.target.value; saveState(); return; }
      if (e.target.classList.contains('dt-input')) { getExStore(getLesson().id, e.target.dataset.dtKey)[Number(e.target.dataset.dtIdx)] = e.target.value; saveState(); }
    });

    document.addEventListener('change', (e) => {
      if (e.target.id === 'vocab-filter-select') { state.vocabFilter = e.target.value; renderWorkspace(); }
      if (e.target.id === 'dict-level-select') { state.dictLevel = e.target.value; renderWorkspace(); }
      if (e.target.id === 'dict-filter-select') { state.dictFilter = e.target.value; renderWorkspace(); }
    });

    document.addEventListener('keydown', (e) => {
      if (state.activeView === 'lesson' && state.tab === 'vocab' && state.vocabMode === 'flashcard') {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        if (e.code === 'Space') {
          e.preventDefault(); state.flashFlipped = !state.flashFlipped;
          const fc = document.getElementById('flashcard-el'); if (fc) fc.classList.toggle('is-flipped', state.flashFlipped);
        } else if (e.code === 'ArrowRight') {
          const l = getLesson(); state.flashIdx = (state.flashIdx + 1) % l.voc.length; state.flashFlipped = false; renderWorkspace();
        } else if (e.code === 'ArrowLeft') {
          const l = getLesson(); state.flashIdx = (state.flashIdx - 1 + l.voc.length) % l.voc.length; state.flashFlipped = false; renderWorkspace();
        }
      }
    });

    renderAll();
  } catch (err) {
    showFatal(err);
  }
})();
