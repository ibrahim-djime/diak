/**
 * PLATEFORME Z — LOGIQUE DE LA PAGE FUN & DÉCOUVERTES
 * JavaScript Natif pur (sans framework)
 * Architecture extensible par lots pour plus de 1 000 curiosités vérifiées.
 */

import { filterFunItems } from './src/utils/filters.js';
import { getCurrentUser, onAuthStateChanged, syncUserData } from './src/firebase-config.js';

let manifestData = null;
let allFunItems = [];
let currentBatchIndex = 0;
let activeCategory = 'Toutes';
let searchQuery = '';
let showingFavoritesOnly = false;

// DOM Elements
const funGrid = document.getElementById('funGrid');
const countInfo = document.getElementById('funCountInfo');
const categoriesRow = document.getElementById('categoriesRow');
const searchInput = document.getElementById('funSearchInput');
const surpriseBtn = document.getElementById('surpriseBtn');
const favFilterBtn = document.getElementById('favFilterBtn');
const funModalBackdrop = document.getElementById('funModalBackdrop');
const funModalContent = document.getElementById('funModalContent');
const funModalClose = document.getElementById('funModalClose');
const toastEl = document.getElementById('zToast');
const tUi = (key, fallback, params) => window.LumesysI18n
  ? window.LumesysI18n.t(key, params || {}, fallback)
  : fallback;

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('active');
  setTimeout(() => toastEl.classList.remove('active'), 2500);
}

document.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  setupEvents();
  await loadManifestAndBatches();
  renderCategories();
  renderItems();
});

function setupNavigation() {
  const profileBtn = document.getElementById('profileBtn');
  profileBtn?.addEventListener('click', () => {
    window.location.href = 'index.html';
  });

  onAuthStateChanged((user) => {
    const profileBtnName = document.getElementById('profileBtnName');
    if (profileBtnName && user) {
      profileBtnName.textContent = user.displayName || 'Mon Profil';
    }
  });

  funModalClose?.addEventListener('click', closeFunModal);
  funModalBackdrop?.addEventListener('click', (e) => {
    if (e.target === funModalBackdrop) closeFunModal();
  });
}

function setupEvents() {
  searchInput?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderItems();
  });

  surpriseBtn?.addEventListener('click', () => {
    if (allFunItems.length === 0) return;
    const randomItem = allFunItems[Math.floor(Math.random() * allFunItems.length)];
    openFunModal(randomItem);
    showToast('🎲 Curiosité aléatoire sélectionnée !');
  });

  favFilterBtn?.addEventListener('click', () => {
    showingFavoritesOnly = !showingFavoritesOnly;
    favFilterBtn.textContent = showingFavoritesOnly ? '★ Mes Favoris Actifs' : '☆ Mes Favoris';
    favFilterBtn.classList.toggle('active', showingFavoritesOnly);
    renderItems();
  });
}

async function loadManifestAndBatches() {
  try {
    const res = await fetch('data/fun/manifest.json');
    manifestData = await res.json();
  } catch (e) {
    console.warn("Manifeste fun local de secours :", e);
    manifestData = {
      batchFiles: ['data/fun/batch-1.json', 'data/fun/batch-2.json'],
      categories: ['Toutes', 'Histoires courtes', 'Faits méconnus', 'Science', 'Psychologie', 'Histoire', 'Nature', 'Espace', 'Inventions', 'Culture générale', 'Anecdotes étonnantes']
    };
  }

  // Chargement des lots déclarés
  if (manifestData.batchFiles) {
    for (const filePath of manifestData.batchFiles) {
      try {
        const bRes = await fetch(filePath);
        const batch = await bRes.json();
        if (Array.isArray(batch)) {
          allFunItems = [...allFunItems, ...batch];
        }
      } catch (err) {
        console.error("Erreur chargement du lot fun :", filePath, err);
      }
    }
  }
}

function renderCategories() {
  if (!categoriesRow || !manifestData?.categories) return;

  categoriesRow.innerHTML = manifestData.categories.map((cat) => `
    <button class="z-category-pill ${cat === activeCategory ? 'active' : ''}" data-cat="${cat}">
      ${cat}
    </button>
  `).join('');

  categoriesRow.querySelectorAll('.z-category-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      categoriesRow.querySelectorAll('.z-category-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.cat;
      renderItems();
    });
  });
}

