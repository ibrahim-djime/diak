/**
 * PLATEFORME Z — LOGIQUE DE LA PAGE JEUX
 * JavaScript Natif pur (sans framework)
 * Gestion des jeux en ligne intégrés, progression XP/Niveau, défis et catalogue.
 */

import { calculateLevel, checkDailyChallenges, BADGES_LIST } from './src/utils/gamification.js';
import { getCurrentUser, onAuthStateChanged, syncUserData } from './src/firebase-config.js';

let gamesData = null;
let currentGameState = (() => {
  try {
    const saved = localStorage.getItem('z_gamification_state');
    if (saved) return JSON.parse(saved);
  } catch (e) {
    console.warn(e);
  }
  return {
    xp: 75,
    highScores: { 'game-zrunner': 120, 'game-cybermemory': 18, 'game-reflextap': 295 },
    unlockedBadges: ['first_play'],
    challenges: [
      { id: 'daily_runner', title: 'Atteindre 150 pts à Z-Runner', target: 150, current: 0, completed: false, xpReward: 50 },
      { id: 'daily_memory', title: 'Terminer une partie de Cyber Memory', target: 1, current: 0, completed: false, xpReward: 40 },
      { id: 'daily_reflex', title: 'Faire un test sous 350ms à Reflex Speed', target: 350, current: 0, completed: false, xpReward: 35 }
    ]
  };
})();

// DOM Elements
const toastEl = document.getElementById('zToast');
const gameModalBackdrop = document.getElementById('gameModalBackdrop');
const gameModalTitle = document.getElementById('gameModalTitle');
const gameModalBody = document.getElementById('gameModalBody');
const gameModalClose = document.getElementById('gameModalClose');

// Synthétiseur audio Web Audio API pour les bruitages (100% gratuit et natif)
let audioCtx = null;
function playSound(type) {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'jump') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(700, audioCtx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, audioCtx.currentTime + 0.15);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.15);
    } else if (type === 'hit') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, audioCtx.currentTime);
      osc.frequency.linearRampToValueAtTime(60, audioCtx.currentTime + 0.25);
      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, audioCtx.currentTime + 0.25);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.25);
    } else if (type === 'match') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, audioCtx.currentTime); // C5
      osc.frequency.setValueAtTime(659.25, audioCtx.currentTime + 0.1); // E5
      gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, audioCtx.currentTime + 0.25);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.25);
    }
  } catch (e) {
    // Audio context indisponible ou bloqué
  }
}

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('active');
  setTimeout(() => toastEl.classList.remove('active'), 2600);
}

document.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  await loadGamesData();
  renderGamificationDashboard();
  renderPlayableGames();
  renderPremiumGames();
  renderDownloadableGames();

  gameModalClose?.addEventListener('click', closeGameModal);
  gameModalBackdrop?.addEventListener('click', (e) => {
    if (e.target === gameModalBackdrop) closeGameModal();
  });
});

function setupNavigation() {
  const profileBtn = document.getElementById('profileBtn');
  profileBtn?.addEventListener('click', () => {
    window.location.href = 'index.html'; // Retour au profil Z
  });

  onAuthStateChanged((user) => {
    const profileBtnName = document.getElementById('profileBtnName');
    if (profileBtnName && user) {
      profileBtnName.textContent = user.displayName || 'Mon Profil';
    }
  });
}

async function loadGamesData() {
  try {
    const res = await fetch('data/jeux/games-data.json');
    gamesData = await res.json();
  } catch (e) {
    console.error("Erreur chargement jeux :", e);
  }
}

/**
 * Rendu du tableau de bord de progression (Niveaux, XP, Défis, Badges)
 */
