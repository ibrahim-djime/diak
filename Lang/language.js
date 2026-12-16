(function () {
    "use strict";

    const LOCALES = [
        { code: "fr", label: "Français", flag: "🇫🇷", dir: "ltr" },
        { code: "en", label: "English", flag: "🇬🇧", dir: "ltr" },
        { code: "zh-CN", label: "简体中文", flag: "🇨🇳", dir: "ltr" },
        { code: "bm", label: "Bamanankan", flag: "🇲🇱", dir: "ltr" },
        { code: "es", label: "Español", flag: "🇪🇸", dir: "ltr" },
        { code: "pt", label: "Português", flag: "🇵🇹", dir: "ltr" },
        { code: "ar", label: "العربية", flag: "🇸🇦", dir: "rtl" }
    ];
    const STORAGE_KEY = "lumesys_language_v1";
    const CACHE_PREFIX = "lumesys_language_cache_v14_";
    const supported = new Set(LOCALES.map(function (locale) { return locale.code; }));
    const dictionaries = Object.create(null);
    const dictionaryBase = new URL("../Lang/", document.currentScript ? document.currentScript.src : document.baseURI);
    const missingReported = new Set();
    const requestedLocale = readRequestedLocale();
    const savedLocale = readSavedLocale();
    let activeLocale = requestedLocale || savedLocale || detectBrowserLocale() || "fr";
    let pickerOptions = [];
    let selectionVersion = 0;
    let profileRestoreInFlight = false;

    function readRequestedLocale() {
        const requested = new URLSearchParams(window.location.search).get("lang");
        return supported.has(requested) ? requested : null;
    }

    function readSavedLocale() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            return supported.has(saved) ? saved : null;
        } catch (_) {
            return null;
        }
    }

    function detectBrowserLocale() {
        const candidates = [];
        try {
            if (Array.isArray(navigator.languages)) candidates.push.apply(candidates, navigator.languages);
        } catch (_) {}
        try {
            if (navigator.language) candidates.push(navigator.language);
        } catch (_) {}

        for (let index = 0; index < candidates.length; index += 1) {
            const normalized = String(candidates[index]).trim().toLowerCase().replace("_", "-");
            if (!normalized) continue;
            const exact = LOCALES.find(function (locale) {
                return locale.code.toLowerCase() === normalized;
            });
            if (exact) return exact.code;
            const base = normalized.split("-")[0];
            if (base === "zh") return "zh-CN";
            const baseLocale = LOCALES.find(function (locale) {
                return locale.code.toLowerCase() === base;
            });
            if (baseLocale) return baseLocale.code;
        }
        return null;
    }

    if (requestedLocale) {
        try { localStorage.setItem(STORAGE_KEY, requestedLocale); } catch (_) {}
        try {
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete("lang");
            window.history.replaceState(window.history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        } catch (error) {
            console.warn("Lumesys i18n: impossible de nettoyer le paramètre de langue de l'URL.", error);
        }
    }

    function valueAt(dictionary, key) {
        return String(key).split(".").reduce(function (value, part) {
            return value && Object.prototype.hasOwnProperty.call(value, part) ? value[part] : undefined;
        }, dictionary);
    }

    function flatten(dictionary, prefix, output) {
        Object.keys(dictionary || {}).forEach(function (key) {
            const path = prefix ? prefix + "." + key : key;
            if (typeof dictionary[key] === "string") output[path] = dictionary[key];
            else if (dictionary[key] && typeof dictionary[key] === "object") flatten(dictionary[key], path, output);
        });
        return output;
    }

    function mergeDictionaries(base, additions) {
        Object.keys(additions || {}).forEach(function (key) {
            const value = additions[key];
            if (value && typeof value === "object" && !Array.isArray(value)) {
                if (!base[key] || typeof base[key] !== "object" || Array.isArray(base[key])) {
                    base[key] = {};
                }
                mergeDictionaries(base[key], value);
            } else {
                base[key] = value;
            }
        });
        return base;
    }

    async function loadLocale(locale) {
        if (dictionaries[locale]) return dictionaries[locale];
        try {
            const cached = localStorage.getItem(CACHE_PREFIX + locale);
            if (cached) {
                dictionaries[locale] = JSON.parse(cached);
                return dictionaries[locale];
            }
        } catch (_) {}

        try {
            const version = "20261215-central-language-r14";
            const responses = await Promise.all([
                fetch(new URL(encodeURIComponent(locale) + ".json?v=" + version, dictionaryBase), { cache: "no-cache" }),
                fetch(new URL(encodeURIComponent(locale) + "-pages.json?v=" + version, dictionaryBase), { cache: "no-cache" })
            ]);
            if (!responses[0].ok || !responses[1].ok) {
                throw new Error("HTTP " + responses[0].status + "/" + responses[1].status);
            }
            const dictionary = mergeDictionaries(await responses[0].json(), await responses[1].json());
            dictionaries[locale] = dictionary;
            try { localStorage.setItem(CACHE_PREFIX + locale, JSON.stringify(dictionary)); } catch (_) {}
            return dictionary;
        } catch (error) {
            console.warn("Lumesys i18n: traduction indisponible pour " + locale + ".", error);
            return null;
        }
    }

    function translate(key) {
        const active = valueAt(dictionaries[activeLocale], key);
        if (typeof active === "string") return active;
        const french = valueAt(dictionaries.fr, key);
        if (typeof french === "string") {
            if (activeLocale !== "fr" && !missingReported.has(activeLocale + ":" + key)) {
                missingReported.add(activeLocale + ":" + key);
                console.warn("Lumesys i18n: traduction manquante pour " + activeLocale + ":" + key + ".");
            }
            return french;
        }
        if (!missingReported.has("fr:" + key)) {
            missingReported.add("fr:" + key);
            console.warn("Lumesys i18n: clé de traduction inconnue " + key + ".");
        }
        return null;
    }

    function setDocumentLocale(locale) {
        const definition = LOCALES.find(function (item) { return item.code === locale; }) || LOCALES[0];
        document.documentElement.lang = definition.code;
        document.documentElement.dir = definition.dir;
    }

    function applyElement(element) {
        ["data-i18n", "data-i18n-placeholder", "data-i18n-title", "data-i18n-aria-label", "data-i18n-alt"].forEach(function (attributeName) {
            const prefixed = attributeName === "data-i18n" ? "data-i18n" : attributeName;
            const key = element.getAttribute(prefixed);
            if (!key) return;
            const value = translate(key);
            if (!value) return;
            if (attributeName === "data-i18n") element.textContent = value;
            else {
                const attribute = attributeName.replace("data-i18n-", "");
                element.setAttribute(attribute, value);
            }
        });
    }

    function applyTextNodes(root) {
        if (!dictionaries.fr) return;
        const flatFrench = flatten(dictionaries.fr, "", Object.create(null));
        const keysByFrench = Object.create(null);
        Object.keys(flatFrench).forEach(function (key) { keysByFrench[flatFrench[key]] = key; });
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: function (node) {
                if (!node.parentElement || node.parentElement.closest("script,style,noscript")) return NodeFilter.FILTER_REJECT;
                return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
            }
        });
        const nodes = [];
        let node;
        while ((node = walker.nextNode())) nodes.push(node);
        nodes.forEach(function (textNode) {
            if (textNode.parentElement.closest(
                "[data-no-translate], #messagesArea, .message-bubble, .message-text, " +
                "#currentUserName, #currentUserEmail, #chatUserName, #profileBtnName, " +
                ".contact-name, .contact-location, .contact-last-message, " +
                ".product-card, .z-fun-card, .info-card, .ccard"
            )) return;
            const original = textNode._lumesysOriginal || textNode.nodeValue.trim();
            textNode._lumesysOriginal = original;
            const key = keysByFrench[original];
            if (!key) return;
            const value = translate(key);
            if (value) textNode.nodeValue = textNode.nodeValue.replace(textNode.nodeValue.trim(), value);
        });
    }

    function applyTranslations(root) {
        const scope = root || document;
        if (scope.nodeType === Node.ELEMENT_NODE) applyElement(scope);
        if (scope.querySelectorAll) {
            scope.querySelectorAll("[data-i18n],[data-i18n-placeholder],[data-i18n-title],[data-i18n-aria-label],[data-i18n-alt]")
                .forEach(applyElement);
        }
        applyTextNodes(scope === document ? document.documentElement : scope);
    }

    function closePicker(returnFocus) {
        const menu = document.getElementById("language-picker-menu");
        const trigger = document.getElementById("language-picker-trigger");
        if (menu) menu.hidden = true;
        if (trigger) {
            trigger.setAttribute("aria-expanded", "false");
            if (returnFocus) trigger.focus();
        }
    }

    function openPicker() {
        const menu = document.getElementById("language-picker-menu");
        const trigger = document.getElementById("language-picker-trigger");
        if (!menu || !trigger) return;
        menu.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
    }

    function updatePicker() {
        pickerOptions.forEach(function (entry) {
            const selected = entry.locale.code === activeLocale;
            entry.button.classList.toggle("is-selected", selected);
            entry.button.setAttribute("aria-selected", String(selected));
            entry.indicator.textContent = selected ? "✓" : "";
        });
    }

    function buildPicker() {
        let picker = document.getElementById("language-picker");
        if (!picker) {
            picker = document.createElement("div");
            picker.id = "language-picker";
            picker.className = "language-picker language-picker-fixed";
            picker.innerHTML = '<button id="language-picker-trigger" class="language-picker-trigger" type="button" aria-haspopup="listbox" aria-controls="language-picker-menu" aria-expanded="false"><span aria-hidden="true">🌐</span></button><div id="language-picker-menu" class="language-picker-menu" role="listbox" hidden></div>';
            document.body.appendChild(picker);
        }
        const menu = document.getElementById("language-picker-menu");
        const trigger = document.getElementById("language-picker-trigger");
        if (!menu || !trigger) return;
        if (!trigger.hasAttribute("data-i18n-aria-label")) {
            trigger.setAttribute("data-i18n-aria-label", "language.button");
            trigger.setAttribute("data-i18n-title", "language.button");
        }
        menu.replaceChildren();
        LOCALES.forEach(function (locale) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "language-picker-option";
            button.setAttribute("role", "option");
            button.dataset.locale = locale.code;
            button.innerHTML = '<span class="language-picker-label"></span><span class="language-picker-indicator" aria-hidden="true"></span>';
            button.querySelector(".language-picker-label").textContent = locale.flag + " " + locale.label;
            const indicator = button.querySelector(".language-picker-indicator");
            button.addEventListener("click", function () {
                setLanguage(locale.code).finally(function () {
                    closePicker(false);
                    trigger.focus();
                });
            });
            pickerOptions.push({ locale: locale, button: button, indicator: indicator });
            menu.appendChild(button);
        });
        trigger.addEventListener("click", function () { menu.hidden ? openPicker() : closePicker(false); });
        document.addEventListener("click", function (event) {
            const picker = document.getElementById("language-picker");
            if (picker && !picker.contains(event.target) && !menu.hidden) closePicker(false);
        });
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !menu.hidden) closePicker(true);
        });
    }

    async function saveProfileLocale(locale) {
        try {
            if (window.InfoProfileStore) {
                await window.InfoProfileStore.ready;
                const user = await window.InfoProfileStore.getUser();
                if (user) {
                    const profile = await window.InfoProfileStore.load() || {};
                    await window.InfoProfileStore.save(Object.assign({}, profile, { preferredLanguage: locale }));
                }
            }
        } catch (error) {
            console.warn("Lumesys i18n: préférence Firebase non enregistrée.", error);
        }
    }

    async function restoreProfileLocale() {
        const store = window.InfoProfileStore;
        if (requestedLocale || readSavedLocale() || !store || profileRestoreInFlight) return false;
        profileRestoreInFlight = true;
        const version = selectionVersion;
        try {
            await store.ready;
            const user = await store.getUser();
            if (!user || version !== selectionVersion) return false;
            const profile = await store.load();
            if (version === selectionVersion && profile && supported.has(profile.preferredLanguage)) {
                await setLanguage(profile.preferredLanguage);
                return true;
            }
        } catch (error) {
            console.warn("Lumesys i18n: préférence Firebase indisponible.", error);
        } finally {
            profileRestoreInFlight = false;
        }
        return false;
    }

    async function setLanguage(locale) {
        if (!supported.has(locale)) return false;
        const version = ++selectionVersion;
        activeLocale = locale;
        setDocumentLocale(locale);
        try { localStorage.setItem(STORAGE_KEY, locale); } catch (_) {}
        await Promise.all([loadLocale("fr"), loadLocale(locale)]);
        if (version !== selectionVersion) return false;
        applyTranslations(document);
        updatePicker();
        saveProfileLocale(locale);
        document.dispatchEvent(new CustomEvent("lumesys-language-changed", { detail: { locale: locale } }));
        return true;
    }

    setDocumentLocale(activeLocale);
    buildPicker();
    const ready = Promise.all([loadLocale("fr"), loadLocale(activeLocale)]).then(async function () {
        applyTranslations(document);
        updatePicker();
        if (!requestedLocale && !readSavedLocale()) {
            const restored = await restoreProfileLocale();
            if (!restored) {
                try { localStorage.setItem(STORAGE_KEY, activeLocale); } catch (_) {}
            }
        }
    });
    document.addEventListener("info:firebase-ready", restoreProfileLocale);

    const observer = new MutationObserver(function (records) {
        records.forEach(function (record) {
            record.addedNodes.forEach(function (node) {
                if (node.nodeType === Node.ELEMENT_NODE) applyTranslations(node);
                else if (node.nodeType === Node.TEXT_NODE && node.parentElement) applyTextNodes(node.parentElement);
            });
        });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    window.LumesysI18n = {
        locales: LOCALES.slice(),
        ready: ready,
        setLanguage: setLanguage,
        getLocale: function () { return activeLocale; },
        t: function (key, params, fallback) {
            const value = translate(key);
            if (typeof value !== "string") return typeof fallback === "string" ? fallback : "";
            return value.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
                return params && Object.prototype.hasOwnProperty.call(params, name)
                    ? String(params[name])
                    : "";
            });
        },
        setText: function (element, key, fallback) {
            if (!element) return;
            element.setAttribute("data-i18n", key);
            if (typeof fallback === "string") element.dataset.i18nFallback = fallback;
            applyElement(element);
        },
        setAttribute: function (element, attribute, key, fallback) {
            if (!element) return;
            element.setAttribute("data-i18n-" + attribute, key);
            if (typeof fallback === "string") element.setAttribute("data-i18n-fallback-" + attribute, fallback);
            applyElement(element);
        },
        apply: applyTranslations,
        getMissingKeys: function () {
            const french = flatten(dictionaries.fr, "", Object.create(null));
            const locale = flatten(dictionaries[activeLocale], "", Object.create(null));
            return Object.keys(french).filter(function (key) {
                return typeof locale[key] !== "string" || !locale[key].trim();
            });
        }
    };
})();
