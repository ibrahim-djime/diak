"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const locales = ["fr", "en", "zh-CN", "bm", "es", "pt", "ar"];
const ignoredDirectories = new Set([".git", "node_modules", "Lang"]);
const ignoredFiles = new Set([
    "googlef3c159762bae25e5.html",
    "yandex_983e7a3b50a4c1c3.html",
    "y/index.html",
    "language/index_en.html"
]);

function walk(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(function (entry) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            return ignoredDirectories.has(entry.name) ? [] : walk(absolute);
        }
        return absolute.endsWith(".html") || absolute.endsWith(".js") ? [absolute] : [];
    });
}

function flatten(value, prefix, result) {
    Object.keys(value || {}).forEach(function (key) {
        const fullKey = prefix ? prefix + "." + key : key;
        if (typeof value[key] === "string") result[fullKey] = value[key];
        else if (value[key] && typeof value[key] === "object" && !Array.isArray(value[key])) {
            flatten(value[key], fullKey, result);
        }
    });
    return result;
}

function getKeys(dictionary) {
    return flatten(dictionary, "", Object.create(null));
}

function mergeObjects(base, additions) {
    Object.keys(additions || {}).forEach(function (key) {
        const value = additions[key];
        if (value && typeof value === "object" && !Array.isArray(value)) {
            if (!base[key] || typeof base[key] !== "object" || Array.isArray(base[key])) base[key] = {};
            mergeObjects(base[key], value);
        } else {
            base[key] = value;
        }
    });
    return base;
}

