const socket = io();

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const FILES = ['a','b','c','d','e','f','g','h'];
const RANKS = ['8','7','6','5','4','3','2','1'];

// ===== FORMATS / DIFFICULTIES / VARIANTS =====
const FORMATS = [
  { t:'1+0',  n:'Пуля',     label:'1 мин',  time:60   },
  { t:'3+0',  n:'Блиц',     label:'3 мин',  time:180  },
  { t:'5+0',  n:'Блиц',     label:'5 мин',  time:300  },
  { t:'10+0', n:'Рапид',    label:'10 мин', time:600  },
  { t:'30+0', n:'Классика', label:'30 мин', time:1800 },
];
const DIFFICULTIES = [
  { t:'Лёгкий',       n:'для новичка', level:2 },
  { t:'Средний',      n:'уверенный',   level:4 },
  { t:'Сложный',      n:'опытный',     level:6 },
  { t:'Гроссмейстер', n:'максимум',    level:8 },
];
const VARIANTS = [
  { t:'standard', n:'Обычные',     sub:'классические шахматы' },
  { t:'chess960', n:'Шахматы 960', sub:'случайная расстановка' },
];

let selectedFormat  = '5+0';
let gameTimeSeconds = 300;
let selectedDiff    = 'Средний';
let selectedVariant = 'standard';

// Chess 960
function generateChess960Fen() {
  const rank = Array(8).fill(null);
  rank[[1,3,5,7][Math.floor(Math.random()*4)]] = 'b';
  rank[[0,2,4,6][Math.floor(Math.random()*4)]] = 'b';
  let empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'q';
  empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'n';
  empty = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[empty.splice(Math.floor(Math.random()*empty.length),1)[0]] = 'n';
  const last3 = rank.reduce((a,v,i)=>v===null?[...a,i]:a,[]);
  rank[last3[0]]='r'; rank[last3[1]]='k'; rank[last3[2]]='r';
  const b = rank.join('');
  const w = rank.map(p=>p.toUpperCase()).join('');
  return `${b}/pppppppp/8/8/8/8/PPPPPPPP/${w} w KQkq - 0 1`;
}

// ===== GAME STATE =====
let chess = new Chess();
let mode = 'bot';
let myColor = 'w';
let gameId = null;
let selectedSquare = null;
let legalTargets = [];
let lastMove = null;
let flipped = false;
let botThinking = false;
let resigned = false;
let drawnByAgreement = false;
let timedOut = false;
let onlineEnded = false;
let timeLeft = { w: gameTimeSeconds, b: gameTimeSeconds };
let timerInterval = null;
let difficulty = 4;

// history navigation
let historyFens = [];   // FEN after each half-move
let startFen    = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
let viewPly     = 0;    // 0 = start, historyFens.length = live

// friend invite in progress
let pendingInviteTgId = null;

// ===== ELEMENTS =====
const boardEl             = document.getElementById('board');
let currentBoardEl        = boardEl;
const moveCounterEl       = document.getElementById('move-counter');
const gameModeLabelEl     = document.getElementById('game-mode-label');
const gameMessageEl       = document.getElementById('game-message');
const movesListEl         = document.getElementById('moves-list');
const oppClockEl          = document.getElementById('opp-clock');
const playerClockEl       = document.getElementById('player-clock');
const oppStatusEl         = document.getElementById('opp-status');
const playerStatusEl      = document.getElementById('player-status');
const playerDotEl         = document.getElementById('player-dot');
const oppAvatarEl         = document.getElementById('opp-avatar');
const oppNameEl           = document.getElementById('opp-name');
const btnNewGameEl        = document.getElementById('btn-new-game');
const ingamePlayerNameEl  = document.getElementById('ingame-player-name');
const ingamePlayerAvatarEl= document.getElementById('ingame-player-avatar');

// nav buttons
const btnNavFirst = document.getElementById('btn-nav-first');
const btnNavPrev  = document.getElementById('btn-nav-prev');
const btnNavNext  = document.getElementById('btn-nav-next');
const btnNavLast  = document.getElementById('btn-nav-last');

// ===== SCREENS =====
const screenMenuEl    = document.getElementById('screen-menu');
const screenWaitingEl = document.getElementById('screen-waiting');
const screenGameEl    = document.getElementById('screen-game');
const screenPuzzleEl  = document.getElementById('screen-puzzle');
const screenProfileEl = document.getElementById('screen-profile');
const screenTasksEl   = document.getElementById('screen-tasks');
const screenFriendsEl = document.getElementById('screen-friends');
const screenSudokuEl  = document.getElementById('screen-sudoku');
const difficultyModalEl = document.getElementById('difficulty-modal');
const modalOnlineEl   = document.getElementById('modal-online');
const queueCounterEl  = document.getElementById('queue-counter');
const bottomNavEl     = document.getElementById('bottom-nav');

function showScreen(el) {
  [screenMenuEl, screenWaitingEl, screenGameEl, screenPuzzleEl, screenProfileEl, screenTasksEl, screenFriendsEl, screenSudokuEl]
    .forEach((s) => s.classList.add('hidden'));
  el.classList.remove('hidden');
  const noNav = [screenGameEl, screenPuzzleEl, screenWaitingEl, screenSudokuEl].includes(el);
  bottomNavEl.style.display = noNav ? 'none' : '';
  if (!noNav) {
    const key = el===screenMenuEl?'menu':el===screenTasksEl?'tasks':el===screenFriendsEl?'friends':el===screenProfileEl?'profile':null;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.screen===key));
  }
}

// ===== BOTTOM NAV =====
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const t = btn.dataset.screen;
    if (t==='menu')    showScreen(screenMenuEl);
    else if (t==='tasks')   { renderTasksList(); showScreen(screenTasksEl); }
    else if (t==='friends') { loadFriendsFromServer(); showScreen(screenFriendsEl); }
    else if (t==='profile') { renderThemeSwatches(); renderRecentGames(); renderProfileFriends(); applyProfileToUI(); showScreen(screenProfileEl); }
  });
});

// ===== PROFILE (localStorage + server sync) =====
const BOARD_THEMES = {
  classic: { name:'Классика',  light:'#ffedb0', dark:'#86d35a', hlLight:'#ffd24a', hlDark:'#5fb848' },
  candy:   { name:'Конфетки',  light:'#ffe3f2', dark:'#ff9fd2', hlLight:'#ffd24a', hlDark:'#ff7ab8' },
  ocean:   { name:'Океан',     light:'#d6f0ff', dark:'#5bc0ff', hlLight:'#ffd24a', hlDark:'#3aa8f0' },
  grape:   { name:'Виноград',  light:'#ece1ff', dark:'#a988ff', hlLight:'#ffd24a', hlDark:'#8f6ff0' },
};

const PROFILE_KEY = 'chess_profile';
const STATS_KEY   = 'chess_stats';
const RECENT_KEY  = 'chess_recent';

function loadJSON(key, fallback) {
  try { const r=localStorage.getItem(key); return r?JSON.parse(r):fallback; } catch { return fallback; }
}
function saveJSON(key, value) { localStorage.setItem(key, JSON.stringify(value)); }

let profile = loadJSON(PROFILE_KEY, { nickname:'Игрок', avatar:null, theme:'classic', tgId:null, username:null });
let stats   = loadJSON(STATS_KEY,   { games:0, wins:0, losses:0, draws:0 });
let recentGames = loadJSON(RECENT_KEY, []);

// ===== TELEGRAM WEB APP =====
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  const tgUser = tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (tgUser) {
    profile.tgId    = String(tgUser.id);
    profile.username= tgUser.username || null;
    if (!profile.nickname || profile.nickname === 'Игрок') {
      profile.nickname = tgUser.username || tgUser.first_name || 'Игрок';
    }
    if (tgUser.photo_url && !profile.avatar) profile.avatar = tgUser.photo_url;
    saveJSON(PROFILE_KEY, profile);
  }
}

// Register profile with server
function registerProfile() {
  if (!profile.tgId) return;
  socket.emit('register_profile', {
    tgId:     profile.tgId,
    nickname: profile.nickname,
    username: profile.username,
    chatId:   tg ? tg.initDataUnsafe?.user?.id : null,
    avatar:   profile.avatar,
    theme:    profile.theme,
    stats,
  });
}

socket.on('profile_synced', (serverProfile) => {
  // Server may have more up-to-date friend data; we don't overwrite local prefs
  console.log('Profile synced with server');
});

socket.on('pending_friend_requests', (requests) => {
  // Will be loaded when friends screen opens
});

function initialsOf(name) { return (name||'').trim().slice(0,2).toUpperCase()||'ИГ'; }

