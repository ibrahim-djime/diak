import { db } from "../firebase/client/firebase-init.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";

const buttons = document.querySelectorAll('.tab-btn');
const contents = document.querySelectorAll('.tab-content');
const heroButtons = document.querySelectorAll('[data-tab]');

let currentTab = "accueil"; // 🔥 état global

// =========================
// ACTIVER UN ONGLET
// =========================
function activateTab(target, pushState = true) {

    // 🔥 éviter les actions inutiles (corrige le double clic)
    if (target === currentTab) return;

    currentTab = target;

    // reset UI
    buttons.forEach(btn => btn.classList.remove('active'));
    contents.forEach(content => content.classList.remove('active'));

    // activer section
    const targetSection = document.getElementById(target);
    if (targetSection) {
        targetSection.classList.add('active');
    }

    // activer bouton menu
    const activeButton = document.querySelector(`.tab-btn[data-tab="${target}"]`);
    if (activeButton) {
        activeButton.classList.add('active');
    }

    // gérer l'historique navigateur
    if (pushState) {
        history.pushState({ tab: target }, "", `#${target}`);
    }
}

// =========================
// MENU NAVIGATION
// =========================
buttons.forEach(button => {
    button.addEventListener('click', () => {
        const target = button.getAttribute('data-tab');
        activateTab(target);
    });
});

// =========================
// HERO BUTTONS
// =========================
heroButtons.forEach(button => {
    button.addEventListener('click', (e) => {
        e.preventDefault();
        const target = button.getAttribute('data-tab');
        activateTab(target);
    });
});

// =========================
// BOUTON RETOUR / AVANCE
// =========================
window.addEventListener('popstate', (event) => {
    const tab = event.state?.tab || "accueil";
    activateTab(tab, false);
    currentTab = tab; // 🔥 synchronisation état
});

// =========================
// INITIALISATION (URL hash)
// =========================
window.addEventListener("DOMContentLoaded", () => {
    const hash = window.location.hash.replace("#", "");
    const initialTab = hash || "accueil";

    activateTab(initialTab, false);
    currentTab = initialTab;
});

// =========================
// SLIDER
// =========================
const slides = document.querySelectorAll('.slide');
let currentSlide = 0;

function showSlide(index) {
    slides.forEach(slide => slide.classList.remove('active'));
    slides[index].classList.add('active');
}

function nextSlide() {
    currentSlide++;
    if (currentSlide >= slides.length) {
        currentSlide = 0;
    }
    showSlide(currentSlide);
}

setInterval(nextSlide, 4000);


const filterButtons = document.querySelectorAll(".filter-btn");
const cards = document.querySelectorAll(".card");

let currentLevel = "all";
let currentFunding = "all-f";

filterButtons.forEach(btn => {
    btn.addEventListener("click", () => {

        const filter = btn.dataset.filter;

        // détecter groupe
        if (["licence", "master", "doctorat", "all"].includes(filter)) {
            currentLevel = filter;
        } else {
            currentFunding = filter;
        }

        applyFilter();

        btn.parentElement.querySelectorAll(".filter-btn")
            .forEach(b => b.classList.remove("active"));

        btn.classList.add("active");
    });
});

function applyFilter() {
    document.querySelectorAll(".card").forEach(card => {

        const level = card.dataset.level || "";
        const funding = card.dataset.funding || "";

        const levelMatch =
            currentLevel === "all" || level.includes(currentLevel);

        const fundingMatch =
            currentFunding === "all-f" || funding === currentFunding;

        if (levelMatch && fundingMatch) {
            card.style.display = "block";
        } else {
            card.style.display = "none";
        }
    });
}

// =========================================================
// OPPORTUNITES DYNAMIQUES (FIRESTORE, LECTURE SEULE)
// =========================================================

