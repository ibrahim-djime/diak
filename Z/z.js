import { createVideoCatalog } from "./video-catalog.js";
import {
  SOURCES_CATALOG,
  CATEGORIES,
  PRICING_LABELS,
  STATUS_LABELS,
  STATUS_BADGE_CLASS,
  filterSources,
  getVerifiedCount,
  getAccessibleCount
} from "./sources-catalog.js";

const INITIAL_BATCH = 20;
const TRIGGER_EVERY = 10;
const STATE_KEY = "z_feed_state_v2";

let catalog = null;
let allVideos = [];
let renderedItems = [];
let renderedCount = 0;
let viewedIds = new Set();
let isFetching = false;

let currentFilter = "all";
let currentSearch = "";

let modalVideoData = null;
let modalIframe = null;
let modalVideoElement = null;

let videoVisibilityObserver = null;
let lazyEmbedObserver = null;
let sentinelObserver = null;

let analyticsDb = null;
let analyticsAuth = null;
let analyticsUser = null;
let analyticsReady = false;
let zEventQueue = [];
let zEventFlushTimer = null;

function showToast(message) {
  const toast = document.getElementById("zToast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("active");
  window.setTimeout(() => toast.classList.remove("active"), 2400);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
  const w = Math.floor(seconds);
  const h = Math.floor(w / 3600);
  const m = Math.floor((w % 3600) / 60);
  const s = w % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

async function initAnalytics() {
  try {
    const mod = await import("../firebase/client/firebase-init.js");
    analyticsDb = mod.db;
    analyticsAuth = mod.auth;
    const { onAuthStateChanged, signInAnonymously } = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js");
    onAuthStateChanged(analyticsAuth, (u) => { analyticsUser = u; });
    if (!analyticsAuth.currentUser) await signInAnonymously(analyticsAuth);
    analyticsUser = analyticsAuth.currentUser;
    analyticsReady = true;
  } catch (e) {
    console.warn("Firebase analytics non disponible:", e?.message);
  }
}

function anonSessionId() {
  let id = sessionStorage.getItem("z_anon_session");
  if (!id) {
    id = (crypto?.randomUUID?.() || ("s-" + Date.now().toString(36) + Math.random().toString(36).slice(2)));
    sessionStorage.setItem("z_anon_session", id);
  }
  return id;
}

async function logZEvent(action, details) {
  const data = details || {};
  zEventQueue.push({ action, data });
  if (zEventQueue.length >= 20) {
    flushZEvents();
  } else if (!zEventFlushTimer) {
    zEventFlushTimer = setTimeout(flushZEvents, 15000);
  }
  try {
    const key = "z_local_agg_v1";
    const agg = JSON.parse(localStorage.getItem(key) || "{}");
    agg[action] = (agg[action] || 0) + 1;
    localStorage.setItem(key, JSON.stringify(agg));
  } catch (e) { /* ignore */ }
}

async function flushZEvents() {
  if (zEventFlushTimer) clearTimeout(zEventFlushTimer);
  zEventFlushTimer = null;
  if (!zEventQueue.length) return;
  const queued = zEventQueue.splice(0, zEventQueue.length);
  try {
    if (analyticsReady && analyticsDb && analyticsUser) {
      const { collection, addDoc, serverTimestamp } = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js");
      await Promise.all(queued.map(async (event) => {
        const payload = {
          visitorId: analyticsUser.uid,
          action: event.action,
          anonymousSessionId: anonSessionId(),
          createdAt: serverTimestamp()
        };
        for (const [key, value] of Object.entries(event.data)) {
          payload[key] = typeof value === "string" ? value.slice(0, 200) : value;
        }
        await addDoc(collection(analyticsDb, "z_video_events"), payload);
      }));
    }
  } catch (e) {
    console.warn("Écriture analytique Z différée:", e?.message);
  }
}

function embedUrlFor(data) {
  const platform = data.platform;
  const id = data.videoId;
  const url = data.url;
  if (platform === "youtube" && id) return `https://www.youtube.com/embed/${encodeURIComponent(id)}?rel=0&playsinline=1`;
  if (platform === "tiktok" && id) return `https://www.tiktok.com/embed/v2/${encodeURIComponent(id)}`;
  if (platform === "instagram" && id) return `https://www.instagram.com/p/${encodeURIComponent(id)}/embed`;
  if (platform === "facebook" && url) return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false&width=560`;
  if (platform === "snapchat" && url) return url;
  if (platform === "vimeo" && id) return `https://player.vimeo.com/video/${encodeURIComponent(id)}`;
  if (platform === "dailymotion" && id) return `https://www.dailymotion.com/embed/video/${encodeURIComponent(id)}`;
  return null;
}

function isPlayable(data) {
  return data.status === "active" && !!data.url;
}

function canEmbed(data) {
  const platform = data.platform;
  return ["youtube", "tiktok", "instagram", "facebook", "snapchat", "vimeo", "dailymotion", "html5", "direct"].includes(platform);
}

function playableEmbeddable(data) {
  return isPlayable(data) && canEmbed(data);
}

function setLoaderVisible(visible) {
  const l = document.getElementById("feedLoader");
  if (l) l.style.display = visible ? "flex" : "none";
}

function showFeedMessage(message) {
  const stream = document.getElementById("videoFeedStream");
  if (!stream) return;
  let status = document.getElementById("videoFeedEmpty");
  if (!status) {
    status = document.createElement("p");
    status.id = "videoFeedEmpty";
    status.className = "video-feed-message";
    status.setAttribute("role", "status");
    stream.appendChild(status);
  }
  status.textContent = message;
}

function openVideoModal(data) {
  const backdrop = document.getElementById("zVideoModal");
  const titleEl = document.getElementById("zModalTitle");
  const playerEl = document.getElementById("zModalPlayer");
  const infoEl = document.getElementById("zModalInfo");
  const actionsEl = document.getElementById("zModalActions");
  const platformBadge = document.getElementById("zModalPlatform");

  if (!backdrop || !titleEl || !playerEl || !infoEl || !actionsEl) return;

  modalVideoData = data;
  modalIframe = null;
  modalVideoElement = null;

  titleEl.textContent = data.title;
  platformBadge.textContent = escapeHtml(data.platform.toUpperCase());
  platformBadge.className = "z-modal-platform-badge";

  playerEl.innerHTML = "";
  infoEl.innerHTML = `
    <h3>${escapeHtml(data.title)}</h3>
    <p><strong>Source :</strong> ${escapeHtml(data.source || data.platform)}</p>
    <p><strong>Plateforme :</strong> ${escapeHtml(data.platform)}</p>
    <p>${escapeHtml(data.description)}</p>
    ${data.url ? `<p><strong>Lien original :</strong> <a href="${escapeHtml(data.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(data.url)}</a></p>` : ""}
  `;

  actionsEl.innerHTML = "";

  if (playableEmbeddable(data)) {
    const embedUrl = embedUrlFor(data);
    if (data.platform === "html5" || data.platform === "direct") {
      const video = document.createElement("video");
      video.className = "feed-video";
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.src = data.url;
      video.style.width = "100%";
      video.style.height = "auto";
      video.style.borderRadius = "8px";
      playerEl.appendChild(video);
      modalVideoElement = video;
      video.addEventListener("play", () => logZEvent("play", { videoId: data.id, platform: data.platform }));
      video.addEventListener("ended", () => logZEvent("complete", { videoId: data.id, platform: data.platform }));
      video.addEventListener("error", () => {
        showToast("Lecture impossible directement. Ouvrez sur la plateforme source.");
        playerEl.innerHTML = `<p style="color:#fff; text-align:center; padding:40px;">Cette vidéo ne peut pas être lue directement depuis ici.</p>`;
      });
      video.play().catch(() => {});
    } else if (embedUrl) {
      const iframe = document.createElement("iframe");
      iframe.src = embedUrl;
      iframe.loading = "lazy";
      iframe.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.style.border = "0";
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      playerEl.appendChild(iframe);
      modalIframe = iframe;
    }
    const btnExternal = document.createElement("button");
    btnExternal.className = "btn-modal btn-modal-outline";
    btnExternal.textContent = "Ouvrir sur la source";
    btnExternal.addEventListener("click", () => {
      if (data.url) window.open(data.url, "_blank");
    });
    actionsEl.appendChild(btnExternal);
  } else {
    playerEl.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:200px; color:var(--muted); font-size:16px;">Cette vidéo ne peut pas être intégrée directement.</div>`;
    const btnExternal = document.createElement("button");
    btnExternal.className = "btn-modal btn-modal-primary";
    btnExternal.textContent = data.url ? "Ouvrir sur la plateforme source" : "Aucun lien disponible";
    btnExternal.addEventListener("click", () => {
      if (data.url) window.open(data.url, "_blank");
    });
    actionsEl.appendChild(btnExternal);
  }

  backdrop.classList.add("active");
  logZEvent("modal_open", { videoId: data.id, platform: data.platform });
}

function closeVideoModal() {
  const backdrop = document.getElementById("zVideoModal");
  const playerEl = document.getElementById("zModalPlayer");
  if (!backdrop) return;
  backdrop.classList.remove("active");
  if (playerEl) playerEl.innerHTML = "";
  if (modalVideoElement) {
    modalVideoElement.pause();
    modalVideoElement.remove();
    modalVideoElement = null;
  }
  if (modalIframe) {
    modalIframe.remove();
    modalIframe = null;
  }
  modalVideoData = null;
  logZEvent("modal_close", {});
}

function setupSearchAndFilters() {
  const searchInput = document.getElementById("zSearchInput");
  const chipsContainer = document.getElementById("zCategoryChips");

  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      currentSearch = e.target.value.toLowerCase();
      renderFilteredVideos();
    });
  }

  if (chipsContainer) {
    CATEGORIES.forEach((cat) => {
      const btn = document.createElement("button");
      btn.className = `chip-btn${cat.key === currentFilter ? " active" : ""}`;
      btn.textContent = cat.label;
      btn.dataset.category = cat.key;
      btn.addEventListener("click", () => {
        currentFilter = cat.key;
        chipsContainer.querySelectorAll(".chip-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderFilteredVideos();
      });
      chipsContainer.appendChild(btn);
    });
  }
}

