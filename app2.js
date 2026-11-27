
    // --- SOUND SYNTHESIS ---
    let soundEnabled = true;
    let audioCtx = null;

    function initAudio() {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
    }

    function toggleSound() {
      soundEnabled = !soundEnabled;
      document.getElementById('soundIconOn').classList.toggle('hidden', !soundEnabled);
      document.getElementById('soundIconOff').classList.toggle('hidden', soundEnabled);
    }

    function playSound(type) {
      if (!soundEnabled) return;
      initAudio();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;

      if (type === 'correct') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.08); // E5
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'incorrect') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.setValueAtTime(180, now + 0.09);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.22);
      } else if (type === 'click') {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(600, now);
        osc.frequency.exponentialRampToValueAtTime(300, now + 0.03);
        gain.gain.setValueAtTime(0.03, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.03);
      }
    }

    // --- APP STATE ---
    let pendingCategory = 'animals';
    let currentQuizPool = [];
    let currentIndex = 0;
    let currentMode = 'typing'; // 'typing' or 'multiple'
    let userAnswers = []; // stores { question, userInput, selectedOption, isCorrect, mode }
    let currentFilter = 'all'; 

    const categoryNamesMap = { 
      animals: "動物",
      jobs: "職業",
      buildings: "建物・場所",
      kitchen: "台所・料理",
      livingroom: "リビング・部屋",
      pronouns: "代名詞・人称", 
      verbs: "基本動詞", 
      nouns: "基本名詞", 
      adjectives: "形容詞・状態",
      connectors: "接続詞・副詞・疑問詞",
      bodyparts: "体の部位"
    };

    // --- PERSISTENCE: PROGRESS ---
    const PROGRESS_STORAGE_KEY = 'vnVocab_progress_v1';

    function loadProgress() {
      try {
        return JSON.parse(localStorage.getItem(PROGRESS_STORAGE_KEY)) || {};
      } catch (e) {
        return {};
      }
    }

    function saveProgress() {
      try {
        localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progressData));
      } catch (e) { /* storage unavailable, fail silently */ }
    }

    let progressData = loadProgress();
    let currentCategoryKey = 'animals';
    let currentMistakesOnly = false;

    // --- PERSISTENCE: CUSTOM FOLDERS ---
    const FOLDERS_STORAGE_KEY = 'vnVocab_customFolders_v1';

    function loadFolders() {
      try {
        return JSON.parse(localStorage.getItem(FOLDERS_STORAGE_KEY)) || [];
      } catch (e) {
        return [];
      }
    }

    function saveFolders() {
      try {
        localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(customFolders));
      } catch (e) { /* storage unavailable, fail silently */ }
    }

    let customFolders = loadFolders();

    // --- SHARED HELPERS: labels & word pools across built-in categories and folders ---
    function getCategoryLabel(key) {
      if (categoryNamesMap[key]) return categoryNamesMap[key];
      if (key && key.indexOf('folder_') === 0) {
        const f = customFolders.find(x => ('folder_' + x.id) === key);
        if (f) return f.name;
      }
      return key || 'カテゴリー';
    }

    function getPoolForKey(key) {
      if (key && key.indexOf('folder_') === 0) {
        const fid = key.slice('folder_'.length);
        const f = customFolders.find(x => x.id === fid);
        return f ? f.words : [];
      }
      return rawQuestions.filter(q => q.category === key);
    }

    function getDistractorPool(q) {
      let pool = getPoolForKey(q.category).filter(item => item.answer !== q.answer);
      if (pool.length < 3) {
        const extra = rawQuestions.filter(item => item.answer !== q.answer);
        pool = pool.concat(extra);
      }
      return pool;
    }

    function clearAllGeneratedChoices() {
      rawQuestions.forEach(q => delete q._generatedChoices);
      customFolders.forEach(f => f.words.forEach(q => delete q._generatedChoices));
    }

    function parseBulkWords(text) {
      if (!text) return [];
      const cleaned = text.replace(/[【】]/g, '').replace(/\n+/g, ';');
      return cleaned.split(';')
        .map(e => e.trim())
        .filter(Boolean)
        .map(entry => {
          const idx = entry.indexOf(',');
          if (idx === -1) return null;
          const vn = entry.slice(0, idx).trim();
          const jp = entry.slice(idx + 1).trim();
          if (!vn || !jp) return null;
          return { vn, jp };
        })
        .filter(Boolean);
    }

    // --- PERSISTENCE: IN-PROGRESS QUIZ (RESUME) ---
    const INPROGRESS_STORAGE_KEY = 'vnVocab_inProgress_v1';

    function loadInProgressMap() {
      try {
        return JSON.parse(localStorage.getItem(INPROGRESS_STORAGE_KEY)) || {};
      } catch (e) {
        return {};
      }
    }

    function saveInProgressMap(map) {
      try {
        localStorage.setItem(INPROGRESS_STORAGE_KEY, JSON.stringify(map));
      } catch (e) { /* storage unavailable, fail silently */ }
    }

    function inProgressKey(categoryKey, mistakesOnly) {
      return `${categoryKey}::${mistakesOnly ? 'mistakes' : 'full'}`;
    }

    function getInProgressSnapshot(categoryKey, mistakesOnly) {
      const map = loadInProgressMap();
      return map[inProgressKey(categoryKey, mistakesOnly)] || null;
    }

    function clearInProgressSnapshot(categoryKey, mistakesOnly) {
      const map = loadInProgressMap();
      const key = inProgressKey(categoryKey, mistakesOnly);
      if (map[key]) {
        delete map[key];
        saveInProgressMap(map);
      }
    }

    function saveCurrentProgressSnapshot() {
      if (!currentQuizPool || !currentQuizPool.length) return;
      // Don't save a snapshot for a quiz that's already fully answered (nothing to resume)
      if (userAnswers.every(a => a !== null)) return;

      const map = loadInProgressMap();
      map[inProgressKey(currentCategoryKey, currentMistakesOnly)] = {
        categoryKey: currentCategoryKey,
        mistakesOnly: currentMistakesOnly,
        mode: currentMode,
        poolIds: currentQuizPool.map(q => q.id),
        currentIndex,
        answers: userAnswers.map(a => a ? {
          userInput: a.userInput,
          selectedOption: a.selectedOption,
          isCorrect: a.isCorrect,
          mode: a.mode
        } : null),
        generatedChoices: currentQuizPool.map(q => q._generatedChoices || null)
      };
      saveInProgressMap(map);
    }

    function findWordById(id) {
      let found = rawQuestions.find(q => q.id === id);
      if (!found) {
        for (const f of customFolders) {
          found = f.words.find(w => w.id === id);
          if (found) break;
        }
      }
      return found;
    }

    function resumeQuiz(snapshot) {
      const pool = snapshot.poolIds.map(id => findWordById(id)).filter(Boolean);
      if (!pool.length) {
        clearInProgressSnapshot(snapshot.categoryKey, snapshot.mistakesOnly);
        showHomeView();
        return;
      }

      pool.forEach((q, i) => {
        const choices = snapshot.generatedChoices && snapshot.generatedChoices[i];
        if (choices) {
          q._generatedChoices = choices;
        } else {
          delete q._generatedChoices;
        }
      });

      currentQuizPool = pool;
      currentCategoryKey = snapshot.categoryKey;
      currentMistakesOnly = !!snapshot.mistakesOnly;
      currentMode = snapshot.mode;
      currentIndex = Math.min(snapshot.currentIndex || 0, pool.length - 1);
      userAnswers = pool.map((q, i) => {
        const a = snapshot.answers && snapshot.answers[i];
        return a ? { question: q, userInput: a.userInput, selectedOption: a.selectedOption, isCorrect: a.isCorrect, mode: a.mode } : null;
      });

      const catText = getCategoryLabel(currentCategoryKey);
      const modeText = currentMode === 'typing' ? 'タイピング' : '4択選択';
      const mistakesTag = currentMistakesOnly ? ' ・間違えた単語のみ' : '';
      document.getElementById('categorySubtitle').textContent = `${catText}${mistakesTag} [${modeText}] (${currentQuizPool.length}問)`;

      document.getElementById('homeScreen').classList.add('hidden');
      document.getElementById('resultScreen').classList.add('hidden');
      document.getElementById('quizScreen').classList.remove('hidden');

      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // --- RESUME CHOICE MODAL ---
    let pendingResumeSnapshot = null;
    let pendingResumeStartFreshAction = null;

    function openResumeChoiceModal(snapshot, startFreshAction) {
      playSound('click');
      pendingResumeSnapshot = snapshot;
      pendingResumeStartFreshAction = startFreshAction;
      const catName = getCategoryLabel(snapshot.categoryKey);
      document.getElementById('resumeCategoryName').textContent = catName;
      document.getElementById('resumeModalOverlay').classList.remove('hidden');
    }

    function closeResumeChoiceModal() {
      playSound('click');
      document.getElementById('resumeModalOverlay').classList.add('hidden');
      pendingResumeSnapshot = null;
      pendingResumeStartFreshAction = null;
    }

    function chooseResumeContinue() {
      playSound('click');
      const snap = pendingResumeSnapshot;
      document.getElementById('resumeModalOverlay').classList.add('hidden');
      pendingResumeSnapshot = null;
      pendingResumeStartFreshAction = null;
      if (snap) resumeQuiz(snap);
    }

    function chooseResumeFresh() {
      playSound('click');
      const snap = pendingResumeSnapshot;
      const startFreshAction = pendingResumeStartFreshAction;
      document.getElementById('resumeModalOverlay').classList.add('hidden');
      pendingResumeSnapshot = null;
      pendingResumeStartFreshAction = null;
      if (snap) clearInProgressSnapshot(snap.categoryKey, snap.mistakesOnly);
      if (startFreshAction) startFreshAction();
    }

    function escapeHtml(str) {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }

    // --- DUPLICATE CHECK: search & detect repeated words within the user's custom folders ---
    // Only checks words the user has added to "マイフォルダ" - built-in categories are excluded.
    // Matching keeps Vietnamese accent marks intact (case-insensitive, trimmed only).

    function normalizeExact(str) {
      return str ? str.trim().toLowerCase().replace(/\s+/g, ' ') : '';
    }

    function getAllFolderWordsFlat() {
      const all = [];
      customFolders.forEach(f => {
        f.words.forEach(w => {
          all.push({ id: w.id, jp: w.jp, answer: w.answer, folderId: f.id, folderName: f.name });
        });
      });
      return all;
    }

    function buildDuplicateGroups() {
      const all = getAllFolderWordsFlat();
      const map = {};
      all.forEach(w => {
        const key = normalizeExact(w.answer);
        if (!key) return;
        if (!map[key]) map[key] = [];
        map[key].push(w);
      });
      return map;
    }

    function renderDupTab() {
      const searchInput = document.getElementById('dupSearchInput');
      const listEl = document.getElementById('dupResultsList');
      const countEl = document.getElementById('dupCount');
      if (!listEl) return;

      const query = searchInput ? searchInput.value.trim() : '';
      const map = buildDuplicateGroups();
      const dupKeys = Object.keys(map).filter(k => map[k].length > 1);
      if (countEl) countEl.textContent = dupKeys.length;

      let keysToShow;
      let emptyMessage;

      if (query) {
        const normQuery = normalizeExact(query);
        const lowerQuery = query.toLowerCase();
        keysToShow = Object.keys(map).filter(k =>
          k.includes(normQuery) || map[k].some(w => w.jp.toLowerCase().includes(lowerQuery))
        );
        emptyMessage = '該当する単語が見つかりません。';
      } else {
        keysToShow = dupKeys;
        emptyMessage = 'マイフォルダ内に重複している単語は見つかりませんでした。';
      }

      if (!keysToShow.length) {
        listEl.innerHTML = `<p class="text-xs text-zinc-400 font-bold text-center py-8">${emptyMessage}</p>`;
        return;
      }

      keysToShow.sort((a, b) => map[b].length - map[a].length);

      listEl.innerHTML = keysToShow.map(k => {
        const items = map[k];
        const isDup = items.length > 1;
        const rows = items.map(w => `
          <div class="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-white border border-zinc-200">
            <span class="text-xs font-bold text-zinc-700 truncate">${escapeHtml(w.jp)} <span class="text-zinc-300 mx-1">→</span> ${escapeHtml(w.answer)}</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500 border border-zinc-200">${escapeHtml(w.folderName)}</span>
              <button onclick="deleteDupWord('${w.folderId}', '${w.id}')" class="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-rose-700 transition-colors" title="削除">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>
          </div>
        `).join('');
        return `
          <div class="rounded-xl border ${isDup ? 'border-rose-300 bg-rose-50/50' : 'border-zinc-200 bg-zinc-50'} p-2.5 space-y-1.5 animate-fade-in">
            ${isDup ? `<div class="text-[10px] font-black text-rose-700 uppercase tracking-wide px-0.5">重複 &times; ${items.length}</div>` : ''}
            ${rows}
          </div>
        `;
      }).join('');
    }

    function deleteDupWord(folderId, wordId) {
      deleteFolderWord(folderId, wordId);
      renderDupTab();
    }

    // --- CATEGORY WORD LIST MODAL (preview all words before practicing) ---
    // Also reused, in "folder" mode, as the folder word editor (bulk add + delete).
    let currentWordListCategory = null;
    let currentWordListMode = 'builtin'; // 'builtin' | 'folder'
    let currentWordListFolderId = null;

    function wordListRowHtml(q, editable) {
      return `
        <div class="flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl bg-zinc-50 border border-zinc-200 hover:border-zinc-300 hover:bg-white transition-colors animate-fade-in">
          <div class="text-sm min-w-0 truncate">
            <span class="font-extrabold text-zinc-700">${escapeHtml(q.jp)}</span>
            <span class="text-zinc-400 mx-1.5">→</span>
            <span class="font-bold text-zinc-600">${escapeHtml(q.answer)}</span>
          </div>
          ${editable ? `
          <button onclick="deleteFolderWord('${currentWordListFolderId}', '${q.id}')" class="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-700 transition-colors shrink-0" title="削除">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>` : ''}
        </div>
      `;
    }

    function openWordListModal(categoryFilter) {
      playSound('click');
      currentWordListMode = 'builtin';
      currentWordListFolderId = null;
      currentWordListCategory = categoryFilter;
      const overlay = document.getElementById('wordListModalOverlay');
      if (!overlay) return;
      const catName = getCategoryLabel(categoryFilter);
      document.getElementById('wordListModalTitle').textContent = catName + ' 一覧';
      const bulkSection = document.getElementById('wordListBulkAddSection');
      if (bulkSection) bulkSection.classList.add('hidden');
      const editBtn = document.getElementById('wordListEditFolderBtn');
      if (editBtn) editBtn.classList.add('hidden');
      const searchInput = document.getElementById('wordListModalSearch');
      if (searchInput) searchInput.value = '';
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
      renderWordListModal();
      if (searchInput) searchInput.focus();
    }

    function openFolderWordsModal(folderId) {
      playSound('click');
      const folder = customFolders.find(f => f.id === folderId);
      if (!folder) return;
      currentWordListMode = 'folder';
      currentWordListFolderId = folderId;
      currentWordListCategory = 'folder_' + folderId;
      const overlay = document.getElementById('wordListModalOverlay');
      if (!overlay) return;
      document.getElementById('wordListModalTitle').textContent = folder.name + ' 一覧';
      const bulkSection = document.getElementById('wordListBulkAddSection');
      if (bulkSection) bulkSection.classList.remove('hidden');
      const editBtn = document.getElementById('wordListEditFolderBtn');
      if (editBtn) editBtn.classList.remove('hidden');
      const bulkInput = document.getElementById('wordListBulkInput');
      if (bulkInput) bulkInput.value = '';
      const bulkError = document.getElementById('wordListBulkError');
      if (bulkError) bulkError.classList.add('hidden');
      const searchInput = document.getElementById('wordListModalSearch');
      if (searchInput) searchInput.value = '';
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
      renderWordListModal();
      if (searchInput) searchInput.focus();
    }

    function closeWordListModal() {
      playSound('click');
      const overlay = document.getElementById('wordListModalOverlay');
      if (!overlay) return;
      overlay.classList.add('hidden');
      overlay.classList.remove('flex');
    }

    function renderWordListModal() {
      const listEl = document.getElementById('wordListModalList');
      if (!listEl || !currentWordListCategory) return;

      const isFolder = currentWordListMode === 'folder';
      const words = isFolder ? getPoolForKey(currentWordListCategory) : rawQuestions.filter(q => q.category === currentWordListCategory);
      const searchInput = document.getElementById('wordListModalSearch');
      const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
      const filtered = query
        ? words.filter(q => q.jp.toLowerCase().includes(query) || q.answer.toLowerCase().includes(query))
        : words;

      const countEl = document.getElementById('wordListModalCount');
      if (countEl) countEl.textContent = filtered.length;

      if (!filtered.length) {
        listEl.innerHTML = `<p class="text-sm text-zinc-400 font-bold text-center py-12">${isFolder ? 'まだ単語が登録されていません。上のフォームから追加してください。' : '該当する単語が見つかりません。'}</p>`;
      } else {
        listEl.innerHTML = filtered.map(q => wordListRowHtml(q, isFolder)).join('');
      }
    }

    function addBulkWordsToCurrentFolder() {
      if (currentWordListMode !== 'folder' || !currentWordListFolderId) return;
      playSound('click');
      const folder = customFolders.find(f => f.id === currentWordListFolderId);
      const textarea = document.getElementById('wordListBulkInput');
      const errorEl = document.getElementById('wordListBulkError');
      if (!folder || !textarea) return;

      const parsed = parseBulkWords(textarea.value);
      if (!parsed.length) {
        if (errorEl) {
          errorEl.textContent = '正しい形式で入力してください。例: con chó,犬;con mèo,猫';
          errorEl.classList.remove('hidden');
        }
        return;
      }
      if (errorEl) errorEl.classList.add('hidden');

      parsed.forEach(p => {
        folder.words.push({
          id: 'folder_' + folder.id + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000000),
          category: 'folder_' + folder.id,
          categoryLabel: folder.name,
          jp: p.jp,
          answer: p.vn,
          altAnswers: []
        });
      });

      saveFolders();
      textarea.value = '';
      renderWordListModal();
      renderFolders();
    }

    function deleteFolderWord(folderId, wordId) {
      playSound('click');
      const folder = customFolders.find(f => f.id === folderId);
      if (!folder) return;
      folder.words = folder.words.filter(w => w.id !== wordId);
      saveFolders();

      const key = 'folder_' + folderId;
      if (progressData[key] && progressData[key].mistakeIds) {
        progressData[key].mistakeIds = progressData[key].mistakeIds.filter(id => id !== wordId);
        saveProgress();
      }

      renderWordListModal();
      renderFolders();
    }

    function startPracticeFromWordList() {
      if (!currentWordListCategory) return;
      const cat = currentWordListCategory;
      closeWordListModal();
      openModeModal(cat);
    }

    // --- MY FOLDERS (CUSTOM USER FOLDERS) ---
    let editingFolderId = null;

    function renderFolders() {
      const grid = document.getElementById('foldersGrid');
      if (!grid) return;

      let html = customFolders.map(f => {
        const key = 'folder_' + f.id;
        return `
        <div class="group rounded-2xl bg-white border border-zinc-300 hover:border-zinc-700 hover:shadow-md transition-all overflow-hidden flex flex-col">
          <button onclick="openModeModal('${key}')" class="p-5 text-left w-full flex flex-col gap-2 flex-grow relative">
            <div class="flex items-center justify-between gap-2">
              <span class="font-extrabold text-base text-zinc-700 hover:underline hover:text-zinc-900 cursor-pointer decoration-2 underline-offset-2 truncate" onclick="event.stopPropagation(); openFolderWordsModal('${f.id}')" title="単語リストを見る">${escapeHtml(f.name)}</span>
              <span class="text-xs font-black px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-800 border border-zinc-300 shrink-0">${f.words.length}語</span>
            </div>
            <p class="text-xs text-zinc-500 font-medium">${f.description ? escapeHtml(f.description) : 'フォルダの説明はまだありません。'}</p>
          </button>
        </div>`;
      }).join('');

      html += `
        <button onclick="openFolderCreateModal()" class="p-5 rounded-2xl bg-zinc-50 border-2 border-dashed border-zinc-300 hover:border-zinc-700 hover:bg-white transition-all flex flex-col items-center justify-center gap-2 text-zinc-400 hover:text-zinc-700 min-h-[104px]">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M12 4v16m8-8H4"/></svg>
          <span class="text-xs font-extrabold">新しいフォルダを作成</span>
        </button>
      `;

      grid.innerHTML = html;

      customFolders.forEach(f => {
        updateMistakesButton('folder_' + f.id);
        updateStamp('folder_' + f.id);
      });
    }

    function openFolderCreateModal() {
      playSound('click');
      editingFolderId = null;
      document.getElementById('folderEditModalTitle').textContent = '新しいフォルダを作成';
      document.getElementById('folderNameInput').value = '';
      document.getElementById('folderDescInput').value = '';
      document.getElementById('folderDeleteBtn').classList.add('hidden');
      document.getElementById('folderEditError').classList.add('hidden');
      const overlay = document.getElementById('folderEditModalOverlay');
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
    }

    function openFolderEditModal(folderId) {
      playSound('click');
      const folder = customFolders.find(f => f.id === folderId);
      if (!folder) return;
      editingFolderId = folderId;
      document.getElementById('folderEditModalTitle').textContent = 'フォルダを編集';
      document.getElementById('folderNameInput').value = folder.name;
      document.getElementById('folderDescInput').value = folder.description || '';
      document.getElementById('folderDeleteBtn').classList.remove('hidden');
      document.getElementById('folderEditError').classList.add('hidden');
      const overlay = document.getElementById('folderEditModalOverlay');
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
    }

    function closeFolderEditModal() {
      playSound('click');
      const overlay = document.getElementById('folderEditModalOverlay');
      overlay.classList.add('hidden');
      overlay.classList.remove('flex');
      editingFolderId = null;
    }

    function saveFolderModal() {
      playSound('click');
      const name = document.getElementById('folderNameInput').value.trim();
      const desc = document.getElementById('folderDescInput').value.trim();
      const errorEl = document.getElementById('folderEditError');

      if (!name) {
        errorEl.textContent = 'フォルダ名を入力してください。';
        errorEl.classList.remove('hidden');
        return;
      }
      errorEl.classList.add('hidden');

      if (editingFolderId) {
        const folder = customFolders.find(f => f.id === editingFolderId);
        if (folder) {
          folder.name = name;
          folder.description = desc;
          folder.words.forEach(w => { w.categoryLabel = name; });
        }
      } else {
        customFolders.push({
          id: 'f' + Date.now() + '_' + Math.floor(Math.random() * 100000),
          name,
          description: desc,
          words: []
        });
      }

      saveFolders();
      closeFolderEditModal();
      renderFolders();
    }

    function deleteFolderConfirm() {
      if (!editingFolderId) return;
      if (!confirm('このフォルダを削除しますか？中の単語もすべて削除されます。')) return;
      playSound('click');

      const key = 'folder_' + editingFolderId;
      customFolders = customFolders.filter(f => f.id !== editingFolderId);
      delete progressData[key];
      clearInProgressSnapshot(key, false);
      clearInProgressSnapshot(key, true);
      saveFolders();
      saveProgress();
      closeFolderEditModal();
      renderFolders();
    }

    // --- PROGRESS-BASED "MISTAKES ONLY" PRACTICE ---
    function updateMistakesButton(categoryKey) {
      const btn = document.getElementById(`mistakesBtn-${categoryKey}`);
      if (!btn) return;
      const countEl = document.getElementById(`mistakesCount-${categoryKey}`);
      const prog = progressData[categoryKey];
      const mistakeCount = prog && prog.mistakeIds ? prog.mistakeIds.length : 0;

      if (prog && prog.completed && mistakeCount > 0) {
        btn.classList.remove('hidden');
        btn.classList.add('flex');
        if (countEl) countEl.textContent = mistakeCount;
      } else {
        btn.classList.add('hidden');
        btn.classList.remove('flex');
      }
    }

    function updateStamp(categoryKey) {
      const btn = document.querySelector(`button[onclick="openModeModal('${categoryKey}')"]`);
      if (!btn) return;
      btn.classList.add('relative');

      const prog = progressData[categoryKey];

      // "perfect" = fully completed in ONE go with zero mistakes (typing) -> red complete stamp.
      // "mastered" = every word has eventually been answered correctly (list fully
      // cleared through resumed / mistakes-only practice, i.e. NOT in one go) ->
      // the semi-completed stamp, until a true one-go run upgrades it to complete.
      const isPerfect = !!(prog && prog.perfect);
      const typingMistakes = (prog && prog.byMode && prog.byMode.typing) ? prog.byMode.typing.mistakeIds : null;
      const isMastered = !isPerfect && !!(typingMistakes && typingMistakes.length === 0);
      const hasTypingStamp = isPerfect || isMastered;

      // Typing / mastered stamp (red or blue), always right-aligned.
      let typingImg = btn.querySelector('img.js-typing-stamp');
      if (hasTypingStamp) {
        const stampSrc = isPerfect ? 'images/complete_stamp.png' : 'images/stamp_semicompleted.png';
        const stampAlt = isPerfect ? 'コンプリート' : '一部達成';
        if (!typingImg) {
          typingImg = document.createElement('img');
          typingImg.className = 'complete-stamp js-typing-stamp';
          btn.appendChild(typingImg);
        }
        if (typingImg.getAttribute('src') !== stampSrc) {
          typingImg.src = stampSrc;
          typingImg.alt = stampAlt;
        }
      } else if (typingImg) {
        typingImg.remove();
      }

      // Multiple-choice ("4択コンプリート", green) stamp. If the typing stamp is
      // ALSO showing, shift this one to the left so they don't overlap. If it's
      // the only stamp earned, let it sit flush right in the typing stamp's spot.
      let multiImg = btn.querySelector('img.js-multi-stamp');
      const isPerfectMultiple = !!(prog && prog.perfectMultiple);
      if (isPerfectMultiple) {
        if (!multiImg) {
          multiImg = document.createElement('img');
          multiImg.src = 'images/multiple_complete.png';
          multiImg.alt = '4択コンプリート';
          multiImg.className = 'complete-stamp js-multi-stamp';
          btn.appendChild(multiImg);
        }
        multiImg.classList.toggle('complete-stamp-multiple', hasTypingStamp);
      } else if (multiImg) {
        multiImg.remove();
      }
    }

    function updateAllCategoryButtons() {
      Object.keys(categoryNamesMap).forEach(key => {
        updateMistakesButton(key);
        updateStamp(key);
      });
      customFolders.forEach(f => {
        updateMistakesButton('folder_' + f.id);
        updateStamp('folder_' + f.id);
      });
    }

    function startMistakesPractice(categoryKey) {
      const prog = progressData[categoryKey];
      if (!prog || !prog.mistakeIds || !prog.mistakeIds.length) return;

      openModeModal(categoryKey, true);
    }

    function shuffleArray(array) {
      const arr = [...array];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    // --- MODAL CONTROLS ---
    let pendingMistakesOnly = false;

    function openModeModal(categoryFilter, mistakesOnly) {
      mistakesOnly = !!mistakesOnly;
      const snapshot = getInProgressSnapshot(categoryFilter, mistakesOnly);
      if (snapshot) {
        openResumeChoiceModal(snapshot, () => openModeModalDirect(categoryFilter, mistakesOnly));
        return;
      }
      openModeModalDirect(categoryFilter, mistakesOnly);
    }

    function openModeModalDirect(categoryFilter, mistakesOnly) {
      playSound('click');
      pendingCategory = categoryFilter;
      pendingMistakesOnly = !!mistakesOnly;
      updateModeScopeUI();
      document.getElementById('modeModalOverlay').classList.remove('hidden');
    }

    function getMistakeCount(categoryKey) {
      const prog = progressData[categoryKey];
      if (!prog || !prog.completed || !prog.mistakeIds) return 0;
      const ids = new Set(getPoolForKey(categoryKey).map(q => q.id));
      return prog.mistakeIds.filter(id => ids.has(id)).length;
    }

    function updateModeScopeUI() {
      const catName = getCategoryLabel(pendingCategory);
      const mistakeCount = getMistakeCount(pendingCategory);
      if (mistakeCount === 0) pendingMistakesOnly = false;

      document.getElementById('modalCategoryName').textContent = pendingMistakesOnly
        ? `対象: ${catName}（間違えた単語のみ）`
        : `対象: ${catName}`;

      const section = document.getElementById('modeScopeSection');
      section.classList.toggle('hidden', mistakeCount === 0);
      document.getElementById('scopeAllCount').textContent = getPoolForKey(pendingCategory).length;
      document.getElementById('scopeMistakesCount').textContent = mistakeCount;

      const active = 'px-3 py-2.5 rounded-xl transition-all bg-white text-zinc-900 shadow-sm';
      const inactive = 'px-3 py-2.5 rounded-xl transition-all text-zinc-500 hover:text-zinc-800';
      document.getElementById('scopeAllBtn').className = pendingMistakesOnly ? inactive : active;
      document.getElementById('scopeMistakesBtn').className = (pendingMistakesOnly ? active : inactive) + ' flex items-center justify-center gap-1.5';
    }

    function setModeScope(mistakesOnly) {
      playSound('click');
      pendingMistakesOnly = !!mistakesOnly;
      updateModeScopeUI();
    }

    function closeModeModal() {
      playSound('click');
      document.getElementById('modeModalOverlay').classList.add('hidden');
    }

    function confirmStartQuiz(mode) {
      playSound('click');
      currentMode = mode;
      document.getElementById('modeModalOverlay').classList.add('hidden');
      const cat = pendingCategory, mo = pendingMistakesOnly;
      // A saved in-progress run may exist for the "mistakes only" scope chosen inside this modal
      const snap = mo ? getInProgressSnapshot(cat, true) : null;
      if (snap) {
        openResumeChoiceModal(snap, () => startQuiz(cat, mo));
        return;
      }
      startQuiz(cat, mo);
    }

    // --- NAVIGATION & VIEWS ---
    function showHomeView() {
      const quizScreenEl = document.getElementById('quizScreen');
      if (quizScreenEl && !quizScreenEl.classList.contains('hidden')) {
        saveCurrentProgressSnapshot();
      }
      playSound('click');
      document.getElementById('homeScreen').classList.remove('hidden');
      document.getElementById('quizScreen').classList.add('hidden');
      document.getElementById('resultScreen').classList.add('hidden');
      document.getElementById('modeModalOverlay').classList.add('hidden');
      document.getElementById('categorySubtitle').textContent = "全語彙マスター";
      updateAllCategoryButtons();
      renderFolders();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function startQuiz(categoryFilter, mistakesOnly) {
      clearInProgressSnapshot(categoryFilter, !!mistakesOnly);
      const shuffleQuestions = document.getElementById('shuffleQuestionsToggle').checked;

      // Reset dynamic multiple choice properties so they get regenerated freshly
      clearAllGeneratedChoices();

      let filtered = getPoolForKey(categoryFilter).slice();

      if (mistakesOnly) {
        const prog = progressData[categoryFilter];
        const mistakeIds = (prog && prog.mistakeIds) || [];
        filtered = filtered.filter(q => mistakeIds.includes(q.id));
      }

      if (!filtered.length) {
        // Nothing to practice (e.g. mistakes list emptied elsewhere) - just go home.
        showHomeView();
        return;
      }

      if (shuffleQuestions) {
        filtered = shuffleArray(filtered);
      }

      currentQuizPool = filtered;
      currentCategoryKey = categoryFilter;
      currentMistakesOnly = !!mistakesOnly;
      currentIndex = 0;
      userAnswers = new Array(currentQuizPool.length).fill(null);

      const catText = getCategoryLabel(categoryFilter);
      const modeText = currentMode === 'typing' ? 'タイピング' : '4択選択';
      const mistakesTag = currentMistakesOnly ? ' ・間違えた単語のみ' : '';
      document.getElementById('categorySubtitle').textContent = `${catText}${mistakesTag} [${modeText}] (${currentQuizPool.length}問)`;

      document.getElementById('homeScreen').classList.add('hidden');
      document.getElementById('resultScreen').classList.add('hidden');
      document.getElementById('quizScreen').classList.remove('hidden');

      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function retryCurrentQuiz() {
      playSound('click');
      clearAllGeneratedChoices();
      currentIndex = 0;
      userAnswers = new Array(currentQuizPool.length).fill(null);
      document.getElementById('resultScreen').classList.add('hidden');
      document.getElementById('quizScreen').classList.remove('hidden');
      renderQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // --- RENDER QUESTION ---
    function renderQuestion() {
      const q = currentQuizPool[currentIndex];
      const answerState = userAnswers[currentIndex];

      // Show/hide the on-screen keyboard first so the native one never flashes open
      updateVirtualKeyboard();

      document.getElementById('questionCategoryTag').textContent = getCategoryLabel(q.category) || q.categoryLabel;
      document.getElementById('questionModeBadge').textContent = currentMode === 'typing' ? 'タイピング' : '4択選択';
      document.getElementById('questionTypeBadge').textContent = currentMode === 'typing' ? '文字入力' : '選択肢タップ';
      document.getElementById('questionCounter').textContent = `Q ${currentIndex + 1} / ${currentQuizPool.length}`;
      
      const progressPercent = ((currentIndex + 1) / currentQuizPool.length) * 100;
      document.getElementById('progressBar').style.width = `${progressPercent}%`;

      document.getElementById('questionText').innerHTML = `ベトナム語で <span class="monochrome-highlight">${q.jp}</span>`;

      const typingContainer = document.getElementById('typingContainer');
      const multipleChoiceContainer = document.getElementById('multipleChoiceContainer');
      const feedbackBox = document.getElementById('feedbackBox');

      if (currentMode === 'typing') {
        typingContainer.classList.remove('hidden');
        multipleChoiceContainer.classList.add('hidden');

        const inputEl = document.getElementById('vietnameseInput');
        const checkBtn = document.getElementById('checkBtn');

        if (answerState === null) {
          inputEl.value = '';
          inputEl.readOnly = false;
          inputEl.disabled = false;
          checkBtn.disabled = false;
          checkBtn.classList.remove('opacity-50', 'cursor-not-allowed');
          feedbackBox.classList.add('hidden');
          // Focus synchronously (still inside the user's tap) so mobile keyboards open
          // automatically, then retry once in case the layout wasn't ready yet.
          inputEl.focus({ preventScroll: true });
          setTimeout(() => {
            if (userAnswers[currentIndex] === null && document.activeElement !== inputEl) {
              inputEl.focus({ preventScroll: true });
            }
          }, 60);
        } else {
          // readOnly (not disabled) keeps focus + the mobile keyboard open between questions
          inputEl.value = answerState.userInput || '';
          inputEl.disabled = false;
          inputEl.readOnly = true;
          checkBtn.disabled = true;
          checkBtn.classList.add('opacity-50', 'cursor-not-allowed');
          renderFeedbackBox(q, answerState);
        }

      } else {
        // MULTIPLE CHOICE MODE
        typingContainer.classList.add('hidden');
        multipleChoiceContainer.classList.remove('hidden');
        multipleChoiceContainer.innerHTML = '';

        // Generate 4 options (1 correct answer + 3 distinct distractors)
        if (!q._generatedChoices) {
          const distinctAnswersPool = Array.from(new Set(getDistractorPool(q).map(item => item.answer)));
          const shuffledOthers = shuffleArray(distinctAnswersPool);
          const distractors = shuffledOthers.slice(0, 3);
          q._generatedChoices = shuffleArray([q.answer, ...distractors]);
        }

        q._generatedChoices.forEach((choice, idx) => {
          const btn = document.createElement('button');
          btn.className = `w-full p-4 rounded-2xl border-2 font-extrabold text-left transition-all flex items-center justify-between text-base ${
            answerState === null 
              ? 'border-zinc-200 bg-zinc-50 hover:bg-white hover:border-zinc-900 text-zinc-900 shadow-sm' 
              : 'border-zinc-200 bg-zinc-50 text-zinc-400 opacity-60 cursor-not-allowed'
          }`;

          const labels = keybinds.map(k => keyDisplayLabel(k));
          btn.innerHTML = `
            <div class="flex items-center gap-3">
              <span class="w-7 h-7 rounded-lg bg-zinc-200 text-zinc-800 flex items-center justify-center font-black text-xs shrink-0">${labels[idx]}</span>
              <span>${choice}</span>
            </div>
          `;

            if (answerState !== null) {
            if (choice === q.answer) {
              btn.className = "w-full p-4 rounded-2xl border-2 border-emerald-600 bg-emerald-600 text-white font-extrabold text-left flex items-center justify-between shadow-md";
              btn.innerHTML += `<svg class="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>`;
            } else if (answerState.selectedOption === choice && !answerState.isCorrect) {
              btn.className = "w-full p-4 rounded-2xl border-2 border-rose-700 bg-rose-50 text-rose-800 font-extrabold text-left flex items-center justify-between";
              btn.innerHTML += `<svg class="w-5 h-5 text-rose-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M6 18L18 6M6 6l12 12"/></svg>`;
            }
          } else {
            btn.onclick = () => submitMultipleChoiceAnswer(choice);
          }

          multipleChoiceContainer.appendChild(btn);
        });

        // No feedback bar in multiple choice mode
        feedbackBox.classList.add('hidden');
      }

      document.getElementById('prevBtn').disabled = currentIndex === 0;
      
      const nextBtn = document.getElementById('nextBtn');
      nextBtn.disabled = answerState === null;
      if (currentIndex === currentQuizPool.length - 1) {
        nextBtn.innerHTML = `結果を見る <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>`;
      } else {
        nextBtn.innerHTML = `次へ <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>`;
      }
    }

    // Keydown Listener
document.addEventListener('keydown', function (e) {
  if (capturingKeybindSlot !== null) return; // settings modal is capturing a new key right now

  const quizScreen = document.getElementById('quizScreen');
  if (!quizScreen.classList.contains('hidden')) {
    
    // Enter key handler
    if (e.key === 'Enter') {
      e.preventDefault();
      if (currentMode === 'typing') {
        if (userAnswers[currentIndex] === null) {
          submitTypingAnswer();
        } else {
          nextQuestion();
        }
      } else if (currentMode === 'multiple') {
        if (userAnswers[currentIndex] !== null) {
          nextQuestion();
        }
      }
    }

    // Space key handler (Only active in 選択肢 mode after an answer is selected)
    if ((e.key === ' ' || e.code === 'Space') && currentMode === 'multiple' && userAnswers[currentIndex] !== null) {
      e.preventDefault();
      nextQuestion();
    }

    // Custom key handler for selecting a multiple-choice answer directly
    if (currentMode === 'multiple' && userAnswers[currentIndex] === null) {
      const pressed = normalizeKeyName(e.key);
      const idx = keybinds.findIndex(k => normalizeKeyName(k) === pressed);
      if (idx !== -1) {
        const q = currentQuizPool[currentIndex];
        if (q && q._generatedChoices && q._generatedChoices[idx] !== undefined) {
          e.preventDefault();
          submitMultipleChoiceAnswer(q._generatedChoices[idx]);
        }
      }
    }
  }
});

    function normalizeText(text) {
      return text ? text.trim().toLowerCase().normalize('NFC') : '';
    }

    function submitTypingAnswer() {
      if (userAnswers[currentIndex] !== null) return;

      const q = currentQuizPool[currentIndex];
      const inputEl = document.getElementById('vietnameseInput');
      const userVal = inputEl.value;

      const normUser = normalizeText(userVal);
      const normCorrect = normalizeText(q.answer);
      const normAlts = (q.altAnswers || []).map(a => normalizeText(a));

      const isCorrect = normUser === normCorrect || normAlts.includes(normUser);

      userAnswers[currentIndex] = {
        question: q,
        userInput: userVal,
        selectedOption: null,
        isCorrect: isCorrect,
        mode: 'typing'
      };

      if (isCorrect) {
        playSound('correct');
      } else {
        playSound('incorrect');
      }

      renderQuestion();
    }

    function submitMultipleChoiceAnswer(selectedChoice) {
      if (userAnswers[currentIndex] !== null) return;

      const q = currentQuizPool[currentIndex];
      const isCorrect = selectedChoice === q.answer;

      userAnswers[currentIndex] = {
        question: q,
        userInput: null,
        selectedOption: selectedChoice,
        isCorrect: isCorrect,
        mode: 'multiple'
      };

      if (isCorrect) {
        playSound('correct');
      } else {
        playSound('incorrect');
      }

      renderQuestion();
    }

        function renderFeedbackBox(q, answerState) {
      const feedbackBox = document.getElementById('feedbackBox');
      feedbackBox.classList.remove('hidden');

      if (answerState.isCorrect) {
        feedbackBox.className = "p-4 sm:p-5 rounded-2xl text-sm leading-relaxed bg-emerald-50 border border-emerald-600 text-emerald-900 animate-fade-in flex items-start gap-3";
        feedbackBox.innerHTML = `
          <div class="p-1 rounded-lg bg-emerald-600 text-white shrink-0 mt-0.5">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
          </div>
          <div>
            <div class="font-black text-emerald-900 text-base mb-0.5">正解！</div>
            <div class="text-xs sm:text-sm font-bold">正解のベトナム語: ${q.answer}</div>
          </div>
        `;
      } else {
        feedbackBox.className = "p-4 sm:p-5 rounded-2xl text-sm leading-relaxed bg-rose-50 border border-rose-700 text-rose-900 animate-fade-in flex items-start gap-3";
        feedbackBox.innerHTML = `
          <div class="p-1 rounded-lg bg-rose-700 text-white shrink-0 mt-0.5">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M6 18L18 6M6 6l12 12"/></svg>
          </div>
          <div>
            <div class="font-black text-rose-900 text-base mb-0.5">不正解</div>
            <div class="text-xs sm:text-sm font-bold">模範解答: ${q.answer}</div>
          </div>
        `;
      }
    }

    function prevQuestion() {
      if (currentIndex > 0) {
        playSound('click');
        currentIndex--;
        renderQuestion();
      }
    }

    function nextQuestion() {
      playSound('click');
      if (currentIndex < currentQuizPool.length - 1) {
        currentIndex++;
        renderQuestion();
      } else {
        showResults();
      }
    }

    // --- RESULTS & FILTERING ---
    function showResults() {
      document.getElementById('quizScreen').classList.add('hidden');
      document.getElementById('resultScreen').classList.remove('hidden');

      const correctCount = userAnswers.filter(a => a && a.isCorrect).length;
      const totalCount = currentQuizPool.length;
      const mistakeCount = totalCount - correctCount;
      const accuracy = Math.round((correctCount / totalCount) * 100);

      document.getElementById('scoreText').textContent = correctCount;
      document.getElementById('totalScoreText').textContent = totalCount;
      document.getElementById('accuracyText').textContent = `正解率 ${accuracy}%`;
      document.getElementById('mistakeBadgeCount').textContent = mistakeCount;

      // --- SAVE PROGRESS ---
      const missedIds = [];
      currentQuizPool.forEach((q, i) => {
        const a = userAnswers[i];
        if (!a || !a.isCorrect) missedIds.push(q.id);
      });

      if (!progressData[currentCategoryKey]) {
        progressData[currentCategoryKey] = { completed: false, mistakeIds: [], byMode: {} };
      }
      const prog = progressData[currentCategoryKey];
      if (!prog.byMode) prog.byMode = {};

      // Update this mode's own mistake list (typing / multiple are tracked independently)
      if (currentMistakesOnly) {
        // Only the previously-missed subset (for this mode) was tested: keep untouched
        // mistakes, drop ones now answered correctly, keep ones still missed.
        const prevIds = (prog.byMode[currentMode] && prog.byMode[currentMode].mistakeIds) || [];
        const testedIds = currentQuizPool.map(q => q.id);
        const untouched = prevIds.filter(id => !testedIds.includes(id));
        prog.byMode[currentMode] = { mistakeIds: [...untouched, ...missedIds] };
      } else {
        prog.byMode[currentMode] = { mistakeIds: missedIds };
      }

      // Whichever mode (typing / multiple choice) currently has MORE mistakes wins,
      // and that list is what "間違えた単語のみ練習" uses for both modes going forward.
      const typingList = prog.byMode.typing ? prog.byMode.typing.mistakeIds : null;
      const multipleList = prog.byMode.multiple ? prog.byMode.multiple.mistakeIds : null;

      let chosenIds;
      if (typingList && multipleList) {
        chosenIds = typingList.length >= multipleList.length ? typingList : multipleList;
      } else {
        chosenIds = typingList || multipleList || [];
      }

      // Stamps are earned only by a FULL run (not mistakes-only) with zero mistakes,
      // tracked independently per mode (typing vs multiple choice).
      if (!currentMistakesOnly && missedIds.length === 0) {
        if (currentMode === 'typing') {
          prog.perfect = true;
        } else if (currentMode === 'multiple') {
          prog.perfectMultiple = true;
        }
      }

      prog.completed = true;
      prog.mistakeIds = chosenIds;
      saveProgress();

      // This attempt is finished, so any saved "resume" snapshot for it is stale.
      clearInProgressSnapshot(currentCategoryKey, currentMistakesOnly);

      currentFilter = 'all';
      renderReviews();

      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function filterReviews(filterType) {
      playSound('click');
      currentFilter = filterType;
      
      const allBtn = document.getElementById('filterBtnAll');
      const mistakesBtn = document.getElementById('filterBtnMistakes');
      const correctBtn = document.getElementById('filterBtnCorrect');

      const activeClass = "bg-white text-zinc-900 shadow-sm font-extrabold";
      const inactiveClass = "text-zinc-300 hover:text-white font-bold";

      allBtn.className = `px-3 py-1.5 rounded-lg transition-all ${filterType === 'all' ? activeClass : inactiveClass}`;
      mistakesBtn.className = `px-3 py-1.5 rounded-lg transition-all ${filterType === 'mistakes' ? activeClass : inactiveClass}`;
      correctBtn.className = `px-3 py-1.5 rounded-lg transition-all ${filterType === 'correct' ? activeClass : inactiveClass}`;

      renderReviews();
    }

    function renderReviews() {
      const reviewContainer = document.getElementById('reviewContainer');
      reviewContainer.innerHTML = '';

      let itemsToDisplay = [];

      currentQuizPool.forEach((q, i) => {
        const uAns = userAnswers[i];
        const isRight = uAns && uAns.isCorrect;

        if (currentFilter === 'all') {
          itemsToDisplay.push({ q, i, uAns, isRight });
        } else if (currentFilter === 'mistakes' && !isRight) {
          itemsToDisplay.push({ q, i, uAns, isRight });
        } else if (currentFilter === 'correct' && isRight) {
          itemsToDisplay.push({ q, i, uAns, isRight });
        }
      });

      if (itemsToDisplay.length === 0) {
        if (currentFilter === 'mistakes') {
          reviewContainer.innerHTML = `
            <div class="p-8 rounded-2xl bg-zinc-100 border border-zinc-300 text-center space-y-2">
              <div class="w-12 h-12 rounded-full bg-zinc-200 text-zinc-800 inline-flex items-center justify-center font-black text-xl mb-1">
                ✓
              </div>
              <h4 class="text-base font-extrabold text-zinc-900">間違えた問題はありません！</h4>
              <p class="text-xs text-zinc-600 font-bold">素晴らしい！全問正解を達成しました。</p>
            </div>
          `;
        } else {
          reviewContainer.innerHTML = `
            <div class="p-8 rounded-2xl bg-zinc-100 border border-zinc-300 text-center text-zinc-500 font-bold text-sm">
              該当する問題はありません。
            </div>
          `;
        }
        return;
      }

      itemsToDisplay.forEach(({ q, i, uAns, isRight }) => {
        const card = document.createElement('div');
        card.className = `p-5 rounded-2xl border ${isRight ? 'border-zinc-300 bg-white' : 'border-zinc-400 bg-zinc-100'} shadow-sm text-sm space-y-3 animate-fade-in`;

        let userValDisplay = '未入力';
        if (uAns) {
          if (uAns.mode === 'typing') {
            userValDisplay = uAns.userInput || '未入力';
          } else {
            userValDisplay = uAns.selectedOption || '未選択';
          }
        }

        card.innerHTML = `
          <div class="flex items-center justify-between text-xs font-extrabold">
            <span class="text-zinc-400">Q${i + 1} &bull; ${getCategoryLabel(q.category) || q.categoryLabel}</span>
            <span class="${isRight ? 'text-zinc-900 bg-zinc-200 border border-zinc-300' : 'text-zinc-800 bg-zinc-300 border border-zinc-400'} px-2.5 py-0.5 rounded-full font-black">
              ${isRight ? '正解' : '不正解'}
            </span>
          </div>

          <div class="font-extrabold text-zinc-900 leading-relaxed text-base">
            ベトナム語で 「${q.jp}」
          </div>

          <div class="pt-2 border-t border-zinc-200 text-xs sm:text-sm space-y-1.5 font-bold">
            ${!isRight ? `<div class="text-zinc-700">あなたの回答: <span class="font-extrabold underline">${userValDisplay}</span></div>` : ''}
            <div class="text-zinc-900">模範解答: ${q.answer}</div>
          </div>
        `;

        reviewContainer.appendChild(card);
      });
    }

    window.addEventListener('beforeunload', function () {
      const quizScreenEl = document.getElementById('quizScreen');
      if (quizScreenEl && !quizScreenEl.classList.contains('hidden')) {
        saveCurrentProgressSnapshot();
      }
    });

    // --- TUTORIAL / HOW-TO MODAL ---
    function openTutorialModal() {
      playSound('click');
      const overlay = document.getElementById('tutorialModalOverlay');
      if (!overlay) return;
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
    }

    function closeTutorialModal() {
      playSound('click');
      const overlay = document.getElementById('tutorialModalOverlay');
      if (!overlay) return;
      overlay.classList.add('hidden');
      overlay.classList.remove('flex');
    }

    // --- CUSTOM KEY BINDINGS FOR MULTIPLE-CHOICE MODE ---
    const KEYBINDS_STORAGE_KEY = 'vnVocab_keybinds_v1';
    const DEFAULT_KEYBINDS = ['a', 'b', 'c', 'd'];
    // Keys reserved for other controls (Enter = submit/next, Space = next in multiple mode)
    const RESERVED_KEYS = ['Enter', ' '];

    function loadKeybinds() {
      try {
        const saved = JSON.parse(localStorage.getItem(KEYBINDS_STORAGE_KEY));
        if (Array.isArray(saved) && saved.length === 4 && saved.every(k => typeof k === 'string' && k.length > 0)) {
          return saved;
        }
      } catch (e) { /* ignore, fall back to default */ }
      return [...DEFAULT_KEYBINDS];
    }

    function saveKeybinds(arr) {
      try {
        localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(arr));
      } catch (e) { /* storage unavailable, fail silently */ }
    }

    let keybinds = loadKeybinds();

    function normalizeKeyName(key) {
      if (!key) return '';
      return key.length === 1 ? key.toLowerCase() : key;
    }

    function keyDisplayLabel(key) {
      const specialLabels = {
        ' ': 'Space', 'Enter': 'Enter', 'Escape': 'Esc', 'Tab': 'Tab',
        'ArrowUp': '↑', 'ArrowDown': '↓', 'ArrowLeft': '←', 'ArrowRight': '→'
      };
      if (specialLabels[key]) return specialLabels[key];
      return key.length === 1 ? key.toUpperCase() : key;
    }

    // --- SETTINGS MODAL (data backup tab + key bindings tab) ---
    let capturingKeybindSlot = null;

    function openSettingsModal() {
      playSound('click');
      const overlay = document.getElementById('settingsModalOverlay');
      if (!overlay) return;
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
      switchSettingsTab('data');
    }

    function closeSettingsModal() {
      playSound('click');
      cancelKeybindCapture();
      const overlay = document.getElementById('settingsModalOverlay');
      if (!overlay) return;
      overlay.classList.add('hidden');
      overlay.classList.remove('flex');
    }

    function switchSettingsTab(tab) {
      playSound('click');
      const tabs = ['data', 'keys', 'dup'];
      const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
      const activeClass = 'px-3.5 py-1.5 rounded-lg transition-all bg-white text-zinc-900 shadow-sm';
      const inactiveClass = 'px-3.5 py-1.5 rounded-lg transition-all text-zinc-500 hover:text-zinc-800';
      if (!tabs.includes(tab)) tab = 'data';
      tabs.forEach(t => {
        const panel = document.getElementById('settingsTab' + cap(t));
        const btn = document.getElementById('settingsTab' + cap(t) + 'Btn');
        if (!panel || !btn) return;
        panel.classList.toggle('hidden', t !== tab);
        btn.className = t === tab ? activeClass : inactiveClass;
      });
      if (tab === 'keys') renderKeybindGrid();
      else if (tab === 'dup') renderDupTab();
    }

    function renderKeybindGrid() {
      const grid = document.getElementById('keybindGrid');
      if (!grid) return;
      grid.innerHTML = keybinds.map((k, i) => `
        <button type="button" onclick="startKeybindCapture(${i})" data-slot="${i}" class="keybind-slot-btn p-4 rounded-2xl border-2 border-zinc-300 bg-zinc-50 hover:border-zinc-700 hover:bg-white transition-all flex flex-col items-center justify-center gap-1 text-center">
          <span class="text-xs font-bold text-zinc-400">選択肢 ${i + 1}</span>
          <span class="keybind-slot-value text-xl font-black text-zinc-700 min-h-[1.75rem] leading-tight">${escapeHtml(keyDisplayLabel(k))}</span>
          <span class="text-[10px] font-bold text-zinc-400">タップして変更</span>
        </button>
      `).join('');
    }

    function startKeybindCapture(slot) {
      if (capturingKeybindSlot !== null) return; // already capturing another slot
      playSound('click');
      capturingKeybindSlot = slot;
      const errorEl = document.getElementById('keybindError');
      if (errorEl) errorEl.classList.add('hidden');

      const btn = document.querySelector(`.keybind-slot-btn[data-slot="${slot}"]`);
      if (btn) {
        btn.classList.add('border-zinc-700', 'bg-white');
        const valueEl = btn.querySelector('.keybind-slot-value');
        if (valueEl) valueEl.textContent = '入力待ち…';
      }
      document.addEventListener('keydown', captureKeybindListener, true);
    }

    function captureKeybindListener(e) {
      if (capturingKeybindSlot === null) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        cancelKeybindCapture();
        return;
      }

      const newKey = e.key;
      const errorEl = document.getElementById('keybindError');

      if (RESERVED_KEYS.includes(newKey)) {
        if (errorEl) {
          errorEl.textContent = 'このキーは「次へ進む」操作にすでに使われているため設定できません。';
          errorEl.classList.remove('hidden');
        }
        cancelKeybindCapture();
        return;
      }

      const normalizedNew = normalizeKeyName(newKey);
      const dupIndex = keybinds.findIndex((k, idx) => idx !== capturingKeybindSlot && normalizeKeyName(k) === normalizedNew);
      if (dupIndex !== -1) {
        if (errorEl) {
          errorEl.textContent = `そのキーはすでに選択肢 ${dupIndex + 1} に割り当てられています。別のキーを押してください。`;
          errorEl.classList.remove('hidden');
        }
        cancelKeybindCapture();
        return;
      }

      if (errorEl) errorEl.classList.add('hidden');
      keybinds[capturingKeybindSlot] = newKey;
      saveKeybinds(keybinds);
      finishKeybindCapture();
    }

    function finishKeybindCapture() {
      document.removeEventListener('keydown', captureKeybindListener, true);
      capturingKeybindSlot = null;
      renderKeybindGrid();
    }

    function cancelKeybindCapture() {
      if (capturingKeybindSlot === null) return;
      document.removeEventListener('keydown', captureKeybindListener, true);
      capturingKeybindSlot = null;
      renderKeybindGrid();
    }

    function resetKeybinds() {
      playSound('click');
      cancelKeybindCapture();
      keybinds = [...DEFAULT_KEYBINDS];
      saveKeybinds(keybinds);
      renderKeybindGrid();
      const errorEl = document.getElementById('keybindError');
      if (errorEl) errorEl.classList.add('hidden');
    }

    // --- BACKUP: EXPORT / IMPORT ALL SAVED DATA ---
    function exportProgressData() {
      playSound('click');
      try {
        const backup = {
          type: 'vnVocab-backup',
          version: 1,
          exportedAt: new Date().toISOString(),
          progressData: loadProgress(),
          customFolders: loadFolders(),
          inProgress: loadInProgressMap()
        };
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateStr = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `vn-vocab-backup-${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch (e) {
        alert('バックアップの保存に失敗しました。');
      }
    }

    function importProgressData(event) {
      const input = event.target;
      const file = input.files && input.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = function (e) {
        try {
          const data = JSON.parse(e.target.result);
          if (!data || typeof data !== 'object') throw new Error('invalid backup file');

          const ok = confirm('現在のデータを上書きしてバックアップから復元しますか？この操作は取り消せません。');
          if (!ok) {
            input.value = '';
            return;
          }

          if (data.progressData) localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(data.progressData));
          if (data.customFolders) localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(data.customFolders));
          if (data.inProgress) localStorage.setItem(INPROGRESS_STORAGE_KEY, JSON.stringify(data.inProgress));

          alert('復元が完了しました。ページを再読み込みします。');
          location.reload();
        } catch (err) {
          alert('ファイルの読み込みに失敗しました。正しいバックアップファイルか確認してください。');
        } finally {
          input.value = '';
        }
      };
      reader.readAsText(file);
    }

    // --- VIETNAMESE ON-SCREEN KEYBOARD (mobile only, typing mode) ---
    // QWERTY keyboard with Telex input (aa=â, ow=ơ, dd=đ, s/f/r/x/j = tones ...).
    const VK_PREF_KEY = 'vnVocab_vkEnabled_v1';
    const VK_TONES = { sac: '\u0301', huyen: '\u0300', hoi: '\u0309', nga: '\u0303', nang: '\u0323' };
    const VK_TONE_RE = /[\u0300\u0301\u0303\u0309\u0323]/g;
    const vkMobileMQ = window.matchMedia('(max-width: 639px)');
    let vkRepeatTimer = null;
    let vkRepeatInterval = null;

    function vkPrefEnabled() {
      try { return localStorage.getItem(VK_PREF_KEY) !== '0'; } catch (e) { return true; }
    }

    function setVkPref(on) {
      try { localStorage.setItem(VK_PREF_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
      updateVirtualKeyboard();
      const input = document.getElementById('vietnameseInput');
      const quiz = document.getElementById('quizScreen');
      if (input && quiz && !quiz.classList.contains('hidden') && currentMode === 'typing' && userAnswers[currentIndex] === null) {
        input.focus({ preventScroll: true });
      }
    }

    function vkShouldShow() {
      const quiz = document.getElementById('quizScreen');
      return vkMobileMQ.matches && vkPrefEnabled() && currentMode === 'typing' && quiz && !quiz.classList.contains('hidden');
    }

    function buildVirtualKeyboard() {
      const kb = document.getElementById('vnKeyboard');
      if (!kb || kb.dataset.built) return;
      kb.dataset.built = '1';

      // iOS-inspired Vietnamese QWERTY layout: broad keycaps, inset rows and a full-width bottom row.
      const base = 'vk-key flex-1 min-w-0 rounded-[6px] border border-white/70 text-zinc-800 font-medium text-[20px] shadow-[0_1px_0_rgba(0,0,0,.18)] active:bg-zinc-300 flex items-center justify-center leading-none';
      const white = base + ' bg-white';
      const grey = base + ' bg-[#aeb4bd] text-zinc-900';
      const ch = c => `<button type="button" data-ch="${c}" class="${white}">${c}</button>`;
      const row = (inner, cls = '') => `<div class="vk-row ${cls}">${inner}</div>`;
      const letters = s => s.split('').map(ch).join('');
      const back = `<button type="button" data-act="back" class="${grey} !flex-[1.35]" aria-label="削除"><svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M3.5 12l6-7h10a1 1 0 011 1v12a1 1 0 01-1 1h-10l-6-7z M13 9l5 6m0-6l-5 6"/></svg></button>`;
      kb.innerHTML =
        row(letters('qwertyuiop')) +
        row('<span class="vk-spacer"></span>' + letters('asdfghjkl') + '<span class="vk-spacer"></span>') +
        row(`<button type="button" data-act="shift" class="${grey} !flex-[1.35]" aria-label="Shift"><svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 11l8-8 8 8h-4v9H8v-9H4z"/></svg></button>` + letters('zxcvbnm') + back) +
        row(`<button type="button" data-act="symbols" class="${grey} !flex-[1.25] text-sm">.?123</button><button type="button" data-act="emoji" class="${grey} !flex-[1.05] text-lg">☺</button><button type="button" data-act="space" class="${white} !flex-[4.8]"><span class="text-[11px] text-zinc-500">スペース</span></button><button type="button" data-act="enter" id="vkEnterBtn" class="${grey} !flex-[1.55] text-sm">確認</button>`);

      kb.addEventListener('pointerdown', e => {
        const b = e.target.closest('button');
        if (!b) return;
        e.preventDefault(); // keep focus (and the caret) in the input field
        handleVkPress(b);
        if (b.dataset.act === 'back' && userAnswers[currentIndex] === null) {
          vkStopRepeat();
          vkRepeatTimer = setTimeout(() => {
            vkRepeatInterval = setInterval(vkBackspace, 70);
          }, 400);
        }
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => kb.addEventListener(t, vkStopRepeat));
      kb.addEventListener('contextmenu', e => e.preventDefault());
    }

    function vkStopRepeat() {
      clearTimeout(vkRepeatTimer);
      clearInterval(vkRepeatInterval);
      vkRepeatTimer = null;
      vkRepeatInterval = null;
    }

    function updateVirtualKeyboard() {
      const kb = document.getElementById('vnKeyboard');
      const input = document.getElementById('vietnameseInput');
      if (!kb || !input) return;

      if (vkShouldShow()) {
        buildVirtualKeyboard();
        kb.classList.remove('hidden');
        document.body.classList.add('vk-active');
        input.setAttribute('inputmode', 'none'); // no native keyboard
        const enterBtn = document.getElementById('vkEnterBtn');
        if (enterBtn) enterBtn.textContent = userAnswers[currentIndex] === null ? '確認' : '次へ';
        document.body.style.paddingBottom = kb.offsetHeight + 'px';
      } else {
        vkStopRepeat();
        kb.classList.add('hidden');
        document.body.classList.remove('vk-active');
        input.setAttribute('inputmode', 'text');
        document.body.style.paddingBottom = '';
      }
    }

    function handleVkPress(b) {
      const input = document.getElementById('vietnameseInput');
      if (!input) return;
      playSound('click');

      if (b.dataset.act === 'enter') {
        if (userAnswers[currentIndex] === null) submitTypingAnswer();
        else nextQuestion();
        return;
      }
      if (userAnswers[currentIndex] !== null) return; // already answered: only Enter / 次へ works
      if (document.activeElement !== input) input.focus({ preventScroll: true });

      if (b.dataset.act === 'back') vkBackspace();
      else if (b.dataset.act === 'space') vkInsert(' ');
      else if (['shift', 'symbols', 'emoji'].includes(b.dataset.act)) return;
      else if (b.dataset.ch) {
        if (!vkTelexAtCaret(b.dataset.ch)) vkInsert(b.dataset.ch);
        vkRetone();
      }
    }

    function vkCaret(el) {
      const s = el.selectionStart == null ? el.value.length : el.selectionStart;
      const e = el.selectionEnd == null ? s : el.selectionEnd;
      return [s, e];
    }

    function vkInsert(text) {
      const el = document.getElementById('vietnameseInput');
      if (!el || el.readOnly) return;
      const [s, e] = vkCaret(el);
      el.value = el.value.slice(0, s) + text + el.value.slice(e);
      el.setSelectionRange(s + text.length, s + text.length);
    }

    function vkBackspace() {
      const el = document.getElementById('vietnameseInput');
      if (!el || el.readOnly || userAnswers[currentIndex] !== null) { vkStopRepeat(); return; }
      const [s, e] = vkCaret(el);
      if (s !== e) {
        el.value = el.value.slice(0, s) + el.value.slice(e);
        el.setSelectionRange(s, s);
      } else if (s > 0) {
        el.value = el.value.slice(0, s - 1) + el.value.slice(s);
        el.setSelectionRange(s - 1, s - 1);
      } else {
        vkStopRepeat();
      }
    }

    // Puts the tone `mark` on the right vowel of one syllable. Returns the new syllable (or null).
    function vkPlaceTone(word, mark, toggle) {
      const chars = Array.from(word);
      const d = chars.map(c => c.normalize('NFD'));
      const base = d.map(x => x[0].toLowerCase());
      let vs = [];
      base.forEach((b, i) => { if ('aeiouy'.includes(b)) vs.push(i); });
      const b = base.join('');
      if (b.startsWith('qu') && vs[0] === 1) vs = vs.filter(i => i !== 1);                     // qu + vowel: u is a consonant
      else if (b.startsWith('gi') && vs.length > 1 && vs[0] === 1) vs = vs.filter(i => i !== 1); // gi + vowel: i is a consonant
      if (!vs.length) return null;

      const modified = vs.filter(i => /[\u0302\u0306\u031B]/.test(d[i])); // â ê ô ă ơ ư take the mark first
      let pos;
      if (modified.length) pos = modified[modified.length - 1];
      else if (vs.length === 1) pos = vs[0];
      else if (vs.length === 2) {
        const hasFinal = vs[1] < chars.length - 1;
        const pair = base[vs[0]] + base[vs[1]];
        pos = (hasFinal || ['oa', 'oe', 'uy'].includes(pair)) ? vs[1] : vs[0];
      } else pos = vs[1];

      const cur = d[pos].match(VK_TONE_RE);
      const out = chars.map((c, i) => i === pos ? c : d[i].replace(VK_TONE_RE, '').normalize('NFC'));
      let nd = d[pos].replace(VK_TONE_RE, '');
      const remove = toggle && cur && cur[0] === mark;
      if (!remove) nd += mark;
      out[pos] = nd.normalize('NFC');
      return out.join('');
    }

    function vkReplaceWordBeforeCaret(fn) {
      const el = document.getElementById('vietnameseInput');
      if (!el || el.readOnly) return;
      const [c] = vkCaret(el);
      const before = el.value.slice(0, c);
      const after = el.value.slice(c);
      const m = before.match(/\p{L}+$/u);
      if (!m) return;
      const nw = fn(m[0]);
      if (nw == null || nw === m[0]) return;
      const head = before.slice(0, before.length - m[0].length);
      el.value = head + nw + after;
      el.setSelectionRange(head.length + nw.length, head.length + nw.length);
    }

    // --- Telex input: aa=â ee=ê oo=ô aw=ă ow=ơ uw=ư w=ư dd=đ | s=sắc f=huyền r=hỏi x=ngã j=nặng z=clear ---
    const VK_TELEX_TONES = { s: '\u0301', f: '\u0300', r: '\u0309', x: '\u0303', j: '\u0323' };
    const VK_CIRC = '\u0302', VK_BREVE = '\u0306', VK_HORN = '\u031B';

    function vkParts(ch) {
      const d = ch.normalize('NFD');
      return { base: d[0], mods: d.slice(1).replace(VK_TONE_RE, ''), tones: (d.match(VK_TONE_RE) || []).join('') };
    }
    function vkBuild(base, mods, tones) { return (base + mods + tones).normalize('NFC'); }

    // Flexible Telex composer. Shape/tone keys may be entered after the rest of
    // the syllable (for example: duong + w + f + d -> đường).
    function vkTelex(word, c) {
      const chars = Array.from(word);
      const last = chars.length - 1;
      const P = chars.map(vkParts);

      // đ: support both the usual dd sequence and a late d key.
      if (c === 'd') {
        if (last >= 0 && chars[last] === 'd') {
          chars[last] = 'đ';
          return chars.join('');
        }
        if (last >= 0 && chars[last] === 'đ') {
          chars[last] = 'd';
          return chars.join('') + 'd';
        }
        if (chars.length && P[0].base === 'd' && P[0].mods === '') {
          chars[0] = 'đ';
          return chars.join(''); // late conversion: consume this d key
        }
        return null;
      }

      // â / ê / ô: locate the most recent matching vowel in the syllable,
      // not just the character immediately before the caret.
      if (c === 'a' || c === 'e' || c === 'o') {
        for (let i = last; i >= 0; i--) {
          if (P[i].base !== c) continue;
          if (P[i].mods === '') {
            chars[i] = vkBuild(c, VK_CIRC, P[i].tones);
            return chars.join('');
          }
          if (P[i].mods === VK_CIRC) {
            chars[i] = vkBuild(c, '', P[i].tones);
            return chars.join('') + c;
          }
          break;
        }
        return null;
      }

      // w: ă, ơ, ư and the uơ/ươ pair. It can be typed after final consonants.
      if (c === 'w') {
        const vowels = [];
        for (let i = 0; i <= last; i++) if ('aeiouy'.includes(P[i].base)) vowels.push(i);
        if (!vowels.length) return null;
        const v = vowels[vowels.length - 1];
        const b = P[v].base, m = P[v].mods;
        if (b === 'o' && vowels.length > 1) {
          const u = vowels[vowels.length - 2];
          if (P[u].base === 'u' && P[u].mods === '' && m === '') {
            chars[u] = vkBuild('u', VK_HORN, P[u].tones);
            chars[v] = vkBuild('o', VK_HORN, P[v].tones);
            return chars.join('');
          }
          if (P[u].base === 'u' && P[u].mods === VK_HORN && m === VK_HORN) {
            chars[u] = vkBuild('u', '', P[u].tones);
            chars[v] = vkBuild('o', '', P[v].tones);
            return chars.join('') + 'w';
          }
        }
        const target = { a: VK_BREVE, o: VK_HORN, u: VK_HORN }[b];
        if (!target) return null;
        if (m === '') { chars[v] = vkBuild(b, target, P[v].tones); return chars.join(''); }
        if (m === target) { chars[v] = vkBuild(b, '', P[v].tones); return chars.join('') + 'w'; }
        return null;
      }

      if (c === 'z') {
        if (!P.some(p => p.tones)) return null;
        return chars.map((ch, i) => vkBuild(P[i].base, P[i].mods, '')).join('');
      }

      if (VK_TELEX_TONES[c]) {
        const mark = VK_TELEX_TONES[c];
        const nw = vkPlaceTone(word, mark, true);
        if (nw === null) return null;
        const hadSameTone = P.some(p => p.tones.includes(mark));
        const stillHasTone = !!nw.normalize('NFD').match(VK_TONE_RE);
        return hadSameTone && !stillHasTone ? nw + c : nw;
      }
      return null;
    }

    function vkTelexAtCaret(c) {
      const el = document.getElementById('vietnameseInput');
      if (!el || el.readOnly) return false;
      const [pos] = vkCaret(el);
      const before = el.value.slice(0, pos);
      const m = before.match(/\p{L}+$/u);
      const word = m ? m[0] : '';
      const nw = vkTelex(word, c);
      if (nw === null) return false;
      const head = before.slice(0, before.length - word.length);
      el.value = head + nw + el.value.slice(pos);
      el.setSelectionRange(head.length + nw.length, head.length + nw.length);
      return true;
    }

    // After typing another letter, move an existing tone mark to where it belongs (e.g. to+sắc, then a -> toá)
    function vkRetone() {
      vkReplaceWordBeforeCaret(w => {
        const marks = w.normalize('NFD').match(VK_TONE_RE);
        return marks ? vkPlaceTone(w, marks[0], false) : null;
      });
    }

    document.addEventListener('DOMContentLoaded', function () {
      const toggle = document.getElementById('vkToggle');
      if (toggle) toggle.checked = vkPrefEnabled();
      const quiz = document.getElementById('quizScreen');
      if (quiz) new MutationObserver(updateVirtualKeyboard).observe(quiz, { attributes: true, attributeFilter: ['class'] });
      vkMobileMQ.addEventListener('change', updateVirtualKeyboard);
      window.addEventListener('resize', updateVirtualKeyboard);
      updateVirtualKeyboard();
    });

    // --- INITIALIZATION ---
    document.addEventListener('DOMContentLoaded', function () {
      // Remove leftover data of the deleted 動物II course
      if (progressData.animals2) { delete progressData.animals2; saveProgress(); }
      clearInProgressSnapshot('animals2', false);
      clearInProgressSnapshot('animals2', true);

      // Keep the keyboard open on mobile when tapping the check / next buttons
      ['checkBtn', 'nextBtn'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('mousedown', ev => ev.preventDefault());
      });

      updateAllCategoryButtons();
      renderFolders();
    });