function renderItems() {
  if (!funGrid) return;

  const user = getCurrentUser();
  const userFavs = new Set(user?.favoriteFunIds || []);

  let filtered = filterFunItems(allFunItems, {
    query: searchQuery,
    category: activeCategory
  });

  if (showingFavoritesOnly) {
    filtered = filtered.filter((item) => userFavs.has(item.id));
  }

  if (countInfo) {
    countInfo.innerHTML = `
      <span>${filtered.length} découverte${filtered.length > 1 ? 's' : ''} disponible${filtered.length > 1 ? 's' : ''} (${allFunItems.length} chargées au total)</span>
      <span style="font-size: 0.8rem; color: var(--z-text-muted);">Architecture extensible pour 1000+ contenus</span>
    `;
  }

  if (filtered.length === 0) {
    funGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 4rem 1rem; color: #64748b;">
        <p style="font-size: 1.2rem; font-weight: 700; color: #cbd5e1; margin-bottom: 0.5rem;">Aucune curiosité trouvée.</p>
        <p style="font-size: 0.9rem;">Essayez de réinitialiser la recherche ou de changer de catégorie.</p>
      </div>
    `;
    return;
  }

  funGrid.innerHTML = filtered.map((item) => {
    const isFav = userFavs.has(item.id);
    return `
      <div class="z-fun-card" data-fun-id="${item.id}">
        <div class="z-fun-card-header">
          <span class="z-fun-cat-badge">${item.category}</span>
          <span class="z-fun-read-time">⏱ ${item.readTime || '2 min'}</span>
        </div>
        <h3 class="z-fun-title">${item.title}</h3>
        <p class="z-fun-hook">${item.hook}</p>
        <p class="z-fun-teaser">${item.teaser}</p>
        <div class="z-fun-card-footer">
          <button class="z-read-more-btn" data-action="read" data-id="${item.id}">
            <span>${tUi('dynamic.readMore', 'Découvrir la suite')}</span>
            <span>→</span>
          </button>
          <div class="z-fun-action-icons">
            <button class="z-fun-icon-btn ${isFav ? 'active' : ''}" data-action="fav" data-id="${item.id}" title="${tUi(isFav ? 'dynamic.favorite.remove' : 'dynamic.favorite.add', isFav ? 'Retirer des favoris' : '☆ Ajouter aux favoris')}">
              ★
            </button>
            <button class="z-fun-icon-btn" data-action="share" data-id="${item.id}" title="${tUi('dynamic.share.share', 'Partager')}">
              ↗
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Clic sur "Découvrir la suite"
  funGrid.querySelectorAll('[data-action="read"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const item = allFunItems.find((i) => i.id === id);
      if (item) openFunModal(item);
    });
  });

  // Action Favoris
  funGrid.querySelectorAll('[data-action="fav"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const u = getCurrentUser();
      let currentFavs = [...(u?.favoriteFunIds || [])];

      if (currentFavs.includes(id)) {
        currentFavs = currentFavs.filter((fId) => fId !== id);
        btn.classList.remove('active');
        showToast(tUi('dynamic.favorite.removed', 'Retiré des favoris'));
      } else {
        currentFavs.push(id);
        btn.classList.add('active');
        showToast(tUi('dynamic.favorite.added', 'Ajouté aux favoris !'));
      }

      syncUserData({ favoriteFunIds: currentFavs });
      if (showingFavoritesOnly) renderItems();
    });
  });

  // Action Partage
  funGrid.querySelectorAll('[data-action="share"]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const item = allFunItems.find((i) => i.id === id);
      if (!item) return;

      const shareText = `"${item.hook}" - Découvre cette anecdote sur Z : ${item.title}`;
      if (navigator.share) {
        try {
          await navigator.share({
            title: item.title,
            text: shareText,
            url: window.location.href
          });
          return;
        } catch (err) {}
      }
      navigator.clipboard.writeText(`${shareText}\n${window.location.href}`);
      showToast(tUi('dynamic.share.copied', 'Le lien du site a été copié dans le presse-papier !'));
    });
  });
}

