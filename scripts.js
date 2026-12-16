
console.log("✅ JavaScript chargé avec succès");

/* =======================================================
   ACCUEIL PERSONNALISÉ
   ======================================================= */

(function () {
  let welcomeUser = null;
  let welcomeProfile = null;

  function shortName(value) {
    const name = String(value || "").trim();
    if (!name || name.includes("@")) return "";
    return name.split(/\s+/)[0].replace(/[,.]+$/, "");
  }

  function safePhotourl(value) {
    try {
      const url = new URL(String(value || ""), document.baseURI);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  function renderWelcome() {
    const welcome = document.getElementById("accueil-bienvenue");
    if (!welcome) return;

    const hour = new Date().getHours();
    const greetingKey = hour >= 5 && hour < 18 ? "greeting.morning" : "greeting.evening";
    const greeting = window.LumesysI18n
      ? window.LumesysI18n.t(greetingKey, {}, hour >= 5 && hour < 18 ? "Bonjour" : "Bonsoir")
      : (hour >= 5 && hour < 18 ? "Bonjour" : "Bonsoir");
    const user = welcomeUser && !welcomeUser.isAnonymous ? welcomeUser : null;
    const profile = welcomeProfile || {};

    const name = shortName(user && user.displayName)
      || shortName(profile.prenom)
      || shortName(profile.firstName)
      || shortName(profile.nom)
      || (!user ? "Ibrahim" : "");

    const photoUrl = safePhotourl(profile.photo)
      || safePhotourl(profile.photoURL)
      || safePhotourl(user && user.photoURL)
      || "https://lh3.googleusercontent.com/a/ACg8ocIvKQj4VOT0VojJpiJcahDE9PAQjXaFR1iy8RCRjVi6d3lu0sKc=s96-c";

    const message = welcome.querySelector(".accueil-bienvenue-message");
    const avatar = welcome.querySelector(".accueil-bienvenue-avatar");
    const image = welcome.querySelector(".accueil-bienvenue-photo");

    if (message) {
      message.textContent = greeting + (name ? " " + name : "");
    }

    if (!avatar || !image) return;

    if (!photoUrl) {
      image.hidden = true;
      image.removeAttribute("src");
      image.dataset.photoUrl = "";
      avatar.hidden = false;
      return;
    }

    if (image.dataset.photoUrl === photoUrl) {
      if (image.complete && image.naturalWidth > 0) {
        image.hidden = false;
        avatar.hidden = true;
      }
      return;
    }

    image.hidden = true;
    avatar.hidden = false;
    image.dataset.photoUrl = photoUrl;

    image.onload = function () {
      if (image.dataset.photoUrl !== photoUrl) return;
      image.hidden = false;
      avatar.hidden = true;
    };

    image.onerror = function () {
      if (image.dataset.photoUrl !== photoUrl) return;
      image.hidden = true;
      image.removeAttribute("src");
      image.dataset.photoUrl = "";
      avatar.hidden = false;
    };

    image.src = photoUrl;
  }

  window.actualiserAccueilPersonnalise = function (user, profile) {
    if (arguments.length) {
      welcomeUser = user || null;
      welcomeProfile = profile || null;
    }

    renderWelcome();
  };

  document.addEventListener("DOMContentLoaded", function () {
    renderWelcome();
    window.setInterval(renderWelcome, 60000);
  }, { once: true });
  document.addEventListener("lumesys-language-changed", renderWelcome);

})();


/* =======================================================
   NAVIGATION VERS LA SECTION CONCOURS
   ======================================================= */

document.addEventListener("DOMContentLoaded", function () {
  var concoursDesktopLink = document.querySelector(
    'header.navbar .navbar-center a[href="index.html#concours"]'
  );

  function scrollToConcours() {
    var section = document.getElementById("concours");
    if (!section) return;
    var navbar = document.querySelector("header.navbar");
    var offset = navbar ? navbar.getBoundingClientRect().height : 0;
    var top = window.scrollY + section.getBoundingClientRect().top - offset - 16;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }

  if (concoursDesktopLink) {
    concoursDesktopLink.addEventListener("click", function (event) {
      event.preventDefault();
      if (window.location.hash !== "#concours") {
        history.replaceState(null, "", "#concours");
      }
      scrollToConcours();
    });
  }

  if (window.location.hash === "#concours") {
    window.requestAnimationFrame(function () {
      window.setTimeout(scrollToConcours, 80);
    });
  }
});


/* =======================================================
   CARROUSEL DU MARCHÉ
   ======================================================= */

document.addEventListener("DOMContentLoaded", function () {
  document.querySelectorAll("[data-market-carousel]").forEach(function (carousel) {
    const slides = [...carousel.querySelectorAll(".market-carousel-slide")].slice(0, 5);
    const dots = carousel.querySelector(".market-carousel-dots");
    const previous = carousel.querySelector(".market-carousel-prev");
    const next = carousel.querySelector(".market-carousel-next");
    let activeIndex = 0;
    let timer = null;
    let touchStartX = null;

    const showSlide = function (index) {
      activeIndex = (index + slides.length) % slides.length;
      slides.forEach(function (slide, slideIndex) {
        slide.classList.toggle("active", slideIndex === activeIndex);
      });
      if (dots) {
        [...dots.children].forEach(function (dot, dotIndex) {
          dot.classList.toggle("active", dotIndex === activeIndex);
        });
      }
    };

    const stopTimer = function () {
      if (timer) window.clearInterval(timer);
      timer = null;
    };

    const startTimer = function () {
      stopTimer();
      if (slides.length > 1 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        timer = window.setInterval(function () {
          showSlide(activeIndex + 1);
        }, 4500);
      }
    };

    if (dots) {
      slides.forEach(function (_, index) {
        const dot = document.createElement("i");
        dot.classList.toggle("active", index === 0);
        dots.appendChild(dot);
      });
    }

    previous?.addEventListener("click", function () {
      showSlide(activeIndex - 1);
      startTimer();
    });
    next?.addEventListener("click", function () {
      showSlide(activeIndex + 1);
      startTimer();
    });

    carousel.addEventListener("touchstart", function (event) {
      touchStartX = event.changedTouches[0]?.clientX ?? null;
      stopTimer();
    }, { passive: true });
    carousel.addEventListener("touchend", function (event) {
      if (touchStartX === null) return;
      const touchEndX = event.changedTouches[0]?.clientX ?? touchStartX;
      const distance = touchEndX - touchStartX;
      if (Math.abs(distance) > 40) showSlide(activeIndex + (distance < 0 ? 1 : -1));
      touchStartX = null;
      startTimer();
    }, { passive: true });

    carousel.addEventListener("mouseenter", stopTimer);
    carousel.addEventListener("mouseleave", startTimer);
    showSlide(0);
    startTimer();
  });
});


/* =======================================================
   COLLECTIONS DU MARCHÉ
   ======================================================= */

document.addEventListener("DOMContentLoaded", function () {
  const market = document.querySelector("#Marche .section");
  if (!market) return;

  const categories = [
    { title: "Veste", anchor: "vesth", style: "collection--numbered", products: [
      { ref: "V25", image: "Articles/veste/IMG-20250109-WA0025.jpg", oldPrice: "100 000 FCFA", price: "80 000 FCFA", reduction: "20 000 FCFA (20 %)", phone: "22351223272" },
      { ref: "V26", image: "Articles/veste/IMG-20250109-WA0026.jpg", oldPrice: "100 000 FCFA", price: "80 000 FCFA", reduction: "20 000 FCFA (20 %)", phone: "22351223272" }
    ]},
    { title: "Maillots", anchor: "mailltot", style: "collection--centered", products: [
      { ref: "MAL72", image: "Articles/maillot/IMG-20250109-WA0072.jpg", price: "15 000 FCFA", phone: "22362002473" },
      { ref: "MAL73", image: "Articles/maillot/IMG-20250109-WA0073.jpg", price: "15 000 FCFA", phone: "22351223272" }
    ]},
    { title: "Lacoste", anchor: "lacost", style: "collection--underlined", products: [
      { ref: "LLA92", image: "Articles/lacoste2/IMG-20250109-WA0092.jpg", price: "8 000 FCFA", phone: "22351223272" },
      { ref: "LLA93", image: "Articles/lacoste2/IMG-20250109-WA0093.jpg", price: "8 000 FCFA", phone: "22351223272" }
    ]},
    { title: "Tappette pour femme", anchor: "tapfem", style: "collection--compact", products: [
      { ref: "TP1", image: "images/chaussure1.jpg", oldPrice: "3 000 FCFA", price: "2 500 FCFA", reduction: "500 FCFA (17 %)", phone: "22362002473", buyLabel: "Acheter maintenant" },
      { ref: "TP2", image: "images/chaussure2.jpg", oldPrice: "3 000 FCFA", price: "2 500 FCFA", reduction: "500 FCFA (17 %)", phone: "22362002473", buyLabel: "Acheter maintenant" }
    ]},
    { title: "Tissus brodés", anchor: "tisbrod", style: "collection--numbered", products: [
      { ref: "TTB15", image: "Articles/tissu_brode/IMG-20250110-WA0015.jpg", price: "30 000 FCFA", detail: "3 mètres", phone: "22351223272" },
      { ref: "TTB16", image: "Articles/tissu_brode/IMG-20250110-WA0016.jpg", price: "30 000 FCFA", detail: "3 mètres", phone: "22351223272" }
    ]},
    { title: "Chemise et Lacoste", anchor: "chem", style: "collection--underlined", products: [
      { ref: "CH75", image: "Articles/chemise/IMG-20250108-WA0075.jpg", price: "9 000 FCFA", phone: "22362002473" },
      { ref: "CH76", image: "Articles/chemise/IMG-20250108-WA0076.jpg", price: "9 000 FCFA", phone: "22362002473" }
    ]},
    { title: "Chaussures", anchor: "Chosse", style: "collection--centered", products: [
      { ref: "CS00", image: "Articles/Chaussures/IMG-20250108-WA0000.jpg", price: "30 000 FCFA", phone: "22362002473" },
      { ref: "CS3", image: "Articles/Chaussures/IMG-20250108-WA0003.jpg", price: "30 000 FCFA", phone: "22362002473" }
    ]},
    { title: "Bazin", anchor: "bazin", style: "collection--compact", products: [
      { ref: "BZ27", image: "Articles/bazin/IMG-20250110-WA0027.jpg", price: "10 000 FCFA", detail: "1 mètre", phone: "22351223272" },
      { ref: "BZ28", image: "Articles/bazin/IMG-20250110-WA0028.jpg", price: "10 000 FCFA", detail: "1 mètre", phone: "22351223272" }
    ]},
    { title: "Pantalons", anchor: "panton", style: "collection--underlined", products: [
      { ref: "PT83", image: "Articles/pantalons/IMG-20250108-WA0083.jpg", price: "12 500 FCFA", phone: "22362002473" },
      { ref: "PT84", image: "Articles/pantalons/IMG-20250108-WA0084.jpg", price: "12 500 FCFA", phone: "22362002473" }
    ]},
    { title: "Parfums", anchor: "ptarfum", style: "collection--centered", products: [
      { ref: "PA1", image: "Articles/parfum/IMG-20250115-WA0001.jpg", price: "65 000 FCFA", phone: "22351223272" },
      { ref: "PA2", image: "Articles/parfum/IMG-20250115-WA0002.jpg", price: "65 000 FCFA", phone: "22351223272" }
    ]},
    { title: "Tissus", anchor: "ptissu", style: "collection--numbered", products: [
      { ref: "TT125", image: "Articles/tissu/IMG-20250108-WA0125.jpg", price: "12 000 FCFA", detail: "3 mètres (1 m à 5 000 FCFA)", phone: "22362002473" },
      { ref: "TT126", image: "Articles/tissu/IMG-20250108-WA0126.jpg", price: "12 000 FCFA", detail: "3 mètres (1 m à 5 000 FCFA)", phone: "22362002473" }
    ]},
    { title: "Presse café", anchor: "cafpr", style: "collection--compact", products: [
      { ref: "CAF142", image: "Articles/cafePresse/IMG-20250108-WA0142.jpg", price: "45 000 FCFA", phone: "22351223272" },
      { ref: "CAF145", image: "Articles/cafePresse/IMG-20250108-WA0145.jpg", price: "45 000 FCFA", phone: "22351223272" }
    ]},
    { title: "Sacs à dos", anchor: "Sacdos", style: "collection--underlined", products: [
      { ref: "SA130", image: "Articles/sac/IMG-20250109-WA0130.jpg", price: "17 500 FCFA", phone: "22351223272" },
      { ref: "SA131", image: "Articles/sac/IMG-20250109-WA0131.jpg", price: "17 500 FCFA", phone: "22351223272" }
    ]},
    { title: "Survêtements", anchor: "survetus", style: "collection--numbered", products: [
      { ref: "SU29", image: "Articles/survet3p/IMG-20250109-WA0029.jpg", oldPrice: "30 000 FCFA", price: "22 500 FCFA", reduction: "7 500 FCFA (25 %)", phone: "22351223272", buyLabel: "Acheter maintenant" },
      { ref: "SU30", image: "Articles/survet3p/IMG-20250109-WA0030.jpg", oldPrice: "30 000 FCFA", price: "22 500 FCFA", reduction: "7 500 FCFA (25 %)", phone: "22351223272", buyLabel: "Acheter" }
    ]}
  ];

  market.querySelectorAll(".market-mosaic, .ccontainer, .bcard, .lcard").forEach((node) => node.remove());
  market.querySelectorAll(":scope > h3").forEach((node) => node.remove());

  const vitrineImages = [
    ["Articles/Chaussures/IMG-20250108-WA0003.jpg", "Chaussures CS3"],
    ["Articles/maillot/IMG-20250109-WA0072.jpg", "Maillot MAL72"],
    ["Articles/cafePresse/IMG-20250108-WA0142.jpg", "Presse café CAF142"],
    ["Articles/sac/IMG-20250109-WA0130.jpg", "Sac à dos SA130"]
  ];
  const showcase = document.createElement("div");
  showcase.className = "market-showcase";
  vitrineImages.forEach(([src, alt]) => {
    const figure = document.createElement("div");
    figure.className = "market-showcase__item";
    const image = document.createElement("img");
    image.src = src;
    image.alt = alt;
    image.loading = "lazy";
    image.decoding = "async";
    figure.append(image);
    showcase.append(figure);
  });
  market.append(showcase);

  const catalog = document.createElement("div");
  catalog.className = "market-catalog";
  categories.forEach((category, categoryIndex) => {
    const collection = document.createElement("section");
    const moduleType = ["quad", "hero", "compact", "wide", "carousel", "quad", "hero", "wide", "compact", "hero", "standard", "standard", "compact", "carousel"][categoryIndex];
    collection.className = "market-collection market-module market-module--" + moduleType + " " + category.style;
    const heading = document.createElement("h3");
    heading.innerHTML = `<span>${String(categoryIndex + 1).padStart(2, "0")}</span> ${category.title}`;
    collection.append(heading);

    const productUrl = (product) => {
      const buyText = encodeURIComponent(`Je souhaite acheter le produit ${product.ref}`);
      return `https://wa.me/${product.phone}?text=${buyText}`;
    };

    if (moduleType === "quad") {
      const grid = document.createElement("div");
      grid.className = "market-module-grid market-module-grid--quad";
      category.products.forEach((product) => {
        const item = document.createElement("a");
        item.href = productUrl(product);
        item.target = "_blank";
        item.rel = "noopener noreferrer";
        item.innerHTML = `<img src="${product.image}" alt="${product.ref}" loading="lazy" decoding="async"><span>${product.ref}</span>`;
        grid.append(item);
      });
      collection.append(grid);
    } else if (moduleType === "hero" || moduleType === "wide") {
      const layout = document.createElement("div");
      layout.className = "market-module-layout " + (moduleType === "wide" ? "market-module-layout--wide" : "market-module-layout--hero");
      category.products.forEach((product, productIndex) => {
        const item = document.createElement("a");
        item.className = productIndex === 0 ? "market-module-main" : "market-module-secondary";
        item.href = productUrl(product);
        item.target = "_blank";
        item.rel = "noopener noreferrer";
        item.innerHTML = `<img src="${product.image}" alt="${product.ref}" loading="lazy" decoding="async"><span>${product.ref} · ${product.price}</span>`;
        layout.append(item);
      });
      collection.append(layout);
    } else if (moduleType === "carousel") {
      const track = document.createElement("div");
      track.className = "market-module-carousel";
      track.dataset.moduleCarousel = "true";
      category.products.forEach((product, productIndex) => {
        const item = document.createElement("a");
        item.className = "market-module-slide" + (productIndex === 0 ? " active" : "");
        item.href = productUrl(product);
        item.target = "_blank";
        item.rel = "noopener noreferrer";
        item.innerHTML = `<img src="${product.image}" alt="${product.ref}" loading="lazy" decoding="async"><span>${product.ref} · ${product.price}</span>`;
        track.append(item);
      });
      if (category.products.length > 1) {
        const controls = document.createElement("div");
        controls.className = "market-module-carousel-controls";
        controls.innerHTML = '<button type="button" class="module-prev" aria-label="Produit précédent">‹</button><button type="button" class="module-next" aria-label="Produit suivant">›</button>';
        track.append(controls);
      }
      collection.append(track);
    } else {
      const products = document.createElement("div");
      products.className = "market-collection__products";
      category.products.forEach((product) => {
        const card = document.createElement("article");
        card.className = "market-product-card";
        card.innerHTML = `
          <a class="market-product-card__image" href="${productUrl(product)}" target="_blank" rel="noopener noreferrer">
            <img src="${product.image}" alt="${product.ref}" loading="lazy" decoding="async">
          </a>
          <div class="market-product-card__body">
            <h4>${product.ref}</h4>
            ${product.oldPrice ? `<span class="market-product-card__old">${product.oldPrice}</span>` : ""}
            <strong>${product.price}</strong>
            ${product.detail ? `<small>${product.detail}</small>` : ""}
            ${product.reduction ? `<small class="market-product-card__saving">Réduction de ${product.reduction}</small>` : ""}
            <a class="market-product-card__buy" href="${productUrl(product)}" target="_blank" rel="noopener noreferrer">${product.buyLabel || "Acheter"}</a>
          </div>`;
        products.append(card);
      });
      collection.append(products);
    }
    const viewMore = document.createElement("a");
    viewMore.className = "market-collection__more";
    viewMore.href = `https://lumeshop.vercel.app/#${category.anchor}`;
    viewMore.target = "_blank";
    viewMore.rel = "noopener noreferrer";
    viewMore.textContent = "Voir plus +";
    collection.append(viewMore);
    catalog.append(collection);
  });
  market.append(catalog);

  document.querySelectorAll("[data-module-carousel]").forEach(function (track) {
    const slides = [...track.querySelectorAll(".market-module-slide")];
    let index = 0;
    const show = function (nextIndex) {
      index = (nextIndex + slides.length) % slides.length;
      slides.forEach(function (slide, slideIndex) {
        slide.classList.toggle("active", slideIndex === index);
      });
    };
    track.querySelector(".module-prev")?.addEventListener("click", function (event) {
      event.preventDefault();
      show(index - 1);
    });
    track.querySelector(".module-next")?.addEventListener("click", function (event) {
      event.preventDefault();
      show(index + 1);
    });
    let touchStart = null;
    track.addEventListener("touchstart", function (event) {
      touchStart = event.changedTouches[0]?.clientX ?? null;
    }, { passive: true });
    track.addEventListener("touchend", function (event) {
      if (touchStart === null) return;
      const end = event.changedTouches[0]?.clientX ?? touchStart;
      if (Math.abs(end - touchStart) > 40) show(index + (end < touchStart ? 1 : -1));
      touchStart = null;
    }, { passive: true });
  });
});


/* =======================================================
   PARTAGE ET CAROUSEL DIALA SERVICE
   ======================================================= */

document.addEventListener("DOMContentLoaded", function () {
  const shareUrl = "https://ibrahim-djime.github.io/diak/";
  const shareText = "Découvrez Lumesys, une plateforme utile pour apprendre, accéder aux opportunités et découvrir des ressources.";
  const feedback = document.querySelector(".download-share-feedback");

  document.querySelectorAll(".download-share-button[data-share]").forEach(function (button) {
    const action = button.dataset.share;
    if (action === "tiktok") {
      button.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(shareUrl);
          if (feedback) feedback.textContent = "Lien Lumesys copié pour TikTok.";
        } catch (_) {
          if (feedback) feedback.textContent = "Copie automatique indisponible.";
        }
      });
      return;
    }
    if (action !== "native" && action !== "copy") return;
    button.addEventListener("click", async function () {
      if (action === "native" && navigator.share) {
        try {
          await navigator.share({ title: "Lumesys", text: shareText, url: shareUrl });
          if (feedback) feedback.textContent = "Lien partagé.";
          return;
        } catch (error) {
          if (error?.name === "AbortError") return;
        }
      }
      if (action === "native" && !navigator.share) {
        if (feedback) feedback.textContent = "Partage natif non disponible sur ce navigateur.";
        return;
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        if (feedback) feedback.textContent = "Lien copié.";
      } catch (_) {
        if (feedback) feedback.textContent = "Copie automatique indisponible.";
      }
    });
  });

  document.querySelectorAll("[data-diala-carousel]").forEach(function (carousel) {
    const slides = [...carousel.querySelectorAll(".diala-ad-slide")];
    const dots = carousel.querySelector(".diala-ad-dots");
    const previous = carousel.querySelector(".diala-ad-prev");
    const next = carousel.querySelector(".diala-ad-next");
    const viewport = carousel.querySelector(".diala-ad-carousel");
    let activeIndex = 0;
    let timer = null;
    let touchStartX = null;

    const showSlide = function (index) {
      activeIndex = (index + slides.length) % slides.length;
      slides.forEach(function (slide, slideIndex) {
        slide.classList.toggle("active", slideIndex === activeIndex);
      });
      if (dots) {
        [...dots.children].forEach(function (dot, dotIndex) {
          dot.classList.toggle("active", dotIndex === activeIndex);
        });
      }
    };
    const stopTimer = function () {
      if (timer) window.clearInterval(timer);
      timer = null;
    };
    const startTimer = function () {
      stopTimer();
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && slides.length > 1) {
        timer = window.setInterval(function () {
          showSlide(activeIndex + 1);
        }, 6000);
      }
    };

    if (dots) {
      slides.forEach(function (_, index) {
        const dot = document.createElement("i");
        dot.classList.toggle("active", index === 0);
        dots.appendChild(dot);
      });
    }
    previous?.addEventListener("click", function () { stopTimer(); showSlide(activeIndex - 1); });
    next?.addEventListener("click", function () { stopTimer(); showSlide(activeIndex + 1); });
    viewport?.addEventListener("touchstart", function (event) {
      touchStartX = event.changedTouches[0]?.clientX ?? null;
      stopTimer();
    }, { passive: true });
    viewport?.addEventListener("touchend", function (event) {
      if (touchStartX === null) return;
      const endX = event.changedTouches[0]?.clientX ?? touchStartX;
      const distance = endX - touchStartX;
      if (Math.abs(distance) > 40) showSlide(activeIndex + (distance < 0 ? 1 : -1));
      touchStartX = null;
    }, { passive: true });
    carousel.addEventListener("mouseenter", stopTimer);
    carousel.addEventListener("mouseleave", startTimer);
    showSlide(0);
    startTimer();
  });
});


