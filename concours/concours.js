import { opportunities } from "../bourses/opportunities.js";

const state = {
  universities: [],
  announcements: [],
  mainTab: "contests",
  contestSubtab: "SUJETS",
  facultyId: "fst",
  universityId: "usttb",
  scholarshipIndex: 0,
  scholarshipTimer: null
};

const contestSubtabs = ["SUJETS", "OUVERTS", "RÉSULTATS"];

const facultyRows = {
  one: [
    ["usttb", "fst", "FST", "USTTB"], ["usttb", "fmos", "FMOS", "USTTB"], ["usttb", "faph", "FAPH", "USTTB"], ["usttb", "isa", "ISA", "USTTB"],
    ["uyob", "fllsl", "FLLSL", "UYOB"], ["uyob", "fshse", "FSHSE", "UYOB"], ["uyob", "iut", "IUT", "UYOB"]
  ],
  two: [
    ["ussgb", "fseg", "FSEG", "USSGB"], ["ussgb", "fhg", "FHG", "USSGB"], ["ussgb", "iug", "IUG", "USSGB"], ["ussgb", "iudt", "IUDT", "USSGB"],
    ["ukb", "fdpu", "FDPU", "UKB"], ["ukb", "fdpri", "FDPRI", "UKB"], ["ukb", "fsap", "FSAP", "UKB"],
    ["segou", "fama", "FAMA", "Ségou"], ["segou", "fasso", "FASSO", "Ségou"], ["segou", "fages", "FAGES", "Ségou"], ["segou", "iufp", "IUFP", "Ségou"]
  ]
};