function applyAvatarTo(el) {
  if (!el) return;
  if (profile.avatar) { el.style.backgroundImage=`url(${profile.avatar})`; el.textContent=''; }
  else { el.style.backgroundImage='none'; el.textContent=initialsOf(profile.nickname); }
}

function applyProfileToUI() {
  ingamePlayerNameEl.textContent = profile.nickname;
  applyAvatarTo(ingamePlayerAvatarEl);

  const nicknameInput = document.getElementById('nickname-input');
  if (nicknameInput && document.activeElement!==nicknameInput) nicknameInput.value = profile.nickname;
  applyAvatarTo(document.getElementById('profile-avatar'));

  const handle = document.getElementById('profile-tg-handle');
  if (handle) handle.textContent = profile.username ? `@${profile.username}` : '';

  document.getElementById('stat-games').textContent   = stats.games;
  document.getElementById('stat-wins').textContent    = stats.wins;
  document.getElementById('stat-losses').textContent  = stats.losses;
  document.getElementById('stat-draws').textContent   = stats.draws;

  // compat hidden elements
  const headerNameEl = document.getElementById('header-name');
  if (headerNameEl) headerNameEl.textContent = profile.nickname;
}

function renderThemeSwatches() {
  const wrap = document.getElementById('theme-swatches');
  if (!wrap) return;
  wrap.innerHTML = '';
  Object.keys(BOARD_THEMES).forEach((key) => {
    const t = BOARD_THEMES[key];
    const btn = document.createElement('button');
    btn.className = 'theme-swatch-btn'+(profile.theme===key?' active':'');
    btn.title = t.name;
    btn.style.background = `conic-gradient(${t.light} 90deg, ${t.dark} 90deg 180deg, ${t.light} 180deg 270deg, ${t.dark} 270deg)`;
    btn.addEventListener('click', () => {
      profile.theme = key;
      saveJSON(PROFILE_KEY, profile);
      if (profile.tgId) socket.emit('save_profile_field', { tgId:profile.tgId, field:'theme', value:key });
      renderThemeSwatches();
      renderBoard();
    });
    wrap.appendChild(btn);
  });
}

function renderRecentGames() {
  const list = document.getElementById('recent-games-list');
  if (!list) return;
  list.innerHTML = '';
  if (!recentGames.length) { list.innerHTML='<div style="padding:20px;text-align:center;font-weight:700;font-size:13px;color:rgba(20,20,20,.4);">Пока нет сыгранных партий</div>'; return; }
  recentGames.slice().reverse().forEach((g) => {
    const card = document.createElement('div');
    card.className = 'recent-game-card';
    const tagBg = g.result==='win'?'#bfe84a':g.result==='loss'?'#ff7a7a':'#e4dff0';
    const tag   = g.result==='win'?'В':g.result==='loss'?'П':'Н';
    card.innerHTML=`<div class="result-badge" style="background:${tagBg}">${tag}</div><div class="recent-opp-info"><div class="recent-opp-name">vs ${g.opponent}</div><div class="recent-format">${g.mode}</div></div><div class="recent-date">${g.date}</div>`;
    list.appendChild(card);
  });
}

// ===== PROFILE SCREEN HANDLERS =====
document.getElementById('profile-trigger').addEventListener('click', () => {
  renderThemeSwatches(); renderRecentGames(); renderProfileFriends(); applyProfileToUI();
  showScreen(screenProfileEl);
});
document.getElementById('btn-profile-to-menu').addEventListener('click', () => showScreen(screenMenuEl));
document.getElementById('btn-profile-to-friends').addEventListener('click', () => { loadFriendsFromServer(); showScreen(screenFriendsEl); });

document.getElementById('nickname-input').addEventListener('input', (e) => {
  profile.nickname = e.target.value.trim() || 'Игрок';
  saveJSON(PROFILE_KEY, profile);
  if (profile.tgId) socket.emit('save_profile_field', { tgId:profile.tgId, field:'nickname', value:profile.nickname });
  applyProfileToUI();
});

document.getElementById('btn-upload-avatar').addEventListener('click', () => document.getElementById('avatar-file-input').click());
document.getElementById('avatar-file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { profile.avatar=reader.result; saveJSON(PROFILE_KEY,profile); applyProfileToUI(); };
  reader.readAsDataURL(file);
});

['tab-btn-recent','tab-btn-friends'].forEach((id) => { const el=document.getElementById(id); if(el) el.addEventListener('click',()=>{}); });

// ===== STATS =====
function recordGameResult(result, opponentName, modeLabel) {
  stats.games += 1;
  if (result==='win') stats.wins+=1; else if (result==='loss') stats.losses+=1; else stats.draws+=1;
  saveJSON(STATS_KEY, stats);
  if (profile.tgId) socket.emit('save_profile_field', { tgId:profile.tgId, field:'stats', value:stats });
  recentGames.push({ opponent:opponentName, result, mode:modeLabel, date:new Date().toLocaleDateString('ru-RU') });
  if (recentGames.length>30) recentGames.shift();
  saveJSON(RECENT_KEY, recentGames);
}

// ===== FRIENDS =====
const FRIEND_AVATARS = ['#ffd24a','#ffb84d','#bfe84a','#ff9fd2','#a988ff','#5bc0ff'];
const FRIEND_GLYPHS  = ['♞','♟','♛','♜','♝','♚'];

function loadFriendsFromServer() {
  socket.emit('get_friends');
}

socket.on('friends_data', ({ friends, requestsIn, requestsOut }) => {
  renderFriendsScreen({ friends, requestsIn, requestsOut });
  renderProfileFriends(friends);
});

socket.on('friends_updated', () => loadFriendsFromServer());
socket.on('friend_request_received', ({ tgId, nickname }) => {
  showFriendNotification(`${nickname} хочет добавить тебя в друзья`);
  loadFriendsFromServer();
});
socket.on('friend_request_accepted', ({ tgId, nickname }) => {
  showFriendNotification(`${nickname} принял заявку в друзья`);
  loadFriendsFromServer();
});

function showFriendNotification(text) {
  const n = document.createElement('div');
  n.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#ffd24a;border:3px solid #141414;border-radius:14px;box-shadow:4px 4px 0 #141414;padding:12px 20px;font-weight:800;font-size:14px;z-index:9999;max-width:300px;text-align:center;';
  n.textContent = text;
  document.body.appendChild(n);
  setTimeout(() => n.remove(), 3500);
}

function renderFriendsScreen({ friends=[], requestsIn=[], requestsOut=[] } = {}) {
  // Incoming requests
  const inSec = document.getElementById('friends-incoming-section');
  const inList = document.getElementById('friends-incoming-list');
  if (inSec) inSec.classList.toggle('hidden', requestsIn.length === 0);
  if (inList) {
    inList.innerHTML = '';
    requestsIn.forEach((u) => {
      const card = document.createElement('div');
      card.className = 'friend-request-card';
      card.innerHTML = `
        <div class="friend-avatar" style="background:${FRIEND_AVATARS[0]};font-size:22px;align-items:center;">♟</div>
        <div class="friend-info"><div class="friend-name">${u.nickname}</div>${u.username?`<div class="friend-status">@${u.username}</div>`:''}</div>
        <div class="friend-req-actions">
          <button class="pill-btn-sm confirm">✓</button>
          <button class="pill-btn-sm" style="background:#ff7a7a;">✕</button>
        </div>`;
      card.querySelectorAll('button')[0].addEventListener('click', () => {
        socket.emit('accept_friend_request', { fromTgId: u.tgId });
        card.style.transition = 'opacity .2s'; card.style.opacity = '0';
        setTimeout(() => card.remove(), 200);
        if (!inList.children.length) inSec.classList.add('hidden');
      });
      card.querySelectorAll('button')[1].addEventListener('click', () => {
        socket.emit('decline_friend_request', { fromTgId: u.tgId });
        card.style.transition = 'opacity .2s'; card.style.opacity = '0';
        setTimeout(() => card.remove(), 200);
        if (!inList.children.length) inSec.classList.add('hidden');
      });
      inList.appendChild(card);
    });
  }

  // Outgoing requests
  const outSec = document.getElementById('friends-outgoing-section');
  const outList = document.getElementById('friends-outgoing-list');
  if (outSec) outSec.classList.toggle('hidden', requestsOut.length === 0);
  if (outList) {
    outList.innerHTML = '';
    requestsOut.forEach((u) => {
      const card = document.createElement('div');
      card.className = 'friend-request-card';
      card.innerHTML = `
        <div class="friend-avatar" style="background:#d4cce6;font-size:22px;align-items:center;">♟</div>
        <div class="friend-info"><div class="friend-name">${u.nickname}</div>${u.username?`<div class="friend-status">@${u.username} · ожидает</div>`:''}</div>`;
      outList.appendChild(card);
    });
  }

  // Friends list
  const list = document.getElementById('friends-screen-list');
  if (!list) return;
  list.innerHTML = '';
  if (!friends.length) {
    list.innerHTML='<div style="padding:24px;text-align:center;font-weight:700;font-size:14px;color:rgba(20,20,20,.5);">Список друзей пуст</div>';
    return;
  }
  friends.forEach((u, idx) => {
    const hue   = FRIEND_AVATARS[idx%FRIEND_AVATARS.length];
    const glyph = FRIEND_GLYPHS[idx%FRIEND_GLYPHS.length];
    const card  = document.createElement('div');
    card.className = 'friend-card';
    const onlineDot = u.online ? '#bfe84a' : '#b9b2c9';
    const onlineText= u.online ? 'в сети' : 'не в сети';
    card.innerHTML = `
      <div class="friend-avatar" style="background:${hue}"><span style="margin-bottom:-3px">${glyph}</span></div>
      <div class="friend-info">
        <div class="friend-name">${u.nickname}</div>
        <div class="friend-status"><span class="friend-status-dot" style="background:${onlineDot}"></span><span style="font-weight:700;font-size:12px;color:#8a82a0;">${onlineText}</span></div>
      </div>
      <button class="friend-btn" style="background:#bfe84a;">♟ Играть</button>`;
    card.querySelector('.friend-btn').addEventListener('click', () => openFriendInviteModal(u));
    list.appendChild(card);
  });
}