/* =======================================================
   SERVICE WORKER - MODE HORS CONNEXION
   ======================================================= */

if ("serviceWorker" in navigator) {

  window.addEventListener("load", () => {

    navigator.serviceWorker
      .register("service-worker.js")

      .then((registration) => {

        console.log(
          "✅ Service Worker enregistré avec succès :",
          registration.scope
        );

      })

      .catch((error) => {

        console.error(
          "❌ Erreur lors de l’enregistrement du Service Worker :",
          error
        );

      });

  });

}


/* =======================================================
   1. GESTION DU CHAMP DE RECHERCHE ET DES SUGGESTIONS
   ======================================================= */

document.addEventListener("DOMContentLoaded", async function () {

  const searchInput =
    document.getElementById("search-input");

  const suggestionsContainer =
    document.getElementById("suggestions");

  const searchButton =
    document.getElementById("search-button");


  /* =====================================================
     VÉRIFICATION DES ÉLÉMENTS
     ===================================================== */

  if (
    !searchInput ||
    !suggestionsContainer ||
    !searchButton
  ) {

    console.warn(
      "⚠️ Éléments de recherche introuvables."
    );

    return;

  }


  /* =====================================================
     TABLEAU QUI CONTIENDRA TOUTES LES SUGGESTIONS
     ===================================================== */

  let suggestionLinks = [];


  /* =====================================================
     ÉTAT DU CHARGEMENT
     ===================================================== */

  let suggestionsLoaded = false;


  /* =====================================================
     INDEX DE LA SUGGESTION SÉLECTIONNÉE
     ===================================================== */

  let selectedSuggestionIndex = -1;


  /* =====================================================
     PARAMÈTRES DU CHARGEMENT
     ===================================================== */

  const MAX_FILES = 100;

  const MAX_CONSECUTIVE_NO_NEW = 5;

  const REQUEST_TIMEOUT_MS = 15000;


  /* =====================================================
     NORMALISATION DES SUGGESTIONS
     ===================================================== */

  function normalizeSuggestionText(value) {

    return String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLocaleLowerCase("fr");

  }


  /* =====================================================
     IDENTIFICATION DES SUGGESTIONS UNIQUES
     ===================================================== */

  function getSuggestionKey(href, text) {

    try {

      const destination = new URL(
        href,
        document.baseURI
      );

      // Retirer le fragment pour éviter de compter
      // deux fois la même destination.
      destination.hash = "";

      return (
        destination.href +
        "\u0000" +
        normalizeSuggestionText(text)
      );

    }

    catch (error) {

      return null;

    }

  }


  /* =====================================================
     EMPREINTE DU CONTENU D'UN FICHIER
     PERMET DE REPÉRER LES RÉPONSES RÉPÉTÉES
     ===================================================== */

  function getContentFingerprint(content) {

    let hash = 2166136261;

    for (let i = 0; i < content.length; i++) {

      hash ^= content.charCodeAt(i);

      hash = Math.imul(hash, 16777619);

    }

    return (
      content.length +
      "-" +
      (hash >>> 0).toString(16)
    );

  }


  /* =====================================================
     CHARGEMENT AUTOMATIQUE DES FICHIERS

     Le script cherche :

     suggestions1.html
     suggestions2.html
     suggestions3.html
     suggestions4.html
     ...

     Il conserve toutes les suggestions uniques,
     même lorsque leur nombre dépasse 1 000.
     ===================================================== */

  async function loadSuggestions() {

    let numero = 1;

    let consecutiveNoNew = 0;

    let totalFiles = 0;

    let totalDuplicates = 0;

    let totalInvalides = 0;

    let lastFingerprint = "";

    let consecutiveIdentical = 0;

    let stopReason = "";

    const loadedSuggestions = [];

    const seenSuggestionKeys = new Set();


    /* ===================================================
       BOUCLE DE CHARGEMENT
       =================================================== */

    while (numero <= MAX_FILES) {

      const file =
        "suggestion/suggestions" + numero + ".html";


      try {

        /* ==============================================
           AFFICHAGE DU PROGRÈS
           ============================================== */

        if (
          numero <= 10 ||
          numero % 25 === 0
        ) {

          console.log(
            "🔎 Recherche de : " + file
          );

        }


        /* ==============================================
           CONSTRUIRE LE CHEMIN CORRECT
           ============================================== */

        const fileURL =
          new URL(
            file,
            document.baseURI
          );


        /* ==============================================
           PROTECTION CONTRE LES REQUÊTES BLOQUÉES
           ============================================== */

        const controller = new AbortController();

        const timeoutId = window.setTimeout(
          () => controller.abort(),
          REQUEST_TIMEOUT_MS
        );

        let response;
        let html;

        try {

          response = await fetch(
            fileURL.href,
            {
              cache: "no-store",
              credentials: "same-origin",
              signal: controller.signal
            }
          );

          html = await response.text();

        }

        finally {

          window.clearTimeout(timeoutId);

        }


        /* ==============================================
           VÉRIFIER LA RÉPONSE HTTP
           ============================================== */

        if (!response.ok) {

          if (response.status === 404) {

            console.log(
              "🛑 " + file + " introuvable."
            );

            stopReason = "Premier fichier absent";

          }

          else {

            console.error(
              "❌ Erreur HTTP " +
              response.status +
              " pour " +
              file
            );

            stopReason = "Erreur HTTP " + response.status;

          }

          break;

        }


        /* ==============================================
           VÉRIFIER LES REDIRECTIONS
           ============================================== */

        if (response.redirected) {

          const finalURL = new URL(response.url);

          if (
            finalURL.origin !== fileURL.origin ||
            finalURL.pathname !== fileURL.pathname
          ) {

            console.warn(
              "⚠️ Redirection inattendue pour " + file
            );

            stopReason = "Redirection inattendue";

            break;

          }

        }


        /* ==============================================
           VÉRIFIER LE CONTENU
           ============================================== */

        if (
          !html ||
          !html.trim()
        ) {

          console.warn(
            "⚠️ Fichier vide : " + file
          );

          stopReason = "Fichier vide";

          break;

        }


        /* ==============================================
           DÉTECTER LES FICHIERS QUI RENVOIENT
           EXACTEMENT LE MÊME CONTENU
           ============================================== */

        const fingerprint =
          getContentFingerprint(html);


        if (
          fingerprint === lastFingerprint
        ) {

          consecutiveIdentical++;

        }

        else {

          consecutiveIdentical = 0;

        }


        lastFingerprint = fingerprint;


        if (
          consecutiveIdentical >= 2
        ) {

          console.warn(
            "🛑 Plusieurs fichiers successifs renvoient " +
            "exactement le même contenu."
          );

          console.warn(
            "⚠️ Arrêt pour éviter le chargement répété " +
            "d'une page de remplacement."
          );

          stopReason = "Contenu HTML répétitif";

          break;

        }


        /* ==============================================
           ANALYSER LE HTML
           ============================================== */

        const parsedDocument =
          new DOMParser().parseFromString(
            html,
            "text/html"
          );


        /* ==============================================
           RÉCUPÉRER LES LIENS <a>
           ============================================== */

        const links =
          parsedDocument.querySelectorAll("a[href]");


        /* ==============================================
           FICHIER EXISTANT MAIS SANS LIENS
           ============================================== */

        if (links.length === 0) {

          console.warn(
            "⚠️ " +
            file +
            " ne contient aucune balise <a>."
          );

          stopReason = "Aucun lien dans le fichier";

          break;

        }


        /* ==============================================
           AJOUTER LES SUGGESTIONS UNIQUES
           ============================================== */

        let nombreAjoutees = 0;

        let nombreDoublons = 0;

        let nombreInvalides = 0;


        links.forEach((link) => {

          const href =
            (link.getAttribute("href") || "").trim();

          const text =
            (link.textContent || "")
              .trim()
              .replace(/\s+/g, " ");


          /* ============================================
             IGNORER LES LIENS INCORRECTS
             ============================================ */

          if (
            !href ||
            !text
          ) {

            nombreInvalides++;

            return;

          }


          /* ============================================
             VALIDER LA DESTINATION
             ============================================ */

          const key =
            getSuggestionKey(href, text);

          if (!key) {

            nombreInvalides++;

            return;

          }


          const destination =
            new URL(href, document.baseURI);


          const allowedProtocols = [
            "http:",
            "https:",
            "mailto:",
            "tel:"
          ];


          if (
            !allowedProtocols.includes(
              destination.protocol
            )
          ) {

            nombreInvalides++;

            return;

          }


          /* ============================================
             ÉVITER LES DOUBLONS
             ============================================ */

          if (
            seenSuggestionKeys.has(key)
          ) {

            nombreDoublons++;

            return;

          }


          seenSuggestionKeys.add(key);


          /* ============================================
             ENREGISTRER LA SUGGESTION
             ============================================ */

          loadedSuggestions.push({

            href: href,

            text: text

          });


          nombreAjoutees++;

        });


        /* ==============================================
           METTRE À JOUR LES COMPTEURS
           ============================================== */

        totalFiles++;

        totalDuplicates += nombreDoublons;

        totalInvalides += nombreInvalides;


        /* ==============================================
           AFFICHER LE RÉSULTAT
           ============================================== */

        if (
          numero <= 10 ||
          numero % 25 === 0
        ) {

          console.log(
            "✅ " +
            file +
            " chargé : " +
            nombreAjoutees +
            " nouvelle(s) suggestion(s), " +
            nombreDoublons +
            " doublon(s)"
          );

        }


        /* ==============================================
           AUCUNE SUGGESTION VALIDE
           ============================================== */

        if (
          nombreAjoutees === 0 &&
          nombreDoublons === 0
        ) {

          console.warn(
            "⚠️ Aucune suggestion valide dans " + file
          );

          stopReason = "Aucune suggestion valide";

          break;

        }


        /* ==============================================
           DÉTECTER LES FICHIERS SANS NOUVELLES
           SUGGESTIONS
           ============================================== */

        if (nombreAjoutees === 0) {

          consecutiveNoNew++;

        }

        else {

          consecutiveNoNew = 0;

        }


        if (
          consecutiveNoNew >= MAX_CONSECUTIVE_NO_NEW
        ) {

          console.warn(
            "🛑 Arrêt : " +
            MAX_CONSECUTIVE_NO_NEW +
            " fichiers successifs sans nouvelle suggestion."
          );

          stopReason = "Fichiers sans nouvelles suggestions";

          break;

        }


        /* ==============================================
           PASSER AU FICHIER SUIVANT
           ============================================== */

        numero++;

      }


      catch (error) {

        if (error.name === "AbortError") {

          console.error(
            "⏱️ Délai dépassé pendant le chargement de " +
            file
          );

          stopReason = "Délai de chargement dépassé";

        }

        else {

          console.error(
            "❌ Erreur lors du chargement de " +
            file +
            " :",
            error
          );

          stopReason = "Erreur de chargement";

        }

        break;

      }

    }


    /* ===================================================
       LIMITE DE SÉCURITÉ ATTEINTE
       =================================================== */

    if (numero > MAX_FILES) {

      stopReason =
        "Limite de sécurité des fichiers atteinte";

      console.warn(
        "⚠️ Limite de " +
        MAX_FILES +
        " fichiers examinés."
      );

    }


    /* ===================================================
       ENREGISTRER LES SUGGESTIONS
       =================================================== */

    suggestionLinks =
      loadedSuggestions;

    suggestionsLoaded = true;


    /* ===================================================
       RAPPORT FINAL
       =================================================== */

    console.log(
      "=========================================="
    );

    console.log(
      "✅ CHARGEMENT DES SUGGESTIONS TERMINÉ"
    );

    console.log(
      "📁 Fichiers examinés : " +
      totalFiles
    );

    console.log(
      "✅ Suggestions uniques : " +
      suggestionLinks.length
    );

    console.log(
      "♻️ Doublons ignorés : " +
      totalDuplicates
    );

    console.log(
      "⚠️ Liens invalides ignorés : " +
      totalInvalides
    );

    console.log(
      "🛑 Motif d'arrêt : " +
      (stopReason || "Fin du chargement")
    );

    console.log(
      "=========================================="
    );

  }


  /* =====================================================
     CHARGEMENT INITIAL
     ===================================================== */

  await loadSuggestions();


  /* =====================================================
     MESSAGE SI AUCUNE SUGGESTION N'A ÉTÉ CHARGÉE
     ===================================================== */

  if (
    suggestionLinks.length === 0
  ) {

    console.warn(
      "⚠️ Aucune suggestion n'a été chargée."
    );

    console.warn(
      "⚠️ Vérifie que suggestions1.html existe."
    );

  }


  /* =====================================================
     SAISIE DANS LA BARRE DE RECHERCHE
     ===================================================== */

  searchInput.addEventListener(
    "input",
    function () {

      const query =
        removeAccents(
          searchInput.value
            .trim()
            .toLowerCase()
        );


      /* ================================================
         CHAMP VIDE
         ================================================ */

      if (
        query === ""
      ) {

        suggestionsContainer.style.display =
          "none";

        selectedSuggestionIndex = -1;

        return;

      }


      /* ================================================
         VÉRIFIER LE CHARGEMENT
         ================================================ */

      if (
        !suggestionsLoaded
      ) {

        console.log(
          "⏳ Les suggestions sont encore en cours de chargement..."
        );

        return;

      }


      /* ================================================
         RECHERCHER
         ================================================ */

      const suggestions =
        getSuggestions(query);


      /* ================================================
         AFFICHER
         ================================================ */

      displaySuggestions(suggestions);

    }
  );


  /* =====================================================
     NAVIGATION AVEC LES TOUCHES DU CLAVIER
     ===================================================== */

  searchInput.addEventListener(
    "keydown",
    function (event) {

      const suggestions =
        suggestionsContainer.getElementsByClassName(
          "suggestion-item"
        );


      /* ================================================
         AUCUNE SUGGESTION
         ================================================ */

      if (
        suggestions.length === 0
      ) {

        return;

      }


      /* ================================================
         FLÈCHE BAS
         ================================================ */

      if (
        event.key === "ArrowDown"
      ) {

        event.preventDefault();

        selectedSuggestionIndex =
          (
            selectedSuggestionIndex + 1
          ) % suggestions.length;

        updateSuggestionHighlight(suggestions);

      }


      /* ================================================
         FLÈCHE HAUT
         ================================================ */

      else if (
        event.key === "ArrowUp"
      ) {

        event.preventDefault();

        selectedSuggestionIndex =
          (
            selectedSuggestionIndex -
            1 +
            suggestions.length
          ) % suggestions.length;

        updateSuggestionHighlight(suggestions);

      }


      /* ================================================
         TOUCHE ENTRÉE
         ================================================ */

      else if (
        event.key === "Enter" &&
        selectedSuggestionIndex >= 0
      ) {

        event.preventDefault();

        const selectedLink =
          suggestions[selectedSuggestionIndex];


        if (selectedLink) {

          window.open(
            selectedLink.href,
            "_blank"
          );

          suggestionsContainer.style.display =
            "none";

        }

      }

    }
  );


  /* =====================================================
     BOUTON DE RECHERCHE
     ===================================================== */

  searchButton.addEventListener(
    "click",
    function () {

      const query =
        searchInput.value.trim();

      if (query) {

        console.log(
          "🔎 Recherche pour : " + query
        );

      }

    }
  );


  /* =====================================================
     AFFICHAGE DES SUGGESTIONS
     ===================================================== */

  function displaySuggestions(suggestions) {

    suggestionsContainer.innerHTML = "";


    /* ================================================
       CRÉATION DES LIENS
       ================================================ */

    suggestions.forEach((suggestion) => {

      const suggestionLink =
        document.createElement("a");


      /* ==============================================
         DESTINATION
         ============================================== */

      suggestionLink.href =
        suggestion.href;


      /* ==============================================
         TEXTE
         ============================================== */

      suggestionLink.textContent =
        suggestion.text;


      /* ==============================================
         CLASSE CSS
         ============================================== */

      suggestionLink.classList.add(
        "suggestion-item"
      );


      /* ==============================================
         OUVERTURE DANS UN NOUVEL ONGLET
         ============================================== */

      suggestionLink.target = "_blank";

      suggestionLink.rel = "noopener noreferrer";


      /* ==============================================
         CLIC SUR UNE SUGGESTION
         ============================================== */

      suggestionLink.addEventListener(
        "click",
        function (e) {

          e.preventDefault();

          window.open(
            suggestionLink.href,
            "_blank",
            "noopener"
          );

          suggestionsContainer.style.display =
            "none";

        }
      );


      /* ==============================================
         AJOUTER AU CONTENEUR
         ============================================== */

      suggestionsContainer.appendChild(
        suggestionLink
      );

    });


    /* ===================================================
       RÉINITIALISER LA SÉLECTION
       =================================================== */

    selectedSuggestionIndex = -1;


    /* ===================================================
       AFFICHER OU CACHER
       =================================================== */

    suggestionsContainer.style.display =
      suggestions.length > 0
        ? "block"
        : "none";

  }


  /* =====================================================
     RECHERCHE DANS LES SUGGESTIONS
     ===================================================== */

  function getSuggestions(query) {

    return suggestionLinks.filter((suggestion) => {

      return removeAccents(
        suggestion.text.toLowerCase()
      ).includes(query);

    });

  }


  /* =====================================================
     SUPPRESSION DES ACCENTS
     ===================================================== */

  function removeAccents(str) {

    return str
      .normalize("NFD")
      .replace(
        /[\u0300-\u036f]/g,
        ""
      );

  }


  /* =====================================================
     MISE EN ÉVIDENCE DE LA SUGGESTION
     ===================================================== */

  function updateSuggestionHighlight(suggestions) {

    /* ================================================
       SUPPRIMER L'ANCIENNE SÉLECTION
       ================================================ */

    [
      ...suggestions
    ].forEach((element) => {

      element.classList.remove("highlighted");

    });


    /* ================================================
       AJOUTER LA NOUVELLE SÉLECTION
       ================================================ */

    if (
      selectedSuggestionIndex >= 0 &&
      selectedSuggestionIndex < suggestions.length
    ) {

      suggestions[
        selectedSuggestionIndex
      ].classList.add("highlighted");

    }

  }


  /* =====================================================
     FERMER LES SUGGESTIONS EN CLIQUANT AILLEURS
     ===================================================== */

  document.addEventListener(
    "click",
    function (e) {

      if (
        !suggestionsContainer.contains(e.target) &&
        e.target !== searchInput
      ) {

        suggestionsContainer.style.display =
          "none";

      }

    }
  );

});


