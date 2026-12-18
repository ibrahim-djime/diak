import { getOfficialEmbedUrl, createVideoCatalog, VIDEO_BATCH_SIZE } from "./video-catalog.js";
import "../scripts/lumesys-recommendation.js";

const FAVORITES_KEY = "z_video_favorites_v1";
const MAX_DOM_CARDS = 36;
const VIRTUALIZE_AT = 48;
const CATEGORY_ALIASES = Object.freeze({ games: "gaming" });

let catalog = null;
let catalogVideos = [];
let catalogFullyLoaded = false;
let allVideosPromise = null;
let feedItems = catalogVideos;
let currentFilter = "all";
let currentCategory = "home";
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
const impressionTimers = new Map();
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

function normalizeCategory(value) {
  const category = String(value || "").trim().toLocaleLowerCase();
  return CATEGORY_ALIASES[category] || category;
}

function iconSvg(name) {
  const icons = {
    "heart": '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/>',
    "house": '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/>',
    "clapperboard": '<path d="M20.2 6L3 11l-1-3 17.2-5z"/><path d="M3 11v10h18V6"/><path d="M7 2l4 4M13 1l4 4"/>',
    "gamepad-2": '<line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="15" y1="13" x2="15.01" y2="13"/><line x1="18" y1="11" x2="18.01" y2="11"/><rect width="20" height="12" x="2" y="6" rx="4"/>',
    "music-2": '<circle cx="8" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><path d="M11 18V5l10-2v13M11 9l10-2"/>',
    "bookmark-plus": '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M12 7v6M9 10h6"/>',
    "share-2": '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/>',
    "copy": '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    "external-link": '<path d="M15 3h6v6M10 14l11-11"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    "chevron-up": '<path d="M18 15l-6-6-6 6"/>',
    "chevron-down": '<path d="M6 9l6 6 6-6"/>',
    "volume-2": '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    "volume-x": '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M22 9l-6 6M16 9l6 6"/>',
    "play": '<polygon points="6 3 20 12 6 21 6 3"/>',
    "pause": '<rect width="4" height="16" x="6" y="4"/><rect width="4" height="16" x="14" y="4"/>',
    "maximize": '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>'
    ,"x": '<path d="M18 6L6 18M6 6l12 12"/>'
  };
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[name] || ""}</svg>`;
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
  button.title = saved ? "Retirer des favoris" : "Ajouter aux favoris";
  button.setAttribute("aria-label", saved ? "Retirer des favoris" : "Ajouter aux favoris");
  button.classList.toggle("is-liked", saved);
  showToast(saved ? "Vidéo ajoutée aux favoris." : "Vidéo retirée des favoris.");
  logZEvent(saved ? "favorite" : "unfavorite", { videoId: video.id, platform: video.platform });
  globalThis.LumesysRecommendations?.record(saved ? "save" : "unlike", {
    section: "z",
    contentId: video.id,
    category: video.category || "films",
    source: video.sourceChannel,
    metadata: { platform: video.platform }
  });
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
      globalThis.LumesysRecommendations?.record("share", {
        section: "z",
        contentId: video.id,
        category: video.category || "films",
        source: video.sourceChannel
      });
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
    const category = normalizeCategory(currentCategory);
    const videoCategory = normalizeCategory(video.category);
    const matchesCategory = category === "home"
      ? true
      : category === "films"
        ? (videoCategory === "films" || Boolean(video.trailerType))
        : (videoCategory === category);
    if (!matchesCategory) return false;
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

function formatPlaybackMode(video) {
  if (video.playbackMode === "direct") return "Fichier vidéo direct";
  if (video.type === "embed") return "URL d'intégration officielle";
  if (video.playbackMode === "official-embed") return "Page vidéo · lecteur officiel disponible";
  return "Lien non intégrable · ouverture de la source";
}

function postPlayerCommand(card, platform, command) {
  const iframe = card.querySelector(".video-player-host iframe");
  if (!iframe?.contentWindow) return;
  if (platform === "youtube") {
    iframe.contentWindow.postMessage(JSON.stringify({
      event: "command",
      func: command === "mute" ? "mute" : command === "unmute" ? "unMute" : command,
      args: []
    }), "*");
  } else if (platform === "vimeo") {
    iframe.contentWindow.postMessage(JSON.stringify({
      method: command === "mute" ? "setMuted" : command === "unmute" ? "setMuted" : command,
      value: command === "mute" ? true : command === "unmute" ? false : undefined
    }), "*");
  } else if (platform === "dailymotion") {
    iframe.contentWindow.postMessage(JSON.stringify({ command }), "*");
  }
}

function createCard(video, index) {
  const card = document.createElement("article");
  card.className = "z-feed-card";
  card.dataset.feedIndex = String(index);
  card.dataset.videoId = video.id;
  card.dataset.hasThumbnail = String(Boolean(video.thumbnail));
  card.dataset.platform = video.platform;
  card.dataset.category = normalizeCategory(video.category);
  card.dataset.trailer = String(Boolean(video.trailerType));

  const embedUrl = video.type === "direct" ? null : getOfficialEmbedUrl(video);
  card.dataset.playerSupported = String(Boolean(embedUrl || video.type === "direct"));
  const titleMarkup = video.title ? `<h2 class="feed-card-title">${escapeHtml(video.title)}</h2>` : "";
  const thumbnailMarkup = video.thumbnail
    ? `<img class="video-thumbnail" src="${escapeHtml(video.thumbnail)}" alt="" loading="lazy" />`
    : "";
  const noEmbedMarkup = !embedUrl && video.type !== "direct"
    ? '<p class="embed-note">Lecture intégrée indisponible.</p>'
    : "";

  card.innerHTML = `
    <div class="video-canvas">
      <div class="video-player-host" aria-live="polite"></div>
      ${thumbnailMarkup}
      ${noEmbedMarkup}
    </div>
    <div class="video-actions" aria-label="Actions vidéo">
      <button class="video-action favorite-action${favorites.has(video.id) ? " is-liked" : ""}" type="button" title="${favorites.has(video.id) ? "Retirer des favoris" : "Ajouter aux favoris"}" aria-label="${favorites.has(video.id) ? "Retirer des favoris" : "Ajouter aux favoris"}" aria-pressed="${favorites.has(video.id)}">
        ${iconSvg("heart")}
      </button>
      <button class="video-action share-action" type="button" title="Partager" aria-label="Partager cette vidéo">${iconSvg("share-2")}</button>
      <button class="video-action copy-action" type="button" title="Copier le lien" aria-label="Copier le lien vidéo">${iconSvg("copy")}</button>
      <button class="video-action hide-action" type="button" title="Moins de contenus comme celui-ci" aria-label="Masquer ce type de contenu">${iconSvg("x")}</button>
    </div>
    <div class="feed-card-caption">
      ${titleMarkup}
    </div>
  `;

  card.querySelector(".favorite-action").addEventListener("click", (event) => setFavorite(video, event.currentTarget));
  card.addEventListener("dblclick", (event) => {
    if (event.target.closest(".video-actions")) return;
    const heart = card.querySelector(".favorite-action");
    if (!favorites.has(video.id)) setFavorite(video, heart);
  });
  card.querySelector(".hide-action")?.addEventListener("click", () => {
    globalThis.LumesysRecommendations?.record("hide", {
      section: "z",
      contentId: video.id,
      category: video.category || "films",
      source: video.sourceChannel
    });
    showToast("Ce type de contenu sera proposé moins souvent.");
  });
  card.querySelector(".share-action").addEventListener("click", () => shareVideo(video));
  card.querySelector(".copy-action").addEventListener("click", async () => {
    try {
      await copyText(video.url);
      showToast("Lien vidéo copié.");
      globalThis.LumesysRecommendations?.record("share", {
        section: "z",
        contentId: video.id,
        category: video.category || "films",
        source: video.sourceChannel
      });
    } catch (error) {
      console.error("Impossible de copier le lien vidéo.", error);
      showToast(error.message || "La copie du lien a échoué.");
    }
  });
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
    player.autoplay = false;
    player.src = video.url;
    player.addEventListener("play", () => {
      logZEvent("play", { videoId: video.id, platform: video.platform });
      globalThis.LumesysRecommendations?.record("view_start", {
        section: "z",
        contentId: video.id,
        category: video.category || "films",
        source: video.sourceChannel
      });
    });
    player.addEventListener("timeupdate", () => {
      if (!Number.isFinite(player.duration) || player.duration <= 0) return;
      if (player.currentTime / player.duration < 0.5) return;
      if (card.dataset.significant === "true") return;
      card.dataset.significant = "true";
      globalThis.LumesysRecommendations?.record("significant_view", {
        section: "z",
        contentId: video.id,
        category: video.category || "films",
        source: video.sourceChannel
      });
    });
    player.addEventListener("ended", () => {
      logZEvent("complete", { videoId: video.id, platform: video.platform });
      globalThis.LumesysRecommendations?.record("complete", {
        section: "z",
        contentId: video.id,
        category: video.category || "films",
        source: video.sourceChannel
      });
    });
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
  videos.forEach((video, offset) => {
    fragment.appendChild(createCard(video, startIndex + offset));
  });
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
      summary.textContent = `Catalogue central : ${total} lien(s) vidéo uniques.`;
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
      const category = normalizeCategory(currentCategory);
      const base = catalogVideos.filter((video) => {
        const videoCategory = normalizeCategory(video.category);
        const matchesCategory = category === "home"
          ? true
          : category === "films"
            ? (videoCategory === "films" || Boolean(video.trailerType))
            : videoCategory === category;
        return matchesCategory;
      });
      const ranked = globalThis.LumesysRecommendations?.rank(base, {
        category: currentCategory,
        limit: VIDEO_BATCH_SIZE
      }) || base.slice(0, VIDEO_BATCH_SIZE);
      if (ranked.length) {
        feedItems.push(...ranked);
        appendPage(ranked, renderedCount);
      } else {
        updateEndMessage();
      }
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
  if (!catalog) return;
  const version = resetFeed([], false);
  clearError();
  setLoading(true, "Recherche dans le catalogue complet…");
  try {
    const videos = await ensureAllVideosLoaded();
    if (version !== streamGeneration) return;
    const filtered = filteredVideos(videos);
    const ranked = globalThis.LumesysRecommendations?.rank(filtered, {
      category: currentCategory,
      limit: filtered.length
    }) || filtered;
    resetFeed(ranked, true);
    if (!filtered.length) {
      placeholder.hidden = false;
      const emptyMessages = {
        gaming: "Aucune vidéo de jeux n'est disponible actuellement.",
        music: "Aucun contenu musical n'est disponible actuellement.",
        fun: "Aucun contenu fun n'est disponible actuellement."
      };
      placeholder.textContent = emptyMessages[currentCategory] || "Aucune vidéo ne correspond à la sélection.";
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
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
        const index = Number(card.dataset.feedIndex);
        activeIndex = index;
        const video = feedItems[index];
        if (!impressionTimers.has(card.dataset.videoId) && !viewedIds.has(card.dataset.videoId)) {
          const timer = window.setTimeout(() => {
            if (!card.isConnected || card.dataset.visible !== "true") return;
            viewedIds.add(card.dataset.videoId);
            logZEvent("impression", { videoId: card.dataset.videoId, platform: video?.platform });
            globalThis.LumesysRecommendations?.recordImpression(video);
            globalThis.LumesysRecommendations?.record("impression", {
              section: "z",
              contentId: card.dataset.videoId,
              category: video?.category || "films",
              source: video?.sourceChannel
            });
          }, 1000);
          impressionTimers.set(card.dataset.videoId, timer);
        }
        card.dataset.visible = "true";
        if (video && video.availability !== "inaccessible" && activePlayerCard !== card) {
          const canPlay = video.type === "direct" || Boolean(getOfficialEmbedUrl(video));
          if (canPlay) activateCard(card, video, { autoplay: true });
        }
      }
      if (!entry.isIntersecting || entry.intersectionRatio < 0.5) {
        card.dataset.visible = "false";
        const timer = impressionTimers.get(card.dataset.videoId);
        if (timer) {
          window.clearTimeout(timer);
          impressionTimers.delete(card.dataset.videoId);
        }
      }
      if (activePlayerCard === card && (!entry.isIntersecting || entry.intersectionRatio < 0.6)) {
        deactivatePlayer(card);
      }
    }
  }, { root: feed, threshold: [0, 0.5, 0.6] });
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

function setupCategoryNavigation() {
  const tabs = [...document.querySelectorAll("[data-z-category]")];
  for (const tab of tabs) {
    const slot = tab.querySelector(".tab-icon");
    const name = slot?.dataset.icon;
    if (slot && name) slot.innerHTML = iconSvg(name);
  }
  const params = new URL(document.URL).hash.replace(/^#/, "");
  const initialCategory = normalizeCategory(new URLSearchParams(params).get("category"));
  if (initialCategory && tabs.some((tab) => tab.dataset.zCategory === initialCategory)) {
    currentCategory = initialCategory;
  }
  for (const tab of tabs) {
    const active = tab.dataset.zCategory === currentCategory;
    tab.classList.toggle("active", active);
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
    tab.addEventListener("click", () => {
      currentCategory = tab.dataset.zCategory;
      for (const item of tabs) {
        const selected = item === tab;
        item.classList.toggle("active", selected);
        if (selected) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      }
      const url = new URL(document.URL);
      url.hash = `category=${encodeURIComponent(currentCategory)}`;
      history.replaceState(null, "", url);
      globalThis.LumesysRecommendations?.record("filter", {
        section: "z",
        category: currentCategory
      });
      applySelection();
    });
  }
  if (initialCategory) applySelection();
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
    await applySelection();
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
  window.addEventListener("lumesys-recommendation-ready", () => {
    const likedIds = globalThis.LumesysRecommendations?.getProfile()?.preferences?.likedIds;
    if (Array.isArray(likedIds)) {
      likedIds.forEach((id) => favorites.add(id));
      saveFavorites();
    }
    if (catalog) applySelection();
  });
  setupCategoryNavigation();
  setupObservers();
  setupKeyboard();
  setupRetry();
  setupNavigation();
  void initAnalytics();
  initializeCatalog();
}

document.addEventListener("DOMContentLoaded", init, { once: true });