function renderFilteredVideos() {
  const stream = document.getElementById("videoFeedStream");
  if (!stream) return;

  let filtered = allVideos.filter((v) => {
    const matchFilter = currentFilter === "all" || v.platform === currentFilter || (v.category && v.category === currentFilter);
    const matchSearch = !currentSearch ||
      v.title.toLowerCase().includes(currentSearch) ||
      v.creator.toLowerCase().includes(currentSearch) ||
      v.platform.toLowerCase().includes(currentSearch) ||
      (v.tags || []).some((t) => t.toLowerCase().includes(currentSearch));
    return matchFilter && matchSearch;
  });

  stream.innerHTML = "";
  renderedItems = [];
  renderedCount = 0;

  if (filtered.length === 0) {
    showFeedMessage("Aucune vidéo ne correspond à votre recherche ou filtre.");
    setLoaderVisible(false);
    return;
  }

  const firstBatch = filtered.slice(0, INITIAL_BATCH);
  renderBatch(firstBatch, filtered);
}

function renderBatch(items, fullList = null) {
  const stream = document.getElementById("videoFeedStream");
  if (!stream) return;
  items.forEach((data) => {
    const card = buildCard(data);
    stream.appendChild(card);
    renderedItems.push({ data, card });
    renderedCount++;
    videoVisibilityObserver?.observe(card);
    lazyEmbedObserver?.observe(card);
  });
  if (fullList) {
    window._zFullList = fullList;
  }
}

