/**
 * news-storage.js
 * Gestion du stockage local des actualités pour la section Information.
 * Les articles collectés sont conservés dans localStorage afin de ne pas
 * relancer une collecte externe à chaque ouverture de page.
 */

class NewsStorage {
    constructor() {
        this.prefix = 'news_';
        let visitorScope = 'anonymous';
        try {
            const visitorId = window.InfoFirestore &&
                typeof window.InfoFirestore.currentVisitorId === 'function'
                ? window.InfoFirestore.currentVisitorId()
                : null;
            if (visitorId) visitorScope = 'user_' + String(visitorId);
        } catch (error) {
            console.warn('Portée du stockage Information indisponible:', error.message);
        }
        const scopedPrefix = this.prefix + visitorScope + '_';
        this.keys = {
            READ_ARTICLES: scopedPrefix + 'read',
            FAVORITES: scopedPrefix + 'favorites',
            PREFERENCES: scopedPrefix + 'prefs',
            LAST_FETCH: scopedPrefix + 'last_fetch',
            ARTICLES: scopedPrefix + 'articles',
            PAGE_CURSOR: scopedPrefix + 'cursor',
            LAST_SYNC: scopedPrefix + 'last_sync'
        };
    }

    readJSON(key, fallback) {
        if (typeof localStorage === 'undefined') return fallback;
        try {
            const value = localStorage.getItem(key);
            if (!value) return fallback;
            return JSON.parse(value);
        } catch (error) {
            console.warn('Lecture localStorage impossible pour', key, error.message);
            return fallback;
        }
    }

    writeJSON(key, value) {
        if (typeof localStorage === 'undefined') return false;
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (error) {
            console.warn('Écriture localStorage impossible pour', key, error.message);
            return false;
        }
    }

    getReadArticles() {
        return this.readJSON(this.keys.READ_ARTICLES, []);
    }

    markAsRead(articleId) {
        const read = this.getReadArticles();
        if (!read.includes(articleId)) {
            read.push(articleId);
            this.writeJSON(this.keys.READ_ARTICLES, read);
        }
    }

    getFavorites() {
        return this.readJSON(this.keys.FAVORITES, []);
    }

    toggleFavorite(articleId) {
        const favs = this.getFavorites();
        const index = favs.indexOf(articleId);
        if (index > -1) {
            favs.splice(index, 1);
        } else {
            favs.push(articleId);
        }
        this.writeJSON(this.keys.FAVORITES, favs);
        return index === -1;
    }

    isFavorite(articleId) {
        return this.getFavorites().includes(articleId);
    }

    savePreferences(prefs) {
        this.writeJSON(this.keys.PREFERENCES, prefs);
    }

    getPreferences() {
        return this.readJSON(this.keys.PREFERENCES, {
            theme: 'light',
            autoRefresh: true,
            refreshInterval: 30,
            showRead: true,
            articlesPerPage: 20
        });
    }

    getArticles() {
        const articles = this.readJSON(this.keys.ARTICLES, []);
        return Array.isArray(articles) ? articles : [];
    }

    saveArticles(articles) {
        const list = Array.isArray(articles) ? articles : [];
        this.writeJSON(this.keys.ARTICLES, list);
        return list;
    }

    setLastFetch(timestamp) {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(this.keys.LAST_FETCH, String(timestamp));
    }

    getLastFetch() {
        if (typeof localStorage === 'undefined') return 0;
        const value = localStorage.getItem(this.keys.LAST_FETCH);
        return value ? Number.parseInt(value, 10) || 0 : 0;
    }

    setPageCursor(cursor) {
        this.writeJSON(this.keys.PAGE_CURSOR, cursor || { offset: 0, hasMore: false });
    }

    getPageCursor() {
        return this.readJSON(this.keys.PAGE_CURSOR, { offset: 0, hasMore: false });
    }

    setLastSync(timestamp) {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(this.keys.LAST_SYNC, String(timestamp));
    }

    getLastSync() {
        if (typeof localStorage === 'undefined') return 0;
        const value = localStorage.getItem(this.keys.LAST_SYNC);
        return value ? Number.parseInt(value, 10) || 0 : 0;
    }

    clear() {
        Object.values(this.keys).forEach(key => {
            localStorage.removeItem(key);
        });
    }
}

if (typeof window !== 'undefined') {
    window.NewsStorage = NewsStorage;
}