function collectUnkeyedUiText(source) {
    const markup = source
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
        .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
    const pattern = /<(h[1-6]|button|label|option|summary|legend|a)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
    const textEntries = [];
    let match;
    while ((match = pattern.exec(markup))) {
        const attributes = match[2];
        if (/\bdata-i18n(?:-[\w-]+)?\s*=/.test(attributes)) continue;
        const text = match[3].replace(/<[^>]*>/g, "").replace(/&(?:nbsp|#160);/gi, " ").trim();
        if (text) textEntries.push(text);
    }
    return textEntries;
}

function decodeEntities(text) {
    return text
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, "\"")
        .replace(/&#39;|&apos;/gi, "'");
}

function collectVisibleTextNodes(source) {
    const markup = source.replace(/<!--[\s\S]*?-->/g, "");
    const tokens = markup.match(/<[^>]+>|[^<]+/g) || [];
    const stack = [];
    const voidElements = new Set([
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
        "meta", "param", "source", "track", "wbr"
    ]);
    const texts = [];

    tokens.forEach(function (token) {
        if (token.charAt(0) !== "<") {
            if (stack.some(function (entry) { return entry.skip; })) return;
            const text = decodeEntities(token).trim();
            if (text && /[\p{L}]/u.test(text)) texts.push(text);
            return;
        }

        const tag = token.match(/^<\s*(\/?)\s*([\w:-]+)/);
        if (!tag) return;
        const closing = Boolean(tag[1]);
        const name = tag[2].toLowerCase();
        if (closing) {
            for (let index = stack.length - 1; index >= 0; index--) {
                if (stack[index].name === name) {
                    stack.length = index;
                    break;
                }
            }
            return;
        }

        const attributes = token.slice(tag[0].length);
        const classes = (attributes.match(/\bclass\s*=\s*["']([^"']*)["']/i) || ["", ""])[1]
            .split(/\s+/);
        const skip = ["script", "style", "noscript", "template"].includes(name) ||
            /\bdata-no-translate(?:\s|=|\/|$)/i.test(attributes) ||
            classes.some(function (className) {
                return ["product-card", "ccard"].includes(className);
            });
        if (!voidElements.has(name) && !/\/\s*>$/.test(token)) stack.push({ name: name, skip: skip });
    });

    return texts;
}

function main() {
    const dictionaries = Object.create(null);
    locales.forEach(function (locale) {
        const base = JSON.parse(fs.readFileSync(path.join(__dirname, locale + ".json"), "utf8"));
        const page = JSON.parse(fs.readFileSync(path.join(__dirname, locale + "-pages.json"), "utf8"));
        dictionaries[locale] = getKeys(mergeObjects(base, page));
    });
    const reviewPath = path.join(__dirname, "translation-review.json");
    const review = fs.existsSync(reviewPath)
        ? JSON.parse(fs.readFileSync(reviewPath, "utf8"))
        : {};
    const preservedDynamic = new Set((review.preserveOriginalDynamic || []).map(function (entry) {
        return entry.file + "|" + entry.text;
    }));

    const reference = dictionaries.fr;
    const frenchValues = new Set(Object.values(reference));
    const keyByFrenchValue = Object.create(null);
    Object.keys(reference).forEach(function (key) {
        keyByFrenchValue[reference[key]] = key;
    });
    const referenceKeys = new Set();
    const dynamicUiText = [];
    const files = walk(root).filter(function (file) {
        return !ignoredFiles.has(path.relative(root, file).replace(/\\/g, "/"));
    });
    const pageReports = [];
    const fragmentReports = [];
    const unchangedFrenchByLocale = Object.create(null);
    locales.filter(function (locale) { return locale !== "fr"; }).forEach(function (locale) {
        unchangedFrenchByLocale[locale] = [];
    });
    files.forEach(function (file) {
        const source = fs.readFileSync(file, "utf8");
        const relative = path.relative(root, file).replace(/\\/g, "/");
        const keyPattern = /data-i18n(?:-[\w-]+)?\s*=\s*["']([^"']+)["']|LumesysI18n\.t\s*\(\s*["']([^"']+)["']|LumesysI18n\.setText\s*\(\s*[^,]+,\s*["']([^"']+)["']|LumesysI18n\.setAttribute\s*\(\s*[^,]+,\s*["'][^"']+["']\s*,\s*["']([^"']+)["']|tUi\s*\(\s*["']([^"']+)["']/g;
        let match;
        while ((match = keyPattern.exec(source))) {
            referenceKeys.add(match[1] || match[2] || match[3] || match[4] || match[5]);
        }
        const conditionalKeyPattern = /(?:LumesysI18n\.t|tUi)\s*\([\s\S]{0,160}?["']([a-zA-Z][\w-]*(?:\.[\w-]+)+)["']/g;
        while ((match = conditionalKeyPattern.exec(source))) referenceKeys.add(match[1]);
        const dynamicPattern = /(?:\.textContent|\.placeholder|\.title)\s*=\s*['"`]([^'"`]{2,})['"`]|(?:alert|confirm)\s*\(\s*['"`]([^'"`]{2,})['"`]/g;
        while ((match = dynamicPattern.exec(source))) {
            const text = (match[1] || match[2]).trim();
            const escapedText = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const keyedFallback = new RegExp(
                "LumesysI18n\\.setText\\s*\\([^)]{0,500}['\"]" + escapedText + "['\"][^)]{0,100}\\)"
            ).test(source);
            if (text && !/[<>${}]/.test(text) && !keyedFallback) {
                dynamicUiText.push({ file: relative, text: text.slice(0, 160) });
            }
        }
        if (file.endsWith(".html") && !ignoredFiles.has(relative)) {
            const isDocument = /<html\b/i.test(source) && /<head\b/i.test(source);
            const unkeyed = collectUnkeyedUiText(source);
            const visibleTexts = collectVisibleTextNodes(source);
            const unkeyedVisible = Array.from(new Set(visibleTexts.filter(function (text) {
                return !frenchValues.has(text);
            })));
            const entry = {
                file: relative,
                visibleTextNodes: visibleTexts.length,
                uniqueVisibleTexts: new Set(visibleTexts).size,
                unkeyedVisibleTexts: unkeyedVisible.length,
                unkeyedVisibleSamples: unkeyedVisible.slice(0, 12),
                unkeyedUiTexts: unkeyed.length,
                unkeyedUiTextSamples: unkeyed.slice(0, 8),
                unkeyedUiTextValues: unkeyed
            };
            if (isDocument) {
                pageReports.push(Object.assign({ page: relative }, entry));
            } else {
                fragmentReports.push(entry);
            }

            Array.from(new Set(visibleTexts)).forEach(function (text) {
                const key = keyByFrenchValue[text];
                if (!key) return;
                locales.filter(function (locale) { return locale !== "fr"; }).forEach(function (locale) {
                    if (dictionaries[locale][key] === text) {
                        unchangedFrenchByLocale[locale].push({
                            file: relative,
                            key: key,
                            text: text
                        });
                    }
                });
            });
        }
    });

    const implicitlyUsedKeys = new Set(referenceKeys);
    files.forEach(function (file) {
        const source = fs.readFileSync(file, "utf8");
        const visibleSource = source
            .replace(/<!--[\s\S]*?-->/g, "")
            .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
            .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
        const textNodes = visibleSource.match(/>([^<>]+)</g) || [];
        textNodes.forEach(function (match) {
            const text = match.slice(1, -1).replace(/&(?:nbsp|#160);/gi, " ").trim();
            Object.keys(reference).forEach(function (key) {
                if (reference[key] === text) implicitlyUsedKeys.add(key);
            });
        });
        dynamicUiText.forEach(function (entry) {
            const matchingKeys = Object.keys(reference).filter(function (key) {
                return reference[key] === entry.text;
            });
            matchingKeys.forEach(function (key) { implicitlyUsedKeys.add(key); });
        });
    });
    const report = {
        localeKeys: {},
        explicitReferenceKeys: referenceKeys.size,
        referencedKeysMissingFromFrench: Array.from(referenceKeys).filter(function (key) {
            return typeof reference[key] !== "string";
        }).sort(),
        unusedFrenchKeys: Object.keys(reference).filter(function (key) {
            return !implicitlyUsedKeys.has(key);
        }).sort(),
        newReferenceKeys: [],
        newUnkeyedUiTexts: [],
        newUnkeyedDynamicUiTexts: [],
        unkeyedDynamicUiTexts: dynamicUiText.filter(function (entry) {
            return !preservedDynamic.has(entry.file + "|" + entry.text);
        }),
        preservedOriginalDynamicTexts: dynamicUiText.filter(function (entry) {
            return preservedDynamic.has(entry.file + "|" + entry.text);
        }),
        emptyTranslationsByLocale: {},
        locales: {},
        unkeyedVisibleTextTotal: pageReports.concat(fragmentReports).reduce(function (sum, file) {
            return sum + file.unkeyedVisibleTexts;
        }, 0),
        unkeyedVisibleTextByPage: pageReports.map(function (page) {
            return {
                page: page.page,
                visibleTextNodes: page.visibleTextNodes,
                uniqueVisibleTexts: page.uniqueVisibleTexts,
                unkeyedVisibleTexts: page.unkeyedVisibleTexts,
                samples: page.unkeyedVisibleSamples
            };
        }),
        fragmentHtml: {
            total: fragmentReports.length,
            files: fragmentReports.map(function (fragment) {
                return {
                    file: fragment.file,
                    visibleTextNodes: fragment.visibleTextNodes,
                    uniqueVisibleTexts: fragment.uniqueVisibleTexts,
                    unkeyedVisibleTexts: fragment.unkeyedVisibleTexts,
                    samples: fragment.unkeyedVisibleSamples.slice(0, 5)
                };
            })
        },
        unchangedFrenchCandidatesByLocale: unchangedFrenchByLocale,
        needsLinguisticReviewByLocale: {},
        unkeyedUiTextTotal: pageReports.reduce(function (sum, page) {
            return sum + page.unkeyedUiTexts;
        }, 0),
        pagesWithUnkeyedUiText: pageReports.filter(function (page) {
            return page.unkeyedUiTexts > 0 || page.unkeyedVisibleTexts > 0;
        }).sort(function (a, b) { return b.unkeyedUiTexts - a.unkeyedUiTexts; })
    };

    locales.forEach(function (locale) {
        const translatedKeys = dictionaries[locale];
        const missing = Object.keys(reference).filter(function (key) {
            return typeof translatedKeys[key] !== "string" || !translatedKeys[key].trim();
        });
        const empty = Object.keys(translatedKeys).filter(function (key) {
            return typeof translatedKeys[key] === "string" && !translatedKeys[key].trim();
        });
        report.localeKeys[locale] = Object.keys(translatedKeys).length;
        report.emptyTranslationsByLocale[locale] = empty;
        report.locales[locale] = {
            available: Object.keys(reference).length - missing.length,
            missing: missing.length,
            missingKeys: missing
        };
    });

    report.needsLinguisticReviewByLocale = review.needsReview || {};

    const baselinePath = path.join(__dirname, "translation-baseline.json");
    const baseline = fs.existsSync(baselinePath)
        ? JSON.parse(fs.readFileSync(baselinePath, "utf8"))
        : {};
    const baselineKeys = new Set(baseline.referenceKeys || []);
    const baselineTexts = new Set(baseline.unkeyedUiTexts || []);
    const baselineDynamicTexts = new Set(baseline.dynamicUiTexts || []);
    report.newReferenceKeys = Array.from(referenceKeys).filter(function (key) {
        return !baselineKeys.has(key);
    }).sort();
    const currentUnkeyedTexts = pageReports.flatMap(function (page) {
        return page.unkeyedUiTextValues.map(function (text) {
            return page.page + "|" + text;
        });
    });
    report.newUnkeyedUiTexts = currentUnkeyedTexts.filter(function (text) {
        return !baselineTexts.has(text);
    });
    const currentDynamicTexts = dynamicUiText.filter(function (entry) {
        return !preservedDynamic.has(entry.file + "|" + entry.text);
    }).map(function (entry) {
        return entry.file + "|" + entry.text;
    });
    report.newUnkeyedDynamicUiTexts = currentDynamicTexts.filter(function (text) {
        return !baselineDynamicTexts.has(text);
    });

    if (process.argv.includes("--update-baseline")) {
        fs.writeFileSync(baselinePath, JSON.stringify({
            referenceKeys: Array.from(referenceKeys).sort(),
            unkeyedUiTexts: currentUnkeyedTexts.sort(),
            dynamicUiTexts: currentDynamicTexts.sort()
        }, null, 2) + "\n");
        report.baselineUpdated = path.relative(root, baselinePath).replace(/\\/g, "/");
    }
    report.pagesWithUnkeyedUiText.forEach(function (page) {
        delete page.unkeyedUiTextValues;
    });

    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (report.referencedKeysMissingFromFrench.length || Object.values(report.locales).some(function (item) {
        return item.missing > 0;
    })) {
        process.exitCode = 1;
    }
}

main();