function renderProfileFriends(friends = []) {
  const row = document.getElementById('profile-friends-row');
  if (!row) return;
  row.innerHTML = '';
  if (!friends.length) { row.innerHTML='<div style="font-weight:700;font-size:13px;color:rgba(20,20,20,.4)">Друзей пока нет</div>'; return; }
  friends.slice(0,4).forEach((u, idx) => {
    const hue   = FRIEND_AVATARS[idx%FRIEND_AVATARS.length];
    const glyph = FRIEND_GLYPHS[idx%FRIEND_GLYPHS.length];
    const chip  = document.createElement('div');
    chip.className = 'profile-friend-chip';
    chip.innerHTML = `<div class="profile-friend-avatar" style="background:${hue}"><span style="margin-bottom:-3px">${glyph}</span><div class="profile-friend-dot" style="background:${u.online?'#bfe84a':'#b9b2c9'}"></div></div><span class="profile-friend-name">${u.nickname}</span>`;
    row.appendChild(chip);
  });
}

// Friend search
document.getElementById('btn-find-friend').addEventListener('click', () => {
  const val = document.getElementById('friends-screen-search').value.trim();
  if (!val) return;
  socket.emit('find_user', { username: val });
});
document.getElementById('friends-screen-search').addEventListener('keydown', (e) => {
  if (e.key==='Enter') document.getElementById('btn-find-friend').click();
});

