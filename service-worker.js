const CACHE_NAME = "lumesys-cache-v28";

// ============================================================
// RESSOURCES À PRÉCHARGER
// ============================================================

const urlsToCache = [
  "./.",
  "./index.html",
  "./assets/css/index.css",
  "./information/informations.html",
  "./information/informations.css",
  "./information/informations.js",
  "./Lang/language.js",
  "./Lang/language.js?v=20261215-central-language-r14",
  "./Lang/language.css",
  "./Lang/language.css?v=20261215-central-language-r14",
  "./Lang/fr.json",
  "./Lang/en.json",
  "./Lang/zh-CN.json",
  "./Lang/bm.json",
  "./Lang/es.json",
  "./Lang/pt.json",
  "./Lang/ar.json",
  "./Lang/fr-pages.json",
  "./Lang/en-pages.json",
  "./Lang/zh-CN-pages.json",
  "./Lang/bm-pages.json",
  "./Lang/es-pages.json",
  "./Lang/pt-pages.json",
  "./Lang/ar-pages.json",
  "./Lang/fr.json?v=20261215-central-language-r14",
  "./Lang/en.json?v=20261215-central-language-r14",
  "./Lang/zh-CN.json?v=20261215-central-language-r14",
  "./Lang/bm.json?v=20261215-central-language-r14",
  "./Lang/es.json?v=20261215-central-language-r14",
  "./Lang/pt.json?v=20261215-central-language-r14",
  "./Lang/ar.json?v=20261215-central-language-r14",
  "./Lang/fr-pages.json?v=20261215-central-language-r14",
  "./Lang/en-pages.json?v=20261215-central-language-r14",
  "./Lang/zh-CN-pages.json?v=20261215-central-language-r14",
  "./Lang/bm-pages.json?v=20261215-central-language-r14",
  "./Lang/es-pages.json?v=20261215-central-language-r14",
  "./Lang/pt-pages.json?v=20261215-central-language-r14",
  "./Lang/ar-pages.json?v=20261215-central-language-r14",
  "./messagerie/messagerie.html",
  "./about/page5.html",

  "./style4.css",
  "./messagerie/messagerie.css",
  "./legal/polisecu.css",

  "./scripts.js",
  "./scripts2.js",
  "./messagerie/messagerie.js",

  "./images/icon-192x192.png",
  "./images/icon-512x512.png",
  "./images/lumesysa.png",
  "./logo/ls.png",

  "./pol/INGAME.ttf",
  "./pol/Robot-Rebels.ttf",
  "./pol/Roboto-Regular.ttf",
  "./pol/Boul.otf",
  "./pol/PlayfairDisplaySC-Bold.ttf",
  "./pol/Sobatyan-Regular.otf",
  "./pol/Roboto-MediumItalic.ttf",
  "./pol/MilestoneBrush.otf",
  "./pol/Rostack.otf",
  "./pol/Roboto-Black.ttf",
  "./pol/Matemasie-Regular.ttf",
  "./pol/NewAmsterdam-Regula.ttf",
  "./pol/NerkoOne-Regular.ttf",
  "./pol/Roboto-Bold.ttf",
  "./pol/DMSerifText-Regular.ttf"
];

console.log("✅ Service Worker chargé");

// ============================================================
// INSTALLATION
// ============================================================

self.addEventListener("install", function (event) {

  console.log("📦 Installation du Service Worker");

  event.waitUntil(

    caches.open(CACHE_NAME).then(function (cache) {

      return Promise.all(

        urlsToCache.map(function (url) {

          return fetch(url, {
            cache: "no-cache"
          })

          .then(function (response) {

            if (!response.ok) {
              console.warn("⚠️ Ressource non disponible :", url);
              return;
            }

            return cache.put(url, response);

          })

          .catch(function (error) {

            console.warn(
              "⚠️ Impossible de mettre en cache :",
              url,
              error
            );

          });

        })

      );

    })

    .then(function () {

      console.log("✅ Installation terminée");

      return self.skipWaiting();

    })

  );

});

// ============================================================
// ACTIVATION
// ============================================================

self.addEventListener("activate", function (event) {

  console.log("🚀 Activation du Service Worker");

  event.waitUntil(

    caches.keys().then(function (cacheNames) {

      return Promise.all(

        cacheNames.map(function (cacheName) {

          if (cacheName !== CACHE_NAME) {

            console.log(
              "🗑️ Suppression ancien cache :",
              cacheName
            );

            return caches.delete(cacheName);

          }

        })

      );

    })

    .then(function () {

      return self.clients.claim();

    })

    .then(function () {

      console.log("✅ Service Worker actif");

    })

  );

});

// ============================================================
// INTERCEPTION DES REQUÊTES
// ============================================================

self.addEventListener("fetch", function (event) {

  const request = event.request;

  if (request.method !== "GET") {
    return;
  }

  const requestURL = new URL(request.url);

  if (/\/(?:feed|home-feed|sources-status)\.json$/i.test(requestURL.pathname)) {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("Flux HTTP " + response.status);
          return response.clone().json().then(function (payload) {
            const generatedAt = Date.parse(payload.generatedAt || "");
            if (!Number.isFinite(generatedAt) ||
                Date.now() - generatedAt > 24 * 60 * 60 * 1000 ||
                generatedAt > Date.now() + 5 * 60 * 1000) {
              throw new Error("Flux périmé");
            }
            const cache = caches.open(CACHE_NAME);
            return cache.then(function (store) {
              store.put(request, response.clone());
              return response;
            });
          });
        })
        .catch(function (error) {
          return caches.match(request).then(function (cachedResponse) {
            if (!cachedResponse) return Response.error();
            return cachedResponse.clone().json().then(function (payload) {
              const generatedAt = Date.parse(payload.generatedAt || "");
              if (!Number.isFinite(generatedAt) ||
                  Date.now() - generatedAt > 24 * 60 * 60 * 1000 ||
                  generatedAt > Date.now() + 5 * 60 * 1000) {
                return Response.error();
              }
              return cachedResponse;
            });
          });
        })
    );
    return;
  }

  if (requestURL.origin !== self.location.origin) {
    return;
  }

  event.respondWith(

    caches.match(request).then(function (cachedResponse) {

      // ========================================================
      // CAS 1 : RESSOURCE PRÉSENTE DANS LE CACHE
      // ========================================================

      if (cachedResponse) {

        event.waitUntil(

          fetch(request)

            .then(function (networkResponse) {

              if (
                networkResponse &&
                networkResponse.ok
              ) {

                return caches.open(CACHE_NAME)

                  .then(function (cache) {

                    return cache.put(
                      request,
                      networkResponse
                    );

                  });

              }

            })

            .catch(function () {

              console.log(
                "📴 Mise à jour impossible hors connexion"
              );

            })

        );

        return cachedResponse;

      }

      // ========================================================
      // CAS 2 : RESSOURCE ABSENTE DU CACHE
      // ========================================================

      return fetch(request)

        .then(function (networkResponse) {

          if (
            networkResponse &&
            networkResponse.ok
          ) {

            const responseClone =
              networkResponse.clone();

            caches.open(CACHE_NAME)

              .then(function (cache) {

                cache.put(
                  request,
                  responseClone
                );

              });

          }

          return networkResponse;

        })

        .catch(function () {

          // ====================================================
          // CAS 3 : HORS CONNEXION
          // ====================================================

          return caches.match("./index.html");

        });

    })

  );

});