function loadNextBatchIfNeeded() {
  if (isFetching) return;
  const stream = document.getElementById("videoFeedStream");
  if (!stream) return;

  let filtered = allVideos.filter((v) => {
    const matchFilter = currentFilter === "all" || v.platform === currentFilter || (v.category && v.category === currentFilter);
    const matchSearch = !currentSearch ||
      v.title.toLowerCase().includes(currentSearch) ||
      v.creator.toLowerCase().includes(currentSearch) ||
      v.platform.toLowerCase().includes(currentSearch) ||
      (v.tags || []).some((t) => t.toLowerCase().includes(currentSearch));
    return matchFilter && matchSearch;
  });

  if (renderedCount >= filtered.length) {
    const end = document.getElementById("feedEndMessage");
    if (end) end.style.display = "block";
    setLoaderVisible(false);
    return;
  }
  isFetching = true;
  setLoaderVisible(true);
  const next = filtered.slice(renderedCount, renderedCount + INITIAL_BATCH);
  setTimeout(() => {
    renderBatch(next);
    isFetching = false;
    setLoaderVisible(false);
    persistState();
  }, 200);
}

function renderSourcesCatalog() {
  const grid = document.getElementById("zSourcesGrid");
  const totalEl = document.getElementById("zStatTotal");
  const verifiedEl = document.getElementById("zStatVerified");
  const accessibleEl = document.getElementById("zStatAccessible");

  if (!grid) return;

  totalEl.textContent = SOURCES_CATALOG.length;
  verifiedEl.textContent = getVerifiedCount(SOURCES_CATALOG);
  accessibleEl.textContent = getAccessibleCount(SOURCES_CATALOG);

  grid.innerHTML = SOURCES_CATALOG.map((src) => {
    const pricingClass = `pricing-${src.pricing}`;
    const statusClass = STATUS_BADGE_CLASS[src.status] || "status-indisponible";
    return `
      <article class="z-source-card">
        <div class="z-source-header">
          <span class="z-source-name">${escapeHtml(src.name)}</span>
        </div>
        <div class="z-source-url">${escapeHtml(src.url)}</div>
        <div class="z-source-desc">${escapeHtml(src.description)}</div>
        <div class="z-source-meta">
          ${src.platforms.map((p) => `<span class="z-source-tag">${escapeHtml(p)}</span>`).join("")}
        </div>
        <div style="margin-top: auto; display: flex; gap: 6px; flex-wrap: wrap;">
          <span class="status-badge ${statusClass}">${STATUS_LABELS[src.status] || src.status}</span>
          <span class="pricing-badge ${pricingClass}">${PRICING_LABELS[src.pricing] || src.pricing}</span>
        </div>
        <div class="z-source-actions">
          <button class="btn-open" onclick="window.open('${escapeHtml(src.url)}', '_blank')">Ouvrir</button>
          <button class="btn-outline" title="Détails" onclick="showSourceDetails('${escapeHtml(src.name)}', ${JSON.stringify(src).replace(/'/g, "\\'")})">?</button>
        </div>
      </article>
    `;
  }).join("");
}

