(function () {
  "use strict";

  const tabButtons = Array.from(document.querySelectorAll(".tab-button"));
  tabButtons.forEach((button) => {
    button.addEventListener("click", () => {
      tabButtons.forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-selected", String(active));
        const panel = document.getElementById(item.getAttribute("aria-controls"));
        panel.hidden = !active;
        panel.classList.toggle("active", active);
      });
    });
  });

  /*
   * Ajoutez les annonces ici uniquement lorsqu'elles sont vérifiées.
   * Champs disponibles : title, description, establishment, deadline,
   * publishedAt, link, image, importance.
   */
  const announcements = [];

  const noticeTrack = document.getElementById("noticeTrack");
  const pauseButton = document.getElementById("noticePause");

  if (announcements.length) {
    noticeTrack.className = "notice-track is-marquee";
    announcements.forEach((announcement) => {
      const article = document.createElement("article");
      article.className = "notice-item";
      const title = document.createElement("strong");
      title.textContent = announcement.title;
      const text = document.createElement("span");
      text.textContent = " — " + announcement.description;
      article.append(title, text);
      if (announcement.link) {
        article.style.cursor = "pointer";
        article.setAttribute("role", "link");
        article.setAttribute("tabindex", "0");
        const open = () => window.open(announcement.link, "_blank", "noopener");
        article.addEventListener("click", open);
        article.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") open();
        });
      }
      noticeTrack.appendChild(article);
    });
  }

  pauseButton.addEventListener("click", () => {
    const paused = pauseButton.getAttribute("aria-pressed") !== "true";
    pauseButton.setAttribute("aria-pressed", String(paused));
    noticeTrack.classList.toggle("paused", paused);
    pauseButton.textContent = window.LumesysI18n
      ? window.LumesysI18n.t(paused ? "contestsPage.resume" : "contestsPage.pause")
      : (paused ? "Reprendre" : "Mettre en pause");
  });

  /*
   * Ajoutez les établissements à ce tableau. Chaque lien peut pointer
   * vers Ibra.html ou vers un fichier Ibra2_*.html existant.
   * Exemple : { name: "...", description: "...", image: "...", link: "../download/Ibra.html#..." }
   */
  const establishments = [];
  const grid = document.getElementById("establishmentGrid");

  if (establishments.length) {
    grid.replaceChildren();
    establishments.forEach((establishment) => {
      const card = document.createElement("a");
      card.className = "establishment-card";
      card.href = establishment.link;
      card.setAttribute("aria-label", establishment.name);
      if (establishment.image) {
        card.style.setProperty("--card-image", 'url("' + establishment.image + '")');
      }
      const title = document.createElement("h2");
      title.textContent = establishment.name;
      const description = document.createElement("p");
      description.textContent = establishment.description || "";
      const action = document.createElement("span");
      action.textContent = window.LumesysI18n
        ? window.LumesysI18n.t("contestsPage.viewContest")
        : "Voir les informations";
      card.append(title, description, action);
      grid.appendChild(card);
    });
  }
})();