socket.on('find_user_result', ({ user, error }) => {
  const res = document.getElementById('friend-search-result');
  res.classList.remove('hidden');
  if (error) {
    res.innerHTML = '<div style="font-weight:700;font-size:14px;color:#ff4444;">Пользователь не найден. Попроси друга открыть игру хотя бы раз через Telegram-бота.</div>';
    return;
  }
  res.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;">
      <div style="width:44px;height:44px;border-radius:12px;background:#a988ff;border:3px solid #141414;display:flex;align-items:center;justify-content:center;font-size:22px;">♟</div>
      <div style="flex:1;"><div style="font-family:'Unbounded',sans-serif;font-weight:700;font-size:15px;">${user.nickname}</div><div style="font-size:12px;font-weight:700;color:#8a82a0;">@${user.username||''}</div></div>
      <button id="btn-send-friend-req" class="pill-btn-sm">+ Добавить</button>
    </div>`;
  document.getElementById('btn-send-friend-req').addEventListener('click', () => {
    socket.emit('send_friend_request', { toTgId: user.tgId });
    document.getElementById('btn-send-friend-req').textContent = 'Отправлено ✓';
    document.getElementById('btn-send-friend-req').disabled = true;
  });
});

socket.on('friend_request_result', ({ ok, error }) => {
  if (!ok) showFriendNotification(error==='already_friends'?'Уже в друзьях':'Ошибка отправки заявки');
});

// ===== FRIEND INVITE TO GAME =====
let friendInviteTarget = null;

function openFriendInviteModal(friendUser) {
  friendInviteTarget = friendUser;
  renderVariantPills('variant-pills-online', true);
  renderFormatPills('format-pills-online', true);
  document.querySelector('#modal-online .modal-title').textContent = `Играть с ${friendUser.nickname}`;
  document.getElementById('btn-start-online').textContent = 'Отправить приглашение';
  document.getElementById('btn-start-online').dataset.mode = 'friend';
  modalOnlineEl.classList.remove('hidden');
}

document.getElementById('btn-start-online').addEventListener('click', () => {
  const isFriendMode = document.getElementById('btn-start-online').dataset.mode === 'friend';
  modalOnlineEl.classList.add('hidden');

  if (isFriendMode && friendInviteTarget) {
    socket.emit('invite_friend', { toTgId: friendInviteTarget.tgId, chess960: selectedVariant==='chess960', timeSeconds: gameTimeSeconds });
    showFriendNotification(`Приглашение отправлено ${friendInviteTarget.nickname}`);
    friendInviteTarget = null;
    delete document.getElementById('btn-start-online').dataset.mode;
    document.getElementById('btn-start-online').textContent = 'Найти соперника';
    document.querySelector('#modal-online .modal-title').textContent = 'Игра онлайн';
  } else {
    socket.emit('join_queue');
    queueCounterEl.textContent = '1 / 2 игроков готовы';
    showScreen(screenWaitingEl);
  }
});

socket.on('invite_sent', ({ ok, via, error }) => {
  if (!ok) showFriendNotification('Друг не в сети — приглашение отправлено в Telegram');
});

socket.on('game_invite', ({ fromTgId, fromName, chess960, timeSeconds }) => {
  pendingInviteTgId = fromTgId;
  const modal = document.getElementById('modal-friend-invite');
  document.getElementById('invite-from-name').textContent = `${fromName} приглашает тебя сыграть`;
  modal.classList.remove('hidden');
  // Store params for accept
  modal.dataset.chess960    = chess960 ? '1' : '0';
  modal.dataset.timeSeconds = timeSeconds || 300;
  // Auto-set format
  const fmt = FORMATS.find((f) => f.time === (timeSeconds||300));
  if (fmt) { selectedFormat=fmt.t; gameTimeSeconds=fmt.time; }
  selectedVariant = chess960 ? 'chess960' : 'standard';
});

document.getElementById('btn-accept-invite').addEventListener('click', () => {
  if (!pendingInviteTgId) return;
  document.getElementById('modal-friend-invite').classList.add('hidden');
  socket.emit('accept_game_invite', { fromTgId: pendingInviteTgId });
  pendingInviteTgId = null;
});
document.getElementById('btn-decline-invite').addEventListener('click', () => {
  document.getElementById('modal-friend-invite').classList.add('hidden');
  pendingInviteTgId = null;
});

socket.on('invite_accepted_via_bot', ({ fromTgId }) => {
  // The friend accepted via bot; we'll pair them when they connect
  showFriendNotification('Друг принял приглашение! Ожидайте...');
});

// ===== MODAL PILL RENDERERS =====
function renderVariantPills(containerId, isOnline) {
  const c = document.getElementById(containerId); if (!c) return;
  c.innerHTML = '';
  VARIANTS.forEach((v) => {
    const btn = document.createElement('button');
    btn.className = 'format-pill'+(v.t===selectedVariant?(isOnline?' active-green':' active'):'');
    btn.innerHTML = `<div class="pill-time">${v.n}</div><div class="pill-name">${v.sub}</div>`;
    btn.addEventListener('click', () => { selectedVariant=v.t; renderVariantPills(containerId,isOnline); });
    c.appendChild(btn);
  });
}

function renderFormatPills(containerId, isOnline) {
  const c = document.getElementById(containerId); if (!c) return;
  c.innerHTML = '';
  FORMATS.forEach((f) => {
    const btn = document.createElement('button');
    btn.className = 'format-pill'+(f.t===selectedFormat?(isOnline?' active-green':' active'):'');
    btn.innerHTML = `<div class="pill-time">${f.label}</div><div class="pill-name">${f.n}</div>`;
    btn.addEventListener('click', () => { selectedFormat=f.t; gameTimeSeconds=f.time; renderFormatPills(containerId,isOnline); });
    c.appendChild(btn);
  });
}

function renderDiffPills() {
  const c = document.getElementById('difficulty-levels'); if (!c) return;
  c.innerHTML = '';
  DIFFICULTIES.forEach((d) => {
    const btn = document.createElement('button');
    btn.className = 'diff-pill'+(d.t===selectedDiff?' active':'');
    btn.innerHTML = `<div class="pill-time">${d.t}</div><div class="pill-name">${d.n}</div>`;
    btn.addEventListener('click', () => { selectedDiff=d.t; difficulty=d.level; renderDiffPills(); });
    c.appendChild(btn);
  });
}

// ===== SOLO MODAL =====
document.getElementById('mode-bot').addEventListener('click', () => {
  renderVariantPills('variant-pills', false);
  renderFormatPills('format-pills', false);
  renderDiffPills();
  difficultyModalEl.classList.remove('hidden');
});
document.getElementById('btn-cancel-difficulty').addEventListener('click', () => difficultyModalEl.classList.add('hidden'));
difficultyModalEl.addEventListener('click', (e) => { if (e.target===difficultyModalEl) difficultyModalEl.classList.add('hidden'); });
document.getElementById('btn-start-solo').addEventListener('click', () => {
  difficultyModalEl.classList.add('hidden');
  startBotGame();
});

// ===== ONLINE MODAL =====
document.getElementById('mode-online').addEventListener('click', () => {
  delete document.getElementById('btn-start-online').dataset.mode;
  document.getElementById('btn-start-online').textContent = 'Найти соперника';
  document.querySelector('#modal-online .modal-title').textContent = 'Игра онлайн';
  friendInviteTarget = null;
  renderVariantPills('variant-pills-online', true);
  renderFormatPills('format-pills-online', true);
  modalOnlineEl.classList.remove('hidden');
});
document.getElementById('btn-cancel-online').addEventListener('click', () => modalOnlineEl.classList.add('hidden'));
modalOnlineEl.addEventListener('click', (e) => { if (e.target===modalOnlineEl) modalOnlineEl.classList.add('hidden'); });

document.getElementById('btn-cancel-queue').addEventListener('click', () => socket.emit('leave_queue'));
socket.on('queue_update', ({ count, needed }) => { queueCounterEl.textContent = `${count} / ${needed} игроков готовы`; });
socket.on('queue_left',   () => showScreen(screenMenuEl));

// ===== ONLINE GAME START =====
socket.on('game_start', ({ gameId: gid, color, fen, opponentName, chess960, timeSeconds }) => {
  gameId  = gid;
  mode    = 'online';
  myColor = color;
  flipped = color === 'b';
  currentBoardEl = boardEl;
  if (timeSeconds) gameTimeSeconds = timeSeconds;
  if (chess960 !== undefined) selectedVariant = chess960 ? 'chess960' : 'standard';

  const fmt = FORMATS.find((f) => f.t===selectedFormat) || FORMATS[2];
  const is960 = selectedVariant === 'chess960';
  gameModeLabelEl.textContent = `${fmt.n} · ${fmt.label}${is960?' · 960':''}`;

  oppAvatarEl.textContent = (opponentName||'OP').slice(0,2).toUpperCase();
  oppAvatarEl.style.backgroundImage = 'none';
  oppAvatarEl.classList.add('avatar-text');
  oppNameEl.textContent = opponentName || 'Соперник';
  btnNewGameEl.classList.add('hidden');

  chess = new Chess();
  if (fen && fen !== chess.fen()) chess.load(fen);

  startGameCommon();
});

socket.on('move_made', ({ move, fen }) => {
  if (mode!=='online') return;
  chess.load(fen);
  lastMove = { from:move.from, to:move.to };
  pushHistory(fen);
  afterMove();
  handleGameEnd();
});

socket.on('move_rejected', () => { clearSelection(); renderBoard(); });
socket.on('draw_offered', () => { if (window.confirm('Соперник предлагает ничью. Принять?')) socket.emit('accept_draw',{gameId}); });

socket.on('game_ended', ({ reason, winnerColor }) => {
  if (mode!=='online'||onlineEnded||reason==='board') return;
  onlineEnded = true;
  stopTimer(); clearSelection(); renderBoard();
  let text;
  if (reason==='resign')   text=`${colorLabel(winnerColor)} победили — соперник сдался.`;
  else if (reason==='draw')     text='Ничья по соглашению.';
  else if (reason==='timeout')  text=`Время вышло! Победили ${colorLabel(winnerColor)}.`;
  else text='Игра завершена.';
  showMessage(text);
  updateSideStatus();
  recordGameResult(reason==='draw'?'draw':winnerColor===myColor?'win':'loss', oppNameEl.textContent, 'онлайн');
});

socket.on('opponent_disconnected', () => {
  if (mode!=='online'||onlineEnded) return;
  onlineEnded=true; stopTimer();
  showMessage('Соперник отключился. Вы победили.');
  updateSideStatus();
  recordGameResult('win', oppNameEl.textContent, 'онлайн');
});

document.getElementById('btn-to-menu').addEventListener('click', () => {
  if (mode==='online'&&gameId&&!isGameOver()) socket.emit('resign',{gameId});
  stopTimer(); gameId=null; showScreen(screenMenuEl);
});

// ===== BOT MODE =====
function startBotGame() {
  mode='bot'; myColor='w'; gameId=null; flipped=false;
  currentBoardEl = boardEl;
  const fmt = FORMATS.find((f)=>f.t===selectedFormat)||FORMATS[2];
  const is960 = selectedVariant==='chess960';
  gameModeLabelEl.textContent = `${fmt.n} · ${fmt.label}${is960?' · 960':''}`;
  oppAvatarEl.textContent='♟'; oppAvatarEl.style.backgroundImage='none';
  oppAvatarEl.style.fontSize='28px'; oppAvatarEl.style.alignItems='flex-end';
  oppNameEl.textContent='Stockfish';
  btnNewGameEl.classList.remove('hidden');
  chess = new Chess();
  if (is960) chess.load(generateChess960Fen());
  startGameCommon();
}

document.getElementById('btn-new-game').addEventListener('click', () => { if (mode==='bot') startBotGame(); });

// ===== SHARED GAME SETUP =====
function startGameCommon() {
  selectedSquare=null; legalTargets=[]; lastMove=null;
  botThinking=false; resigned=false; drawnByAgreement=false; timedOut=false; onlineEnded=false;
  historyFens=[]; startFen=chess.fen(); viewPly=0;
  timeLeft = { w:gameTimeSeconds, b:gameTimeSeconds };
  hideMessage();
  applyProfileToUI();
  renderBoard();
  renderHistory();
  updateMoveCounter();
  updateSideStatus();
  updateNavButtons();
  showScreen(screenGameEl);
  startTimer();
}

document.getElementById('btn-flip').addEventListener('click', () => { flipped=!flipped; renderBoard(); });
document.getElementById('btn-resign').addEventListener('click', () => {
  if (isGameOver()) return;
  if (mode==='online') { socket.emit('resign',{gameId}); return; }
  resigned=true; stopTimer();
  showMessage(`Вы сдались. Победили ${colorLabel(opponentColor(myColor))}.`);
  updateSideStatus();
  recordGameResult('loss','Stockfish','бот');
});
document.getElementById('btn-draw').addEventListener('click', () => {
  if (isGameOver()) return;
  if (mode==='online') { socket.emit('offer_draw',{gameId}); showMessage('Предложение ничьей отправлено…'); setTimeout(()=>{if(!isGameOver())hideMessage();},2500); return; }
  drawnByAgreement=true; stopTimer(); showMessage('Ничья по соглашению.'); updateSideStatus();
  recordGameResult('draw','Stockfish','бот');
});

// ===== HISTORY NAVIGATION =====
function pushHistory(fen) {
  // If we're viewing mid-history and make a move, truncate future
  if (viewPly < historyFens.length) historyFens = historyFens.slice(0, viewPly);
  historyFens.push(fen);
  viewPly = historyFens.length;
}

function fenAtPly(ply) {
  if (ply === 0) return startFen;
  return historyFens[ply - 1];
}

function isAtLive() { return viewPly === historyFens.length; }

function navigateTo(ply) {
  viewPly = Math.max(0, Math.min(historyFens.length, ply));
  const fen = fenAtPly(viewPly);
  const tmp = new Chess(); tmp.load(fen);
  renderBoardFromChess(tmp);
  updateNavButtons();
}

function updateNavButtons() {
  if (!btnNavFirst) return;
  btnNavFirst.disabled = viewPly === 0;
  btnNavPrev.disabled  = viewPly === 0;
  btnNavNext.disabled  = viewPly >= historyFens.length;
  btnNavLast.disabled  = viewPly >= historyFens.length;
}

btnNavFirst.addEventListener('click', () => navigateTo(0));
btnNavPrev.addEventListener('click',  () => navigateTo(viewPly - 1));
btnNavNext.addEventListener('click',  () => navigateTo(viewPly + 1));
btnNavLast.addEventListener('click',  () => navigateTo(historyFens.length));

// ===== BOARD RENDERING =====
function renderBoard() {
  if (isAtLive()) {
    renderBoardFromChess(chess);
  } else {
    const tmp = new Chess(); tmp.load(fenAtPly(viewPly));
    renderBoardFromChess(tmp);
  }
  updateNavButtons();
}

function renderBoardFromChess(chessObj) {
  currentBoardEl.innerHTML = '';
  const board = chessObj.board();
  const checkSquare = findKingInCheckSquare(chessObj);
  const rowOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
  const colOrder = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];

  for (const r of rowOrder) {
    for (const c of colOrder) {
      const square = FILES[c]+RANKS[r];
      const light  = (r+c)%2===0;
      const isHL   = lastMove && (square===lastMove.from || square===lastMove.to) && isAtLive();
      const theme  = BOARD_THEMES[profile.theme] || BOARD_THEMES.classic;
      let bg = isHL ? (light?theme.hlLight:theme.hlDark) : (light?theme.light:theme.dark);

      const cell = document.createElement('div');
      cell.className = 'sq'; cell.style.background=bg; cell.dataset.square=square;

      if (isAtLive() && square===selectedSquare) cell.style.boxShadow='inset 0 0 0 3px rgba(20,20,20,.5)';
      if (square===checkSquare && isAtLive())    cell.style.boxShadow='inset 0 0 0 3px #ff4444';

      if (c===colOrder[0]) {
        const lbl=document.createElement('span'); lbl.className='sq-rank-label';
        lbl.style.color=(light?'rgba(20,20,20,.4)':'rgba(20,20,20,.3)'); lbl.textContent=RANKS[r]; cell.appendChild(lbl);
      }
      if (r===rowOrder[rowOrder.length-1]) {
        const lbl=document.createElement('span'); lbl.className='sq-file-label';
        lbl.style.color=(light?'rgba(20,20,20,.4)':'rgba(20,20,20,.3)'); lbl.textContent=FILES[c]; cell.appendChild(lbl);
      }

      const piece = board[r][c];
      if (piece) {
        const sp = document.createElement('span');
        sp.className = `sq-piece piece-sprite p-${piece.color}${piece.type}`;
        cell.appendChild(sp);
      }

      if (isAtLive()) {
        const tgt = legalTargets.find((m)=>m.to===square);
        if (tgt) {
          const hint = document.createElement('div');
          hint.className = tgt.captured ? 'sq-capture-ring' : 'sq-move-dot';
          cell.appendChild(hint);
        }
      }

      cell.addEventListener('click', () => {
        if (!isAtLive()) { navigateTo(historyFens.length); return; }
        if (mode==='puzzle') onPuzzleSquareClick(square);
        else onSquareClick(square);
      });
      currentBoardEl.appendChild(cell);
    }
  }
}

function findKingInCheckSquare(chessObj) {
  if (!chessObj.in_check()) return null;
  const turn=chessObj.turn(); const board=chessObj.board();
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) { const p=board[r][c]; if(p&&p.type==='k'&&p.color===turn) return FILES[c]+RANKS[r]; }
  return null;
}

// ===== CLICK-TO-MOVE =====
function onSquareClick(square) {
  if (botThinking||isGameOver()) return;
  if (chess.turn()!==myColor) return;
  const piece = chess.get(square);
  if (selectedSquare) {
    const move = legalTargets.find((m)=>m.to===square);
    if (move) { makeMove(selectedSquare,square); return; }
    if (piece&&piece.color===chess.turn()) selectSquare(square);
    else { clearSelection(); renderBoard(); }
    return;
  }
  if (piece&&piece.color===chess.turn()) selectSquare(square);
}

function selectSquare(square) { selectedSquare=square; legalTargets=chess.moves({square,verbose:true}); renderBoard(); }
function clearSelection()      { selectedSquare=null; legalTargets=[]; }

function makeMove(from, to) {
  if (mode==='online') {
    clearSelection(); renderBoard();
    socket.emit('make_move',{gameId,from,to,promotion:'q'});
    return;
  }
  const move = chess.move({from,to,promotion:'q'});
  if (!move) return;
  lastMove={from:move.from,to:move.to};
  pushHistory(chess.fen());
  clearSelection();
  afterMove();
  if (handleGameEnd()) return;
  if (chess.turn()==='b') { botThinking=true; updateSideStatus(); setTimeout(makeBotMove,600); }
}

// ===== BOT AI =====
function makeBotMove() {
  const move = pickBotMove(); botThinking=false;
  if (!move) return;
  const applied = chess.move({from:move.from,to:move.to,promotion:'q'});
  lastMove={from:applied.from,to:applied.to};
  pushHistory(chess.fen());
  afterMove();
  handleGameEnd();
}

function pickBotMove() {
  const moves = chess.moves({verbose:true}); if (!moves.length) return null;
  const blunder = (8-difficulty)/8*0.6;
  if (Math.random()<blunder) return moves[Math.floor(Math.random()*moves.length)];
  let best=null,bestScore=-Infinity;
  for (const m of moves) {
    let score=0;
    if (m.captured) score+=PIECE_VALUE[m.captured]*10;
    if (m.flags.includes('p')) score+=8;
    score+=Math.random();
    if (score>bestScore) { bestScore=score; best=m; }
  }
  return best;
}

function afterMove() { renderBoard(); renderHistory(); updateMoveCounter(); updateSideStatus(); renderTimers(); }

// ===== MOVE HISTORY (hidden, for compat) =====
function renderHistory() {
  if (movesListEl) movesListEl.innerHTML='';
  updateMoveCounter();
}
function updateMoveCounter() {
  const n = Math.floor(chess.history().length/2)+1;
  if (moveCounterEl) moveCounterEl.textContent=`Move ${n}`;
}

// ===== STATUS =====
function opponentColor(color) { return color==='w'?'b':'w'; }
function sideName(color)      { return color==='w'?'Белые':'Чёрные'; }
function colorLabel(color) {
  const isMe = color===myColor;
  const who  = mode==='bot'?(isMe?'вы':'Stockfish'):(isMe?'вы':'соперник');
  return `${sideName(color)} (${who})`;
}

function updateSideStatus() {
  if (isGameOver()) {
    playerStatusEl.textContent='Game over'; playerDotEl.style.background='#b9b2c9'; playerDotEl.style.animation='none';
    oppStatusEl.textContent=mode==='bot'?`Компьютер · ${selectedDiff}`:'Game over';
    return;
  }
  if (botThinking) {
    oppStatusEl.textContent='Думает…'; playerStatusEl.textContent='Ход соперника';
    playerDotEl.style.background='#b9b2c9'; playerDotEl.style.animation='none'; return;
  }
  oppStatusEl.textContent = mode==='bot'?`Компьютер · ${selectedDiff}`:'Онлайн';
  if (chess.turn()===myColor) {
    playerStatusEl.textContent=chess.in_check()?'Ваш ход — Шах!':'Ваш ход';
    playerDotEl.style.background='#ffd24a'; playerDotEl.style.animation='tickpulse 1.4s ease-in-out infinite';
  } else {
    playerStatusEl.textContent='Ход соперника'; playerDotEl.style.background='#b9b2c9'; playerDotEl.style.animation='none';
  }
}

function isGameOver() { return chess.game_over()||resigned||drawnByAgreement||timedOut||onlineEnded; }

function handleGameEnd() {
  if (resigned||drawnByAgreement||timedOut||onlineEnded) return true;
  if (!chess.game_over()) return false;
  stopTimer();
  let text,result;
  if (chess.in_checkmate()) {
    const w=chess.turn()==='w'?'b':'w'; text=`Мат! Победили ${colorLabel(w)}.`; result=w===myColor?'win':'loss';
  } else if (chess.in_stalemate()) { text='Пат — ничья.'; result='draw';
  } else if (chess.in_threefold_repetition()) { text='Ничья (трёхкратное повторение).'; result='draw';
  } else if (chess.insufficient_material()) { text='Ничья (недостаточно материала).'; result='draw';
  } else { text='Ничья.'; result='draw'; }
  showMessage(text); updateSideStatus();
  recordGameResult(result, mode==='bot'?'Stockfish':oppNameEl.textContent, mode==='bot'?'бот':'онлайн');
  return true;
}

function showMessage(t) { gameMessageEl.textContent=t; gameMessageEl.style.display='block'; }
function hideMessage()  { gameMessageEl.style.display='none'; }

// ===== CLOCK =====
function startTimer() { stopTimer(); renderTimers(); timerInterval=setInterval(tickTimer,1000); }
function stopTimer()  { if (timerInterval) { clearInterval(timerInterval); timerInterval=null; } }

function tickTimer() {
  if (isGameOver()) { stopTimer(); return; }
  const turn = chess.turn();
  timeLeft[turn]-=1;
  if (timeLeft[turn]<=0) { timeLeft[turn]=0; renderTimers(); handleTimeout(turn); return; }
  renderTimers();
}

function handleTimeout(turn) {
  if (isGameOver()) return;
  if (mode==='online') { stopTimer(); socket.emit('timeout',{gameId,color:turn}); return; }
  stopTimer(); clearSelection(); renderBoard();
  const w=opponentColor(turn);
  showMessage(`Время вышло! Победили ${colorLabel(w)}.`);
  timedOut=true; updateSideStatus();
  recordGameResult(w===myColor?'win':'loss','Stockfish','бот');
}

function renderTimers() {
  playerClockEl.textContent=formatTime(timeLeft[myColor]);
  oppClockEl.textContent=formatTime(timeLeft[opponentColor(myColor)]);
  playerClockEl.style.color=timeLeft[myColor]<=30?'#ff4444':'#141414';
  oppClockEl.style.color='#141414';
}

function formatTime(s) {
  return `${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toString().padStart(2,'0')}`;
}

// ===== TASKS =====
const TASKS_TOTAL        = 15;
const TASKS_PROGRESS_KEY = 'chess_task_progress';
let taskProgress  = loadJSON(TASKS_PROGRESS_KEY, { completed:0 });
let activeTaskLevel = null;

const TASK_LEVELS = [
  {section:'НОВИЧОК'},
  {n:1,title:'Мат в 1 ход',      sub:'Найди мат за один ход'},
  {n:2,title:'Вилка',             sub:'Атака двух фигур'},
  {n:3,title:'Связка',            sub:'Обездвижь фигуру'},
  {n:4,title:'Открытый шах',      sub:'Раскрой линию атаки'},
  {section:'СРЕДНИЙ'},
  {n:5,title:'Мат в 2 хода',      sub:'Двухходовая комбинация'},
  {n:6,title:'Двойной удар',      sub:'Одновременная атака'},
  {n:7,title:'Жертва фигуры',     sub:'Материал за инициативу'},
  {n:8,title:'Спёртый мат',       sub:'Король без выхода'},
  {n:9,title:'Пешечный прорыв',   sub:'Проведи в ферзи'},
  {n:10,title:'Цугцванг',         sub:'Любой ход проигрывает'},
  {n:11,title:'Мат в 2 хода II',  sub:'Сложнее предыдущего'},
  {n:12,title:'Мат в 3 хода',     sub:'Форсированный мат'},
  {section:'ЭКСПЕРТ'},
  {n:13,title:'Атака Кидда',      sub:'Дебютная ловушка'},
  {n:14,title:'Итальянская игра', sub:'Разыграй дебют'},
  {n:15,title:'Жертва ладьи',     sub:'Стратегическая жертва'},
];

function renderTasksList() {
  const list = document.getElementById('tasks-list'); if (!list) return;
  list.innerHTML='';
  const cur = taskProgress.completed+1;
  document.getElementById('tasks-completed-count').textContent=taskProgress.completed;
  document.getElementById('tasks-total-count').textContent=`/${TASKS_TOTAL} уровней`;
  document.getElementById('tasks-progress-fill').style.width=`${Math.round((taskProgress.completed/TASKS_TOTAL)*100)}%`;

  TASK_LEVELS.forEach((item) => {
    if (item.section) {
      const lbl=document.createElement('div'); lbl.className='task-section-label'; lbl.textContent=item.section; list.appendChild(lbl); return;
    }
    const st = item.n<cur?'done':item.n===cur?'current':'locked';
    const card=document.createElement('div'); card.className=`task-card ${st}`;
    const badge=document.createElement('div'); badge.className=`task-badge ${st}`;
    badge.textContent=st==='done'?'✓':st==='current'?String(item.n):'—';
    const info=document.createElement('div'); info.className='task-info';
    info.innerHTML=`<div class="task-title${st==='locked'?' locked':''}">${item.title}</div><div class="task-sub${st==='locked'?' locked':''}">${item.sub}</div>`;
    const status=document.createElement('div'); status.className='task-status';
    if (st==='done')    { status.textContent='★★★'; status.style.color='#ffd24a'; }
    else if (st==='current') { status.textContent='Играть →'; status.style.color='#141414'; }
    else { status.textContent='🔒'; status.style.color='#9a92b0'; }
    card.appendChild(badge); card.appendChild(info); card.appendChild(status);
    if (st!=='locked') card.addEventListener('click',()=>openTaskLevel(item.n));
    list.appendChild(card);
  });
}

function openTaskLevel(level) {
  activeTaskLevel=level;
  document.getElementById('btn-puzzle-to-menu').textContent='← Уровни';
  document.getElementById('puzzle-title').textContent=`Уровень ${level}`;
  showScreen(screenPuzzleEl);
  loadNextPuzzle();
}

function completeActiveTaskLevel() {
  if (activeTaskLevel===taskProgress.completed+1) {
    taskProgress.completed=activeTaskLevel;
    saveJSON(TASKS_PROGRESS_KEY,taskProgress);
  }
}

document.getElementById('mode-puzzle').addEventListener('click', () => { renderTasksList(); showScreen(screenTasksEl); });

// ===== PUZZLES =====
const puzzleBoardEl       = document.getElementById('puzzle-board');
const puzzleBoardWrapEl   = document.getElementById('puzzle-board-wrap');
const puzzleStarsEl       = document.getElementById('puzzle-stars');
const puzzleDescriptionEl = document.getElementById('puzzle-description');
const puzzleStatusEl      = document.getElementById('puzzle-status');
const puzzleStatsEl       = document.getElementById('puzzle-stats');
const puzzleHistoryEl     = document.getElementById('puzzle-history');
const btnPuzzleActionEl   = document.getElementById('btn-puzzle-action');
const btnPuzzleRevealEl   = document.getElementById('btn-puzzle-reveal');

let puzzleSolution=[], puzzleStep=0, puzzleActive=false, puzzleRevealed=false;
let puzzleSolvedCount=0, puzzleAttemptsCount=0, puzzleHistoryList=[];
let puzzleAutoplayTimer=null;

function uciToMove(uci) {
  const from=uci.slice(0,2),to=uci.slice(2,4),promotion=uci.length>4?uci[4]:undefined;
  return promotion?{from,to,promotion}:{from,to};
}
function starString(n) { return '★'.repeat(n)+'☆'.repeat(5-n); }

document.getElementById('btn-puzzle-to-menu').addEventListener('click', () => {
  clearTimeout(puzzleAutoplayTimer);
  if (activeTaskLevel!==null) {
    activeTaskLevel=null;
    document.getElementById('btn-puzzle-to-menu').textContent='← Menu';
    renderTasksList(); showScreen(screenTasksEl);
  } else { showScreen(screenMenuEl); }
});

btnPuzzleActionEl.addEventListener('click', () => {
  if (puzzleActive) return;
  if (activeTaskLevel!==null&&btnPuzzleActionEl.dataset.action==='next-level') {
    activeTaskLevel=null; document.getElementById('btn-puzzle-to-menu').textContent='← Menu';
    renderTasksList(); showScreen(screenTasksEl); return;
  }
  loadNextPuzzle();
});

btnPuzzleRevealEl.addEventListener('click', () => {
  if (!puzzleActive) return;
  clearTimeout(puzzleAutoplayTimer); puzzleRevealed=true; clearSelection();
  while (puzzleStep<puzzleSolution.length) {
    const mv=uciToMove(puzzleSolution[puzzleStep]);
    const a=chess.move({from:mv.from,to:mv.to,promotion:mv.promotion||'q'});
    if (!a) break; lastMove={from:a.from,to:a.to}; puzzleStep++;
  }
  renderBoard(); finishPuzzle('revealed');
});

async function loadNextPuzzle() {
  clearTimeout(puzzleAutoplayTimer); puzzleActive=false; delete btnPuzzleActionEl.dataset.action;
  btnPuzzleActionEl.disabled=true; btnPuzzleActionEl.textContent='Загрузка…';
  btnPuzzleRevealEl.classList.add('hidden'); puzzleStatusEl.textContent='';

  let data;
  try {
    const res=await fetch('/api/puzzle');
    if (!res.ok) throw new Error(`status ${res.status}`);
    data=await res.json();
  } catch (e) {
    btnPuzzleActionEl.disabled=false; btnPuzzleActionEl.textContent='Повторить';
    btnPuzzleActionEl.classList.remove('hidden');
    puzzleDescriptionEl.textContent='Не удалось загрузить задачу';
    puzzleStatusEl.textContent='Проверьте подключение к интернету.'; puzzleStatusEl.style.color='#ff4444';
    puzzleBoardWrapEl.classList.add('hidden'); return;
  }

  mode='puzzle'; chess=new Chess(); chess.load(data.fen);
  myColor=data.sideToMove; flipped=myColor==='b';
  currentBoardEl=puzzleBoardEl; selectedSquare=null; legalTargets=[]; lastMove=null;
  puzzleSolution=data.solution; puzzleStep=0; puzzleActive=true; puzzleRevealed=false; puzzleAttemptsCount++;
  puzzleDescriptionEl.textContent=data.description;
  puzzleStarsEl.textContent=starString(data.stars); puzzleStarsEl.style.color='#ffd24a';
  puzzleStatusEl.textContent='Ваш ход'; puzzleStatusEl.style.color='rgba(20,20,20,.5)';
  puzzleBoardWrapEl.classList.remove('hidden');
  btnPuzzleActionEl.classList.add('hidden'); btnPuzzleActionEl.disabled=false;
  btnPuzzleRevealEl.classList.remove('hidden');
  updatePuzzleStats(); renderBoard();
}

function onPuzzleSquareClick(square) {
  if (!puzzleActive||puzzleRevealed) return;
  if (chess.turn()!==myColor) return;
  const piece=chess.get(square);
  if (selectedSquare) {
    const move=legalTargets.find((m)=>m.to===square);
    if (move) { attemptPuzzleMove(selectedSquare,square); return; }
    if (piece&&piece.color===chess.turn()) selectSquare(square);
    else { clearSelection(); renderBoard(); }
    return;
  }
  if (piece&&piece.color===chess.turn()) selectSquare(square);
}

function attemptPuzzleMove(from, to) {
  const expected=uciToMove(puzzleSolution[puzzleStep]);
  const applied=chess.move({from,to,promotion:'q'});
  if (!applied) return;
  if (applied.from!==expected.from||applied.to!==expected.to) {
    chess.undo(); clearSelection(); renderBoard();
    puzzleStatusEl.textContent='Неверно ✗ Попробуйте другой ход.'; puzzleStatusEl.style.color='#ff4444'; return;
  }
  lastMove={from:applied.from,to:applied.to}; clearSelection(); puzzleStep++;
  puzzleStatusEl.textContent='Верно! ✓'; puzzleStatusEl.style.color='#5fb848'; renderBoard();
  if (puzzleStep>=puzzleSolution.length) { finishPuzzle('solved'); return; }
  puzzleAutoplayTimer=setTimeout(()=>{
    const reply=uciToMove(puzzleSolution[puzzleStep]);
    const ar=chess.move({from:reply.from,to:reply.to,promotion:reply.promotion||'q'});
    if (ar) { lastMove={from:ar.from,to:ar.to}; puzzleStep++; }
    renderBoard();
    if (puzzleStep>=puzzleSolution.length) finishPuzzle('solved');
    else { puzzleStatusEl.textContent='Верно! ✓ Ваш ход'; puzzleStatusEl.style.color='rgba(20,20,20,.5)'; }
  },550);
}

function finishPuzzle(result) {
  puzzleActive=false;
  if (result==='solved') { puzzleSolvedCount++; puzzleStatusEl.textContent='Верно! ✓ Задача решена.'; puzzleStatusEl.style.color='#5fb848'; }
  else { puzzleStatusEl.textContent='Решение показано.'; puzzleStatusEl.style.color='rgba(20,20,20,.5)'; }
  addPuzzleHistoryEntry(result); updatePuzzleStats();
  btnPuzzleRevealEl.classList.add('hidden'); btnPuzzleActionEl.classList.remove('hidden');
  if (activeTaskLevel!==null&&result==='solved') {
    completeActiveTaskLevel();
    btnPuzzleActionEl.textContent='Уровни →'; btnPuzzleActionEl.dataset.action='next-level';
  } else if (activeTaskLevel!==null) {
    btnPuzzleActionEl.textContent='Попробовать снова'; delete btnPuzzleActionEl.dataset.action;
  } else {
    btnPuzzleActionEl.textContent='Следующая задача →'; delete btnPuzzleActionEl.dataset.action;
  }
}

function addPuzzleHistoryEntry(result) {
  puzzleHistoryList.unshift({ description:puzzleDescriptionEl.textContent, stars:puzzleStarsEl.textContent, result, time:new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}) });
  renderPuzzleHistory();
}

function renderPuzzleHistory() {
  puzzleHistoryEl.innerHTML=puzzleHistoryList.map((e)=>{
    const icon=e.result==='solved'?'<span style="color:#5fb848;">✓</span>':'<span style="color:rgba(20,20,20,.4);">↷</span>';
    return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;font-size:13px;font-weight:700;">${icon} ${e.description}<span style="color:rgba(20,20,20,.4);font-size:11px;">${e.stars}·${e.result==='solved'?'Решено':'Показано'}·${e.time}</span></div>`;
  }).join('');
}