function showSourceDetails(name, src) {
  const details = `
    ${src.name}
    URL: ${src.url}
    Catégorie: ${src.category}
    Plateformes: ${src.platforms.join(", ")}
    Tarification: ${PRICING_LABELS[src.pricing] || src.pricing}
    Statut: ${STATUS_LABELS[src.status] || src.status}
    Vérifié: ${src.verified ? "Oui" : "Non"}
    Notes: ${src.notes || "Aucune"}
  `;
  showToast(details.substring(0, 200) + (details.length > 200 ? "..." : ""));
}
function buildCard(data) {
  const card = document.createElement("article");
  card.className = "z-feed-card";
  card.id = `video-${data.id}`;
  card.dataset.videoId = data.id;
  card.dataset.platform = data.platform;

  const tagsHtml = (data.tags || []).map((t) => `<span class="tag-item">${escapeHtml(t)}</span>`).join(" ");
  const playable = isPlayable(data);
  const embeddable = canEmbed(data);

  card.innerHTML = `
    <div class="feed-card-header">
      <div class="card-creator-info">
        <img class="creator-avatar" alt="" loading="lazy" />
        <div class="creator-names">
          <span class="creator-name">${escapeHtml(data.creator)}</span>
          <span class="creator-handle">${escapeHtml(data.creatorHandle)}</span>
        </div>
      </div>
      <div class="card-badges-wrap">
        <span class="badge-category">${escapeHtml(data.platform)}</span>
      </div>
    </div>

    <div class="video-player-container paused${playable ? "" : " media-unavailable"}${embeddable ? "" : " media-unavailable"}">
      <div class="video-embed-slot" data-platform="${escapeHtml(data.platform)}"></div>
      <div class="video-poster-placeholder">
        ${data.thumbnail ? `<img src="${escapeHtml(data.thumbnail)}" alt="" loading="lazy" />` : ""}
        ${!playable ? `<p class="video-media-status">Vidéo indisponible ou à vérifier.</p>` : `<button class="video-play-toggle" type="button">▶ Lire</button>`}
      </div>
      <div class="video-loading-spinner" aria-hidden="true" hidden></div>
    </div>

    <div class="feed-card-body">
      <h2 class="feed-card-title">${escapeHtml(data.title)}</h2>
      <p class="feed-card-desc">${escapeHtml(data.description)}</p>
      <div class="feed-tags-row">${tagsHtml}</div>
      <div class="feed-card-footer">
        <div class="feed-actions">
          <button class="action-btn like-btn" type="button" aria-label="Aimer la vidéo">
            <span>❤️</span>
            <span class="like-counter">${data.likes}</span>
          </button>
          <button class="action-btn share-btn" type="button" aria-label="Partager la vidéo">
            <span>🔗</span>
            <span>Partager</span>
          </button>
        </div>
        ${!playable && data.url ? `<a href="${escapeHtml(data.url)}" target="_blank" rel="noopener noreferrer" class="action-btn external-btn" style="color:#c084fc;">Ouvrir sur la source →</a>` : ""}
      </div>
    </div>
  `;

  const avatar = card.querySelector(".creator-avatar");
  if (avatar && data.avatar) { avatar.src = data.avatar; avatar.alt = data.creator; }

  const playBtn = card.querySelector(".video-play-toggle");
  if (playBtn) {
    playBtn.addEventListener("click", () => openVideoModal(data));
  }

  const likeBtn = card.querySelector(".like-btn");
  likeBtn?.addEventListener("click", () => {
    const isLiked = likeBtn.classList.toggle("liked");
    const counter = likeBtn.querySelector(".like-counter");
    const count = Number.parseInt(counter.textContent, 10) || 0;
    counter.textContent = String(isLiked ? count + 1 : Math.max(0, count - 1));
    logZEvent(isLiked ? "like" : "unlike", { videoId: data.id, platform: data.platform });
  });

  const shareBtn = card.querySelector(".share-btn");
  shareBtn?.addEventListener("click", async () => {
    const shareUrl = new URL(window.location.href);
    shareUrl.hash = card.id;
    try {
      await navigator.clipboard.writeText(shareUrl.href);
      showToast("Lien de cette vidéo copié.");
    } catch (e) {
      showToast("Copie impossible dans ce navigateur.");
    }
    logZEvent("share", { videoId: data.id, platform: data.platform });
  });

  return card;
}

