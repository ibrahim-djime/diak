import { countryGroups, opportunities } from "./opportunities.js";
import {
    onAuthStateChanged,
    signInWithPopup,
    signOut
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js";
import {
    doc,
    getDocFromServer,
    serverTimestamp,
    setDoc
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";
import { auth, provider, db } from "../profile/firebase-init.js";
import { listPhoneCountries, parseInternationalPhone } from "../profile/phone-utils.js";
import {
    classifyGeolocationError,
    getAppPermissionStatus,
    getBrowserLocationGuide,
    getDeviceLocationGuide,
    getDeviceLocationStatus,
    isAndroidAppEnvironment,
    openLocationSettings
} from "./location-settings.js";

const page = document;
const carousel = page.querySelector("[data-scholarship-carousel]");
const countryInput = page.querySelector("#nationalityFilter");
const countrySuggestions = page.querySelector("#nationalitySuggestions");
const clearNationalityButton = page.querySelector("#clearNationality");
const resultsMessage = page.querySelector("#scholarshipResults");
const cardsContainer = page.querySelector("#boursesDynamicCards");
const archivedCardsContainer = page.querySelector("#closedOpportunityCards");
const archivedSection = page.querySelector("#closedOpportunities");
const staticCardsContainer = page.querySelector("#boursesStatiques");
const filterButtons = [...page.querySelectorAll(".filter-btn")];
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const countryNames = [...new Set([
    ...countryGroups.africa,
    ...countryGroups.eea,
    ...countryGroups.world,
    ...countryGroups.isdbMemberExamples,
    ...countryGroups.oifMemberExamples,
    ...opportunities.flatMap((opportunity) => [
        ...(opportunity.eligible_nationalities || []),
        ...(opportunity.eligible_nationalities_examples || [])
    ]),
    "Bangladesh", "Bolivie", "Cuba", "Équateur", "Inde", "Iran",
    "Jordanie", "Liban", "Népal", "Palestine", "Pérou", "Philippines",
    "Royaume-Uni", "États-Unis", "Vietnam"
])].sort((a, b) => a.localeCompare(b, "fr"));

const phoneCountries = listPhoneCountries();
const phoneCountryByCode = new Map(phoneCountries.map((country) => [country.country, country]));

const createElement = (tagName, className, text) => {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
};

const createExternalLink = (href, label, className) => {
    const link = createElement("a", className, label);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
};

const requestedTab = () => {
    const hash = window.location.hash.replace(/^#/, "");
    const query = new URLSearchParams(window.location.search).get("tab");
    const candidate = ["accueil", "bourses", "documents", "postuler", "conseils"].includes(hash)
        ? hash
        : query;
    return ["accueil", "bourses", "documents", "postuler", "conseils"].includes(candidate)
        ? candidate
        : "accueil";
};

let carouselController = null;
let expirationTimer = null;

const normalize = (value) => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const normalizeCountry = (value) => {
    const normalized = normalize(value);
    const alias = Object.entries(countryGroups.aliases)
        .find(([key]) => normalize(key) === normalized);
    return alias ? alias[1] : countryNames.find((name) => normalize(name) === normalized) || null;
};

const normalizeTimezone = (timezone) => {
    if (!timezone) return null;
    const label = String(timezone).trim();
    const ianaMatch = label.match(/^([A-Za-z_]+(?:\/[A-Za-z_]+)+)(?:\s|\()/);
    if (ianaMatch) return ianaMatch[1];
    if (/^(?:UTC|GMT)(?:[+-]\d{1,2}(?::?\d{2})?)$/i.test(label)) return label;
    return label.includes("/") ? label : null;
};

const fixedOffsetMinutes = (timezone) => {
    const match = normalizeTimezone(timezone)?.match(/^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/i);
    if (!match) {
        return /^(?:UTC|GMT)$/i.test(normalizeTimezone(timezone) || "") ? 0 : null;
    }
    const minutes = Number(match[2]) * 60 + Number(match[3] || 0);
    return match[1] === "-" ? -minutes : minutes;
};

const zonedDateToInstant = (value, endOfDate, timezone) => {
    const [year, month, day] = value.split("-").map(Number);
    const target = Date.UTC(year, month - 1, day,
        endOfDate ? 23 : 0, endOfDate ? 59 : 0, endOfDate ? 59 : 0);
    const normalizedTimezone = normalizeTimezone(timezone);
    const fixedOffset = fixedOffsetMinutes(normalizedTimezone);
    if (fixedOffset !== null) return target - fixedOffset * 60000;
    if (!normalizedTimezone) return target;

    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: normalizedTimezone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });
    let guess = target;
    for (let index = 0; index < 3; index += 1) {
        const parts = Object.fromEntries(formatter.formatToParts(new Date(guess))
            .filter((part) => part.type !== "literal")
            .map((part) => [part.type, part.value]));
        const represented = Date.UTC(
            Number(parts.year), Number(parts.month) - 1, Number(parts.day),
            Number(parts.hour), Number(parts.minute), Number(parts.second)
        );
        const adjustment = target - represented;
        if (adjustment === 0) break;
        guess += adjustment;
    }
    return guess;
};

const asInstant = (value, endOfDate = false, timezone = null) => {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        if (!timezone) return null;
        return zonedDateToInstant(value, endOfDate, timezone);
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && !timezone &&
        !/(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
    return Date.parse(value);
};

const deadlineInstant = (opportunity) => {
    const now = Date.now();
    if (opportunity.deadline_windows?.length) {
        const deadlines = opportunity.deadline_windows
            .map((window) => asInstant(window.deadline_at, true,
                window.timezone || opportunity.deadline_timezone))
            .filter((deadline) => deadline !== null && deadline > now);
        return deadlines.length ? Math.min(...deadlines) : null;
    }
    const deadline = asInstant(opportunity.deadline_at, true, opportunity.deadline_timezone);
    return deadline !== null && deadline > now ? deadline : null;
};

const currentStatus = (opportunity) => {
    const now = Date.now();

    if (opportunity.deadline_windows?.length) {
        const windows = opportunity.deadline_windows.map((window) => ({
            opens: asInstant(window.opens_at || opportunity.opens_at, false,
                window.timezone || opportunity.deadline_timezone),
            deadline: asInstant(window.deadline_at, true,
                window.timezone || opportunity.deadline_timezone)
        }));
        if (windows.some((window) => window.opens !== null && window.deadline !== null &&
            now >= window.opens && now < window.deadline)) return "open";
        if (windows.some((window) => window.deadline !== null && window.deadline > now)) {
            return opportunity.application_status === "open" &&
                windows.some((window) => window.opens === null)
                ? "open"
                : "upcoming";
        }
        if (windows.every((window) => window.deadline !== null)) return "expired";
        return opportunity.application_status;
    }

    const opens = asInstant(opportunity.opens_at, false, opportunity.deadline_timezone);
    const deadline = asInstant(opportunity.deadline_at, true, opportunity.deadline_timezone);
    if (deadline !== null && deadline <= now) return "expired";
    if (opens !== null && opens > now) return "upcoming";
    return opportunity.application_status;
};

const deadlineSortValue = (opportunity) => {
    const now = Date.now();
    const deadlines = opportunity.deadline_windows?.length
        ? opportunity.deadline_windows.map((window) => ({
            value: window.deadline_at,
            timezone: window.timezone || opportunity.deadline_timezone
        }))
        : [{ value: opportunity.deadline_at, timezone: opportunity.deadline_timezone }];
    const futureDeadlines = deadlines
        .filter((deadline) => Boolean(deadline.value))
        .map((deadline) => asInstant(deadline.value, true, deadline.timezone))
        .filter((deadline) => deadline >= now);
    return futureDeadlines.length ? Math.min(...futureDeadlines) : Number.POSITIVE_INFINITY;
};

const compareByUrgency = (a, b) => {
    const order = { open: 0, upcoming: 1, rolling: 2, unknown: 3 };
    const statusDifference = (order[currentStatus(a)] ?? 3) - (order[currentStatus(b)] ?? 3);
    if (statusDifference) return statusDifference;
    const deadlineA = deadlineSortValue(a);
    const deadlineB = deadlineSortValue(b);
    return deadlineA === deadlineB ? 0 : deadlineA < deadlineB ? -1 : 1;
};

const isInGroup = (country, groupName) => {
    const groups = {
        africa: countryGroups.africa,
        isdb_member_states: countryGroups.isdbMemberExamples,
        oif_member_or_observer_states: countryGroups.oifMemberExamples
    };
    return groups[groupName]?.some((name) => normalize(name) === normalize(country)) || false;
};

function eligibilityFor(opportunity, country) {
    if (!country) return "all";

    const normalizedCountry = normalizeCountry(country);
    if (!normalizedCountry) return "unknown";

    if (opportunity.eligibility_conflicts?.some((name) =>
        normalize(name) === normalize(normalizedCountry))) {
        return "unknown";
    }
    if (opportunity.excluded_nationalities?.some((name) =>
        normalize(name) === normalize(normalizedCountry))) {
        return "no";
    }

    if (opportunity.eligible_nationalities) {
        if (opportunity.eligible_nationalities.some((name) =>
            normalize(name) === normalize(normalizedCountry))) {
            return "yes";
        }
        if (!opportunity.eligible_regions?.length) return "no";
    }
    if (opportunity.eligible_nationalities_examples?.some((name) =>
        normalize(name) === normalize(normalizedCountry))) {
        return "yes";
    }

    for (const region of opportunity.eligible_regions || []) {
        if (region === "worldwide") return "yes";
        if (region === "africa" && isInGroup(normalizedCountry, "africa")) return "yes";
        if (region === "outside_eea") {
            if (countryGroups.eea.some((name) => normalize(name) === normalize(normalizedCountry))) {
                return "no";
            }
            return "yes";
        }
        if (region === "isdb_member_states" &&
            isInGroup(normalizedCountry, "isdb_member_states")) return "yes";
        if (region === "oif_member_or_observer_states" &&
            isInGroup(normalizedCountry, "oif_member_or_observer_states")) return "yes";
    }

    if (opportunity.eligible_nationalities_complete) return "no";
    return "unknown";
}

function safeExternalLink(url, label, className = "scholarship-link") {
    if (!url) return "";
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = className;
    link.textContent = label;
    return link;
}

const formatDate = (value, timezone) => {
    if (!value) return null;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T00:00:00Z`)
        : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const options = { day: "numeric", month: "long", year: "numeric" };
    if (timezone && timezone.includes("/")) options.timeZone = timezone;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) options.timeZone = "UTC";
    return new Intl.DateTimeFormat("fr-FR", options).format(date);
};

const statusLabels = {
    open: "Candidature ouverte",
    upcoming: "À venir",
    rolling: "Dates selon le programme",
    closed: "Fermée",
    expired: "Échéance passée",
    unknown: "Statut à confirmer"
};

const verificationLabels = {
    verified: "Informations vérifiées",
    partially_verified: "À vérifier selon le programme",
    unverified: "Non confirmé"
};

function appendDetailList(parent, heading, values) {
    if (!values?.length) return;
    const section = document.createElement("section");
    const title = document.createElement("h4");
    title.textContent = heading;
    const list = document.createElement("ul");
    values.forEach((value) => {
        const item = document.createElement("li");
        item.textContent = value;
        list.append(item);
    });
    section.append(title, list);
    parent.append(section);
}

function makeOpportunityCard(opportunity, selectedCountry) {
    const card = document.createElement("article");
    const status = currentStatus(opportunity);
    const eligibility = eligibilityFor(opportunity, selectedCountry);
    card.className = `card opportunity-card opportunity-card--${status}`;
    card.dataset.level = (opportunity.study_levels || []).map(normalize).join(" ");
    card.dataset.funding = opportunity.funding_type === "partial" ? "partiel" :
        opportunity.funding_type === "full" ? "total" : "unknown";

    const statusBadge = document.createElement("span");
    statusBadge.className = "opportunity-status";
    statusBadge.textContent = statusLabels[status] || statusLabels.unknown;

    const verificationBadge = document.createElement("span");
    verificationBadge.className = "opportunity-verification";
    verificationBadge.textContent = verificationLabels[opportunity.verification_status] ||
        verificationLabels.unverified;

    const title = document.createElement("h3");
    title.textContent = opportunity.title;
    const cycle = document.createElement("p");
    cycle.className = "opportunity-cycle";
    cycle.textContent = opportunity.program_cycle || "Cycle à préciser";

    const destination = document.createElement("p");
    destination.textContent = `Destination : ${opportunity.destination_country || "à confirmer"}`;
    const levels = document.createElement("p");
    levels.textContent = `Niveaux : ${opportunity.study_levels?.join(", ") || "à confirmer"}`;
    const deadline = document.createElement("p");
    const deadlineText = opportunity.deadline_note ||
        (opportunity.deadline_at ? formatDate(opportunity.deadline_at, opportunity.deadline_timezone) : "Date à confirmer");
    deadline.textContent = `Échéance : ${deadlineText}`;

    const eligibilityLine = document.createElement("p");
    const displayCountry = normalizeCountry(selectedCountry) || selectedCountry;
    eligibilityLine.className = `scholarship-eligibility scholarship-eligibility--${eligibility}`;
    eligibilityLine.textContent = !selectedCountry
        ? "Choisissez votre nationalité pour vérifier les critères."
        : eligibility === "yes"
            ? `Critères de nationalité compatibles pour ${displayCountry}; vérifiez aussi les autres conditions.`
            : eligibility === "no"
                ? `Les critères publiés ne couvrent pas ${displayCountry}.`
                : `Admissibilité de ${selectedCountry} à confirmer.`;

    const summary = document.createElement("p");
    summary.className = "opportunity-summary";
    summary.textContent = opportunity.eligibility_summary || "Détails complémentaires à confirmer dans l’appel officiel.";

    const details = document.createElement("details");
    details.className = "opportunity-details";
    const summaryToggle = document.createElement("summary");
    summaryToggle.textContent = "Voir les critères et les étapes";
    const detailContent = document.createElement("div");
    detailContent.className = "opportunity-details__content";

    const detailsText = [
        ["Conditions de résidence", opportunity.residence_conditions],
        ["Domaines", opportunity.fields?.join(", ")],
        ["Financement", opportunity.funding_details],
        ["Ouverture", opportunity.opens_at_label || formatDate(opportunity.opens_at, opportunity.deadline_timezone)],
        ["Niveau de financement", opportunity.funding_type === "partial" ? "Partiel" :
            opportunity.funding_type === "full" ? "Complet" : "À confirmer"],
        ["Dernière vérification", opportunity.last_checked_at]
    ];
    detailsText.forEach(([label, value]) => {
        if (!value) return;
        const paragraph = document.createElement("p");
        const strong = document.createElement("strong");
        strong.textContent = `${label} : `;
        paragraph.append(strong, document.createTextNode(value));
        detailContent.append(paragraph);
    });
    appendDetailList(detailContent, "Étapes de candidature", opportunity.application_steps);
    appendDetailList(detailContent, "Documents indiqués", opportunity.documents_required);
    details.append(summaryToggle, detailContent);

    const actions = document.createElement("div");
    actions.className = "opportunity-actions";
    if (opportunity.application_url) {
        actions.append(safeExternalLink(opportunity.application_url, "Postuler", "scholarship-link scholarship-link--primary"));
    } else {
        const officialUrl = opportunity.official_call_url || opportunity.official_source_url;
        const officialLink = safeExternalLink(
            officialUrl,
            opportunity.official_call_url ? "Voir l’annonce officielle" : "Consulter la page officielle",
            "scholarship-link scholarship-link--primary"
        );
        if (officialLink) {
            actions.append(officialLink);
        } else {
            const unavailable = document.createElement("span");
            unavailable.className = "opportunity-link-unavailable";
            unavailable.textContent = "Lien officiel à ajouter après vérification";
            actions.append(unavailable);
        }
    }
    if (opportunity.eligibility_url &&
        opportunity.eligibility_url !== (opportunity.official_call_url || opportunity.official_source_url)) {
        actions.append(safeExternalLink(opportunity.eligibility_url, "Critères d’admissibilité"));
    }

    card.append(statusBadge, verificationBadge, title, cycle, destination, levels, deadline,
        eligibilityLine, summary, details, actions);
    return card;
}

function renderCards() {
    if (!cardsContainer) return;
    const selectedCountry = countryInput?.value.trim() || "";
    const levelFilter = filterButtons.find((button) =>
        button.classList.contains("active") &&
        ["all", "licence", "master", "doctorat"].includes(button.dataset.filter))?.dataset.filter || "all";
    const fundingFilter = filterButtons.find((button) =>
        button.classList.contains("active") &&
        ["all-f", "total", "partiel"].includes(button.dataset.filter))?.dataset.filter || "all-f";

    const matching = opportunities.filter((opportunity) => {
        const eligibility = eligibilityFor(opportunity, selectedCountry);
        if (selectedCountry && eligibility !== "yes" && eligibility !== "unknown") return false;
        return matchesOpportunityFilters(opportunity, levelFilter, fundingFilter);
    });
    const visible = matching.filter((opportunity) =>
        !["closed", "expired"].includes(currentStatus(opportunity)));
    const archived = matching.filter((opportunity) =>
        ["closed", "expired"].includes(currentStatus(opportunity)));
    visible.sort(compareByUrgency);

    cardsContainer.replaceChildren(...visible.map((opportunity) =>
        makeOpportunityCard(opportunity, selectedCountry)));
    if (archivedCardsContainer && archivedSection) {
        archivedCardsContainer.replaceChildren(...archived.map((opportunity) =>
            makeOpportunityCard(opportunity, selectedCountry)));
        archivedSection.hidden = archived.length === 0;
    }
    if (resultsMessage) {
        resultsMessage.textContent = selectedCountry
            ? `${visible.length} opportunité${visible.length > 1 ? "s" : ""} avec des critères compatibles ou à confirmer pour ${selectedCountry}. Les opportunités réservées à d’autres profils sont masquées.`
            : `${visible.length} opportunités du complément affichées. Sélectionnez une nationalité pour filtrer les critères.`;
    }
    if (staticCardsContainer) {
        staticCardsContainer.hidden = Boolean(selectedCountry);
        staticCardsContainer.querySelectorAll(".card").forEach((card) => {
            const levelMatches = levelFilter === "all" ||
                (card.dataset.level || "").split(/\s+/).includes(levelFilter);
            const fundingMatches = fundingFilter === "all-f" ||
                card.dataset.funding === fundingFilter;
            card.hidden = card.dataset.duplicate === "true" || !levelMatches || !fundingMatches;
        });
    }
}

function matchesOpportunityFilters(opportunity, levelFilter, fundingFilter) {
    const levels = (opportunity.study_levels || []).map(normalize);
    if (levelFilter !== "all" && !levels.includes(normalize(levelFilter))) return false;
    if (fundingFilter === "total" && opportunity.funding_type !== "full") return false;
    if (fundingFilter === "partiel" && opportunity.funding_type !== "partial") return false;
    return true;
}

function setupFilters() {
    filterButtons.forEach((button) => {
        button.addEventListener("click", () => {
            const group = button.closest(".filter-group");
            group?.querySelectorAll(".filter-btn").forEach((item) => item.classList.remove("active"));
            button.classList.add("active");
            renderCards();
        });
    });

    countryInput?.addEventListener("input", renderCards);
    countryInput?.addEventListener("change", renderCards);
    countryInput?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            countryInput.value = "";
            renderCards();
        }
    });
    clearNationalityButton?.addEventListener("click", () => {
        if (countryInput) countryInput.value = "";
        renderCards();
        countryInput?.focus();
    });
    if (countrySuggestions) {
        countryNames.forEach((name) => {
            const option = document.createElement("option");
            option.value = name;
            countrySuggestions.append(option);
        });
    }
}

function setupBoursesAccess(tabController) {
    const protectionOverlay = page.querySelector("#bourses-protection-overlay");
    const overlayGate = page.querySelector("#bourses-access-gate");
    const accueilGate = page.querySelector("#accueil-access-gate");
    const postulerGate = page.querySelector("#postuler-access-gate");
    const accueilDashboard = page.querySelector("#accueil-dashboard");
    const postulerWorkflow = page.querySelector("#postuler-workflow");
    if (!protectionOverlay || !overlayGate || !accueilGate || !postulerGate ||
        !accueilDashboard || !postulerWorkflow) return;

    const state = {
        authResolved: false,
        user: null,
        profile: {},
        profileLoading: false,
        profileLoadError: "",
        gps: null,
        gpsPermission: "unknown",
        gpsRevoked: false,
        gpsError: "",
        gpsErrorKind: "",
        gpsRequestInFlight: false,
        gpsSettingsGuide: "",
        ip: null,
        ipError: "",
        authError: ""
    };
    let authVersion = 0;

    const profileComplete = () => {
        const parsed = parseInternationalPhone(state.profile.phoneE164 || "", state.profile.phoneCountry || "ML");
        return parsed.valid &&
            Boolean(state.profile.nationality) &&
            Boolean(state.profile.residenceCountry);
    };
    const gpsComplete = () => Boolean(state.gps &&
        Number.isFinite(state.gps.latitude) &&
        Number.isFinite(state.gps.longitude) &&
        Number.isFinite(state.gps.accuracy));
    const scholarshipAccessValid = () => {
        const access = state.profile.scholarshipAccess || {};
        return gpsComplete() && (
            (access.locationAuthorized === true &&
                access.locationCaptured === true &&
                access.status === "validated") ||
            (state.profile.locationSource === "gps" &&
                Number.isFinite(state.profile.latitude) &&
                Number.isFinite(state.profile.longitude) &&
                Number.isFinite(state.profile.accuracyMeters))
        );
    };
    const canAccess = () => state.authResolved &&
        Boolean(state.user) &&
        !state.profileLoading &&
        !state.profileLoadError &&
        !state.gpsRevoked &&
        scholarshipAccessValid() &&
        state.gpsPermission === "granted";

    const loadProfile = async (user) => {
        const snapshot = await getDocFromServer(doc(db, "private_profiles", user.uid));
        return snapshot.exists() ? snapshot.data() : {};
    };

    const setProtection = (protectedPage, verifying = false) => {
        document.body.classList.toggle("bourses-protected", protectedPage);
        document.body.classList.toggle("bourses-verifying", verifying);
        protectionOverlay.hidden = verifying || !protectedPage;
        ["header", "main", "footer"].forEach((selector) => {
            const element = page.querySelector(selector);
            if (!element) return;
            element.inert = protectedPage;
            element.setAttribute("aria-hidden", String(protectedPage));
        });
        const languagePicker = page.getElementById("language-picker");
        if (languagePicker) languagePicker.inert = protectedPage;
    };

    const resolveIpCountry = async () => {
        try {
            if (!window.InfoGeo || typeof window.InfoGeo.resolveGeo !== "function") {
                state.ipError = "Pays de connexion indisponible.";
                return;
            }
            state.ip = await window.InfoGeo.resolveGeo();
            if (!state.ip) state.ipError = "Pays de connexion indisponible.";
        } catch (error) {
            state.ipError = "Pays de connexion indisponible.";
            console.warn("Pays de connexion IP indisponible:", error);
        }
    };

    const saveGps = async (position) => {
        const gps = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy
        };
        if (state.user) {
            await setDoc(doc(db, "private_profiles", state.user.uid), {
                locationSource: "gps",
                locationUpdatedAt: serverTimestamp(),
                latitude: gps.latitude,
                longitude: gps.longitude,
                accuracyMeters: gps.accuracy,
                scholarshipAccess: {
                    locationAuthorized: true,
                    locationCaptured: true,
                    status: "validated",
                    validatedAt: serverTimestamp(),
                    locationUpdatedAt: serverTimestamp()
                }
            }, { merge: true });
            state.gps = gps;
            state.gpsError = "";
            state.profile = {
                ...state.profile,
                locationSource: "gps",
                latitude: gps.latitude,
                longitude: gps.longitude,
                accuracyMeters: gps.accuracy,
                scholarshipAccess: {
                    locationAuthorized: true,
                    locationCaptured: true,
                    status: "validated"
                }
            };
        }
    };

    const persistLegacyAccess = async () => {
        if (!state.user || !gpsComplete()) return;
        const access = state.profile.scholarshipAccess || {};
        if (access.locationAuthorized === true &&
            access.locationCaptured === true &&
            access.status === "validated") return;
        await setDoc(doc(db, "private_profiles", state.user.uid), {
            scholarshipAccess: {
                locationAuthorized: true,
                locationCaptured: true,
                status: "validated",
                validatedAt: serverTimestamp(),
                locationUpdatedAt: serverTimestamp()
            }
        }, { merge: true });
        state.profile = {
            ...state.profile,
            scholarshipAccess: {
                locationAuthorized: true,
                locationCaptured: true,
                status: "validated"
            }
        };
    };

    const classifyPermissionDenied = async () => {
        const appPermission = await getAppPermissionStatus(window);
        return appPermission === "denied"
            ? "app-permission-denied"
            : "browser-permission-denied";
    };

    const classifyGpsError = async (error) => {
        const kind = classifyGeolocationError(error);
        if (kind === "permission-denied") return classifyPermissionDenied();
        if (kind === "position-unavailable") {
            const deviceStatus = await getDeviceLocationStatus(window);
            if (deviceStatus === "disabled") return "device-location-disabled";
            return "position-unavailable";
        }
        return kind;
    };

    const requestGps = () => {
        if (state.gpsRequestInFlight) return;
        if (!navigator.geolocation) {
            state.gpsError = "La géolocalisation n'est pas prise en charge par cet appareil.";
            renderAll();
            return;
        }
        state.gpsRequestInFlight = true;
        state.gpsError = "Demande d'autorisation en cours…";
        state.gpsErrorKind = "";
        state.gpsSettingsGuide = "";
        renderAll();
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                try {
                    await saveGps(position);
                    state.gpsPermission = "granted";
                    state.gpsRevoked = false;
                } catch (error) {
                    state.gpsError = "Position obtenue, mais elle n'a pas pu être enregistrée.";
                    console.error("Enregistrement de la position GPS impossible:", error);
                } finally {
                    state.gpsRequestInFlight = false;
                    renderAll();
                }
            },
            async (error) => {
                state.gpsRequestInFlight = false;
                state.gpsErrorKind = await classifyGpsError(error);
                state.gpsPermission = state.gpsErrorKind.endsWith("permission-denied")
                    ? "denied"
                    : "prompt";
                if (state.gpsErrorKind === "app-permission-denied") {
                    state.gpsError = "L’autorisation de localisation de l’application est refusée.";
                } else if (state.gpsErrorKind === "browser-permission-denied") {
                    state.gpsError = "L’autorisation de localisation du navigateur est refusée ou bloquée.";
                } else if (state.gpsErrorKind === "device-location-disabled") {
                    state.gpsError = "La localisation de l’appareil est désactivée.";
                } else if (state.gpsErrorKind === "timeout") {
                    state.gpsError = "La demande de localisation a dépassé le délai autorisé.";
                } else if (state.gpsErrorKind === "position-unavailable") {
                    state.gpsError = "La position est temporairement indisponible. Vérifiez le GPS, le Wi-Fi ou les réseaux mobiles.";
                } else {
                    state.gpsError = "La position actuelle n’a pas pu être obtenue.";
                }
                renderAll();
            },
            { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );
    };

    const ensureGps = async () => {
        if (!state.user || state.gpsRequestInFlight) return;
        try {
            if (!navigator.permissions || typeof navigator.permissions.query !== "function") {
                state.gpsPermission = "prompt";
                renderAll();
                return;
            }
            const permission = await navigator.permissions.query({ name: "geolocation" });
            state.gpsPermission = permission.state;
            if (permission.state === "denied") {
                state.gpsErrorKind = await classifyPermissionDenied();
                state.gpsError = state.gpsErrorKind === "app-permission-denied"
                    ? "L’autorisation de localisation de l’application est refusée."
                    : "L’autorisation de localisation du navigateur est refusée ou bloquée.";
            }
            permission.onchange = async () => {
                state.gpsPermission = permission.state;
                if (permission.state === "denied") {
                    state.gpsRevoked = true;
                    state.gpsErrorKind = await classifyPermissionDenied();
                    state.gpsError = state.gpsErrorKind === "app-permission-denied"
                        ? "L’autorisation de localisation de l’application est refusée."
                        : "L’autorisation de localisation du navigateur est refusée ou bloquée.";
                } else {
                    state.gpsError = "";
                    state.gpsErrorKind = "";
                    state.gpsRevoked = false;
                }
                state.gpsSettingsGuide = "";
                renderAll();
            };
            if (permission.state === "granted") {
                if (gpsComplete() && scholarshipAccessValid()) {
                    persistLegacyAccess()
                        .catch((error) => {
                            console.warn("Validation de l’accès Bourses impossible à enregistrer:", error);
                        })
                        .finally(renderAll);
                } else {
                    renderAll();
                }
            } else {
                renderAll();
            }
        } catch (error) {
            state.gpsPermission = "prompt";
            renderAll();
        }
    };

    const createCountrySelect = (id, includeBlank) => {
        const select = createElement("select");
        select.id = id;
        if (includeBlank) {
            const option = createElement("option", "", "Sélectionnez un pays");
            option.value = "";
            select.append(option);
        }
        phoneCountries.forEach((country) => {
            const option = createElement("option", "", `${country.name} (+${country.callingCode})`);
            option.value = country.country;
            select.append(option);
        });
        return select;
    };

    const nationalPhoneValue = () => {
        const raw = String(state.profile.phoneE164 || "").trim();
        if (!raw.startsWith("+")) return raw;
        const country = phoneCountryByCode.get(state.profile.phoneCountry || "ML");
        if (!country) return raw;
        return raw.startsWith("+" + country.callingCode)
            ? raw.slice(country.callingCode.length + 1)
            : raw;
    };

    const renderProfileForm = (container) => {
        container.replaceChildren();
        const title = createElement("h3", "", "Compléter mon profil");
        const intro = createElement("p", "", "Ces informations servent uniquement aux règles d’éligibilité et à la préparation de votre candidature.");
        const phoneCountryLabel = createElement("label", "", "Pays de l’indicatif");
        phoneCountryLabel.htmlFor = "bourses-phone-country";
        const phoneCountry = createCountrySelect("bourses-phone-country", false);
        phoneCountry.value = state.profile.phoneCountry || state.ip?.countryCode || "ML";
        const callingCode = createElement("span", "bourses-profile__calling-code",
            "+" + (phoneCountryByCode.get(phoneCountry.value)?.callingCode || ""));
        const phoneLabel = createElement("label", "", "Numéro de téléphone");
        phoneLabel.htmlFor = "bourses-phone";
        const phone = createElement("input", "bourses-profile__phone");
        phone.id = "bourses-phone";
        phone.type = "tel";
        phone.autocomplete = "tel-national";
        phone.value = nationalPhoneValue();
        phone.placeholder = "Numéro national";

        const nationalityLabel = createElement("label", "", "Nationalité");
        nationalityLabel.htmlFor = "bourses-nationality";
        const nationality = createCountrySelect("bourses-nationality", true);
        nationality.value = state.profile.nationality || "";

        const residenceLabel = createElement("label", "", "Pays de résidence");
        residenceLabel.htmlFor = "bourses-residence";
        const residence = createCountrySelect("bourses-residence", true);
        residence.value = state.profile.residenceCountry || "";

        const status = createElement("p", "bourses-profile__status");
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        const save = createElement("button", "bourses-access__button", "Enregistrer mon profil");
        save.type = "button";

        phoneCountry.addEventListener("change", () => {
            callingCode.textContent = "+" + (phoneCountryByCode.get(phoneCountry.value)?.callingCode || "");
        });
        save.addEventListener("click", async () => {
            const parsed = parseInternationalPhone(phone.value, phoneCountry.value);
            if (!parsed.valid) {
                status.textContent = parsed.error;
                phone.focus();
                return;
            }
            if (!nationality.value || !residence.value) {
                status.textContent = "Sélectionnez votre nationalité et votre pays de résidence.";
                return;
            }
            save.disabled = true;
            status.textContent = "Enregistrement…";
            try {
                const profile = {
                    phoneE164: parsed.e164,
                    phoneCountry: parsed.country,
                    phoneStatus: "valid-unverified",
                    phoneVerified: false,
                    nationality: nationality.value,
                    residenceCountry: residence.value,
                    boursesProfileUpdatedAt: serverTimestamp()
                };
                await setDoc(doc(db, "private_profiles", state.user.uid), profile, { merge: true });
                state.profile = { ...state.profile, ...profile };
                status.textContent = "Profil enregistré.";
                renderAll();
            } catch (error) {
                status.textContent = "Enregistrement impossible. Vérifiez votre connexion puis réessayez.";
                console.error("Enregistrement du profil Bourses impossible:", error);
            } finally {
                save.disabled = false;
            }
        });

        container.append(title, intro, phoneCountryLabel, phoneCountry, callingCode, phoneLabel, phone,
            nationalityLabel, nationality, residenceLabel, residence, status, save);
    };

    const renderAccount = (container) => {
        const account = createElement("div", "bourses-account");
        const identity = createElement("div", "bourses-account__identity");
        const name = createElement("strong", "", state.user.displayName || "Compte Lumesys");
        const email = createElement("span", "", state.user.email || "");
        identity.append(name, email);
        const signOutButton = createElement("button", "bourses-access__button bourses-access__button--secondary",
            "Se déconnecter");
        signOutButton.type = "button";
        signOutButton.addEventListener("click", () => signOut(auth));
        account.append(identity, signOutButton);
        container.append(account);
    };

    const renderIpInfo = (container) => {
        const ip = createElement("section", "bourses-location bourses-location--ip");
        const title = createElement("h3", "", "Pays de connexion estimé par adresse IP");
        const text = createElement("p", "",
            state.ip?.country
                ? `${state.ip.country}${state.ip.region ? " — " + state.ip.region : ""}`
                : state.ipError || "Détection du pays de connexion…");
        const note = createElement("p", "bourses-location__note",
            "Cette estimation concerne la connexion Internet. Elle n’est pas la position GPS actuelle.");
        ip.append(title, text, note);
        container.append(ip);
    };

    const renderGpsSettingsActions = (container) => {
        if (!state.gpsErrorKind) return;
        const appEnvironment = isAndroidAppEnvironment(window);
        const settingsKind = ["device-location-disabled", "position-unavailable"].includes(state.gpsErrorKind)
            ? "device"
            : "app";
        const canOpenAppSettings = appEnvironment &&
            (state.gpsErrorKind === "app-permission-denied" ||
                state.gpsErrorKind === "browser-permission-denied" ||
                state.gpsErrorKind === "device-location-disabled" ||
                state.gpsErrorKind === "position-unavailable");
        if (canOpenAppSettings) {
            const openSettings = createElement("button",
                "bourses-access__button bourses-access__button--secondary",
                settingsKind === "device"
                    ? "Ouvrir les réglages de localisation"
                    : "Ouvrir les réglages de l’application");
            openSettings.type = "button";
            openSettings.addEventListener("click", async () => {
                openSettings.disabled = true;
                const opened = await openLocationSettings(window, settingsKind);
                if (!opened) {
                    state.gpsSettingsGuide = settingsKind === "device"
                        ? getDeviceLocationGuide(window)
                        : "Ouvrez les réglages de l’application, puis Autorisations > Localisation, autorisez la localisation et revenez ici.";
                    renderAll();
                }
            });
            container.append(openSettings);
        } else if (state.gpsErrorKind === "browser-permission-denied") {
            const guide = createElement("button",
                "bourses-access__button bourses-access__button--secondary",
                "Afficher les réglages du navigateur");
            guide.type = "button";
            guide.addEventListener("click", () => {
                state.gpsSettingsGuide = getBrowserLocationGuide(window);
                renderAll();
            });
            container.append(guide);
        } else if (["device-location-disabled", "position-unavailable"].includes(state.gpsErrorKind)) {
            const guide = createElement("button",
                "bourses-access__button bourses-access__button--secondary",
                "Afficher les réglages de localisation");
            guide.type = "button";
            guide.addEventListener("click", () => {
                state.gpsSettingsGuide = getDeviceLocationGuide(window);
                renderAll();
            });
            container.append(guide);
        }
        if (state.gpsSettingsGuide) {
            container.append(createElement("p", "bourses-location__note", state.gpsSettingsGuide));
        }
    };

    const renderGpsInfo = (container) => {
        const gps = createElement("section", "bourses-location bourses-location--gps");
        const title = createElement("h3", "", "Position actuelle de l’appareil");
        gps.append(title);
        if (gpsComplete()) {
            const coordinates = createElement("p", "",
                `Latitude ${state.gps.latitude.toFixed(6)} · Longitude ${state.gps.longitude.toFixed(6)}`);
            const accuracy = createElement("p", "",
                `Précision fournie par le navigateur : ${Math.round(state.gps.accuracy)} m`);
            const note = createElement("p", "bourses-location__note",
                "Ville et pays GPS non disponibles: aucun service de géocodage inversé existant n’est utilisé.");
            const retry = createElement("button", "bourses-access__button bourses-access__button--secondary",
                "Actualiser la position");
            retry.type = "button";
            retry.addEventListener("click", requestGps);
            gps.append(coordinates, accuracy, note, retry);
        } else {
            const message = createElement("p", "", state.gpsError ||
                "Autorisez la localisation pour utiliser les onglets Accueil et Postuler.");
            const request = createElement("button", "bourses-access__button", "Autoriser ma localisation");
            request.type = "button";
            request.disabled = state.gpsRequestInFlight;
            request.addEventListener("click", requestGps);
            gps.append(message, request);
            renderGpsSettingsActions(gps);
        }
        container.append(gps);
    };

    const renderGate = (container) => {
        container.replaceChildren();
        if (!state.authResolved || state.profileLoading ||
            state.gpsPermission === "checking") {
            return;
        }
        if (!state.user) {
            const panel = createElement("section", "bourses-access__panel");
            panel.append(
                createElement("h2", "", "Connectez-vous pour continuer")
            );
            const login = createElement("button", "bourses-access__button", "Se connecter");
            login.type = "button";
            login.addEventListener("click", async () => {
                state.authError = "";
                login.disabled = true;
                try {
                    await signInWithPopup(auth, provider);
                } catch (error) {
                    state.authError = error.code === "auth/popup-closed-by-user"
                        ? "Connexion annulée."
                        : "Connexion impossible. Vérifiez votre connexion puis réessayez.";
                    console.error("Connexion Bourses impossible:", error);
                    renderAll();
                } finally {
                    login.disabled = false;
                }
            });
            panel.append(login);
            if (state.authError) panel.append(createElement("p", "bourses-access__error", state.authError));
            container.append(panel);
            return;
        }
        if (state.profileLoading) {
            container.append(createElement("p", "bourses-access__status", "Chargement du profil…"));
            return;
        }
        if (state.profileLoadError) {
            const panel = createElement("section", "bourses-access__panel");
            panel.append(createElement("h2", "", "Profil temporairement indisponible"));
            panel.append(createElement("p", "", "La vérification du profil n’a pas pu être terminée. Réessayez lorsque la connexion sera rétablie."));
            const retry = createElement("button", "bourses-access__button", "Réessayer");
            retry.type = "button";
            retry.addEventListener("click", async () => {
                state.profileLoading = true;
                state.profileLoadError = "";
                renderAll();
                try {
                    state.profile = await loadProfile(state.user);
                } catch (error) {
                    state.profileLoadError = "Chargement du profil impossible.";
                    console.error("Chargement du profil Bourses impossible:", error);
                } finally {
                    state.profileLoading = false;
                    await resolveIpCountry();
                    renderAll();
                    if (state.user) await ensureGps();
                }
            });
            panel.append(retry);
            container.append(panel);
            return;
        }
        const panel = createElement("section", "bourses-access__panel");
        panel.append(createElement("h2", "", "Ce service a besoin de votre localisation"));
        panel.append(createElement("p", "", "Autorisez la localisation de votre appareil pour accéder aux opportunités de bourses adaptées à votre situation."));
        if (state.gpsError) {
            panel.append(createElement("p", "bourses-access__error", state.gpsError));
        }
        const request = createElement("button", "bourses-access__button",
            gpsComplete() ? "Autoriser à nouveau" : "Autoriser ma localisation");
        request.type = "button";
        request.disabled = state.gpsRequestInFlight;
        request.addEventListener("click", requestGps);
        panel.append(request);
        renderGpsSettingsActions(panel);
        container.append(panel);
    };

    const renderProtected = () => {
        if (!state.authResolved || state.profileLoading ||
            state.gpsPermission === "checking") {
            setProtection(true, true);
            accueilGate.hidden = true;
            postulerGate.hidden = true;
            accueilDashboard.hidden = true;
            postulerWorkflow.hidden = true;
            return;
        }
        const access = canAccess();
        setProtection(!access);
        accueilGate.hidden = access;
        postulerGate.hidden = access;
        accueilDashboard.hidden = !access;
        postulerWorkflow.hidden = !access;
        if (!access) return;
        renderDashboard(state.profile, state.gps, state.ip);
        renderPostuler(state.profile, state.gps, state.ip);
    };

    const renderAll = () => {
        renderGate(overlayGate);
        renderGate(accueilGate);
        renderGate(postulerGate);
        renderProtected();
    };

    const accessController = {
        canAccess,
        render: renderAll
    };
    tabController.access = accessController;
    renderAll();

    onAuthStateChanged(auth, async (user) => {
        const version = ++authVersion;
        state.authResolved = true;
        state.user = user && !user.isAnonymous ? user : null;
        state.profile = {};
        state.profileLoading = Boolean(state.user);
        state.profileLoadError = "";
        state.gps = null;
        state.gpsRevoked = false;
        state.gpsError = "";
        state.gpsErrorKind = "";
        state.gpsSettingsGuide = "";
        state.gpsPermission = state.user ? "checking" : "resolved";
        state.ip = null;
        state.ipError = "";
        if (state.user) {
            renderAll();
            try {
                state.profile = await loadProfile(user);
                if (state.profile.locationSource === "gps" &&
                    Number.isFinite(state.profile.latitude) &&
                    Number.isFinite(state.profile.longitude) &&
                    Number.isFinite(state.profile.accuracyMeters)) {
                    state.gps = {
                        latitude: state.profile.latitude,
                        longitude: state.profile.longitude,
                        accuracy: state.profile.accuracyMeters
                    };
                }
            } catch (error) {
                state.profileLoadError = "Chargement du profil impossible.";
                console.error("Chargement du profil Bourses impossible:", error);
            } finally {
                state.profileLoading = false;
            }
        }
        await resolveIpCountry();
        if (version !== authVersion) return;
        renderAll();
        if (state.user) await ensureGps();
    });
}

function setupTabs() {
    const tabButtons = [...page.querySelectorAll(".tab-btn[data-tab]")];
    const allowedCarouselTabs = new Set(["accueil", "postuler"]);
    const syncCarouselVisibility = () => {
        const activeTab = tabButtons.find((button) => button.classList.contains("active"));
        carouselController?.setVisible(allowedCarouselTabs.has(activeTab?.dataset.tab));
    };
    const tabController = {
        access: null,
        activeTab: "accueil",
        activate(tab, options = {}) {
            if (!["accueil", "bourses", "documents", "postuler", "conseils"].includes(tab)) return;
            this.activeTab = tab;
            tabButtons.forEach((button) => {
                const active = button.dataset.tab === tab;
                button.classList.toggle("active", active);
                button.setAttribute("aria-selected", String(active));
                page.getElementById(button.dataset.tab)?.classList.toggle("active", active);
            });
            if (options.updateHash !== false) {
                window.history.replaceState(window.history.state, "", "#" + tab);
            }
            syncCarouselVisibility();
            this.access?.render();
        }
    };
    tabButtons.forEach((button) => {
        button.setAttribute("aria-controls", button.dataset.tab);
        button.setAttribute("aria-selected", button.classList.contains("active") ? "true" : "false");
        button.addEventListener("click", () => tabController.activate(button.dataset.tab));
    });
    tabController.activate(requestedTab(), { updateHash: false });
    window.setTimeout(() => {
        tabController.activate(requestedTab(), { updateHash: false });
    }, 0);
    window.addEventListener("hashchange", () => {
        tabController.activate(requestedTab(), { updateHash: false });
    });
    return tabController;
}

const residenceEligibilityFor = (opportunity, residenceCountry) => {
    if (!opportunity.residence_conditions) return "not-required";
    if (!residenceCountry) return "unknown";
    const residence = normalize(residenceCountry);
    const conditions = normalize(opportunity.residence_conditions);
    const destination = normalize(opportunity.destination_country);

    if (conditions.includes("afrique") && opportunity.eligible_regions?.includes("africa")) {
        return isInGroup(residenceCountry, "africa") ? "yes" : "no";
    }
    if (conditions.includes("angola") && destination.includes("angola")) {
        return residence === normalize("Angola") ? "yes" : "no";
    }
    if (conditions.includes("pays admissibles") ||
        conditions.includes("pays membres") ||
        conditions.includes("établissement")) {
        return eligibilityFor(opportunity, residenceCountry);
    }
    return "unknown";
};

const profileEligibilityFor = (opportunity, profile) => {
    const nationality = eligibilityFor(opportunity, profile.nationality || "");
    const residence = residenceEligibilityFor(opportunity, profile.residenceCountry || "");
    const compatible = nationality !== "no" && residence !== "no";
    return {
        nationality,
        residence,
        compatible,
        status: compatible && nationality === "yes" &&
            (residence === "yes" || residence === "not-required")
            ? "yes"
            : compatible
                ? "unknown"
                : "no"
    };
};

function renderDashboard(profile, gps, ip) {
    const container = page.querySelector("#accueil-dashboard");
    if (!container) return;
    container.replaceChildren();

    const header = createElement("header", "bourses-dashboard__header");
    header.append(
        createElement("p", "bourses-dashboard__eyebrow", "TABLEAU DE BORD DES BOURSES"),
        createElement("h2", "", "Découvrez les opportunités adaptées à votre profil"),
        createElement("p", "", "Les recommandations utilisent uniquement votre nationalité, votre résidence et les informations publiées par les programmes.")
    );
    container.append(header);

    const statusCounts = {
        open: opportunities.filter((opportunity) => currentStatus(opportunity) === "open").length,
        upcoming: opportunities.filter((opportunity) => currentStatus(opportunity) === "upcoming").length,
        rolling: opportunities.filter((opportunity) => currentStatus(opportunity) === "rolling").length,
        confirm: opportunities.filter((opportunity) => currentStatus(opportunity) === "unknown").length
    };
    const summary = createElement("section", "bourses-dashboard__summary");
    [
        ["Ouvertes", statusCounts.open],
        ["À venir", statusCounts.upcoming],
        ["Échéance continue", statusCounts.rolling],
        ["À confirmer", statusCounts.confirm]
    ].forEach(([label, count]) => {
        const metric = createElement("article", "bourses-dashboard__metric");
        metric.append(createElement("strong", "", String(count)), createElement("span", "", label));
        summary.append(metric);
    });
    container.append(summary);

    const recommended = opportunities
        .filter((opportunity) => !["closed", "expired"].includes(currentStatus(opportunity)))
        .filter((opportunity) => profileEligibilityFor(opportunity, profile).compatible)
        .sort(compareByUrgency)
        .slice(0, 3);
    const recommendedSection = createElement("section", "bourses-dashboard__recommended");
    recommendedSection.append(
        createElement("h3", "", "Opportunités recommandées"),
        createElement("p", "", "Sélectionnée à partir des informations publiées, sans inventer de critères.")
    );
    const recommendedGrid = createElement("div", "bourses-dashboard__recommended-grid");
    recommended.forEach((opportunity) => {
        const card = createElement("article", "bourses-recommendation");
        if (opportunity.image) {
            const image = createElement("img");
            image.src = opportunity.image;
            image.alt = "";
            image.loading = "lazy";
            image.decoding = "async";
            card.append(image);
        }
        const body = createElement("div", "bourses-recommendation__body");
        body.append(
            createElement("span", "bourses-recommendation__status",
                statusLabels[currentStatus(opportunity)] || statusLabels.unknown),
            createElement("h4", "", opportunity.title),
            createElement("p", "", `${opportunity.destination_country || "Destination à confirmer"} · ${opportunity.deadline_note || "Échéance à confirmer"}`)
        );
        const officialUrl = opportunity.application_url ||
            opportunity.official_call_url ||
            opportunity.official_source_url;
        if (officialUrl) body.append(createExternalLink(officialUrl, "Voir l’offre officielle",
            "bourses-access__button"));
        card.append(body);
        recommendedGrid.append(card);
    });
    recommendedSection.append(recommendedGrid);
    container.append(recommendedSection);

}

function renderPostuler(profile, gps, ip) {
    const container = page.querySelector("#postuler-workflow");
    if (!container) return;
    container.replaceChildren();

    const header = createElement("header", "postuler-workflow__header");
    header.append(
        createElement("p", "postuler-workflow__eyebrow", "ACCOMPAGNEMENT DE CANDIDATURE"),
        createElement("h2", "", "Préparer, déposer et suivre une candidature"),
        createElement("p", "", "Chaque étape est distincte. Aucun dépôt ou statut n’est simulé.")
    );
    container.append(header);

    const profileStep = createElement("section", "postuler-step");
    profileStep.append(
        createElement("span", "postuler-step__number", "1"),
        createElement("h3", "", "Mon profil"),
        createElement("p", "", "Consultez les informations utilisées pour votre candidature.")
    );
    const profileSummary = createElement("p", "postuler-step__summary",
        `Téléphone valide : ${profile.phoneE164 || "à compléter"} · Nationalité : ${profile.nationality || "à compléter"} · Résidence : ${profile.residenceCountry || "à compléter"} · Vérification SMS : non disponible`);
    const editProfile = createElement("button", "bourses-access__button", "Modifier mon profil");
    editProfile.type = "button";
    const profileEditor = createElement("div", "bourses-profile");
    profileEditor.hidden = true;
    editProfile.addEventListener("click", () => {
        profileEditor.hidden = !profileEditor.hidden;
        if (!profileEditor.hidden) renderProfileForm(profileEditor);
    });
    profileStep.append(profileSummary, editProfile, profileEditor);

    const eligibilityStep = createElement("section", "postuler-step");
    const compatible = opportunities.filter((opportunity) =>
        profileEligibilityFor(opportunity, profile).compatible &&
        !["closed", "expired"].includes(currentStatus(opportunity)));
    eligibilityStep.append(
        createElement("span", "postuler-step__number", "2"),
        createElement("h3", "", "Mon éligibilité"),
        createElement("p", "", `${compatible.length} opportunité${compatible.length > 1 ? "s" : ""} compatible${compatible.length > 1 ? "s" : ""} ou à confirmer avec votre nationalité et résidence.`),
        createElement("p", "postuler-step__note",
            "Les règles non documentées restent indiquées comme à confirmer.")
    );

    const selectedId = profile.boursesSelectedOpportunityId || compatible[0]?.id;
    const selected = opportunities.find((opportunity) => opportunity.id === selectedId);
    const chooseStep = createElement("section", "postuler-step");
    chooseStep.append(
        createElement("span", "postuler-step__number", "3"),
        createElement("h3", "", "Choisir une bourse"),
        createElement("p", "", "Sélectionnez une opportunité avant de préparer votre dossier.")
    );
    compatible.slice(0, 6).forEach((opportunity) => {
        const row = createElement("div", "postuler-opportunity");
        row.append(
            createElement("strong", "", opportunity.title),
            createElement("span", "", `${opportunity.destination_country || "Destination à confirmer"} · ${opportunity.deadline_note || "Échéance à confirmer"}`)
        );
        const choose = createElement("button", "bourses-access__button bourses-access__button--secondary",
            selectedId === opportunity.id ? "Sélectionnée" : "Choisir");
        choose.type = "button";
        choose.disabled = selectedId === opportunity.id;
        choose.addEventListener("click", async () => {
            const user = auth.currentUser;
            if (!user) return;
            choose.disabled = true;
            try {
                await setDoc(doc(db, "private_profiles", user.uid), {
                    boursesSelectedOpportunityId: opportunity.id
                }, { merge: true });
                window.LumesysRecommendations?.record("follow", {
                    section: "bourses",
                    contentId: opportunity.id,
                    category: "bourses",
                    metadata: { action: "opportunity_selected" }
                });
                profile.boursesSelectedOpportunityId = opportunity.id;
                renderPostuler(profile, gps, ip);
            } catch (error) {
                console.error("Sélection de la bourse impossible:", error);
                choose.disabled = false;
            }
        });
        row.append(choose);
        chooseStep.append(row);
    });

    const prepareStep = createElement("section", "postuler-step");
    prepareStep.append(
        createElement("span", "postuler-step__number", "4"),
        createElement("h3", "", "Préparer ma candidature"),
        createElement("p", "", "Utilisez les modèles Word, explications et conseils déjà disponibles dans Mes dossiers.")
    );
    const prepareButton = createElement("button", "bourses-access__button", "Ouvrir Mes dossiers");
    prepareButton.type = "button";
    prepareButton.addEventListener("click", () => tabController.activate("documents"));
    prepareStep.append(prepareButton);

    const submitStep = createElement("section", "postuler-step");
    submitStep.append(
        createElement("span", "postuler-step__number", "5"),
        createElement("h3", "", "Déposer ma candidature"),
        createElement("p", "", "La soumission réelle se fait uniquement sur le portail officiel.")
    );
    if (selected) {
        const submitUrl = selected.application_url ||
            selected.official_call_url ||
            selected.official_source_url;
        if (submitUrl) submitStep.append(createExternalLink(submitUrl,
            "Ouvrir le portail officiel", "bourses-access__button"));
        submitStep.append(createElement("p", "postuler-step__note",
            `Programme choisi : ${selected.title}`));
    } else {
        submitStep.append(createElement("p", "postuler-step__note",
            "Choisissez une bourse pour afficher son portail officiel."));
    }

    const followStep = createElement("section", "postuler-step");
    followStep.append(
        createElement("span", "postuler-step__number", "6"),
        createElement("h3", "", "Suivre mes candidatures"),
        createElement("p", "", "Les statuts sont enregistrés uniquement après votre confirmation.")
    );
    if (selected) {
        const markPreparing = createElement("button", "bourses-access__button", "Marquer en préparation");
        markPreparing.type = "button";
        markPreparing.addEventListener("click", () => saveApplicationStatus(profile, selected.id, "preparing"));
        const markSubmitted = createElement("button", "bourses-access__button bourses-access__button--secondary",
            "J’ai soumis sur le portail officiel");
        markSubmitted.type = "button";
        markSubmitted.addEventListener("click", () => {
            if (window.confirm("Confirmez-vous avoir réellement soumis cette candidature sur le portail officiel ?")) {
                saveApplicationStatus(profile, selected.id, "submitted");
            }
        });
        followStep.append(markPreparing, markSubmitted);
    }
    const applications = Object.entries(profile.boursesApplications || {});
    const preparing = applications.filter(([, value]) => value.status === "preparing");
    const submitted = applications.filter(([, value]) => value.status === "submitted");
    followStep.append(
        createElement("p", "", `En préparation : ${preparing.length}`),
        createElement("p", "", `Déposées confirmées : ${submitted.length}`),
        createElement("p", "postuler-step__note",
            "Un statut « déposée » n’est enregistré qu’après votre confirmation explicite.")
    );

    container.append(header, profileStep, eligibilityStep, chooseStep, prepareStep, submitStep, followStep);
}

async function saveApplicationStatus(profile, opportunityId, status) {
    const user = auth.currentUser;
    if (!user) return;
    const application = {
        status,
        updatedAt: serverTimestamp()
    };
    try {
        await setDoc(doc(db, "private_profiles", user.uid), {
            boursesApplications: {
                [opportunityId]: application
            }
        }, { merge: true });
        profile.boursesApplications = {
            ...(profile.boursesApplications || {}),
            [opportunityId]: { status }
        };
        window.LumesysRecommendations?.record(status === "submitted" ? "complete" : "save", {
            section: "bourses",
            contentId: opportunityId,
            category: "bourses",
            metadata: { status }
        });
        renderPostuler(profile, null, null);
    } catch (error) {
        console.error("Enregistrement du suivi de candidature impossible:", error);
        window.alert("Impossible d'enregistrer ce suivi. Vérifiez votre connexion puis réessayez.");
    }
}

function setupCarousel() {
    if (!carousel) return;
    const track = carousel.querySelector(".scholarship-carousel__track");
    const controls = carousel.querySelector(".scholarship-carousel__controls");
    const position = carousel.querySelector(".scholarship-carousel__position");
    const previous = carousel.querySelector(".scholarship-carousel__previous");
    const next = carousel.querySelector(".scholarship-carousel__next");
    if (!track) return;

    let featured = [];

    let activeIndex = 0;
    let timer = null;
    let touchStartX = null;
    let pointerOver = false;
    let focusInside = false;
    let manualPauseUntil = 0;
    let isVisible = true;
    let pauseTimer = null;

    const getFeatured = () => opportunities.filter((opportunity) =>
        !["closed", "expired"].includes(currentStatus(opportunity)) &&
        opportunity.verification_status !== "unverified")
        .sort(compareByUrgency);

    const pauseTemporarily = () => {
        window.clearTimeout(pauseTimer);
        manualPauseUntil = Date.now() + 12000;
        window.clearInterval(timer);
        pauseTimer = window.setTimeout(() => {
            pauseTimer = null;
            startAutoplay();
        }, 12000);
    };

    const render = () => {
        if (!featured.length) {
            track.replaceChildren();
            if (position) position.textContent = "0 / 0";
            if (controls) controls.hidden = true;
            return;
        }
        const opportunity = featured[activeIndex];
        const slide = document.createElement("article");
        slide.className = "scholarship-slide";
        const fallbackImage = "../images/icon-512x512.png";
        const remoteImage = opportunity.image || fallbackImage;
        const slideBackground = (imageUrl) =>
            `linear-gradient(90deg, rgba(5, 20, 38, .9), rgba(5, 20, 38, .45)), url("${imageUrl}")`;
        slide.style.backgroundImage = slideBackground(fallbackImage);
        const preloadImage = new Image();
        preloadImage.fetchPriority = "high";
        preloadImage.decoding = "async";
        preloadImage.onload = () => {
            slide.style.backgroundImage = slideBackground(remoteImage);
        };
        preloadImage.src = remoteImage;
        if (featured.length > 1) {
            const nextImage = new Image();
            nextImage.fetchPriority = "low";
            nextImage.decoding = "async";
            nextImage.src = featured[(activeIndex + 1) % featured.length].image || fallbackImage;
        }

        const content = document.createElement("div");
        content.className = "scholarship-slide__content";
        const eyebrow = document.createElement("p");
        eyebrow.className = "scholarship-slide__eyebrow";
        eyebrow.textContent = `${statusLabels[currentStatus(opportunity)] || statusLabels.unknown} · ${opportunity.program_cycle}`;
        const title = document.createElement("h2");
        title.textContent = opportunity.title;
        const summary = document.createElement("p");
        summary.className = "scholarship-slide__organization";
        summary.textContent = `${opportunity.destination_country} — ${opportunity.study_levels?.join(", ") || "Niveau à confirmer"}`;
        const info = document.createElement("ul");
        info.className = "scholarship-slide__summary";
        [
            ["Échéance", opportunity.deadline_note || "À confirmer selon le programme"],
            ["Admissibilité", opportunity.eligibility_summary],
            ["Financement", opportunity.funding_details || "Détails du financement à confirmer"]
        ].forEach(([label, value]) => {
            const item = document.createElement("li");
            const strong = document.createElement("strong");
            strong.textContent = `${label} : `;
            item.append(strong, document.createTextNode(value));
            info.append(item);
        });
        const action = safeExternalLink(
            opportunity.application_url || opportunity.official_call_url || opportunity.official_source_url,
            opportunity.application_url ? "Postuler" :
                opportunity.official_call_url ? "Voir l’annonce officielle" : "Consulter la page officielle",
            "scholarship-slide__action"
        );
        content.append(eyebrow, title, summary, info);
        if (action) content.append(action);
        slide.append(content);
        track.replaceChildren(slide);
        if (position) position.textContent = `${activeIndex + 1} / ${featured.length}`;
    };

    const move = (delta) => {
        activeIndex = (activeIndex + delta + featured.length) % featured.length;
        render();
        pauseTemporarily();
    };
    const startAutoplay = () => {
        window.clearInterval(timer);
        if (!isVisible || carousel.hidden || reducedMotion.matches || pointerOver || focusInside ||
            Date.now() < manualPauseUntil || featured.length < 2) return;
        timer = window.setInterval(() => {
            activeIndex = (activeIndex + 1) % featured.length;
            render();
        }, 8000);
    };

    const refresh = () => {
        featured = getFeatured();
        if (activeIndex >= featured.length) activeIndex = 0;
        if (!featured.length) {
            track.replaceChildren();
            if (position) position.textContent = "0 / 0";
            if (controls) controls.hidden = true;
            window.clearInterval(timer);
            return;
        }
        if (controls) controls.hidden = featured.length < 2;
        render();
        startAutoplay();
    };

    const setVisible = (visible) => {
        isVisible = visible;
        carousel.hidden = !visible;
        if (!visible) {
            window.clearInterval(timer);
            window.clearTimeout(pauseTimer);
            pauseTimer = null;
            return;
        }
        startAutoplay();
    };

    if (controls) controls.hidden = featured.length < 2;
    previous?.addEventListener("click", () => move(-1));
    next?.addEventListener("click", () => move(1));
    carousel.addEventListener("mouseenter", () => {
        pointerOver = true;
        window.clearInterval(timer);
    });
    carousel.addEventListener("mouseleave", () => {
        pointerOver = false;
        startAutoplay();
    });
    carousel.addEventListener("focusin", () => {
        focusInside = true;
        window.clearInterval(timer);
    });
    carousel.addEventListener("focusout", (event) => {
        if (!carousel.contains(event.relatedTarget)) {
            focusInside = false;
            startAutoplay();
        }
    });
    carousel.addEventListener("touchstart", (event) => {
        touchStartX = event.changedTouches[0]?.clientX ?? null;
    }, { passive: true });
    carousel.addEventListener("touchend", (event) => {
        if (touchStartX === null) return;
        const distance = event.changedTouches[0].clientX - touchStartX;
        if (Math.abs(distance) > 45) move(distance > 0 ? -1 : 1);
        touchStartX = null;
    }, { passive: true });
    if (reducedMotion.addEventListener) {
        reducedMotion.addEventListener("change", startAutoplay);
    } else {
        reducedMotion.addListener(startAutoplay);
    }

    carouselController = { refresh, setVisible };
    featured = getFeatured();
    refresh();
}

const refreshExpirationState = () => {
    renderCards();
    carouselController?.refresh();
};

const scheduleExpirationRefresh = () => {
    window.clearTimeout(expirationTimer);
    const now = Date.now();
    const nextDeadline = opportunities
        .map(deadlineInstant)
        .filter((deadline) => deadline !== null && deadline > now)
        .sort((a, b) => a - b)[0];
    if (nextDeadline === undefined) {
        expirationTimer = null;
        return;
    }
    const delay = Math.min(nextDeadline - now, 2147483647);
    expirationTimer = window.setTimeout(() => {
        expirationTimer = null;
        refreshExpirationState();
        scheduleExpirationRefresh();
    }, delay);
};

function setupStaticCards() {
    if (!staticCardsContainer) return;
    staticCardsContainer.querySelectorAll(".card").forEach((card) => {
        card.querySelectorAll("a[target='_blank']").forEach((link) => {
            link.rel = "noopener noreferrer";
        });
        const hrefs = [...card.querySelectorAll("a")].map((link) => link.href);
        const cardTitle = normalize(card.querySelector("h3")?.textContent);
        if (opportunities.some((opportunity) =>
            [opportunity.official_call_url, opportunity.official_source_url, opportunity.eligibility_url]
                .some((url) => url && hrefs.includes(new URL(url, window.location.href).href)) ||
            opportunity.legacy_catalog_titles?.some((title) =>
                cardTitle.includes(normalize(title))))) {
            card.dataset.duplicate = "true";
        }
        const image = card.querySelector("img");
        if (image) {
            image.loading = "lazy";
            image.decoding = "async";
        }
    });
}

function setupDossierWorkshop() {
    const workshop = page.querySelector("#documents");
    if (!workshop) return;

    const categoryButtons = [...workshop.querySelectorAll(".dossier-workbench--new .dossier-category")];
    const documentTabs = workshop.querySelector("#dossier-document-tabs");
    const navigationShell = workshop.querySelector("#dossier-navigation-shell");
    const scrollUp = workshop.querySelector("#dossier-scroll-up");
    const scrollDown = workshop.querySelector("#dossier-scroll-down");
    const preview = workshop.querySelector(".dossier-preview--workshop");
    const previewStatus = workshop.querySelector("#dossier-preview-status");
    const previewTitle = workshop.querySelector("#dossier-preview-title");
    const previewSummary = workshop.querySelector("#dossier-preview-summary");
    const previewType = workshop.querySelector("#dossier-preview-type");
    const previewVisual = workshop.querySelector("#dossier-preview-visual");
    const previewPurpose = workshop.querySelector("#dossier-preview-purpose");
    const previewContent = workshop.querySelector("#dossier-preview-content");
    const previewExample = workshop.querySelector("#dossier-preview-example");
    const previewAvoid = workshop.querySelector("#dossier-preview-avoid");
    const previewHow = workshop.querySelector("#dossier-preview-how");
    const downloadDocx = workshop.querySelector("#dossier-download-docx");
    const guideLink = workshop.querySelector("#dossier-guide");
    const guideSecondaryLink = workshop.querySelector("#dossier-guide-secondary");
    const guideTertiaryLink = workshop.querySelector("#dossier-guide-tertiary");
    let navigationTop = null;

    const getNavigationTop = () => {
        if (navigationTop === null && navigationShell.getClientRects().length) {
            navigationTop = navigationShell.getBoundingClientRect().top + window.scrollY;
        }
        return navigationTop;
    };

    const dossierData = {
        cv: {
            title: "Curriculum Vitae (CV)",
            summary: "Présenter votre parcours académique, vos expériences et vos compétences.",
            status: "À créer",
            type: "EXEMPLE MODIFIABLE",
            purpose: "Donner une vue rapide de votre formation, de vos expériences, de vos projets et de vos compétences.",
            content: "Nom et coordonnées professionnelles, objectif académique, formation, expériences, stages, projets, compétences techniques, langues et activités.",
            example: "Aminata Diallo · Licence en informatique · moyenne fictive 14,2/20 · stage de trois mois · anglais B2.",
            avoid: "CV trop long, compétences inventées, informations sans rapport, fautes ou adresse électronique non professionnelle.",
            how: "Créez votre CV à partir de l’exemple Word, puis adaptez-le au programme visé.",
            docx: "../assets/documents/CV_Aminata_Exemple.docx",
            guide: "https://europass.europa.eu/en/create-europass-cv"
        },
        lettre: {
            title: "Lettre de motivation",
            summary: "Expliquer pourquoi ce programme correspond à votre parcours et à votre projet.",
            status: "À créer",
            type: "EXEMPLE MODIFIABLE",
            purpose: "Relier votre parcours à la formation choisie et montrer votre motivation.",
            content: "Présentation, formation, raisons du choix, expériences pertinentes, objectifs, projet futur, conclusion.",
            example: "Aminata explique comment sa Licence en informatique et son stage ont renforcé son intérêt pour la cybersécurité.",
            avoid: "Copier une lettre, l’envoyer partout, répéter le CV ou oublier le programme concerné.",
            how: "Utilisez l’exemple Word pour adapter les paragraphes au programme choisi.",
            docx: "../assets/documents/Lettre_Motivation_Aminata_Exemple.docx",
            guide: "https://europass.europa.eu/en/create-europass-cover-letter"
        },
        releves: {
            title: "Relevés de notes",
            summary: "Prouver les résultats obtenus pendant les études.",
            status: "À demander",
            type: "DOCUMENT OFFICIEL",
            purpose: "Présenter les unités, les notes et les résultats officiels obtenus.",
            content: "Année universitaire, semestre, unités, notes, moyenne générale et validation de l’établissement.",
            example: "Une maquette fictive montre où repérer le nom, le semestre, les unités, les notes et la moyenne.",
            avoid: "Photos floues, pages manquantes, notes modifiées ou relevé non officiel.",
            how: "Demandez le relevé officiel à votre établissement. Une traduction certifiée peut être exigée.",
            guide: "https://grad.ucalgary.ca/awards/award-guide/step-1-applying/preparing-your-application"
        },
        diplome: {
            title: "Diplôme ou attestation",
            summary: "Prouver que vous possédez le diplôme exigé.",
            status: "À demander",
            type: "DOCUMENT OFFICIEL",
            purpose: "Confirmer le diplôme obtenu, l’établissement, la spécialité et la date d’obtention.",
            content: "Nom du diplôme, établissement, domaine, date, signatures, cachets et éléments d’authentification.",
            example: "Une illustration pédagogique indique les zones à vérifier sans reproduire un diplôme authentique.",
            avoid: "Capture d’écran lorsque l’original est exigé, date modifiée ou document provisoire présenté comme définitif.",
            how: "Demandez le diplôme ou l’attestation auprès de l’établissement qui l’a délivré."
        },
        recommandation: {
            title: "Lettre de recommandation",
            summary: "Faire confirmer vos qualités par une personne qui connaît votre travail.",
            status: "À préparer avec un recommandant",
            type: "EXEMPLE MODIFIABLE",
            purpose: "Permettre à un enseignant ou encadrant de confirmer vos compétences avec des exemples.",
            content: "Nom et fonction du recommandant, relation, compétences observées, exemples précis, signature et modalités d’envoi.",
            example: "Un enseignant décrit un projet universitaire d’Aminata, son travail en équipe et sa capacité d’apprentissage.",
            avoid: "Rédiger soi-même une lettre prétendument signée, choisir une personne qui ne vous connaît pas ou utiliser un texte générique.",
            how: "Envoyez au recommandant les informations nécessaires, puis adaptez le modèle sans inventer de signature.",
            docx: "../assets/documents/Modele_Lettre_Recommandation.docx",
            guide: "https://grad.ucalgary.ca/awards/award-guide/step-1-applying/preparing-your-application/writing-scholarship-reference"
        },
        passeport: {
            title: "Passeport ou pièce d’identité",
            summary: "Confirmer votre identité et votre nationalité.",
            status: "À vérifier",
            type: "DOCUMENT OFFICIEL",
            purpose: "Confirmer l’identité, la nationalité et la validité du document selon l’appel.",
            content: "Page biographique, nom, date de naissance, nationalité, numéro, expiration et qualité suffisante du scan.",
            example: "Une maquette neutre sans numéro, photo ou donnée réelle met en évidence la zone biographique.",
            avoid: "Scan flou ou coupé, document expiré ou partage de données avec un site non vérifié.",
            how: "Utilisez votre document officiel, vérifiez sa validité et confirmez le type de pièce demandé."
        },
        langue: {
            title: "Certificat de langue",
            summary: "Prouver le niveau linguistique exigé par l’établissement.",
            status: "À passer ou vérifier",
            type: "DOCUMENT OFFICIEL",
            purpose: "Prouver que votre niveau correspond aux exigences du programme.",
            content: "Examen, date, scores par compétence, résultat global, niveau demandé, score minimum et validité.",
            example: "Une fiche fictive illustre les zones à vérifier pour un niveau anglais B2.",
            avoid: "Déclarer un niveau sans preuve, modifier un score ou utiliser un certificat non accepté.",
            how: "Passez un test reconnu, vérifiez sa validité et les exemptions possibles."
        },
        recherche: {
            title: "Projet d’études ou recherche",
            summary: "Présenter ce que vous souhaitez étudier, rechercher ou réaliser.",
            status: "À créer",
            type: "EXEMPLE MODIFIABLE",
            purpose: "Expliquer le sujet, la méthode et la contribution attendue.",
            content: "Titre, contexte, problème, objectif, questions, méthodologie, résultats, calendrier et bibliographie.",
            example: "Aminata propose une étude de méthodes de détection du phishing adaptées aux petites organisations.",
            avoid: "Sujet trop large, objectifs irréalistes, affirmations sans sources ou proposition hors du programme.",
            how: "Adaptez l’exemple Word à votre programme, à votre méthode et à vos ressources.",
            docx: "../assets/documents/Projet_Etudes_Cybersecurite_Exemple.docx",
            guide: "https://www.daad.de/en/studying-in-germany/scholarships/information-for-scholarship-applicants/",
            guide2: "https://www.ox.ac.uk/admissions/graduate/application-guide/supporting-documents/statement",
            guide3: "https://esp.umontreal.ca/english/scholarships-and-funding/preparing-your-scholarship-application/"
        },
        stage: {
            title: "Attestation de stage ou d’expérience",
            summary: "Prouver une expérience professionnelle, un stage ou une activité demandée.",
            status: "À demander",
            type: "DOCUMENT OFFICIEL",
            purpose: "Confirmer une expérience, une mission ou une activité exigée.",
            content: "Structure, fonction, dates, missions, responsabilités, signataire, signature et validation.",
            example: "Une maquette fictive montre un stage de trois mois en assistance informatique.",
            avoid: "Inventer une expérience, exagérer les responsabilités ou fournir une attestation non validée.",
            how: "Demandez l’attestation à la structure qui vous a accueilli."
        },
        traductions: {
            title: "Traductions et certifications",
            summary: "Rendre les documents lisibles et authentifiables dans la langue demandée.",
            status: "À faire selon les règles",
            type: "SERVICE HABILITÉ",
            purpose: "Permettre à l’établissement de lire et d’authentifier les documents.",
            content: "Traduction simple ou certifiée, légalisation ou authentification selon le pays et l’organisme.",
            example: "Document original en français → traduction certifiée en anglais si exigée → dépôt des deux versions.",
            avoid: "Traduire soi-même lorsqu’une certification est obligatoire, modifier le contenu ou déposer seulement la traduction.",
            how: "Conservez l’original et faites certifier la traduction par le service indiqué dans l’appel."
        }
    };

    const categoryDocuments = {
        academique: ["cv", "diplome", "releves"],
        motivation: ["lettre", "recherche"],
        experience: ["recommandation", "stage"],
        formalites: ["langue", "traductions"],
        identite: ["passeport"]
    };

    const documentLabels = {
        cv: { title: "CV", action: "Créer", badge: "Souvent demandé" },
        lettre: { title: "Lettre de motivation", action: "Créer", badge: "Souvent demandé" },
        releves: { title: "Relevés de notes", action: "Demander", badge: "Document officiel" },
        diplome: { title: "Diplôme ou attestation", action: "Demander", badge: "Document officiel" },
        recommandation: { title: "Lettre de recommandation", action: "Créer avec un recommandant", badge: "Selon le programme" },
        passeport: { title: "Passeport ou identité", action: "Demander / vérifier", badge: "Document officiel" },
        langue: { title: "Certificat de langue", action: "Passer un test", badge: "Selon le programme" },
        recherche: { title: "Projet d’études / recherche", action: "Créer", badge: "Selon le programme" },
        stage: { title: "Attestation de stage", action: "Demander", badge: "Selon le programme" },
        traductions: { title: "Traductions certifiées", action: "Faire certifier", badge: "Selon le programme" }
    };

    const setAction = (link, href, label) => {
        if (!link) return;
        if (href) {
            link.href = href;
            link.hidden = false;
            link.textContent = label;
        } else {
            link.hidden = true;
        }
    };

    const selectDocument = (id) => {
        const data = dossierData[id];
        const tab = documentTabs.querySelector(`[data-dossier-id="${id}"]`);
        if (!data || !tab) return;

        [...documentTabs.querySelectorAll("[data-dossier-id]")].forEach((item) => {
            const selected = item === tab;
            item.classList.toggle("is-selected", selected);
            item.setAttribute("aria-pressed", String(selected));
            item.setAttribute("aria-selected", String(selected));
            item.tabIndex = selected ? 0 : -1;
        });
        previewStatus.textContent = data.status;
        previewTitle.textContent = data.title;
        previewSummary.textContent = data.summary;
        previewType.textContent = data.type;
        previewVisual.className = `dossier-preview__visual dossier-preview__visual--${id}`;
        previewPurpose.textContent = data.purpose;
        previewContent.textContent = data.content;
        previewExample.textContent = data.example;
        previewAvoid.textContent = data.avoid;
        previewHow.textContent = data.how;
        setAction(downloadDocx, data.docx, "Télécharger l’exemple Word");
        setAction(guideLink, data.guide, "Voir le guide officiel");
        setAction(guideSecondaryLink, data.guide2, "Voir la déclaration personnelle");
        setAction(guideTertiaryLink, data.guide3, "Voir la préparation globale");
    };

    const renderDocumentTabs = (category) => {
        documentTabs.replaceChildren();
        categoryDocuments[category].forEach((id) => {
            const label = documentLabels[id];
            const tab = page.createElement("button");
            tab.type = "button";
            tab.className = "dossier-document-tab";
            tab.dataset.dossierId = id;
            tab.setAttribute("role", "tab");
            tab.setAttribute("aria-selected", "false");
            tab.setAttribute("aria-controls", "dossier-preview");
            tab.setAttribute("aria-pressed", "false");
            tab.tabIndex = -1;
            tab.innerHTML = `<strong>${label.title}</strong><small>${label.action}</small><span>${label.badge}</span>`;
            tab.addEventListener("click", () => selectDocument(id));
            tab.addEventListener("keydown", (event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const tabs = [...documentTabs.querySelectorAll("[data-dossier-id]")];
                const current = tabs.indexOf(tab);
                let next = current;
                if (event.key === "ArrowRight") next = (current + 1) % tabs.length;
                if (event.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
                if (event.key === "Home") next = 0;
                if (event.key === "End") next = tabs.length - 1;
                selectDocument(tabs[next].dataset.dossierId);
                tabs[next].focus();
            });
            documentTabs.append(tab);
        });
    };

    categoryButtons.forEach((button) => {
        button.addEventListener("click", () => {
            const category = button.dataset.dossierCategory;
            categoryButtons.forEach((item) => {
                const active = item === button;
                item.classList.toggle("is-active", active);
                item.setAttribute("aria-pressed", String(active));
            });
            renderDocumentTabs(category);
            selectDocument(categoryDocuments[category][0]);
        });
    });

    const setNavigationFixed = (fixed) => {
        navigationShell.classList.toggle("is-fixed", fixed);
        workshop.classList.toggle("dossier-navigation-is-fixed", fixed);
    };

    const updateScrollArrows = () => {
        const top = getNavigationTop();
        if (top === null) return;
        const previewBottom = preview.getBoundingClientRect().bottom + window.scrollY;
        const viewportBottom = window.scrollY + window.innerHeight;
        const atNavigation = window.scrollY < top - 80;
        scrollUp.hidden = atNavigation;
        scrollDown.hidden = viewportBottom >= previewBottom - 20 || atNavigation;
    };

    scrollUp.addEventListener("click", () => {
        const top = getNavigationTop();
        if (top === null) return;
        window.scrollTo({ top: top - 16, behavior: reducedMotion.matches ? "auto" : "smooth" });
    });

    scrollDown.addEventListener("click", () => {
        const bottom = preview.getBoundingClientRect().bottom + window.scrollY;
        window.scrollTo({ top: bottom - window.innerHeight + 24, behavior: reducedMotion.matches ? "auto" : "smooth" });
    });

    const handleScroll = () => {
        const top = getNavigationTop();
        if (top === null) return;
        setNavigationFixed(window.scrollY > top + 40);
        updateScrollArrows();
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);
    handleScroll();

    renderDocumentTabs("academique");
    selectDocument("cv");
}

function setupExpandableCards() {
    const expandableCards = [...page.querySelectorAll(".conseil-card, .dossier-card")];
    expandableCards.forEach((card) => {
        const summary = card.querySelector(":scope > summary");
        const content = card.querySelector(":scope > .conseil-card__content") ||
            card.querySelector(":scope > .dossier-card__content");
        const images = card.querySelectorAll("img");
        if (!summary || !content) return;

        const setExpanded = (expanded) => {
            summary.setAttribute("aria-expanded", String(expanded));
            content.setAttribute("aria-hidden", String(!expanded));
        };

        images.forEach((image) => {
            image.addEventListener("error", () => {
                image.src = "../images/icon-512x512.png";
            }, { once: true });
        });

        setExpanded(card.open);
        summary.addEventListener("click", (event) => {
            event.preventDefault();
            const willOpen = !card.open;
            if (reducedMotion.matches) {
                card.open = willOpen;
                setExpanded(willOpen);
                return;
            }

            content.style.overflow = "hidden";
            if (willOpen) {
                card.open = true;
                content.style.height = "0px";
                setExpanded(true);
                window.requestAnimationFrame(() => {
                    content.style.height = `${content.scrollHeight}px`;
                });
                window.setTimeout(() => {
                    content.style.height = "";
                    content.style.overflow = "";
                }, 280);
            } else {
                content.style.height = `${content.scrollHeight}px`;
                setExpanded(false);
                window.requestAnimationFrame(() => {
                    content.style.height = "0px";
                });
                window.setTimeout(() => {
                    card.open = false;
                    content.style.height = "";
                    content.style.overflow = "";
                }, 280);
            }
        });
    });
}

setupFilters();
setupStaticCards();
setupDossierWorkshop();
setupExpandableCards();
setupCarousel();
const tabController = setupTabs();
setupBoursesAccess(tabController);
renderCards();
scheduleExpirationRefresh();
page.addEventListener("opportunities:refresh", () => {
    refreshExpirationState();
    scheduleExpirationRefresh();
});