const escapeHtml = (value) => String(value == null ? "" : value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const normalize = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setMainTab(tabName) {
  state.mainTab = tabName;
  document.querySelectorAll(".main-tab").forEach((button) => {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".main-panel").forEach((panel) => {
    const active = panel.id === "panel-" + tabName;
    panel.hidden = !active;
    panel.classList.toggle("active", active);
  });
  history.replaceState(null, "", "#tab=" + tabName);
  if (tabName === "contests") renderContests();
  if (tabName === "orientation") renderOrientation();
  if (tabName === "information") renderInformation();
}

function renderContests() {
  const strip = document.getElementById("contestSubtabs");
  strip.replaceChildren();
  contestSubtabs.forEach((name) => {
    const button = el("button", "subtab-button", name);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(name === state.contestSubtab));
    button.classList.toggle("active", name === state.contestSubtab);
    button.addEventListener("click", () => {
      state.contestSubtab = name;
      renderContests();
    });
    strip.appendChild(button);
  });

  const content = document.getElementById("contestContent");
  if (state.contestSubtab === "SUJETS") {
    content.innerHTML = '<article class="empty-state"><i class="fa-solid fa-file-lines" aria-hidden="true"></i><h2>Sujets d’examens</h2><p>Aucun sujet vérifié n’est disponible dans cette première version. Les documents seront publiés uniquement avec leur établissement, leur année, leur source et leur format.</p></article>';
  } else if (state.contestSubtab === "OUVERTS") {
    const openItems = state.announcements.filter((item) => item.status === "open");
    content.innerHTML = openItems.length
      ? `<div class="announcement-grid">${openItems.map(openContestCard).join("")}</div>`
      : '<article class="empty-state"><i class="fa-solid fa-mortar-board" aria-hidden="true"></i><h2>Aucun concours ouvert vérifié</h2><p>Les annonces restent masquées tant que l’ouverture et la validité n’ont pas été confirmées officiellement.</p></article>';
  } else {
    const results = state.announcements.filter((item) => item.status === "results");
    content.innerHTML = results.length
      ? `<div class="announcement-grid">${results.map(openContestCard).join("")}</div>`
      : '<article class="empty-state"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><h2>Résultats officiels</h2><p>Aucune liste de résultats vérifiée n’est publiée pour le moment.</p></article>';
  }
}

function openContestCard(item) {
  return `<article class="section-block"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.university || "")}</p><p>${escapeHtml(item.summary || "")}</p><div class="details-actions">${item.sourceUrl ? `<a class="card-button" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source officielle <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : ""}</div></article>`;
}

function renderFacultyRows() {
  [["one", "facultyRowOne"], ["two", "facultyRowTwo"]].forEach(([rowName, containerId]) => {
    const container = document.getElementById(containerId);
    container.replaceChildren();
    facultyRows[rowName].forEach(([universityId, facultyId, acronym, universityLabel]) => {
      const button = el("button", "faculty-button");
      button.type = "button";
      button.dataset.faculty = universityId + ":" + facultyId;
      button.setAttribute("role", "tab");
      button.innerHTML = `<span>${escapeHtml(acronym)}</span><small>${escapeHtml(universityLabel)}</small>`;
      const active = state.facultyId === facultyId && state.universityId === universityId;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.addEventListener("click", () => {
        state.universityId = universityId;
        state.facultyId = facultyId;
        renderOrientation();
      });
      container.appendChild(button);
    });
  });
}

function findFaculty() {
  const university = state.universities.find((item) => item.id === state.universityId);
  return {
    university,
    faculty: university?.structures?.find((item) => item.id === state.facultyId)
  };
}

function relayNote(faculty) {
  if (faculty?.relayStatus === "expired") return "Campagne relayée comme terminée. Ne pas la présenter comme ouverte sans prolongation officielle.";
  if (faculty?.relayStatus === "pending") return "Informations relayées comme piste de vérification. Publication officielle nécessaire avant utilisation comme exigence.";
  if (faculty?.relayStatus === "confirmed") return "Informations vérifiées auprès de l’établissement.";
  return "Les documents à fournir n'ont pas encore été confirmés par l'établissement. Consultez le site officiel ou le service de scolarité.";
}

function renderDocumentBlock(faculty) {
  const documents = faculty?.relayDocuments || [];
  let title = `DOSSIER D’INSCRIPTION — ${faculty?.acronym || state.facultyId.toUpperCase()}`;
  let period = faculty?.relayPeriod ? `<p><strong>Période communiquée :</strong> ${escapeHtml(faculty.relayPeriod)}</p>` : "";
  let extras = faculty?.physicalPresence ? `<p><strong>Présence :</strong> ${escapeHtml(faculty.physicalPresence)}</p>` : "";
  let checklist = documents.length
    ? documents.map((document) => `<label><input type="checkbox" aria-label="${escapeHtml(document)}"><span>${escapeHtml(document)}</span></label>`).join("")
    : `<p class="verification-note">${escapeHtml(faculty?.id === "fst" ? "Liste officielle des pièces à fournir : en attente de confirmation auprès de la FST." : "Les documents à fournir n'ont pas encore été confirmés par l'établissement. Consultez le site officiel ou le service de scolarité.")}</p>`;

  if (faculty?.id === "fdpri") {
    extras += '<p class="verification-note">Divergence relayée : deux photos buste sont mentionnées dans un message, tandis qu’un autre mentionne quatre photos d’identité. La liste officielle reste à confirmer.</p>';
  }
  if (faculty?.id === "fllsl") {
    extras += '<p><strong>Pièce d’identité acceptée selon le message relayé :</strong> carte scolaire, carte NINA, carte biométrique, passeport ou carte d’identité civile.</p>';
  }

  return `<section class="section-block document-block">
    <h2><i class="fa-solid fa-file-circle-check" aria-hidden="true"></i>${escapeHtml(title)}</h2>
    <p class="verification-note">${escapeHtml(relayNote(faculty))}</p>
    ${period}${extras}
    <h3>Documents à préparer</h3>
    <div class="document-checklist">${checklist}</div>
    ${faculty?.fees ? `<p><strong>Frais relayés :</strong> ${escapeHtml(faculty.fees)}</p>` : ""}
    <p class="verification-note">Ces cases servent uniquement à organiser vos préparatifs. Elles ne valident aucune inscription.</p>
    <div class="details-actions">
      <button type="button" class="card-button primary" data-print-faculty="${state.facultyId}"><i class="fa-solid fa-print" aria-hidden="true"></i>Imprimer la liste</button>
    </div>
  </section>`;
}

function renderOrientation() {
  renderFacultyRows();
  const { university, faculty } = findFaculty();
  const content = document.getElementById("orientationContent");
  if (!university || !faculty) {
    content.innerHTML = '<article class="empty-state"><i class="fa-solid fa-building-columns" aria-hidden="true"></i><h2>Fiche indisponible</h2><p>Cette faculté n’est pas enregistrée dans les données confirmées.</p></article>';
    return;
  }

  content.innerHTML = `<article class="faculty-detail">
    <header class="faculty-detail__header">
      <div class="faculty-avatar">${escapeHtml(faculty.acronym)}</div>
      <div>
        <p class="section-kicker">${escapeHtml(university.acronym)} · ${escapeHtml(university.city)}, Mali</p>
        <h1>${escapeHtml(faculty.name)}</h1>
        <p>${escapeHtml(faculty.acronym)} — ${escapeHtml(faculty.domain)}</p>
      </div>
      ${university.officialUrl ? `<a class="card-button" href="${escapeHtml(university.officialUrl)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-globe" aria-hidden="true"></i>Site officiel</a>` : '<span class="verification-note">Site officiel à confirmer</span>'}
    </header>
    <div class="faculty-detail__body">
      <div class="faculty-detail__main">
        <section class="section-block">
          <h2>Présentation</h2>
          <p><strong>Université de rattachement :</strong> ${escapeHtml(university.name)}</p>
          <p><strong>Localisation :</strong> ${escapeHtml(university.city)}, Mali — adresse précise à confirmer auprès de l’établissement.</p>
          <p>${escapeHtml(faculty.domain)}.</p>
        </section>
        <section class="section-block">
          <h2>Formations proposées</h2>
          <p class="verification-note">Les formations détaillées ne sont pas publiées tant qu’elles ne sont pas confirmées officiellement.</p>
        </section>
        <section class="section-block">
          <h2>Conditions d’admission</h2>
          <p><strong>Séries du Bac :</strong> À confirmer.</p>
          <p><strong>Mode de sélection :</strong> À confirmer.</p>
          <p><strong>Diplômes acceptés :</strong> À confirmer.</p>
        </section>
        <section class="section-block">
          <h2>Inscriptions et frais</h2>
          <p><strong>Date de début :</strong> À vérifier.</p>
          <p><strong>Date de fin :</strong> ${escapeHtml(faculty.relayPeriod || "À vérifier")}</p>
          <p><strong>Lieu de dépôt :</strong> ${escapeHtml(faculty.location || "À vérifier auprès de l’établissement")}</p>
          <p><strong>Frais :</strong> ${escapeHtml(faculty.fees || "À vérifier auprès de l’établissement")}</p>
          <p><strong>Modalités de paiement :</strong> ${escapeHtml(faculty.payment || "À confirmer")}</p>
        </section>
      </div>
      <aside class="faculty-detail__aside">
        ${renderDocumentBlock(faculty)}
        <section class="section-block">
          <h2>Procédure</h2>
          <p>Les étapes spécifiques doivent être confirmées auprès de la faculté. Ne suivez aucune étape non publiée par l’établissement.</p>
        </section>
        <section class="section-block">
          <h2>Contacts et source officielle</h2>
          ${university.officialUrl ? `<a class="card-button" href="${escapeHtml(university.officialUrl)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>Consulter la source officielle</a>` : '<p class="verification-note">Site officiel à confirmer.</p>'}
        </section>
      </aside>
    </div>
  </article>`;
}

function renderInformation() {
  const container = document.getElementById("informationContent");
  container.innerHTML = state.universities.map((university) => {
    const initial = university.acronym || university.name.slice(0, 2).toUpperCase();
    const cardContent = `<div class="information-avatar">${escapeHtml(initial)}</div><strong>${escapeHtml(university.acronym)}</strong><span>${escapeHtml(university.city || "Ville à confirmer")}</span><span>${university.officialUrl ? "Site officiel" : "Site officiel à confirmer"}</span>`;
    return university.officialUrl
      ? `<a class="information-card" href="${escapeHtml(university.officialUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Ouvrir le site officiel de ${escapeHtml(university.name)}">${cardContent}</a>`
      : `<article class="information-card" aria-label="${escapeHtml(university.name)}">${cardContent}</article>`;
  }).join("");
}

function renderScholarshipBanner() {
  const now = new Date();
  const slides = opportunities.filter((item) =>
    item.featured &&
    (item.verification_status === "verified" || item.verification_status === "partially_verified") &&
    (item.application_status === "open" || item.application_status === "rolling") &&
    (!item.deadline_at || new Date(item.deadline_at) >= now)
  ).slice(0, 5);
  const images = [
    "frontend/assets/bourses/scholarship-01.jpg",
    "frontend/assets/bourses/scholarship-02.jpg",
    "frontend/assets/bourses/scholarship-03.jpg"
  ];
  const container = document.getElementById("scholarshipSlides");
  const dots = document.getElementById("scholarshipDots");
  container.replaceChildren();
  dots.replaceChildren();

  if (!slides.length) {
    container.innerHTML = `<article class="scholarship-slide active" style="background-image:linear-gradient(90deg,rgba(11,37,69,.94),rgba(11,37,69,.42)),url('${images[0]}')"><div class="scholarship-slide__content"><p class="scholarship-slide__kicker">BOURSES DISPONIBLES</p><h2>Opportunités de bourses sur Lumesys</h2><p>Consultez les opportunités disponibles sur Lumesys.</p><a class="card-button" href="../bourses/bourses.html">VOIR LES BOURSES <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a></div></article>`;
    document.getElementById("scholarshipPrev").hidden = true;
    document.getElementById("scholarshipNext").hidden = true;
    return;
  }

  slides.forEach((item, index) => {
    const deadline = item.deadline_at
      ? new Date(item.deadline_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
      : "Selon calendrier officiel";
    const slide = el("article", "scholarship-slide" + (index === state.scholarshipIndex ? " active" : ""));
    slide.style.backgroundImage = `linear-gradient(90deg,rgba(11,37,69,.94),rgba(11,37,69,.42)),url('${images[index % images.length]}')`;
    slide.innerHTML = `<div class="scholarship-slide__content"><p class="scholarship-slide__kicker">BOURSES DISPONIBLES</p><h2>${escapeHtml(item.title)}</h2><p>${escapeHtml(item.eligibility_summary || "Public concerné : consulter les critères officiels.")}</p><p><strong>Date limite :</strong> ${escapeHtml(deadline)}</p><a class="card-button" href="../bourses/bourses.html">VOIR LES BOURSES <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a></div>`;
    container.appendChild(slide);
    const dot = el("button", "carousel-dot" + (index === state.scholarshipIndex ? " active" : ""));
    dot.type = "button";
    dot.setAttribute("aria-label", `Afficher la bourse ${index + 1}`);
    dot.addEventListener("click", () => showScholarship(index));
    dots.appendChild(dot);
  });
  startScholarshipTimer();
}

function showScholarship(index) {
  const slides = [...document.querySelectorAll(".scholarship-slide")];
  const dots = [...document.querySelectorAll(".carousel-dot")];
  if (!slides.length) return;
  state.scholarshipIndex = (index + slides.length) % slides.length;
  slides.forEach((slide, i) => slide.classList.toggle("active", i === state.scholarshipIndex));
  dots.forEach((dot, i) => dot.classList.toggle("active", i === state.scholarshipIndex));
  startScholarshipTimer();
}

function startScholarshipTimer() {
  clearInterval(state.scholarshipTimer);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  state.scholarshipTimer = setInterval(() => showScholarship(state.scholarshipIndex + 1), 7000);
}

function printFacultyList() {
  const { university, faculty } = findFaculty();
  if (!faculty) return;
  const documents = faculty.relayDocuments || [];
  const html = `<html><head><title>${escapeHtml(faculty.acronym)} - dossier</title><style>body{font-family:Arial;padding:24px}li{margin:10px 0}.note{color:#72591F}</style></head><body><h1>Dossier d'inscription — ${escapeHtml(faculty.acronym)}</h1><p><strong>${escapeHtml(faculty.name)}</strong><br>${escapeHtml(university?.name || "")}</p><p class="note">${escapeHtml(relayNote(faculty))}</p><h2>Documents à préparer</h2>${documents.length ? "<ul>" + documents.map((item) => "<li>□ " + escapeHtml(item) + "</li>").join("") + "</ul>" : "<p>Les documents à fournir n'ont pas encore été confirmés par l'établissement.</p>"}<p class="note">Cette liste organise vos préparatifs. Elle ne constitue pas une validation administrative.</p></body></html>`;
  const printWindow = window.open("", "_blank", "noopener,noreferrer");
  if (!printWindow) return;
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

document.querySelectorAll(".main-tab").forEach((button) => button.addEventListener("click", () => setMainTab(button.dataset.tab)));
document.getElementById("scholarshipPrev").addEventListener("click", () => showScholarship(state.scholarshipIndex - 1));
document.getElementById("scholarshipNext").addEventListener("click", () => showScholarship(state.scholarshipIndex + 1));
window.addEventListener("hashchange", () => {
  const tabName = location.hash.match(/^#tab=([^&]+)/)?.[1];
  if (["contests", "orientation", "information"].includes(tabName)) setMainTab(tabName);
});
const banner = document.querySelector(".scholarship-banner");
banner.addEventListener("mouseenter", () => clearInterval(state.scholarshipTimer));
banner.addEventListener("mouseleave", startScholarshipTimer);
banner.addEventListener("touchstart", () => clearInterval(state.scholarshipTimer), { passive: true });

let touchStartX = 0;
banner.addEventListener("touchstart", (event) => { touchStartX = event.changedTouches[0].clientX; }, { passive: true });
banner.addEventListener("touchend", (event) => {
  const distance = event.changedTouches[0].clientX - touchStartX;
  if (Math.abs(distance) > 45) showScholarship(state.scholarshipIndex + (distance < 0 ? 1 : -1));
}, { passive: true });

document.addEventListener("click", (event) => {
  const close = event.target.closest("[data-close-detail]");
  if (close) document.getElementById("detailModal").hidden = true;
  const printButton = event.target.closest("[data-print-faculty]");
  if (printButton) printFacultyList();
});

Promise.all([
  fetch("data/universities/universities.json").then((response) => {
    if (!response.ok) throw new Error("Universities unavailable");
    return response.json();
  }),
  fetch("data/published/announcements.json").then((response) => {
    if (!response.ok) throw new Error("Announcements unavailable");
    return response.json();
  })
]).then(([universities, announcements]) => {
  state.universities = universities;
  state.announcements = announcements;
  renderScholarshipBanner();
  const hashTab = location.hash.match(/^#tab=([^&]+)/)?.[1];
  setMainTab(["contests", "orientation", "information"].includes(hashTab) ? hashTab : "contests");
}).catch(() => {
  renderScholarshipBanner();
  document.getElementById("contestContent").innerHTML = '<article class="empty-state">Les données locales sont temporairement indisponibles.</article>';
  document.getElementById("orientationContent").innerHTML = '<article class="empty-state">Les données locales sont temporairement indisponibles.</article>';
});