function normaliserUrl(value) {
    try {
        const url = new URL(String(value), window.location.href);
        if (!["http:", "https:"].includes(url.protocol)) return "";
        url.hash = "";
        [...url.searchParams.keys()].forEach(key => {
            if (/^utm_|^gclid$|^fbclid$|^msclkid$/i.test(key)) {
                url.searchParams.delete(key);
            }
        });
        const path = url.pathname.length > 1
            ? url.pathname.replace(/\/+$/, "")
            : url.pathname;
        return url.origin.toLowerCase() + path + url.search;
    } catch (_error) {
        return "";
    }
}

function texteSansRisque(value, max = 240) {
    return String(value == null ? "" : value).slice(0, max);
}

function construireCarte(offre, url) {
    const carte = document.createElement("article");
    carte.className = "card";

    const niveaux = Array.isArray(offre.level) ? offre.level : [];
    carte.dataset.level = niveaux.length ? niveaux.join(" ") : "master doctorat licence";
    carte.dataset.funding = offre.funding === "partiel" ? "partiel"
        : (offre.funding === "total" ? "total" : "total");

    const titre = document.createElement("h3");
    titre.textContent = texteSansRisque(offre.title || "Bourse d'études", 120);
    carte.appendChild(titre);

    const description = document.createElement("p");
    description.textContent = texteSansRisque(offre.description, 300);
    carte.appendChild(description);

    const organisation = document.createElement("p");
    organisation.textContent = texteSansRisque(
        offre.organization || "Organisme non précisé", 120
    );
    carte.appendChild(organisation);

    const limite = offre.deadline
        ? " — Limite : " + texteSansRisque(offre.deadline, 20)
        : "";
    const pays = offre.country
        ? " — " + texteSansRisque(offre.country, 60)
        : "";
    const detail = document.createElement("p");
    detail.textContent = texteSansRisque(
        offre.organization || "",
        80
    ) + pays + limite;
    carte.appendChild(detail);

    const lien = document.createElement("a");
    lien.href = url;
    lien.target = "_blank";
    lien.rel = "noopener noreferrer";
    lien.textContent = "Voir l'offre officielle";
    carte.appendChild(lien);
    return carte;
}

async function chargerBoursesDynamiques() {
    const statiques = document.getElementById("boursesStatiques");
    const dynamiques = document.getElementById("boursesDynamiques");
    const statut = document.getElementById("boursesDynamicStatus");
    if (!statiques || !dynamiques || !statut) return;

    try {
        const snapshot = await getDocs(collection(db, "bourses_auto"));
        const opportunites = [];
        snapshot.forEach(document => {
            const donnees = document.data();
            if (donnees.is_opportunity !== true) return;
            if (donnees.published !== true) return;
            if (donnees.page_type === "info_page") return;
            if (donnees.status === "closed") return;
            if (!donnees.title) return;
            opportunites.push(donnees);
        });

        const urlsStatiques = new Set(
            [...statiques.querySelectorAll("a[href]")]
                .map(ancrage => normaliserUrl(ancrage.href))
                .filter(Boolean)
        );
        const vues = new Set();
        const retenues = [];
        opportunites.forEach(offre => {
            const brut = offre.application_url || offre.source_url || offre.lien;
            const url = normaliserUrl(brut);
            if (!url || vues.has(url) || urlsStatiques.has(url)) return;
            vues.add(url);
            retenues.push({ offre, url });
        });

        if (retenues.length) {
            dynamiques.replaceChildren();
            retenues.forEach(({ offre, url }) => {
                dynamiques.appendChild(construireCarte(offre, url));
            });
            statiques.hidden = true;
            dynamiques.hidden = false;
            statut.hidden = true;
            applyFilter();
        } else {
            dynamiques.hidden = true;
            statiques.hidden = false;
            statut.hidden = true;
        }
    } catch (error) {
        console.warn("Bourses dynamiques indisponibles :", error);
        dynamiques.hidden = true;
        statiques.hidden = false;
        statut.textContent = "Données dynamiques indisponibles — cartes statiques affichées.";
        statut.hidden = false;
    }
}

chargerBoursesDynamiques();