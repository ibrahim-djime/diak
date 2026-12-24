const STORAGE_KEY = "lumesys.locationReminder.v1";
const SESSION_KEY = "lumesys.locationReminderShown.v1";
const DAY = 24 * 60 * 60 * 1000;
const MAX_INTERVAL = 30 * DAY;

const defaultState = () => ({
    permissionState: "never-requested",
    lastAttemptAt: null,
    remindersShown: 0,
    multiplier: 1,
    nextReminderAt: null,
    authorized: false
});

const normalizeState = (value) => {
    const base = defaultState();
    if (!value || typeof value !== "object") return base;
    return {
        permissionState: typeof value.permissionState === "string"
            ? value.permissionState
            : base.permissionState,
        lastAttemptAt: Number.isFinite(value.lastAttemptAt) ? value.lastAttemptAt : null,
        remindersShown: Number.isFinite(value.remindersShown) && value.remindersShown >= 0
            ? Math.floor(value.remindersShown)
            : 0,
        multiplier: Number.isFinite(value.multiplier) && value.multiplier >= 1
            ? value.multiplier
            : 1,
        nextReminderAt: Number.isFinite(value.nextReminderAt) ? value.nextReminderAt : null,
        authorized: value.authorized === true
    };
};

export const getReminderInterval = (remindersShown) => {
    const interval = DAY * Math.pow(2, Math.max(0, remindersShown));
    return Math.min(interval, MAX_INTERVAL);
};

export const loadLocationReminderState = (storage = window.localStorage) => {
    try {
        return normalizeState(JSON.parse(storage.getItem(STORAGE_KEY)));
    } catch {
        return defaultState();
    }
};

export const saveLocationReminderState = (state, storage = window.localStorage) => {
    const normalized = normalizeState(state);
    try {
        storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
        return normalized;
    }
    return normalized;
};

export const initializeLocationReminder = (
    state,
    now = Date.now(),
    storage = window.localStorage
) => {
    if (state.authorized || state.nextReminderAt !== null) return state;
    return saveLocationReminderState({
        ...state,
        nextReminderAt: now + getReminderInterval(0)
    }, storage);
};

export const recordLocationAttempt = (
    state,
    permissionState,
    now = Date.now(),
    storage = window.localStorage
) => {
    if (state.authorized) return state;
    const nextReminderAt = state.remindersShown === 0
        ? now + getReminderInterval(0)
        : state.nextReminderAt;
    return saveLocationReminderState({
        ...state,
        permissionState,
        lastAttemptAt: now,
        nextReminderAt
    }, storage);
};

export const recordLocationAuthorized = (
    state,
    now = Date.now(),
    storage = window.localStorage
) => saveLocationReminderState({
    ...state,
    permissionState: "granted",
    lastAttemptAt: now,
    authorized: true,
    nextReminderAt: null
}, storage);

export const isLocationReminderDue = (
    state,
    now = Date.now(),
    sessionStorageRef = window.sessionStorage
) => {
    if (state.authorized || state.permissionState === "granted" ||
        state.nextReminderAt === null || now < state.nextReminderAt) {
        return false;
    }
    try {
        return sessionStorageRef.getItem(SESSION_KEY) !== "1";
    } catch {
        return true;
    }
};

export const recordLocationReminderShown = (
    state,
    now = Date.now(),
    sessionStorageRef = window.sessionStorage,
    storage = window.localStorage
) => {
    const remindersShown = state.remindersShown + 1;
    const nextInterval = getReminderInterval(remindersShown);
    const updated = saveLocationReminderState({
        ...state,
        remindersShown,
        multiplier: Math.min(Math.pow(2, remindersShown), 30),
        nextReminderAt: now + nextInterval
    }, storage);
    try {
        sessionStorageRef.setItem(SESSION_KEY, "1");
    } catch {
        // The durable schedule remains usable when session storage is unavailable.
    }
    return updated;
};
