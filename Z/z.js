import { getOfficialEmbedUrl, createVideoCatalog, VIDEO_BATCH_SIZE } from "./video-catalog.js";
import {
  SOURCES_CATALOG,
  PRICING_LABELS,
  STATUS_LABELS,
  STATUS_BADGE_CLASS,
  getVerifiedCount,
  getAccessibleCount
} from "./sources-catalog.js";

const FAVORITES_KEY = "z_video_favorites_v1";
const MAX_DOM_CARDS = 36;
const VIRTUALIZE_AT = 48;

let catalog = null;
let catalogVideos = [];
let catalogFullyLoaded = false;
let allVideosPromise = null;
let feedItems = catalogVideos;
let currentFilter = "all";
let currentSearch = "";
let renderedCount = 0;
let firstRenderedIndex = 0;
let activeIndex = 0;
let streamGeneration = 0;
let isLoadingBatch = false;
let loadError = null;
let activePlayerCard = null;
let favorites = new Set();
let viewedIds = new Set();
let searchTimer = null;
let batchObserver = null;
let cardObserver = null;
let eventQueue = [];
let eventFlushTimer = null;
let analyticsDb = null;
let analyticsAuth = null;
let analyticsUser = null;
let analyticsReady = false;

const feed = document.getElementById("videoFeedStream");
const topSpacer = document.getElementById("feedTopSpacer");
const placeholder = document.getElementById("feedPlaceholder");
const sentinel = document.getElementById("feedSentinel");
const endMessage = document.getElementById("feedEndMessage");
const loader = document.getElementById("feedLoader");
const errorPanel = document.getElementById("feedError");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function showToast(message) {
  const toast = document.getElementById("zToast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("active");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("active"), 2600);
}

function setLoading(visible, message = "Chargement des vidéos…") {
  if (!loader) return;
  loader.hidden = !visible;
  const text = document.getElementById("feedLoaderText");
  if (text) text.textContent = message;
}

function showError(error) {
  loadError = error;
  const message = document.getElementById("feedErrorMessage");
  if (message) message.textContent = error.message || "Une erreur réseau a empêché le chargement.";
  if (errorPanel) errorPanel.hidden = false;
  console.error("Chargement du fil vidéo impossible.", error);
}

function clearError() {
  loadError = null;
  if (errorPanel) errorPanel.hidden = true;
}

function readFavorites() {
  try {
    const stored = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    if (!Array.isArray(stored) || stored.some((id) => typeof id !== "string")) {
      throw new TypeError("Le stockage local des favoris est invalide.");
    }
    return new Set(stored);
  } catch (error) {
    console.error("Impossible de lire les favoris locaux.", error);
    showToast("Les favoris enregistrés n'ont pas pu être lus.");
    return new Set();
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch (error) {
    console.error("Impossible d'enregistrer les favoris.", error);
    showToast("Impossible d'enregistrer les favoris dans ce navigateur.");
  }
}

function setFavorite(video, button) {
  if (favorites.has(video.id)) {
    favorites.delete(video.id);
  } else {
    favorites.add(video.id);
  }
  saveFavorites();
  const saved = favorites.has(video.id);
  button.setAttribute("aria-pressed", String(saved));
  button.querySelector(".action-icon").textContent = saved ? "★" : "☆";
  button.querySelector(".action-label").textContent = saved ? "Favori" : "Ajouter";
  showToast(saved ? "Vidéo ajoutée aux favoris." : "Vidéo retirée des favoris.");
  logZEvent(saved ? "favorite" : "unfavorite", { videoId: video.id, platform: video.platform });
  if (currentFilter === "favorites") applySelection();
}

async function copyText(value) {
  if (!navigator.clipboard?.writeText) throw new Error("La copie n'est pas prise en charge par ce navigateur.");
  await navigator.clipboard.writeText(value);
}

async function shareVideo(video) {
  try {
    if (navigator.share) {
      await navigator.share({
        title: video.title || video.platformLabel,
        url: video.url
      });
      logZEvent("share", { videoId: video.id, platform: video.platform });
      return;
    }
    await copyText(video.url);
    showToast("Lien vidéo copié pour le partager.");
  } catch (error) {
    if (error.name === "AbortError") {
      showToast("Partage annulé.");
      return;
    }
    console.error("Impossible de partager cette vidéo.", error);
    showToast(error.message || "Le partage a échoué.");
  }
}

function addToCatalogCache(videos) {
  const known = new Set(catalogVideos.map((video) => video.id));
  for (const video of videos) {
    if (!known.has(video.id)) {
      catalogVideos.push(video);
      known.add(video.id);
    }
  }
}

async function ensureAllVideosLoaded() {
  if (catalogFullyLoaded) return catalogVideos;
  if (!allVideosPromise) {
    allVideosPromise = catalog.loadAllVideos()
      .then(({ videos, errors }) => {
        catalogVideos = videos;
        catalogFullyLoaded = true;
        if (errors.length) console.warn("Anomalies du catalogue vidéo :", errors);
        return catalogVideos;
      })
      .catch((error) => {
        allVideosPromise = null;
        throw error;
      });
  }
  return allVideosPromise;
}

function filteredVideos(videos) {
  const query = currentSearch.trim().toLocaleLowerCase();
  return videos.filter((video) => {
    const matchesPlatform = currentFilter === "all" ||
      (currentFilter === "favorites" ? favorites.has(video.id) : video.platform === currentFilter);
    if (!matchesPlatform) return false;
    if (!query) return true;
    const searchable = [
      video.title || "",
      video.description || "",
      video.url,
      video.platformLabel,
      ...(video.tags || [])
    ].join(" ").toLocaleLowerCase();
    return searchable.includes(query);
  });
}

function currentListIsComplete() {
  return catalogFullyLoaded || currentFilter !== "all" || Boolean(currentSearch.trim());
}

function formatAvailability(status) {
  if (status === "disponible") return "Disponibilité : disponible";
  if (status === "inaccessible") return "Disponibilité : inaccessible";
  return "Disponibilité : non vérifiée";
}

function formatPlaybackMode(video) {
  if (video.playbackMode === "direct") return "Fichier vidéo direct";
  if (video.type === "embed") return "URL d'intégration officielle";
  if (video.playbackMode === "official-embed") return "Page vidéo · lecteur officiel disponible";
  return "Lien non intégrable · ouverture de la source";
}

function createCard(video, index) {
  const card = document.createElement("article");
  card.className = "z-feed-card";
  card.dataset.feedIndex = String(index);
  card.dataset.videoId = video.id;
  card.dataset.hasThumbnail = String(Boolean(video.thumbnail));
  card.dataset.platform = video.platform;

  const embedUrl = video.type === "direct" ? null : getOfficialEmbedUrl(video);
  card.dataset.playerSupported = String(Boolean(embedUrl || video.type === "direct"));
  const availability = formatAvailability(video.availability);
  const titleMarkup = video.title ? `<h2 class="feed-card-title">${escapeHtml(video.title)}</h2>` : "";
  const thumbnailMarkup = video.thumbnail
    ? `<img class="video-thumbnail" src="${escapeHtml(video.thumbnail)}" alt="" loading="lazy" />`
    : "";
  const playerLabel = video.type === "direct" ? "Charger le fichier vidéo" : "Charger le lecteur officiel";
  const noEmbedMarkup = !embedUrl && video.type !== "direct"
    ? '<p class="embed-note">Aucun lecteur officiel disponible pour ce lien. Ouvrez la vidéo originale.</p>'
    : "";

  card.innerHTML = `
    <div class="video-canvas">
      <div class="video-player-host" aria-live="polite"></div>
      ${thumbnailMarkup}
      <button class="load-player-button" type="button" ${embedUrl || video.type === "direct" ? "" : "hidden"}>${playerLabel}</button>
      ${noEmbedMarkup}
      <span class="video-platform-badge">${escapeHtml(video.platformLabel)}</span>
    </div>
    <div class="video-actions" aria-label="Actions vidéo">
      <button class="video-action favorite-action" type="button" aria-label="Ajouter aux favoris" aria-pressed="${favorites.has(video.id)}">
        <span class="action-icon">${favorites.has(video.id) ? "★" : "☆"}</span><span class="action-label">${favorites.has(video.id) ? "Favori" : "Ajouter"}</span>
      </button>
      <button class="video-action share-action" type="button" aria-label="Partager cette vidéo"><span class="action-icon">↗</span><span class="action-label">Partager</span></button>
      <button class="video-action copy-action" type="button" aria-label="Copier le lien vidéo"><span class="action-icon">⧉</span><span class="action-label">Copier</span></button>
      <a class="video-action original-action" href="${escapeHtml(video.url)}" target="_blank" rel="noopener noreferrer" aria-label="Ouvrir la vidéo originale"><span class="action-icon">↗</span><span class="action-label">Original</span></a>
      <button class="video-action previous-action" type="button" aria-label="Vidéo précédente"><span class="action-icon">↑</span><span class="action-label">Précédent</span></button>
      <button class="video-action next-action" type="button" aria-label="Vidéo suivante"><span class="action-icon">↓</span><span class="action-label">Suivant</span></button>
    </div>
    <div class="feed-card-caption">
      ${titleMarkup}
      <p class="feed-card-platform">${escapeHtml(video.platformLabel)}</p>
      <p class="feed-card-type">${escapeHtml(formatPlaybackMode(video))}</p>
      <p class="feed-card-availability">${availability}</p>
    </div>
  `;

  card.querySelector(".load-player-button")?.addEventListener("click", () => {
    if (activePlayerCard === card) return;
    if (activePlayerCard) deactivatePlayer(activePlayerCard);
    activateCard(card, video, { autoplay: false });
    const player = card.querySelector("video");
    if (player) { player.muted = false; player.play().catch(() => {}); }
  });
  card.querySelector(".favorite-action").addEventListener("click", (event) => setFavorite(video, event.currentTarget));
  card.querySelector(".share-action").addEventListener("click", () => shareVideo(video));
  card.querySelector(".copy-action").addEventListener("click", async () => {
    try {
      await copyText(video.url);
      showToast("Lien vidéo copié.");
    } catch (error) {
      console.error("Impossible de copier le lien vidéo.", error);
      showToast(error.message || "La copie du lien a échoué.");
    }
  });
  card.querySelector(".previous-action").addEventListener("click", () => goToIndex(index - 1));
  card.querySelector(".next-action").addEventListener("click", () => goToIndex(index + 1));
  cardObserver?.observe(card);
  return card;
}

function deactivatePlayer(card) {
  if (!card) return;
  const host = card.querySelector(".video-player-host");
  const video = host?.querySelector("video");
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  host?.replaceChildren();
  card.classList.remove("is-playing");
  const button = card.querySelector(".load-player-button");
  if (button) {
    button.disabled = false;
    button.hidden = card.dataset.playerSupported !== "true";
  }
  const thumbnail = card.querySelector(".video-thumbnail");
  if (thumbnail) thumbnail.hidden = false;
  if (activePlayerCard === card) activePlayerCard = null;
}

function activateCard(card, video, options = {}) {
  if (activePlayerCard === card) return;
  if (activePlayerCard) deactivatePlayer(activePlayerCard);
  const host = card.querySelector(".video-player-host");
  const thumbnail = card.querySelector(".video-thumbnail");
  const button = card.querySelector(".load-player-button");
  if (!host) return;
  const auto = options.autoplay !== false;

  if (video.type === "direct") {
    const player = document.createElement("video");
    player.className = "feed-video";
    player.controls = true;
    player.playsInline = true;
    player.preload = "metadata";
    player.muted = auto;
    player.autoplay = auto;
    player.src = video.url;
    player.addEventListener("play", () => logZEvent("play", { videoId: video.id, platform: video.platform }));
    player.addEventListener("ended", () => logZEvent("complete", { videoId: video.id, platform: video.platform }));
    player.addEventListener("error", () => {
      showToast("Lecture directe impossible. Ouvrez la vidéo originale.");
      logZEvent("playback_error", { videoId: video.id, platform: video.platform, reason: "media-error" });
      const note = card.querySelector(".embed-note") || document.createElement("p");
      note.className = "embed-note";
      note.textContent = "Impossible de lire ce fichier vidéo directement. Utilisez le lien original.";
      if (!note.isConnected) card.querySelector(".video-player-shell")?.appendChild(note);
    });
    host.appendChild(player);
    if (auto) player.play().catch(() => { /* autoplay bloqué: contrôles visibles */ });
  } else {
    const src = getOfficialEmbedUrl(video, { autoplay: auto });
    if (!src) {
      showToast("Aucun lecteur officiel disponible pour cette source.");
      if (button) { button.disabled = false; button.hidden = false; }
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.src = src;
    iframe.title = video.title || "Lecteur vidéo";
    iframe.loading = "eager";
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen; web-share";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    host.appendChild(iframe);
  }
  if (thumbnail) thumbnail.hidden = true;
  if (button) button.hidden = true;
  card.classList.add("is-playing");
  activePlayerCard = card;
  logZEvent("start", { videoId: video.id, platform: video.platform, mode: auto ? "autoplay" : "manual" });
}

function cardHeight() {
  return Math.max(1, feed.clientHeight);
}

function updateTopSpacer() {
  topSpacer.style.height = `${firstRenderedIndex * cardHeight()}px`;
}

function appendPage(videos, startIndex) {
  placeholder.hidden = true;
  endMessage.hidden = true;
  const fragment = document.createDocumentFragment();
  videos.forEach((video, offset) => fragment.appendChild(createCard(video, startIndex + offset)));
  feed.insertBefore(fragment, sentinel);
  renderedCount = Math.max(renderedCount, startIndex + videos.length);
  if (firstRenderedIndex === 0 && startIndex > 0) firstRenderedIndex = startIndex;
  virtualizeCards();
  logZEvent("batch_loaded", { count: videos.length });
}

function removeCards(cards) {
  for (const card of cards) {
    if (activePlayerCard === card) deactivatePlayer(card);
    cardObserver?.unobserve(card);
    card.remove();
  }
}

function virtualizeCards() {
  const cards = [...feed.querySelectorAll(".z-feed-card")];
  if (cards.length < VIRTUALIZE_AT) return;
  const removeCount = Math.min(VIDEO_BATCH_SIZE, cards.length - MAX_DOM_CARDS);
  const removed = cards.slice(0, removeCount);
  removeCards(removed);
  firstRenderedIndex = Number(removed[removed.length - 1].dataset.feedIndex) + 1;
  updateTopSpacer();
}

function virtualizeEndCards() {
  const cards = [...feed.querySelectorAll(".z-feed-card")];
  if (cards.length <= MAX_DOM_CARDS) return;
  const removeCount = Math.min(VIDEO_BATCH_SIZE, cards.length - MAX_DOM_CARDS);
  removeCards(cards.slice(-removeCount));
  renderedCount -= removeCount;
  endMessage.hidden = true;
}

function resetFeed(items, complete) {
  streamGeneration += 1;
  if (activePlayerCard) deactivatePlayer(activePlayerCard);
  removeCards([...feed.querySelectorAll(".z-feed-card")]);
  firstRenderedIndex = 0;
  renderedCount = 0;
  activeIndex = 0;
  feedItems = items;
  feed.replaceChildren(topSpacer, placeholder, sentinel, endMessage);
  topSpacer.style.height = "0px";
  placeholder.textContent = items.length ? "Chargement des vidéos…" : "Aucune vidéo ne correspond à la recherche ou au filtre.";
  placeholder.hidden = items.length > 0;
  endMessage.hidden = true;
  feed.dataset.complete = String(complete);
  return streamGeneration;
}

function updateEndMessage() {
  if (renderedCount < feedItems.length || !currentListIsComplete()) {
    endMessage.hidden = true;
    return;
  }
  const summary = document.getElementById("feedEndSummary");
  if (summary) {
    if (currentFilter !== "all" || currentSearch.trim()) {
      summary.textContent = `Fin des résultats : ${feedItems.length} vidéo(s).`;
    } else {
      const total = catalog?.index.total ?? catalogVideos.length;
      const missing = Math.max(0, 3000 - total);
      summary.textContent = `Catalogue réel : ${total} lien(s) vidéo. ${missing ? `Il en manque ${missing} pour atteindre l'objectif de 3 000.` : "L'objectif de 3 000 liens est atteint."}`;
    }
  }
  endMessage.hidden = false;
}

async function loadMore() {
  if (isLoadingBatch || !catalog) return;
  isLoadingBatch = true;
  const generation = streamGeneration;
  clearError();
  setLoading(true);
  try {
    if (renderedCount >= feedItems.length && !currentListIsComplete()) {
      const result = await catalog.loadNextBatch();
      addToCatalogCache(result.videos);
      if (generation !== streamGeneration) return;
      const currentIds = new Set(feedItems.map((video) => video.id));
      feedItems.push(...result.videos.filter((video) => !currentIds.has(video.id)));
      if (!result.hasMore) catalogFullyLoaded = true;
      if (result.errors.length) console.warn("Anomalies du catalogue vidéo :", result.errors);
    }
    if (generation !== streamGeneration) return;
    const nextPage = feedItems.slice(renderedCount, renderedCount + VIDEO_BATCH_SIZE);
    if (nextPage.length) {
      appendPage(nextPage, renderedCount);
    } else {
      updateEndMessage();
    }
    updateEndMessage();
  } catch (error) {
    showError(error);
  } finally {
    isLoadingBatch = false;
    setLoading(false);
  }
}

async function applySelection() {
  const version = resetFeed([], false);
  clearError();
  setLoading(true, "Recherche dans le catalogue complet…");
  try {
    const videos = await ensureAllVideosLoaded();
    if (version !== streamGeneration) return;
    const filtered = filteredVideos(videos);
    resetFeed(filtered, true);
    if (!filtered.length) {
      placeholder.hidden = false;
      updateEndMessage();
      return;
    }
    await loadMore();
  } catch (error) {
    if (version === streamGeneration) showError(error);
  } finally {
    setLoading(false);
  }
}

async function goToIndex(index) {
  if (index < 0) return;
  while (index >= renderedCount) {
    if (renderedCount >= feedItems.length && currentListIsComplete()) return;
    const before = renderedCount;
    await loadMore();
    if (renderedCount === before || loadError) return;
  }
  while (index < firstRenderedIndex) {
    if (!prependPreviousBatch()) return;
  }
  feed.querySelector(`[data-feed-index="${index}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function prependPreviousBatch() {
  if (firstRenderedIndex <= 0) return false;
  const start = Math.max(0, firstRenderedIndex - VIDEO_BATCH_SIZE);
  const firstCard = feed.querySelector(".z-feed-card");
  if (!firstCard) return false;
  const fragment = document.createDocumentFragment();
  for (let index = start; index < firstRenderedIndex; index += 1) {
    fragment.appendChild(createCard(feedItems[index], index));
  }
  feed.insertBefore(fragment, firstCard);
  firstRenderedIndex = start;
  updateTopSpacer();
  virtualizeEndCards();
  return true;
}

function maybeLoadPreviousCards() {
  if (firstRenderedIndex <= 0) return;
  if (feed.scrollTop <= topSpacer.offsetHeight + cardHeight() * 1.5) prependPreviousBatch();
}

function setupObservers() {
  if (typeof IntersectionObserver !== "function") return;
  cardObserver?.disconnect();
  batchObserver?.disconnect();
  cardObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const card = entry.target;
      if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
        const index = Number(card.dataset.feedIndex);
        activeIndex = index;
        const video = feedItems[index];
        if (!viewedIds.has(card.dataset.videoId)) {
          viewedIds.add(card.dataset.videoId);
          logZEvent("view", { videoId: card.dataset.videoId, platform: video?.platform });
        }
        // Auto-lecture de la vidéo active (fil vertical). Une seule vidéo à la fois.
        if (video && video.availability !== "inaccessible" && activePlayerCard !== card) {
          const canPlay = video.type === "direct" || Boolean(getOfficialEmbedUrl(video));
          if (canPlay) activateCard(card, video, { autoplay: true });
        }
      }
      if (activePlayerCard === card && (!entry.isIntersecting || entry.intersectionRatio < 0.6)) {
        deactivatePlayer(card);
      }
    }
  }, { root: feed, threshold: [0, 0.6] });
  batchObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadMore();
  }, { root: feed, rootMargin: "120% 0px", threshold: 0 });
  batchObserver.observe(sentinel);
  feed.addEventListener("scroll", maybeLoadPreviousCards, { passive: true });
}

function updateActiveCardFromPosition() {
  const middle = feed.scrollTop + feed.clientHeight / 2;
  let closest = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const card of feed.querySelectorAll(".z-feed-card")) {
    const cardMiddle = card.offsetTop + card.offsetHeight / 2;
    const nextDistance = Math.abs(cardMiddle - middle);
    if (nextDistance < distance) {
      distance = nextDistance;
      closest = card;
    }
  }
  if (closest) {
    activeIndex = Number(closest.dataset.feedIndex);
    if (activePlayerCard && closest !== activePlayerCard) deactivatePlayer(activePlayerCard);
    const video = feedItems[activeIndex];
    if (video && activePlayerCard !== closest) {
      const canPlay = video.type === "direct" || Boolean(getOfficialEmbedUrl(video));
      if (canPlay && video.availability !== "inaccessible") activateCard(closest, video, { autoplay: true });
    }
  }
}

function setupToolbar() {
  const toolbar = document.getElementById("zFeedToolbar");
  const toggle = document.getElementById("toggleSearchBtn");
  const close = document.getElementById("closeSearchBtn");
  const search = document.getElementById("zSearchInput");
  const filter = document.getElementById("zPlatformFilter");
  const setOpen = (open) => {
    toolbar.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) search.focus();
  };
  toggle.addEventListener("click", () => setOpen(toolbar.hidden));
  close.addEventListener("click", () => setOpen(false));
  search.addEventListener("input", () => {
    currentSearch = search.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(applySelection, 180);
  });
  filter.addEventListener("change", () => {
    currentFilter = filter.value;
    applySelection();
  });
}

function setupKeyboard() {
  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      goToIndex(activeIndex + 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      goToIndex(activeIndex - 1);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && activePlayerCard) deactivatePlayer(activePlayerCard);
  });
}

function renderSourcesCatalog() {
  const grid = document.getElementById("zSourcesGrid");
  document.getElementById("zStatTotal").textContent = String(SOURCES_CATALOG.length);
  document.getElementById("zStatVerified").textContent = String(getVerifiedCount(SOURCES_CATALOG));
  document.getElementById("zStatAccessible").textContent = String(getAccessibleCount(SOURCES_CATALOG));
  grid.replaceChildren();

  for (const source of SOURCES_CATALOG) {
    const card = document.createElement("article");
    card.className = "z-source-card";
    const name = document.createElement("h3");
    name.textContent = source.name;
    const url = document.createElement("p");
    url.className = "z-source-url";
    url.textContent = source.url;
    const description = document.createElement("p");
    description.className = "z-source-desc";
    description.textContent = source.description;
    const platforms = document.createElement("p");
    platforms.className = "z-source-tags";
    platforms.textContent = source.platforms.join(" · ");
    const badges = document.createElement("p");
    badges.className = "z-source-badges";
    const status = document.createElement("span");
    status.className = `status-badge ${STATUS_BADGE_CLASS[source.status] || "status-indisponible"}`;
    status.textContent = STATUS_LABELS[source.status] || source.status;
    const pricing = document.createElement("span");
    pricing.className = `pricing-badge pricing-${source.pricing}`;
    pricing.textContent = PRICING_LABELS[source.pricing] || source.pricing;
    badges.append(status, pricing);
    const actions = document.createElement("div");
    actions.className = "z-source-actions";
    const open = document.createElement("a");
    open.className = "header-button";
    open.href = source.url;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.textContent = "Ouvrir";
    const details = document.createElement("button");
    details.className = "header-button";
    details.type = "button";
    details.textContent = "Détails";
    details.addEventListener("click", () => showToast(
      `${source.name} · ${source.category} · ${source.platforms.join(", ")} · ${PRICING_LABELS[source.pricing] || source.pricing} · ${STATUS_LABELS[source.status] || source.status}`
    ));
    actions.append(open, details);
    card.append(name, url, description, platforms, badges, actions);
    grid.appendChild(card);
  }
}

async function initAnalytics() {
  try {
    const mod = await import("../firebase/client/firebase-init.js");
    analyticsDb = mod.db;
    analyticsAuth = mod.auth;
    const { onAuthStateChanged, signInAnonymously } = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js");
    onAuthStateChanged(analyticsAuth, (user) => { analyticsUser = user; });
    if (!analyticsAuth.currentUser) await signInAnonymously(analyticsAuth);
    analyticsUser = analyticsAuth.currentUser;
    analyticsReady = true;
  } catch (error) {
    console.warn("Analytique Firebase non disponible :", error?.message || error);
  }
}

function anonymousSessionId() {
  try {
    let id = sessionStorage.getItem("z_anon_session");
    if (!id) {
      id = globalThis.crypto?.randomUUID?.() || `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem("z_anon_session", id);
    }
    return id;
  } catch (error) {
    console.warn("Session analytique locale indisponible :", error?.message || error);
    return `s-${Date.now().toString(36)}`;
  }
}

function logZEvent(action, data = {}) {
  eventQueue.push({ action, data });
  try {
    const key = "z_local_agg_v1";
    const aggregate = JSON.parse(localStorage.getItem(key) || "{}");
    aggregate[action] = (aggregate[action] || 0) + 1;
    localStorage.setItem(key, JSON.stringify(aggregate));
  } catch (error) {
    console.warn("Agrégation locale des événements Z indisponible :", error?.message || error);
  }
  if (eventQueue.length >= 20) {
    void flushZEvents();
  } else if (!eventFlushTimer) {
    eventFlushTimer = window.setTimeout(() => void flushZEvents(), 15000);
  }
}

async function flushZEvents() {
  if (eventFlushTimer) window.clearTimeout(eventFlushTimer);
  eventFlushTimer = null;
  if (!eventQueue.length || !analyticsReady || !analyticsDb || !analyticsUser) return;
  const queued = eventQueue.splice(0, eventQueue.length);
  try {
    const { collection, addDoc, serverTimestamp } = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js");
    await Promise.all(queued.map((event) => addDoc(collection(analyticsDb, "z_video_events"), {
      visitorId: analyticsUser.uid,
      action: event.action,
      anonymousSessionId: anonymousSessionId(),
      videoId: event.data.videoId || "",
      platform: event.data.platform || "",
      createdAt: serverTimestamp()
    })));
  } catch (error) {
    eventQueue.unshift(...queued);
    console.warn("Écriture analytique Z différée :", error?.message || error);
  }
}

async function initializeCatalog() {
  clearError();
  setLoading(true, "Lecture de l'index vidéo…");
  try {
    catalog = await createVideoCatalog({ baseUrl: new URL("./", document.baseURI).href });
    await loadMore();
  } catch (error) {
    showError(error);
  } finally {
    setLoading(false);
  }
}

function setupRetry() {
  document.getElementById("retryFeedBtn").addEventListener("click", () => {
    clearError();
    if (!catalog) {
      initializeCatalog();
    } else {
      loadMore();
    }
  });
}

function setupNavigation() {
  document.getElementById("backToTopBtn").addEventListener("click", () => {
    feed.scrollTo({ top: 0, behavior: "smooth" });
  });
  window.addEventListener("resize", updateTopSpacer);
  window.addEventListener("beforeunload", () => void flushZEvents());
  window.addEventListener("pagehide", () => void flushZEvents());
}

function init() {
  favorites = readFavorites();
  setupToolbar();
  setupObservers();
  setupKeyboard();
  setupRetry();
  setupNavigation();
  renderSourcesCatalog();
  void initAnalytics();
  initializeCatalog();
}

document.addEventListener("DOMContentLoaded", init, { once: true });
