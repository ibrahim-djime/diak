# Lumesys language system

All pages load the shared engine and locale dictionaries from this directory. `fr.json` and `fr-pages.json` contain the French reference; each other locale has a matching pair. The engine loads only the active language and French, then caches them locally. Use a relative script path for the page depth (`Lang/language.js` at the project root, `../Lang/language.js` one directory down). The engine stores the locale in the same-origin `localStorage` key `lumesys_language_v1`. A supported `?lang=xx` query parameter takes precedence over saved and account preferences for the initial load, is saved locally, then removed from the visible URL. The legacy `language/index_en.html` route uses this to open the shared home page in English.

## Marking interface text

Use a stable key in the HTML and add the same key to all seven locale files:

```html
<h1 data-i18n="account.title">Mon compte</h1>
<input data-i18n-placeholder="account.email" placeholder="Adresse e-mail">
<button data-i18n-title="account.save" title="Enregistrer">Enregistrer</button>
```

Supported attributes are `data-i18n`, `data-i18n-placeholder`, `data-i18n-title`, `data-i18n-aria-label`, and `data-i18n-alt`. `data-i18n` replaces the element's text; use it on an element without child markup, or put it on a child `<span>` to preserve icons and layout.
For unconverted legacy text, the engine also translates an exact French dictionary-value match. Prefer explicit keys for new or edited copy. Add `data-no-translate` to user-generated content or original names that should never be matched automatically.

For dynamic UI strings, use the shared API:

```js
const text = window.LumesysI18n.t("account.saved", {}, "Enregistré");
window.LumesysI18n.setText(statusElement, "account.saved");
window.LumesysI18n.apply(newContent);
```

Wait for `window.LumesysI18n.ready` before requesting a dictionary value during startup. The engine raises `lumesys-language-changed` after a selection or initial load.

Do not mark user names, private messages, user-published content, or original product names for translation. Add separate product translation data only when a reviewed translation exists.

## Translation audit

Run `node Lang/check-translations.js`. The JSON report lists missing and empty translations by locale, explicit references absent from French, visible-text candidates and unchanged French dictionary matches by page, dynamic UI literals, all non-standalone HTML fragments, and translations marked for linguistic review in `translation-review.json`. Literal fallbacks passed to `LumesysI18n.setText` count as keyed; direct UI text assignments remain reportable. Original dynamic game names listed there are reported separately instead of as untranslated UI. Product/document card names are excluded from visible-text scanning because they are original catalogue content.

The scanner is a maintenance aid, not proof that all page copy is translated: it cannot reliably distinguish every visible UI phrase from a legal paragraph, a document title, a user value, or hidden template content. Review the per-page samples and mark original data with `data-no-translate`; do not update the baseline until the findings have been reviewed.

The scanner is a maintenance aid, not proof that all page copy is translated: it reports unkeyed text for review and cannot classify every string as UI, user data, or editorial content automatically.
