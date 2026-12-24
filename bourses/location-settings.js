export const classifyGeolocationError = (error) => {
    const code = Number(error?.code);
    if (code === 1) return "permission-denied";
    if (code === 3) return "timeout";
    if (code === 2) return "position-unavailable";
    return "unknown";
};

export const getLocationSettingsBridge = (win = window) =>
    win?.LumesysLocationSettings || win?.lumesysLocationSettings || null;

export const isAndroidAppEnvironment = (win = window) =>
    Boolean(getLocationSettingsBridge(win));

export const getAppPermissionStatus = async (win = window) => {
    const bridge = getLocationSettingsBridge(win);
    if (!bridge || typeof bridge.getPermissionStatus !== "function") return "unknown";
    try {
        const status = await bridge.getPermissionStatus();
        return ["granted", "denied", "prompt", "unknown"].includes(status)
            ? status
            : "unknown";
    } catch {
        return "unknown";
    }
};

export const getDeviceLocationStatus = async (win = window) => {
    const bridge = getLocationSettingsBridge(win);
    if (!bridge) return "unknown";
    try {
        if (typeof bridge.getLocationStatus === "function") {
            const status = await bridge.getLocationStatus();
            return ["enabled", "disabled", "unknown"].includes(status)
                ? status
                : "unknown";
        }
        if (typeof bridge.isLocationEnabled === "function") {
            const enabled = await bridge.isLocationEnabled();
            return enabled === true ? "enabled" : enabled === false ? "disabled" : "unknown";
        }
    } catch {
        return "unknown";
    }
    return "unknown";
};

export const openLocationSettings = async (win, kind) => {
    const bridge = getLocationSettingsBridge(win);
    const methodName = kind === "device"
        ? "openDeviceLocationSettings"
        : "openAppSettings";
    if (!bridge || typeof bridge[methodName] !== "function") return false;
    try {
        await bridge[methodName]();
        return true;
    } catch {
        return false;
    }
};

export const getBrowserLocationGuide = (win = window) => {
    const userAgent = String(win?.navigator?.userAgent || "");
    if (/Android/i.test(userAgent) && /Chrome|CriOS/i.test(userAgent)) {
        return "Dans Chrome Android : ouvrez le menu ⋮ > Paramètres > Paramètres des sites > Localisation, autorisez ce site, puis revenez ici.";
    }
    if (/Android/i.test(userAgent)) {
        return "Dans votre navigateur Android : ouvrez ses paramètres, puis Paramètres des sites > Localisation, autorisez ce site, puis revenez ici.";
    }
    return "Ouvrez les réglages de votre navigateur, puis les paramètres de localisation du site, autorisez ce site et revenez ici.";
};

export const getDeviceLocationGuide = (win = window) => {
    const userAgent = String(win?.navigator?.userAgent || "");
    return /Android/i.test(userAgent)
        ? "Ouvrez les réglages Android, puis Localisation, activez la localisation de l’appareil et revenez ici."
        : "Ouvrez les réglages de localisation de votre appareil, activez la localisation puis revenez ici.";
};