function renderGamificationDashboard() {
  const container = document.getElementById('gamificationDashboard');
  if (!container) return;

  const lvl = calculateLevel(currentGameState.xp);

  container.innerHTML = `
    <div class="z-gamification-card">
      <div class="z-gamification-grid">
        <!-- Résumé Joueur & Niveau -->
        <div class="z-player-summary">
          <div class="z-level-badge-large">
            <span class="z-level-number">${lvl.level}</span>
            <span class="z-level-sub">Niveau</span>
          </div>
          <div style="flex: 1;">
            <div style="display:flex; justify-content:space-between; font-size:0.85rem; font-weight:700;">
              <span>Progression XP</span>
              <span style="color:var(--z-accent-gold);">${currentGameState.xp} XP</span>
            </div>
            <div class="z-xp-bar-container">
              <div class="z-xp-bar-fill" style="width: ${lvl.percentage}%;"></div>
            </div>
            <div style="font-size:0.75rem; color:var(--z-text-muted);">
              Prochain niveau dans ${lvl.nextLevelXP - currentGameState.xp} XP
            </div>
          </div>
        </div>

        <!-- Défis Quotidiens -->
        <div class="z-daily-challenges">
          <div style="font-size:0.85rem; font-weight:800; color:#fff; display:flex; align-items:center; gap:0.4rem; margin-bottom:0.2rem;">
            <span>⚡ Défis Quotidiens</span>
            <span style="font-size:0.75rem; color:var(--z-text-muted); font-weight:normal;">(Mis à jour toutes les 24h)</span>
          </div>
          ${currentGameState.challenges.map(ch => `
            <div class="z-challenge-item ${ch.completed ? 'completed' : ''}">
              <div style="display:flex; align-items:center; gap:0.5rem;">
                <span>${ch.completed ? '✅' : '⏳'}</span>
                <div>
                  <div style="font-weight:600; font-size:0.82rem;">${ch.title}</div>
                  <div style="font-size:0.72rem; color:var(--z-text-muted);">Progression : ${ch.current} / ${ch.target}</div>
                </div>
              </div>
              <div class="z-challenge-reward">+${ch.xpReward} XP</div>
            </div>
          `).join('')}
        </div>

        <!-- Badges & Trophées -->
        <div>
          <div style="font-size:0.85rem; font-weight:800; color:#fff; margin-bottom:0.6rem;">
            🏆 Badges Débloqués (${currentGameState.unlockedBadges.length}/${BADGES_LIST.length})
          </div>
          <div class="z-badges-row">
            ${BADGES_LIST.map(badge => {
              const unlocked = currentGameState.unlockedBadges.includes(badge.id);
              return `
                <div class="z-badge-chip ${unlocked ? '' : 'locked'}" title="${badge.name} : ${badge.description}">
                  <span>${badge.icon}</span>
                  <span>${badge.name}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function recordXP(amount, reason) {
  currentGameState.xp += amount;
  localStorage.setItem('z_gamification_state', JSON.stringify(currentGameState));
  renderGamificationDashboard();
  syncUserData({ xp: currentGameState.xp, level: calculateLevel(currentGameState.xp).level });
  showToast(`+${amount} XP gagnés : ${reason} !`);
}

/**
 * Rendu des jeux gratuits jouables directement
 */
function renderPlayableGames() {
  const container = document.getElementById('playableGamesGrid');
  if (!container || !gamesData?.playableGames) return;

  container.innerHTML = gamesData.playableGames.map(game => `
    <div class="z-game-card">
      <div class="z-game-thumb-wrap">
        <img class="z-game-thumb" src="${game.thumbnail}" alt="${game.title}">
        <span class="z-game-tag-badge">${game.tag}</span>
      </div>
      <div class="z-game-body">
        <h3 class="z-game-title">${game.title}</h3>
        <div class="z-game-meta">
          <span>★ ${game.rating}</span>
          <span>•</span>
          <span>${game.genre}</span>
          <span>•</span>
          <span>${game.players}</span>
        </div>
        <p class="z-game-desc">${game.description}</p>
        <div class="z-game-footer">
          <div style="font-size: 0.78rem; color: var(--z-text-muted);">
            Contrôles : ${game.controls}
          </div>
          <button class="z-play-now-btn" data-launch="${game.id}">
            <span>▶</span>
            <span>Jouer</span>
          </button>
        </div>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('[data-launch]').forEach(btn => {
    btn.addEventListener('click', () => {
      const gameId = btn.dataset.launch;
      launchInPageGame(gameId);
    });
  });
}

/**
 * Lanceur de jeu dans la modale
 */
let runnerLoopId = null;

function launchInPageGame(gameId) {
  if (!gameModalBackdrop || !gameModalBody) return;
  gameModalBackdrop.classList.add('active');

  if (gameId === 'game-zrunner') {
    gameModalTitle.textContent = 'Z-Runner : Neon Dash';
    setupZRunnerGame();
  } else if (gameId === 'game-cybermemory') {
    gameModalTitle.textContent = 'Cyber Memory : Matrix Match';
    setupCyberMemoryGame();
  } else if (gameId === 'game-reflextap') {
    gameModalTitle.textContent = 'Reflex Speed : Défi Chrono';
    setupReflexTapGame();
  }
}

function closeGameModal() {
  if (runnerLoopId) cancelAnimationFrame(runnerLoopId);
  runnerLoopId = null;
  gameModalBackdrop.classList.remove('active');
  if (gameModalBody) gameModalBody.innerHTML = '';
}

/**
 * 1. Z-Runner (Canvas Runner 2D Neon)
 */
function setupZRunnerGame() {
  gameModalBody.innerHTML = `
    <div style="position:relative; width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center;">
      <div style="position:absolute; top:1rem; left:1.5rem; display:flex; gap:1.5rem; color:#fff; font-weight:800; font-size:1.1rem; z-index:10;">
        <div>Score: <span id="runnerScoreVal" style="color:var(--z-accent-secondary)">0</span></div>
        <div>Record: <span style="color:var(--z-accent-gold)">${currentGameState.highScores['game-zrunner'] || 0}</span></div>
      </div>
      <canvas id="runnerCanvas" width="800" height="450"></canvas>
      <div id="runnerGameOverOverlay" style="display:none; position:absolute; inset:0; background:rgba(7,7,11,0.88); backdrop-filter:blur(6px); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1rem;">
        <h2 style="font-size:2rem; font-weight:900; color:#ef4444;">PARTIE TERMINÉE</h2>
        <p style="color:#cbd5e1; font-size:1.1rem;">Distance parcourue : <strong id="runnerFinalScore" style="color:var(--z-accent-secondary);">0</strong> pts</p>
        <button id="runnerRestartBtn" class="z-play-now-btn" style="padding:0.75rem 2rem; font-size:1rem;">Rejouer (Espace)</button>
      </div>
    </div>
  `;

  const canvas = document.getElementById('runnerCanvas');
  const ctx = canvas.getContext('2d');
  const scoreVal = document.getElementById('runnerScoreVal');
  const overlay = document.getElementById('runnerGameOverOverlay');
  const finalScoreEl = document.getElementById('runnerFinalScore');
  const restartBtn = document.getElementById('runnerRestartBtn');

  overlay.style.display = 'none';

  let player = { x: 80, y: 330, w: 34, h: 44, vy: 0, isGrounded: true };
  let gravity = 0.85;
  let jumpForce = -15;
  let obstacles = [];
  let score = 0;
  let isGameOver = false;
  let gameSpeed = 6;
  let frameCount = 0;

  function jump() {
    if (player.isGrounded && !isGameOver) {
      player.vy = jumpForce;
      player.isGrounded = false;
      playSound('jump');
    }
  }

  function handleInput(e) {
    if (e.code === 'Space' || e.type === 'pointerdown') {
      if (isGameOver) {
        restartGame();
      } else {
        jump();
      }
    }
  }

  window.addEventListener('keydown', handleInput);
  canvas.addEventListener('pointerdown', handleInput);
  restartBtn.addEventListener('click', restartGame);

  function restartGame() {
    isGameOver = false;
    score = 0;
    obstacles = [];
    gameSpeed = 6;
    player.y = 330;
    player.vy = 0;
    player.isGrounded = true;
    overlay.style.display = 'none';
    loop();
  }

  function loop() {
    if (isGameOver) return;
    frameCount++;
    score = Math.floor(frameCount / 4);
    scoreVal.textContent = score;

    // Mise à jour de la physique
    player.vy += gravity;
    player.y += player.vy;
    if (player.y >= 330) {
      player.y = 330;
      player.vy = 0;
      player.isGrounded = true;
    }

    // Génération d'obstacles
    if (frameCount % Math.max(50, Math.floor(110 - gameSpeed * 3)) === 0) {
      obstacles.push({
        x: canvas.width + 20,
        y: 330,
        w: 24,
        h: Math.random() > 0.5 ? 45 : 32
      });
      gameSpeed = Math.min(13, gameSpeed + 0.05);
    }

    // Déplacement des obstacles et collision
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const ob = obstacles[i];
      ob.x -= gameSpeed;

      // Détection de boîte de collision
      if (
        player.x < ob.x + ob.w &&
        player.x + player.w > ob.x &&
        player.y < ob.y + ob.h &&
        player.y + player.h > ob.y
      ) {
        playSound('hit');
        isGameOver = true;
        break;
      }

      if (ob.x + ob.w < 0) {
        obstacles.splice(i, 1);
      }
    }

    // Rendu graphique Canvas
    ctx.fillStyle = '#06060c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Lignes de perspective cyberpunk
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.2)';
    ctx.lineWidth = 1;
    for (let lx = 0; lx < canvas.width; lx += 40) {
      ctx.beginPath();
      ctx.moveTo(lx, 374);
      ctx.lineTo(lx - 120, canvas.height);
      ctx.stroke();
    }

    // Ligne de sol néon
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#8b5cf6';
    ctx.shadowBlur = 15;
    ctx.beginPath();
    ctx.moveTo(0, 374);
    ctx.lineTo(canvas.width, 374);
    ctx.stroke();

    // Rendu Joueur (Vaisseau / Coureur Néon)
    ctx.fillStyle = '#06b6d4';
    ctx.shadowColor = '#06b6d4';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.roundRect(player.x, player.y, player.w, player.h, 6);
    ctx.fill();

    // Yeux / Visière
    ctx.fillStyle = '#fff';
    ctx.shadowBlur = 0;
    ctx.fillRect(player.x + player.w - 12, player.y + 10, 8, 5);

    // Rendu Obstacles (Barrières laser)
    ctx.fillStyle = '#ef4444';
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 20;
    obstacles.forEach(ob => {
      ctx.beginPath();
      ctx.roundRect(ob.x, ob.y, ob.w, ob.h, 4);
      ctx.fill();
    });

    ctx.shadowBlur = 0;

    if (isGameOver) {
      finalScoreEl.textContent = score;
      overlay.style.display = 'flex';

      // Mise à jour meilleur score
      if (score > (currentGameState.highScores['game-zrunner'] || 0)) {
        currentGameState.highScores['game-zrunner'] = score;
      }

      // Progression défi et XP
      const res = checkDailyChallenges(currentGameState, { type: 'game_score', gameId: 'game-zrunner', score });
      if (res.earnedXP > 0) {
        recordXP(res.earnedXP, 'Défi Z-Runner complété');
      } else {
        recordXP(Math.max(5, Math.floor(score / 20)), 'Partie Z-Runner');
      }
    } else {
      runnerLoopId = requestAnimationFrame(loop);
    }
  }

  loop();
}

/**
 * 2. Cyber Memory (Matrix Match)
 */
function setupCyberMemoryGame() {
  const symbols = ['⚡', '🔮', '💾', '🚀', '🧠', '👾', '💎', '🔑'];
  const deck = [...symbols, ...symbols].sort(() => Math.random() - 0.5);

  let flippedCards = [];
  let matchedCount = 0;
  let moves = 0;

  gameModalBody.innerHTML = `
    <div style="display:flex; flex-direction:column; align-items:center; gap:1rem; padding:1.5rem;">
      <div style="display:flex; gap:2rem; font-weight:800; font-size:1.1rem; color:#fff;">
        <div>Coups : <span id="memMoves" style="color:var(--z-accent-secondary);">0</span></div>
        <div>Paires trouvées : <span id="memPairs" style="color:var(--z-accent-gold);">0 / 8</span></div>
      </div>
      <div id="memoryBoard" class="z-memory-board">
        ${deck.map((sym, idx) => `
          <div class="z-memory-card" data-idx="${idx}" data-sym="${sym}">
            <span style="visibility:hidden;">${sym}</span>
          </div>
        `).join('')}
      </div>
      <div id="memWinMsg" style="display:none; text-align:center;">
        <h3 style="color:#10b981; font-size:1.5rem; font-weight:900;">FÉLICITATIONS ! 🧠</h3>
        <p style="color:#cbd5e1; margin-top:0.3rem;">Matrice mémorisée avec succès !</p>
      </div>
    </div>
  `;

  const cards = gameModalBody.querySelectorAll('.z-memory-card');
  const movesEl = document.getElementById('memMoves');
  const pairsEl = document.getElementById('memPairs');
  const winMsg = document.getElementById('memWinMsg');

  cards.forEach(card => {
    card.addEventListener('click', () => {
      if (card.classList.contains('flipped') || card.classList.contains('matched') || flippedCards.length >= 2) {
        return;
      }

      card.classList.add('flipped');
      card.querySelector('span').style.visibility = 'visible';
      flippedCards.push(card);

      if (flippedCards.length === 2) {
        moves++;
        movesEl.textContent = moves;

        const [c1, c2] = flippedCards;
        if (c1.dataset.sym === c2.dataset.sym) {
          playSound('match');
          c1.classList.add('matched');
          c2.classList.add('matched');
          matchedCount++;
          pairsEl.textContent = `${matchedCount} / 8`;
          flippedCards = [];

          if (matchedCount === 8) {
            winMsg.style.display = 'block';
            recordXP(50, 'Victoire Cyber Memory');
            checkDailyChallenges(currentGameState, { type: 'memory_complete' });
          }
        } else {
          setTimeout(() => {
            c1.classList.remove('flipped');
            c2.classList.remove('flipped');
            c1.querySelector('span').style.visibility = 'hidden';
            c2.querySelector('span').style.visibility = 'hidden';
            flippedCards = [];
          }, 800);
        }
      }
    });
  });
}

/**
 * 3. Reflex Speed (Défi Chrono)
 */
function setupReflexTapGame() {
  gameModalBody.innerHTML = `
    <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1.5rem; height:100%; padding:2rem;">
      <h3 style="font-size:1.4rem; font-weight:800; color:#fff;">TESTEZ VOS RÉFLEXES</h3>
      <p style="color:var(--z-text-secondary); font-size:0.95rem; text-align:center; max-width:400px;">
        Cliquez sur le cercle dès qu'il passe au <strong style="color:#10b981">VERT NÉON</strong>. Ne cliquez pas trop tôt !
      </p>
      <div id="reflexCircle" class="z-reflex-circle">
        <span id="reflexText">Cliquez pour Démarrer</span>
      </div>
      <div id="reflexResult" style="font-size:1.2rem; font-weight:800; color:var(--z-accent-secondary); min-height:28px;"></div>
    </div>
  `;

  const circle = document.getElementById('reflexCircle');
  const text = document.getElementById('reflexText');
  const result = document.getElementById('reflexResult');

  let state = 'idle'; // idle | waiting | ready
  let timeoutId = null;
  let startTime = 0;

  circle.addEventListener('click', () => {
    if (state === 'idle') {
      state = 'waiting';
      circle.classList.remove('ready');
      text.textContent = window.LumesysI18n
        ? window.LumesysI18n.t("dynamic.game.wait", {}, "Patientez...")
        : 'Patientez...';
      result.textContent = '';

      const delay = Math.random() * 2500 + 1500;
      timeoutId = setTimeout(() => {
        state = 'ready';
        circle.classList.add('ready');
        text.textContent = window.LumesysI18n
          ? window.LumesysI18n.t("dynamic.game.click", {}, "CLIQUEZ !")
          : 'CLIQUEZ !';
        startTime = performance.now();
      }, delay);
    } else if (state === 'waiting') {
      clearTimeout(timeoutId);
      state = 'idle';
      circle.classList.remove('ready');
      text.textContent = window.LumesysI18n
        ? window.LumesysI18n.t("dynamic.game.tooEarly", {}, "Trop tôt ! Recommencer")
        : 'Trop tôt ! Recommencer';
      result.textContent = window.LumesysI18n
        ? window.LumesysI18n.t("dynamic.game.falseStart", {}, "Faux départ ! Attendez que le cercle devienne vert.")
        : 'Faux départ ! Attendez que le cercle devienne vert.';
    } else if (state === 'ready') {
      const elapsed = Math.round(performance.now() - startTime);
      state = 'idle';
      circle.classList.remove('ready');
      text.textContent = `${elapsed} ms`;
      result.textContent = `Temps de réaction : ${elapsed} ms !`;

      const check = checkDailyChallenges(currentGameState, { type: 'reflex_result', timeMs: elapsed });
      if (check.earnedXP > 0) {
        recordXP(check.earnedXP, 'Défi Réflexes complété');
      } else {
        recordXP(15, 'Test de réflexes');
      }
    }
  });
}

/**
 * Rendu des jeux Premium avec liens officiels vérifiés
 */
function renderPremiumGames() {
  const container = document.getElementById('premiumGamesGrid');
  if (!container || !gamesData?.premiumGames) return;

  container.innerHTML = gamesData.premiumGames.map(game => `
    <div class="z-game-card">
      <div class="z-game-thumb-wrap">
        <img class="z-game-thumb" src="${game.image}" alt="${game.title}">
        <span class="z-game-tag-badge">${game.price}</span>
      </div>
      <div class="z-game-body">
        <h3 class="z-game-title">${game.title}</h3>
        <div class="z-game-meta">
          <span>★ ${game.rating}</span>
          <span>•</span>
          <span>${game.developer}</span>
          <span>•</span>
          <span>${game.genre}</span>
        </div>
        <p class="z-game-desc">${game.description}</p>
        <div class="z-game-footer">
          <div style="font-size: 0.78rem; color: var(--z-text-muted);">
            ${game.platforms.join(', ')}
          </div>
          <a href="${game.link}" target="_blank" rel="noopener noreferrer" class="z-external-btn">
            <span>Boutique ${game.officialStore}</span>
            <span>↗</span>
          </a>
        </div>
      </div>
    </div>
  `).join('');
}

/**
 * Rendu des jeux libres & open-source à télécharger
 */
function renderDownloadableGames() {
  const container = document.getElementById('downloadableGamesGrid');
  if (!container || !gamesData?.downloadableGames) return;

  container.innerHTML = gamesData.downloadableGames.map(game => `
    <div class="z-game-card">
      <div class="z-game-thumb-wrap">
        <img class="z-game-thumb" src="${game.image}" alt="${game.title}">
        <span class="z-game-tag-badge">${game.license}</span>
      </div>
      <div class="z-game-body">
        <h3 class="z-game-title">${game.title}</h3>
        <div class="z-game-meta">
          <span>Taille : ${game.size}</span>
          <span>•</span>
          <span>${game.genre}</span>
          <span>•</span>
          <span>${game.version}</span>
        </div>
        <p class="z-game-desc">${game.description}</p>
        <div class="z-game-footer">
          <div style="font-size: 0.78rem; color: var(--z-text-muted);">
            ${game.platform}
          </div>
          <a href="${game.downloadUrl}" target="_blank" rel="noopener noreferrer" class="z-play-now-btn" style="background:#10b981;">
            <span>⬇ Télécharger</span>
            <span>↗</span>
          </a>
        </div>
      </div>
    </div>
  `).join('');
}