function updatePuzzleStats() { puzzleStatsEl.textContent=`Решено: ${puzzleSolvedCount} из ${puzzleAttemptsCount}`; }

// ===== ONLINE COUNT =====
socket.on('online_count', (count) => {
  const label=`${count} ${pluralPlayers(count)} в сети`;
  const el1=document.getElementById('online-count-label');
  const el2=document.getElementById('online-count-modal');
  if (el1) el1.textContent=label;
  if (el2) el2.textContent=`${count} ${pluralPlayers(count)} сейчас в сети`;
});

function pluralPlayers(n) {
  const m10=n%10,m100=n%100;
  if (m10===1&&m100!==11) return 'игрок';
  if (m10>=2&&m10<=4&&(m100<10||m100>=20)) return 'игрока';
  return 'игроков';
}

// ===== SUDOKU =====
const SUDOKU_DIFFS = [
  { t:'Лёгкий',  n:'45 подсказок', clues: 45 },
  { t:'Средний', n:'36 подсказок', clues: 36 },
  { t:'Сложный', n:'28 подсказок', clues: 28 },
  { t:'Эксперт', n:'22 подсказки', clues: 22 },
];

let sudokuDiff        = 'Средний';
let sudokuPuzzle      = [];
let sudokuSolution    = [];
let sudokuGiven       = [];
let sudokuUserInput   = [];
let sudokuNotes       = [];   // 9x9 of Set<number>
let sudokuNotesMode   = false;
let sudokuSelected    = null;
let sudokuMistakes    = 0;
let sudokuSeconds     = 0;
let sudokuTimerIntvl  = null;
let sudokuDone        = false;