/* =======================================================
   2. AUTRES FONCTIONNALITÉS
   ======================================================= */

/* ... on garde ton code existant ... */


/* =======================================================
   3. MENU HAMBURGER PLEIN ÉCRAN
   AVEC DISPLAY NONE ET BOUTON RETOUR MOBILE
   ======================================================= */

function toggleHamburgerMenu() {

  const menu =
    document.getElementById("hamburgerDropdown");
  const trigger =
    document.querySelector(".hamburger");


  if (
    !menu.classList.contains("active")
  ) {

    /* ==============================================
       OUVRIR LE MENU
       ============================================== */

    menu.style.display = "flex";
    menu.inert = false;
    menu.setAttribute("aria-hidden", "false");
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-label", "Fermer le menu mobile");

    setTimeout(
      () => menu.classList.add("active"),
      20
    );

    document.body.style.overflow = "hidden";


    /* ==============================================
       AJOUTER UN ÉTAT HISTORIQUE
       ============================================== */

    history.pushState(
      { menuOpen: true },
      "",
      ""
    );

  }

  else {

    closeHamburgerMenu(menu, true, true);

  }

}


/* =====================================================
   FERMER LE MENU
   ===================================================== */

function closeHamburgerMenu(menu, returnHistory, restoreFocus) {

  menu.classList.remove("active");
  menu.inert = true;
  menu.setAttribute("aria-hidden", "true");

  const trigger =
    document.querySelector(".hamburger");

  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", "Ouvrir le menu mobile");
  }

  document.body.style.overflow = "";

  setTimeout(
    () => menu.style.display = "none",
    400
  );

  if (returnHistory && history.state && history.state.menuOpen) {
    history.back();
  }

  if (restoreFocus && trigger) {
    trigger.focus();
  }

}


/* =====================================================
   FERMER LE MENU EN CLIQUANT EN DEHORS
   ===================================================== */

document.addEventListener(
  "click",
  function(e) {

    const menu =
      document.getElementById("hamburgerDropdown");

    const hamburger =
      document.querySelector(".hamburger");


    if (
      !menu ||
      !menu.classList.contains("active")
    ) {

      return;

    }


    if (
      !menu.contains(e.target) &&
      !hamburger?.contains(e.target)
    ) {

      closeHamburgerMenu(menu, true, false);

    }

  }
);


/* =====================================================
   INTERCEPTER LE BOUTON RETOUR DU TÉLÉPHONE
   ===================================================== */

window.addEventListener(
  "popstate",
  function(event) {

    const menu =
      document.getElementById("hamburgerDropdown");


    if (
      menu &&
      menu.classList.contains("active")
    ) {

      closeHamburgerMenu(menu);

    }

  }
);

document.addEventListener("keydown", function(event) {
  const menu = document.getElementById("hamburgerDropdown");
  if (event.key === "Escape" && menu && menu.classList.contains("active")) {
    closeHamburgerMenu(menu, true, true);
  }
});
