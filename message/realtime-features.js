import { auth, rtdb } from "../profile/firebase-init.js";
import {
    onChildAdded,
    onDisconnect,
    onValue,
    push,
    ref,
    remove,
    serverTimestamp,
    set
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-database.js";

let activePresenceUid = null;
let unsubscribeConnection = null;

function assertPathSegment(value, label) {
    if (typeof value !== "string" || !value || value.length > 768 || /[.#$\[\]/\u0000-\u001f\u007f]/.test(value)) {
        throw new Error(`${label} n'est pas valide pour un chemin Realtime Database.`);
    }
    return value;
}

function encodeChatKey(chatId) {
    if (typeof chatId !== "string" || !chatId) {
        throw new Error("L'identifiant de conversation est manquant.");
    }
    const bytes = new TextEncoder().encode(chatId);
    let binary = "";
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function reportError(onError, context, error) {
    if (typeof onError === "function") {
        onError(error);
    } else {
        console.error(context, error);
    }
}

function listenWithRetry(path, subscribe, onData, onError) {
    let stopped = false;
    let unsubscribe = () => {};
    let retryTimer = null;
    let lastErrorCode = "";

    function attach() {
        if (stopped) return;
        unsubscribe = subscribe(ref(rtdb, path), (snapshot) => {
            lastErrorCode = "";
            onData(snapshot);
        }, (error) => {
            unsubscribe();
            const errorCode = error && error.code ? error.code : "unknown";
            if (errorCode !== lastErrorCode) {
                reportError(onError, `Écoute RTDB (${path})`, error);
                lastErrorCode = errorCode;
            }
            if (!stopped && retryTimer === null) {
                retryTimer = setTimeout(() => {
                    retryTimer = null;
                    attach();
                }, 5000);
            }
        });
    }

    attach();
    return () => {
        stopped = true;
        if (retryTimer !== null) clearTimeout(retryTimer);
        unsubscribe();
    };
}

export function startPresence(uid, onError) {
    const safeUid = assertPathSegment(uid, "UID");
    if (activePresenceUid === safeUid && unsubscribeConnection) return;

    stopPresence();
    activePresenceUid = safeUid;
    const presenceRef = ref(rtdb, `presence/${safeUid}`);

    unsubscribeConnection = onValue(ref(rtdb, ".info/connected"), async (snapshot) => {
        if (activePresenceUid !== safeUid || snapshot.val() !== true) return;
        try {
            await onDisconnect(presenceRef).set({
                state: "offline",
                lastChanged: serverTimestamp()
            });
            if (activePresenceUid !== safeUid) return;
            await set(presenceRef, {
                state: "online",
                lastChanged: serverTimestamp()
            });
        } catch (error) {
            reportError(onError, "Mise à jour de la présence RTDB", error);
        }
    }, (error) => {
        reportError(onError, "Connexion RTDB", error);
    });
}

export function stopPresence() {
    if (unsubscribeConnection) {
        unsubscribeConnection();
        unsubscribeConnection = null;
    }
    activePresenceUid = null;
}

export async function syncRealtimeAccess(uid, peerUids) {
    const safeUid = assertPathSegment(uid, "UID");
    if (!Array.isArray(peerUids)) throw new Error("La liste des participants RTDB doit être un tableau.");
    const access = {};
    [...new Set(peerUids)].forEach((peerUid) => {
        const safePeerUid = assertPathSegment(peerUid, "UID participant");
        if (safePeerUid !== safeUid) access[safePeerUid] = true;
    });

    await Promise.all([
        set(ref(rtdb, `presenceAccess/${safeUid}`), access),
        set(ref(rtdb, `callAccess/${safeUid}`), access)
    ]);
}

export function observePresence(uid, onStatus, onError) {
    const safeUid = assertPathSegment(uid, "UID");
    return listenWithRetry(`presence/${safeUid}`, onValue, (snapshot) => {
        const state = snapshot.val() && snapshot.val().state;
        onStatus(state === "online" || state === "offline" ? state : "unknown");
    }, onError);
}

export function observeTyping(senderUid, chatId, recipientUid, onTyping, onError) {
    const safeSenderUid = assertPathSegment(senderUid, "UID expéditeur");
    const safeRecipientUid = assertPathSegment(recipientUid, "UID destinataire");
    const chatKey = encodeChatKey(chatId);
    const path = `typing/${safeSenderUid}/${chatKey}/${safeRecipientUid}`;

    return listenWithRetry(path, onValue, (snapshot) => {
        const value = snapshot.val();
        onTyping(Boolean(value && value.active === true));
    }, onError);
}

export async function setTypingStatus(senderUid, chatId, recipientUid, active) {
    const safeSenderUid = assertPathSegment(senderUid, "UID expéditeur");
    const safeRecipientUid = assertPathSegment(recipientUid, "UID destinataire");
    if (!auth.currentUser || auth.currentUser.uid !== safeSenderUid) {
        throw new Error("La session ne correspond pas à l'expéditeur de l'indicateur de saisie.");
    }
    if (typeof active !== "boolean") throw new Error("L'état de saisie doit être booléen.");

    const chatKey = encodeChatKey(chatId);
    const typingRef = ref(rtdb, `typing/${safeSenderUid}/${chatKey}/${safeRecipientUid}`);
    if (!active) {
        await remove(typingRef);
        await onDisconnect(typingRef).cancel();
        return;
    }

    await onDisconnect(typingRef).remove();
    await set(typingRef, {
        active: true,
        updatedAt: serverTimestamp()
    });
}

export async function createCallOffer(calleeUid, media, offerSdp) {
    const callerUid = auth.currentUser && auth.currentUser.uid;
    const safeCallerUid = assertPathSegment(callerUid, "UID appelant");
    const safeCalleeUid = assertPathSegment(calleeUid, "UID appelé");
    if (safeCallerUid === safeCalleeUid) throw new Error("Un utilisateur ne peut pas s'appeler lui-même.");
    if (media !== "audio" && media !== "video") throw new Error("Le type d'appel doit être audio ou vidéo.");
    if (typeof offerSdp !== "string" || !offerSdp || offerSdp.length > 20000) {
        throw new Error("L'offre d'appel est vide ou dépasse la taille autorisée.");
    }

    const callRef = push(ref(rtdb, `calls/${safeCalleeUid}`));
    await set(callRef, {
        callerUid: safeCallerUid,
        calleeUid: safeCalleeUid,
        media,
        offer: { type: "offer", sdp: offerSdp },
        createdAt: serverTimestamp()
    });

    try {
        await onDisconnect(callRef).remove();
    } catch (error) {
        try {
            await remove(callRef);
        } catch (cleanupError) {
            console.error("Nettoyage de l'appel après échec de onDisconnect:", cleanupError);
        }
        throw error;
    }

    return { calleeUid: safeCalleeUid, callId: callRef.key };
}

export function observeIncomingCalls(calleeUid, onCall, onError) {
    const safeCalleeUid = assertPathSegment(calleeUid, "UID appelé");
    return listenWithRetry(`calls/${safeCalleeUid}`, onChildAdded, (snapshot) => {
        const call = snapshot.val();
        if (!call) return;
        onDisconnect(snapshot.ref).remove().catch((error) => {
            reportError(onError, "Nettoyage différé de l'appel", error);
        });
        onCall({ callId: snapshot.key, ...call });
    }, onError);
}

export function observeCallSignals(calleeUid, callId, onSignal, onError) {
    const safeCalleeUid = assertPathSegment(calleeUid, "UID appelé");
    const safeCallId = assertPathSegment(callId, "Identifiant d'appel");
    const path = `calls/${safeCalleeUid}/${safeCallId}/signals`;
    return listenWithRetry(path, onChildAdded, (snapshot) => {
        const signal = snapshot.val();
        if (signal) onSignal({ signalId: snapshot.key, ...signal });
    }, onError);
}

export async function publishCallSignal(calleeUid, callId, type, payload) {
    const senderUid = auth.currentUser && auth.currentUser.uid;
    const safeSenderUid = assertPathSegment(senderUid, "UID expéditeur");
    const safeCalleeUid = assertPathSegment(calleeUid, "UID appelé");
    const safeCallId = assertPathSegment(callId, "Identifiant d'appel");
    const allowedTypes = ["answer", "ice", "reject", "end"];
    if (!allowedTypes.includes(type)) throw new Error("Type de signal d'appel non autorisé.");
    if (typeof payload !== "string") throw new Error("Le contenu du signal d'appel doit être une chaîne.");
    const safePayload = payload;
    if (safePayload.length > 20000) throw new Error("Le signal d'appel dépasse la taille autorisée.");
    if ((type === "answer" || type === "ice") && !safePayload) {
        throw new Error("Le signal d'appel ne peut pas être vide.");
    }
    if ((type === "end" || type === "reject") && safePayload) {
        throw new Error("Un signal de fin ou de refus ne doit pas contenir de charge utile.");
    }

    const signalRef = push(ref(rtdb, `calls/${safeCalleeUid}/${safeCallId}/signals`));
    await set(signalRef, { type, senderUid: safeSenderUid, payload: safePayload });
    return signalRef.key;
}

export async function removeCall(calleeUid, callId) {
    const safeCalleeUid = assertPathSegment(calleeUid, "UID appelé");
    const safeCallId = assertPathSegment(callId, "Identifiant d'appel");
    await remove(ref(rtdb, `calls/${safeCalleeUid}/${safeCallId}`));
}