// Open sudoku modal
document.getElementById('mode-sudoku').addEventListener('click', () => {
  renderSudokuDiffPills();
  document.getElementById('modal-sudoku').classList.remove('hidden');
});
document.getElementById('btn-cancel-sudoku').addEventListener('click', () => {
  document.getElementById('modal-sudoku').classList.add('hidden');
});
document.getElementById('modal-sudoku').addEventListener('click', (e) => {
  if (e.target === document.getElementById('modal-sudoku')) document.getElementById('modal-sudoku').classList.add('hidden');
});
document.getElementById('btn-start-sudoku').addEventListener('click', () => {
  document.getElementById('modal-sudoku').classList.add('hidden');
  startSudokuGame();
});
document.getElementById('btn-sudoku-to-menu').addEventListener('click', () => {
  clearInterval(sudokuTimerIntvl);
  showScreen(screenMenuEl);
});
document.getElementById('btn-sudoku-new').addEventListener('click', () => startSudokuGame());

function renderSudokuDiffPills() {
  const c = document.getElementById('sudoku-diff-pills');
  c.innerHTML = '';
  SUDOKU_DIFFS.forEach((d) => {
    const btn = document.createElement('button');
    btn.className = 'diff-pill' + (d.t === sudokuDiff ? ' active' : '');
    btn.innerHTML = `<div class="pill-time">${d.t}</div><div class="pill-name">${d.n}</div>`;
    btn.addEventListener('click', () => { sudokuDiff = d.t; renderSudokuDiffPills(); });
    c.appendChild(btn);
  });
}