function activateCard(card, data) {
  const container = card.querySelector(".video-player-container");
  const slot = card.querySelector(".video-embed-slot");
  const placeholder = card.querySelector(".video-poster-placeholder");
  if (!container || !slot) return;

  const embedUrl = embedUrlFor(data);
  if (data.platform === "html5" || data.platform === "direct") {
    if (!slot.querySelector("video")) {
      const video = document.createElement("video");
      video.className = "feed-video";
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.src = data.url;
      slot.appendChild(video);
      video.addEventListener("play", () => logZEvent("play", { videoId: data.id, platform: data.platform }));
      video.addEventListener("ended", () => logZEvent("complete", { videoId: data.id, platform: data.platform }));
    }
    const video = slot.querySelector("video");
    video?.addEventListener("ended", () => {
      logZEvent("complete", { videoId: data.id, platform: data.platform });
      const card = video.closest(".z-feed-card");
      const next = card?.nextElementSibling;
      next?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    video?.addEventListener("error", () => {
      logZEvent("playback_error", { videoId: data.id, platform: data.platform });
      const status = document.createElement("p");
      status.className = "video-media-status";
      status.textContent = window.LumesysI18n
        ? window.LumesysI18n.t("dynamic.video.playbackError", {}, "Lecture impossible. Passage au contenu suivant.")
        : "Lecture impossible. Passage au contenu suivant.";
      slot.replaceChildren(status);
      const card = video.closest(".z-feed-card");
      setTimeout(() => card?.nextElementSibling?.scrollIntoView({ behavior: "smooth", block: "start" }), 1200);
    });
    video?.play().catch(() => {});
  } else if (embedUrl) {
    if (!slot.querySelector("iframe")) {
      const iframe = document.createElement("iframe");
      iframe.src = embedUrl;
      iframe.loading = "lazy";
      iframe.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.style.border = "0";
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      slot.appendChild(iframe);
    }
  }
  if (placeholder) placeholder.style.display = "none";
  container.classList.remove("paused");
  container.classList.add("is-playing");
  logZEvent("start", { videoId: data.id, platform: data.platform });
}

function deactivateCard(card) {
  const slot = card.querySelector(".video-embed-slot");
  const placeholder = card.querySelector(".video-poster-placeholder");
  const container = card.querySelector(".video-player-container");
  if (slot) slot.replaceChildren();
  if (placeholder) placeholder.style.display = "";
  if (container) {
    container.classList.add("paused");
    container.classList.remove("is-playing");
  }
}

function setupObservers() {
  if ("IntersectionObserver" in window) {
    videoVisibilityObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const card = entry.target;
        const id = card.dataset.videoId;
        const data = renderedItems.find((r) => r.data.id === id)?.data;
        if (!data) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (!viewedIds.has(id)) {
            viewedIds.add(id);
            logZEvent("view", { videoId: id, platform: data.platform });
          }
        }
      });
    }, { threshold: [0.5] });

    lazyEmbedObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const card = entry.target;
        if (!entry.isIntersecting) {
          const rect = card.getBoundingClientRect();
          const farAway = Math.abs(rect.top) > window.innerHeight * 3;
          if (farAway) deactivateCard(card);
        }
      });
    }, { rootMargin: "400px 0px" });

    const sentinel = document.getElementById("feedSentinel");
    if (sentinel) {
      sentinelObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) loadNextBatchIfNeeded();
      }, { rootMargin: "300px" });
      sentinelObserver.observe(sentinel);
    }
  }
}