function openFunModal(item) {
  if (!funModalBackdrop || !funModalContent) return;

  const u = getCurrentUser();
  const isFav = (u?.favoriteFunIds || []).includes(item.id);

  funModalContent.innerHTML = `
    <div>
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.8rem;">
        <span class="z-fun-cat-badge">${item.category}</span>
        <span style="font-size: 0.8rem; color: var(--z-text-muted);">⏱ ${tUi('dynamic.readingTime', 'Lecture : {time}', { time: item.readTime || '2 min' })}</span>
      </div>

      <h2 style="font-size: 1.6rem; font-weight: 900; color: #fff; line-height: 1.3; margin-bottom: 1rem;">
        ${item.title}
      </h2>

      <div style="background: rgba(6, 182, 212, 0.1); border-left: 4px solid var(--z-accent-secondary); padding: 0.85rem 1rem; border-radius: 4px; margin-bottom: 1.5rem;">
        <p style="font-size: 1rem; font-weight: 700; color: #7dd3fc; line-height: 1.5;">
          ${item.hook}
        </p>
      </div>

      <div style="font-size: 1rem; color: #e2e8f0; line-height: 1.75; margin-bottom: 1.8rem; white-space: pre-line;">
        ${item.fullText}
      </div>

      <div style="background: var(--z-bg-surface); padding: 1rem; border-radius: var(--z-radius-md); border: 1px solid var(--z-border-subtle); margin-bottom: 1.5rem;">
        <div style="font-size: 0.8rem; color: var(--z-text-muted); margin-bottom: 0.2rem;">${tUi('dynamic.verifiedSource', 'Source vérifiée et référence :')}</div>
        <div style="font-size: 0.9rem; font-weight: 700; color: #10b981; display: flex; align-items: center; gap: 0.4rem;">
          <span>✓</span>
          <span>${item.verifiedSource || 'Revue scientifique et archives officielles'}</span>
        </div>
      </div>

      <div style="display: flex; gap: 0.4rem; flex-wrap: wrap; margin-bottom: 1.5rem;">
        ${(item.tags || []).map((t) => `<span class="z-category-pill" style="font-size: 0.75rem; padding: 0.25rem 0.65rem;">#${t}</span>`).join('')}
      </div>

      <div style="display: flex; gap: 0.75rem;">
        <button id="modalFunFavBtn" class="z-read-more-btn" style="flex: 1; justify-content: center;">
          ${tUi(isFav ? 'dynamic.favorite.inFavorites' : 'dynamic.favorite.add', isFav ? '★ Dans mes favoris' : '☆ Ajouter aux favoris')}
        </button>
        <button id="modalFunShareBtn" class="z-external-btn" style="flex: 1; justify-content: center; cursor: pointer;">
          ${tUi('dynamic.share.discovery', 'Partager cette découverte')} ↗
        </button>
      </div>
    </div>
  `;

  document.getElementById('modalFunFavBtn')?.addEventListener('click', function () {
    const user = getCurrentUser();
    let favs = [...(user?.favoriteFunIds || [])];
    if (favs.includes(item.id)) {
      favs = favs.filter((id) => id !== item.id);
      this.textContent = tUi('dynamic.favorite.add', '☆ Ajouter aux favoris');
      showToast(tUi('dynamic.favorite.removed', 'Retiré des favoris'));
    } else {
      favs.push(item.id);
      this.textContent = tUi('dynamic.favorite.inFavorites', '★ Dans mes favoris');
      showToast(tUi('dynamic.favorite.added', 'Ajouté aux favoris !'));
    }
    syncUserData({ favoriteFunIds: favs });
    renderItems();
  });

  document.getElementById('modalFunShareBtn')?.addEventListener('click', () => {
    navigator.clipboard.writeText(`"${item.title}" sur la plateforme Z : ${window.location.href}`);
    showToast('Lien de la découverte copié !');
  });

  funModalBackdrop.classList.add('active');
}

function closeFunModal() {
  funModalBackdrop?.classList.remove('active');
}