// ── Generation (shuffle-based, instant) ──
function sudokuShuffle(arr) { return [...arr].sort(() => Math.random() - .5); }

function generateSudoku(clues) {
  // Start with a valid base board, then shuffle rows/cols/numbers
  const base = [
    [1,2,3,4,5,6,7,8,9],
    [4,5,6,7,8,9,1,2,3],
    [7,8,9,1,2,3,4,5,6],
    [2,3,4,5,6,7,8,9,1],
    [5,6,7,8,9,1,2,3,4],
    [8,9,1,2,3,4,5,6,7],
    [3,4,5,6,7,8,9,1,2],
    [6,7,8,9,1,2,3,4,5],
    [9,1,2,3,4,5,6,7,8],
  ];
  // Shuffle rows within each band
  for (let b = 0; b < 3; b++) {
    const order = sudokuShuffle([0,1,2]);
    const tmp = [base[b*3], base[b*3+1], base[b*3+2]];
    order.forEach((o, i) => { base[b*3+i] = tmp[o]; });
  }
  // Shuffle cols within each stack
  for (let s = 0; s < 3; s++) {
    const order = sudokuShuffle([0,1,2]);
    for (let r = 0; r < 9; r++) {
      const tmp = [base[r][s*3], base[r][s*3+1], base[r][s*3+2]];
      order.forEach((o, i) => { base[r][s*3+i] = tmp[o]; });
    }
  }
  // Shuffle row bands
  const bandOrder = sudokuShuffle([0,1,2]);
  const rows = base.map(r => [...r]);
  bandOrder.forEach((b, i) => {
    base[i*3]   = rows[b*3];
    base[i*3+1] = rows[b*3+1];
    base[i*3+2] = rows[b*3+2];
  });
  // Remap numbers
  const numMap = sudokuShuffle([1,2,3,4,5,6,7,8,9]);
  const sol = base.map(row => row.map(v => numMap[v - 1]));

  // Remove cells
  const puzzle = sol.map(r => [...r]);
  const indices = sudokuShuffle(Array.from({length:81}, (_, i) => i));
  let removed = 0;
  for (const idx of indices) {
    if (removed >= 81 - clues) break;
    puzzle[Math.floor(idx/9)][idx%9] = 0;
    removed++;
  }
  return { puzzle, solution: sol };
}