function persistState() {
  try {
    const state = {
      renderedCount,
      viewedCount: viewedIds.size,
      scrollY: window.scrollY,
      timestamp: Date.now()
    };
    sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch (e) { /* ignore */ }
}

function restoreState() {
  try {
    const raw = sessionStorage.getItem(STATE_KEY) || localStorage.getItem(STATE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (Date.now() - (state.timestamp || 0) > 30 * 60 * 1000) return null;
    return state;
  } catch (e) { return null; }
}

async function applyBackendRecommendations() {
  if (!allVideos.length) return;
  try {
    const mod = await import("../firebase/client/firebase-init.js");
    const { getFunctions, httpsCallable } = await import("https://www.gstatic.com/firebasejs/12.3.0/firebase-functions.js");
    const functions = getFunctions(mod.app, "us-central1");
    const recommend = httpsCallable(functions, "recommendZVideos");
    const result = await recommend({
      candidates: allVideos.slice(0, 100).map((video) => ({
        id: video.id,
        title: video.title,
        creator: video.creator,
        platform: video.platform,
        tags: video.tags,
        likes: video.likes,
        status: video.status
      }))
    });
    if (Array.isArray(result.data?.videos) && result.data.videos.length) {
      const metaById = new Map(allVideos.map((video) => [video.id, video]));
      allVideos = result.data.videos
        .map((item) => metaById.get(item.id))
        .filter(Boolean);
    }
  } catch (error) {
    console.warn("Recommandation Z locale conservée:", error?.message);
  }
}

async function init() {
  setupObservers();
  await initAnalytics();
  setupSearchAndFilters();

  const backTopBtn = document.getElementById("backToTopBtn");
  backTopBtn?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

  // Modal close
  document.getElementById("zModalClose")?.addEventListener("click", closeVideoModal);
  document.getElementById("zVideoModal")?.addEventListener("click", (e) => {
    if (e.target === document.getElementById("zVideoModal")) closeVideoModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeVideoModal();
  });

  try {
    catalog = await createVideoCatalog({ baseUrl: document.baseURI });
    allVideos = catalog.videos || [];
    if (catalog.errors?.length) console.warn("Anomalies catalogue:", catalog.errors);
    await applyBackendRecommendations();

    renderSourcesCatalog();

    const state = restoreState();
    renderFilteredVideos();
    setLoaderVisible(false);

    if (state && state.scrollY) {
      setTimeout(() => window.scrollTo(0, state.scrollY), 100);
    }

    logZEvent("session_start", { videoCount: allVideos.length });
  } catch (error) {
    console.error("Impossible de charger le catalogue vidéo Z.", error);
    showFeedMessage(window.LumesysI18n
      ? window.LumesysI18n.t("dynamic.video.catalogError", {}, "Le catalogue vidéo n'a pas pu être chargé. Vérifiez les fichiers video1_1.json etc.")
      : "Le catalogue vidéo n'a pas pu être chargé. Vérifiez les fichiers video1_1.json etc.");
    setLoaderVisible(false);
  }

  window.addEventListener("scroll", () => {
    if (window.scrollY % 200 < 5) persistState();
  }, { passive: true });

  window.addEventListener("beforeunload", persistState);
  window.addEventListener("pagehide", flushZEvents);
}

document.addEventListener("DOMContentLoaded", init);