// ── Game start ──
function startSudokuGame() {
  clearInterval(sudokuTimerIntvl);
  const diffObj = SUDOKU_DIFFS.find(d => d.t === sudokuDiff) || SUDOKU_DIFFS[1];
  const { puzzle, solution } = generateSudoku(diffObj.clues);

  sudokuPuzzle    = puzzle;
  sudokuSolution  = solution;
  sudokuGiven     = puzzle.map(row => row.map(v => v !== 0));
  sudokuUserInput = puzzle.map(row => [...row]);
  sudokuNotes     = Array.from({length:9}, () => Array.from({length:9}, () => new Set()));
  sudokuNotesMode = false;
  sudokuSelected  = null;
  sudokuMistakes  = 0;
  sudokuSeconds   = 0;
  sudokuDone      = false;

  document.getElementById('sudoku-mode-label').textContent = `Судоку · ${sudokuDiff}`;
  document.getElementById('sudoku-mistakes-count').textContent = '0';
  document.getElementById('sudoku-timer').textContent = '00:00';
  document.getElementById('sudoku-message').style.display = 'none';
  const notesBtn = document.getElementById('btn-sudoku-notes');
  if (notesBtn) notesBtn.classList.remove('active');

  sudokuTimerIntvl = setInterval(() => {
    if (!sudokuDone) { sudokuSeconds++; document.getElementById('sudoku-timer').textContent = formatTime(sudokuSeconds); }
  }, 1000);

  renderSudokuBoard();
  renderSudokuNumpad();
  showScreen(screenSudokuEl);
}

// ── Board render ──
function renderSudokuBoard() {
  const boardEl = document.getElementById('sudoku-board');
  boardEl.innerHTML = '';
  const selVal = sudokuSelected ? sudokuUserInput[sudokuSelected.r][sudokuSelected.c] : 0;

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const cell = document.createElement('div');
      cell.className = 'sudoku-cell';

      if (c === 2 || c === 5) cell.classList.add('block-right');
      if (r === 2 || r === 5) cell.classList.add('block-bottom');

      const val     = sudokuUserInput[r][c];
      const isGiven = sudokuGiven[r][c];
      const isSel   = sudokuSelected && sudokuSelected.r === r && sudokuSelected.c === c;
      const isRelated = sudokuSelected && !isSel && (
        sudokuSelected.r === r || sudokuSelected.c === c ||
        (Math.floor(sudokuSelected.r/3) === Math.floor(r/3) && Math.floor(sudokuSelected.c/3) === Math.floor(c/3))
      );

      if (isGiven) cell.classList.add('given');
      else if (val) cell.classList.add('user-fill');

      if (isSel)          cell.classList.add('selected');
      else if (isRelated) cell.classList.add('related');
      else if (selVal && val === selVal && val !== 0) cell.classList.add('same-num');

      if (val && !isGiven && val !== sudokuSolution[r][c]) cell.classList.add('error');

      const notes = sudokuNotes[r][c];
      if (val) {
        cell.textContent = val;
      } else if (notes && notes.size > 0) {
        const grid = document.createElement('div');
        grid.className = 'sudoku-cell-notes';
        for (let n = 1; n <= 9; n++) {
          const d = document.createElement('div');
          d.className = 'sudoku-note-digit';
          d.textContent = notes.has(n) ? n : '';
          grid.appendChild(d);
        }
        cell.appendChild(grid);
      }

      cell.addEventListener('click', () => {
        sudokuSelected = { r, c };
        renderSudokuBoard();
      });
      boardEl.appendChild(cell);
    }
  }
}

// ── Numpad ──
function renderSudokuNumpad() {
  const pad = document.querySelector('.sudoku-numpad');
  pad.innerHTML = '';
  for (let n = 1; n <= 9; n++) {
    const btn = document.createElement('button');
    btn.className = 'sudoku-num-btn';
    btn.textContent = n;
    btn.addEventListener('click', () => sudokuInput(n));
    pad.appendChild(btn);
  }
  const erase = document.createElement('button');
  erase.className = 'sudoku-num-btn erase';
  erase.textContent = '✕ Стереть';
  erase.addEventListener('click', () => sudokuInput(0));
  pad.appendChild(erase);

  // Notes toggle
  const notesBtn = document.getElementById('btn-sudoku-notes');
  if (notesBtn) {
    notesBtn.onclick = () => {
      sudokuNotesMode = !sudokuNotesMode;
      notesBtn.classList.toggle('active', sudokuNotesMode);
    };
  }
}

function sudokuInput(n) {
  if (!sudokuSelected || sudokuDone) return;
  const { r, c } = sudokuSelected;
  if (sudokuGiven[r][c]) return;

  if (sudokuNotesMode && n !== 0) {
    // Toggle note
    if (sudokuUserInput[r][c] === 0) {
      if (sudokuNotes[r][c].has(n)) sudokuNotes[r][c].delete(n);
      else sudokuNotes[r][c].add(n);
    }
    renderSudokuBoard();
    return;
  }

  if (n === 0) {
    sudokuUserInput[r][c] = 0;
    sudokuNotes[r][c].clear();
  } else {
    sudokuUserInput[r][c] = n;
    sudokuNotes[r][c].clear();
    // Clear same number from notes in row, col, box
    for (let i = 0; i < 9; i++) {
      sudokuNotes[r][i].delete(n);
      sudokuNotes[i][c].delete(n);
    }
    const br = Math.floor(r/3)*3, bc = Math.floor(c/3)*3;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) sudokuNotes[br+i][bc+j].delete(n);

    if (n !== sudokuSolution[r][c]) {
      sudokuMistakes++;
      document.getElementById('sudoku-mistakes-count').textContent = sudokuMistakes;
      if (sudokuMistakes >= 3) {
        sudokuDone = true;
        clearInterval(sudokuTimerIntvl);
        sudokuShowMsg('Слишком много ошибок! Нажми «Новая игра».');
      }
    } else if (sudokuCheckComplete()) {
      sudokuDone = true;
      clearInterval(sudokuTimerIntvl);
      sudokuShowMsg(`Решено за ${formatTime(sudokuSeconds)}!`);
    }
  }
  renderSudokuBoard();
}

function sudokuCheckComplete() {
  for (let r = 0; r < 9; r++)
    for (let c = 0; c < 9; c++)
      if (sudokuUserInput[r][c] !== sudokuSolution[r][c]) return false;
  return true;
}

function sudokuShowMsg(text) {
  const el = document.getElementById('sudoku-message');
  el.textContent = text;
  el.style.display = 'block';
}

// ===== INIT =====
applyProfileToUI();
registerProfile();
