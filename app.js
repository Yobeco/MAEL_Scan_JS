import QrScanner from 'qr-scanner';
import { parsePayload, buildSetup, message, runDicterSequence } from './domain.js';
import { fetchCloudAudio } from './cloud-audio.js';
import { TABLES } from './tables.js';

/* ============================================================
 * SpeechController — Gère la synthèse vocale (Web Speech API)
 * ============================================================ */
function browserSpeechLang(lang) {
    const requested = String(lang ?? '').trim();
    if (!requested) return 'fr-FR';

    // setup.settings.lang utilise le code TTS source; la colonne [2] de
    // lang_tts fournit le tag BCP 47 destiné aux moteurs vocaux navigateur.
    const rows = Object.values(TABLES.lang_tts);
    const row = rows.find(entry => entry[2] === requested) ||
        rows.find(entry => entry[1] === requested);
    const tag = row?.[2];
    if (!tag) return 'fr-FR';
    try {
        return Intl.getCanonicalLocales(tag)[0] || 'fr-FR';
    } catch {
        return 'fr-FR';
    }
}

class SpeechController {
    #unlocked = false;
    #sequence = 0;
    #timer = null;
    #pendingResolvers = new Set();

    constructor({ lang = 'fr-FR' } = {}) {
        this.lang = browserSpeechLang(lang);
    }

    get isSupported() {
        return 'speechSynthesis' in window;
    }

    /**
     * Déverrouille l'API sur iOS. À appeler pendant un geste utilisateur
     * (clic), sinon les lectures suivantes seront bloquées.
     */
    unlock() {
        if (this.#unlocked || !this.isSupported) return;
        const silent = new SpeechSynthesisUtterance(' ');
        silent.volume = 0;
        silent.rate = 10;
        window.speechSynthesis.speak(silent);
        this.#unlocked = true;
    }

    cancel() {
        this.#sequence += 1;
        if (this.#timer !== null) { clearTimeout(this.#timer); this.#timer = null; }
        for (const resolve of [...this.#pendingResolvers]) resolve(false);
        if (this.isSupported) window.speechSynthesis.cancel();
    }

    /**
     * Lit un texte à voix haute.
     * @param {string} text  Texte à prononcer
     * @param {number} rate  Vitesse (1 = normal, 0.7 = 70 %)
     */
    speak(text, rate = 1, lang = this.lang) {
        if (!this.isSupported) return;
        const clean = String(text ?? '').trim();
        if (!clean) return;

        this.cancel();
        const sequence = this.#sequence;

        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = browserSpeechLang(lang);
        utterance.rate = rate;
        utterance.pitch = 1;
        utterance.volume = 1;

        // iOS a parfois besoin que la boucle d'événements se termine
        // après la fermeture de la caméra avant d'accepter le speak().
        this.#timer = setTimeout(() => {
            this.#timer = null;
            if (sequence === this.#sequence) window.speechSynthesis.speak(utterance);
        }, 50);
    }

    // Dicter applique les pauses après chaque lecture normale, y compris le dernier groupe.
    speakDicter(spokenGroups, originalGroups, slow = false, lang = 'fr') {
        if (!this.isSupported) return;
        this.cancel();
        const sequence = this.#sequence;
        const current = () => sequence === this.#sequence;
        const wait = (ms) => new Promise((resolve) => {
            let timer;
            const finish = (value) => {
                if (!this.#pendingResolvers.delete(cancel)) return;
                clearTimeout(timer);
                resolve(value);
            };
            const cancel = () => finish(false);
            this.#pendingResolvers.add(cancel);
            timer = setTimeout(() => finish(current()), ms);
        });
        const speak = (text, rate) => new Promise((resolve) => {
            if (!current()) return resolve(false);
            const utterance = new SpeechSynthesisUtterance(String(text ?? '').trim());
            utterance.lang = browserSpeechLang(lang);
            utterance.rate = rate;
            utterance.pitch = 1;
            utterance.volume = 1;
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                this.#pendingResolvers.delete(cancel);
                resolve(value);
            };
            const cancel = () => finish(false);
            this.#pendingResolvers.add(cancel);
            utterance.onend = () => finish(current());
            utterance.onerror = () => finish(false);
            if (current()) window.speechSynthesis.speak(utterance);
            else finish(false);
        });
        // Conserve la petite temporisation iOS déjà utilisée par les lectures ordinaires.
        wait(50).then((ready) => {
            if (ready && current()) {
                runDicterSequence({ spokenGroups, originalGroups, slow, speak, wait, isCurrent: current });
            }
        });
    }

    // Même moteur, mêmes paramètres et délai iOS Alpha; séquence les segments sans annulation intermédiaire.
    speakMany(texts, rate = 1, cancelCurrent = true, lang = 'fr') {
        if (!this.isSupported) return;
        const queue = Array.from(texts || []).map(v => String(v ?? '').trim()).filter(Boolean);
        if (cancelCurrent) this.cancel();
        const sequence = this.#sequence;
        const next = () => {
            if (sequence !== this.#sequence || !queue.length) return;
            const utterance = new SpeechSynthesisUtterance(queue.shift());
            utterance.lang = browserSpeechLang(lang);
            utterance.rate = rate;
            utterance.pitch = 1;
            utterance.volume = 1;
            utterance.onend = next;
            utterance.onerror = next;
            window.speechSynthesis.speak(utterance);
        };
        this.#timer = setTimeout(() => {
            this.#timer = null;
            if (sequence === this.#sequence) next();
        }, 50);
    }
}

/* ============================================================
 * QrScannerController — Encapsule Nimiq qr-scanner
 * ============================================================ */
class QrScannerController {
    constructor({ videoEl, onResult }) {
        this.scanner = new QrScanner(videoEl, onResult, {
            preferredCamera: 'environment',
            highlightScanRegion: true,
            highlightCodeOutline: true,
            returnDetailedScanResult: true,
            workerPath: 'https://cdn.jsdelivr.net/npm/qr-scanner@1.4.2/qr-scanner-worker.min.js',
            maxScansPerSecond: 10,
        });
    }

    static hasCamera() {
        return QrScanner.hasCamera();
    }

    start() {
        return this.scanner.start();
    }

    stop() {
        this.scanner.stop();
    }
}

/* ============================================================
 * ScanApp — Orchestre le DOM, le scanner et la synthèse vocale
 * ============================================================ */
class ScanApp {
    /**
     * @param {object} cfg
     * @param {HTMLTextAreaElement} cfg.resultEl
     * @param {HTMLElement}         cfg.overlayEl
     * @param {HTMLVideoElement}    cfg.videoEl
     * @param {HTMLButtonElement}   cfg.closeBtn
     * @param {HTMLButtonElement}   cfg.scanBtn    // ouvre la caméra (lecture normale)
     * @param {HTMLButtonElement}   cfg.repetBtn   // relit le texte à vitesse normale
     * @param {HTMLButtonElement}   cfg.slowBtn    // relit le texte à vitesse lente (0.7)
     */
    constructor({ resultEl, overlayEl, videoEl, closeBtn, scanBtn, repetBtn, slowBtn }) {
        this.resultEl = resultEl;
        this.overlayEl = overlayEl;
        this.repetBtn = repetBtn;
        this.slowBtn = slowBtn;
        // Keep the exact enabled inline appearance (if any) and make the
        // disabled state visible even though the controls are image-only.
        this.replayControlStyles = new Map([repetBtn, slowBtn].map((button) => [button, {
            opacity: button.style.opacity,
            filter: button.style.filter,
            cursor: button.style.cursor,
            pointerEvents: button.style.pointerEvents,
            tabindex: button.getAttribute('tabindex'),
            nativeDisabled: 'disabled' in button,
        }]));
        this.replayEnabled = { normal: false, slow: false };
        this.setReplayControls(false, false);

        this.speech = new SpeechController({ lang: 'fr-FR' });

        this.scanner = new QrScannerController({
            videoEl,
            onResult: (result) => this.handleResult(result),
        });

        /** Vitesse à appliquer au prochain résultat scanné. */
        this.pendingRate = 1;
        this.lastAction = null; // { kind: 'tts', setup } ou { kind: 'cloud', item, objectUrl }
        this.operationId = 0;
        this.activeScanToken = null;
        this.cloudAudio = new Audio();
        this.cloudPlaybackOperation = null;
        this.cloudAudio.addEventListener('ended', () => {
            const operation = this.cloudPlaybackOperation;
            if (!this.isCurrentCloudPlayback(operation) || !this.cloudAudio.ended) return;
            this.setTransport(false);
            this.cloudPlaybackOperation = null;
        });
        this.cloudAudio.addEventListener('play', () => {
            const operation = this.cloudPlaybackOperation;
            if (this.isCurrentCloudPlayback(operation) && !this.cloudAudio.paused) {
                this.setTransport(true, true);
            }
        });
        this.cloudAudio.addEventListener('pause', () => {
            const operation = this.cloudPlaybackOperation;
            if (this.isCurrentCloudPlayback(operation) && this.cloudAudio.paused && !this.cloudAudio.ended) {
                this.setTransport(true, false);
            }
        });
        this.cloudAudio.addEventListener('error', () => {
            const operation = this.cloudPlaybackOperation;
            if (this.isCurrentCloudPlayback(operation)) {
                this.handleCloudPlayFailure(operation, this.cloudAudio.error || new Error('Erreur média'));
            }
        });
        this.bindTransport();
        this.setTransport(false);

        // Bouton "Scanner" : ouvre la caméra, lecture à vitesse normale
        scanBtn.addEventListener('click', () => this.startScan(1));

        // Bouton "Réécouter" : relit le texte affiché à vitesse normale
        repetBtn.addEventListener('click', () => {
            if (this.replayEnabled.normal) this.replay(1);
        });

        // Bouton "Lent" : relit le texte affiché à vitesse lente (0.7)
        slowBtn.addEventListener('click', () => {
            if (this.replayEnabled.slow) this.replay(0.7);
        });

        // Fermeture de l'overlay caméra
        closeBtn.addEventListener('click', () => this.stopScan());

        // Recalcule la hauteur du textarea après rotation d'écran (iOS)
        window.addEventListener('orientationchange', () => {
            setTimeout(() => this.autoResize(), 100);
        });

        // Nettoyage propre lors de la fermeture de la page
        window.addEventListener('pagehide', () => {
            this.operationId += 1;
            this.activeScanToken = null;
            this.cloudPlaybackOperation = null;
            this.setTransport(false);
            this.scanner.stop();
            this.speech.cancel();
            this.cloudAudio.pause();
            this.releaseCloudUrl();
        });

        // Ajustement initial
        this.autoResize();
    }

    /* ---------- Textarea ---------- */
    autoResize() {
        const el = this.resultEl;
        el.style.height = 'auto';
        el.style.height = el.scrollHeight + 'px';
    }

    setReplayControls(normalEnabled, slowEnabled) {
        this.replayEnabled.normal = Boolean(normalEnabled);
        this.replayEnabled.slow = Boolean(slowEnabled);
        this.setReplayControl(this.repetBtn, this.replayEnabled.normal);
        this.setReplayControl(this.slowBtn, this.replayEnabled.slow);
    }

    setReplayControl(button, enabled) {
        const original = this.replayControlStyles.get(button);
        if (!original) return;

        // Native controls receive the actual disabled state; generic elements
        // also get keyboard/pointer suppression and a handler-level guard.
        if (original.nativeDisabled) button.disabled = !enabled;
        button.setAttribute('aria-disabled', String(!enabled));
        if (!original.nativeDisabled) {
            if (enabled) {
                if (original.tabindex === null) button.removeAttribute('tabindex');
                else button.setAttribute('tabindex', original.tabindex);
            } else {
                button.setAttribute('tabindex', '-1');
            }
            button.style.pointerEvents = enabled ? original.pointerEvents : 'none';
        }

        // No disabled selector exists in the shipped CSS. These temporary
        // inline cues affect only disabled controls and restore exact values.
        button.style.opacity = enabled ? original.opacity : '0.42';
        button.style.filter = enabled ? original.filter : 'grayscale(1)';
        button.style.cursor = enabled ? original.cursor : 'not-allowed';
    }

    /* ---------- Scan (bouton Scanner) ---------- */
    beginOperation() {
        this.operationId += 1;
        this.activeScanToken = null;
        this.scanner.stop();
        this.speech.cancel();
        // Invalider avant pause(): son événement peut être asynchrone et obsolète.
        this.cloudPlaybackOperation = null;
        this.setTransport(false);
        this.cloudAudio.pause();
        this.setReplayControls(false, false);
        return this.operationId;
    }

    releaseCloudUrl() {
        const action = this.lastAction;
        if (action?.kind === 'cloud' && action.objectUrl) {
            if (this.cloudAudio.src === action.objectUrl) this.cloudAudio.removeAttribute('src');
            URL.revokeObjectURL(action.objectUrl);
            action.objectUrl = null;
        }
    }

    /* ---------- Scan (bouton Scanner) ---------- */
    async startScan(rate) {
        const operation = this.beginOperation();
        // Après l’annulation de l’opération précédente, dans le même geste iOS.
        this.speech.unlock();
        this.pendingRate = rate;
        this.activeScanToken = operation;

        try {
            if (!(await QrScannerController.hasCamera())) {
                if (operation === this.operationId) {
                    this.activeScanToken = null;
                    alert("Aucune caméra détectée sur cet appareil.");
                }
                return;
            }
            if (operation !== this.operationId) return;
            this.overlayEl.classList.remove('hidden');
            this.overlayEl.setAttribute('aria-hidden', 'false');
            await this.scanner.start();
            if (operation !== this.operationId) this.scanner.stop();
        } catch (err) {
            if (operation !== this.operationId) return;
            console.error('Erreur caméra :', err);
            alert(
                "Impossible d'accéder à la caméra.\n" +
                "Vérifiez que la page est bien servie en HTTPS " +
                "et que l'autorisation caméra est accordée."
            );
            this.stopScan();
        }
    }

    stopScan(invalidate = true) {
        if (invalidate) {
            this.beginOperation();
            this.activeScanToken = null;
        }
        this.scanner.stop();
        this.overlayEl.classList.add('hidden');
        this.overlayEl.setAttribute('aria-hidden', 'true');
    }

    /* ---------- Relecture (boutons Répéter / Lent) ---------- */
    replay(rate) {
        const action = this.lastAction;
        if (!action) {
            alert("Aucun texte à relire.");
            return;
        }
        if (action.kind === 'cloud' && (!action.objectUrl || rate !== 1)) {
            // Aucun téléchargement de remplacement : attendre le Blob, et pas de mode lent Cloud.
            return;
        }
        const operation = this.beginOperation();
        // Après l’annulation, sans quitter le gestionnaire synchrone du clic.
        this.speech.unlock();
        if (action.kind === 'cloud') {
            this.setReplayControls(true, false);
            // Réutiliser exactement le Blob MP3 obtenu au scan : aucun nouveau fetch,
            // et repartir du début même si le lecteur était en pause ou en fin.
            this.playCloudBlob(action, operation, true).catch(err => {
                if (operation !== this.operationId) return;
                console.error('Erreur audio cloud :', err);
                alert(`Lecture cloud indisponible : ${err.message}`);
            });
            return;
        }
        if (action.kind === 'tts') {
            this.setReplayControls(true, true);
            if (action.setup.mode === 'dicter' && Array.isArray(action.setup.list_gds)) {
                this.speech.speakDicter(action.setup.to_pronounce, action.setup.list_gds, rate === 0.7, action.setup.settings?.lang ?? 'fr');
            } else {
                this.speech.speakMany(action.setup.to_pronounce, rate, true, action.setup.settings?.lang ?? 'fr');
            }
        }
    }

    isCurrentCloudPlayback(operation) {
        return operation !== null && operation === this.operationId &&
            operation === this.cloudPlaybackOperation && this.lastAction?.kind === 'cloud';
    }

    bindTransport() {
        const back = document.getElementById('back2sBtn');
        const toggle = document.getElementById('playPauseBtn');
        const forward = document.getElementById('foward2sBtn');
        back?.addEventListener('click', () => {
            if (!this.isCurrentCloudPlayback(this.cloudPlaybackOperation)) return;
            this.cloudAudio.currentTime = Math.max(0, this.cloudAudio.currentTime - 2);
        });
        forward?.addEventListener('click', () => {
            if (!this.isCurrentCloudPlayback(this.cloudPlaybackOperation)) return;
            this.cloudAudio.currentTime = Math.min(this.cloudAudio.duration || Infinity, this.cloudAudio.currentTime + 2);
        });
        toggle?.addEventListener('click', () => {
            const operation = this.cloudPlaybackOperation;
            if (!this.isCurrentCloudPlayback(operation)) return;
            if (this.cloudAudio.paused) {
                // Do not change the icon optimistically: play() can reject on iOS/Safari.
                this.cloudAudio.play().catch(err => {
                    this.handleCloudPlayFailure(operation, err);
                    alert(`Lecture cloud indisponible : ${err.message}`);
                });
            } else {
                this.cloudAudio.pause();
            }
        });
    }

    handleCloudPlayFailure(operation, err) {
        if (!this.isCurrentCloudPlayback(operation)) return;
        this.cloudPlaybackOperation = null;
        this.setTransport(false);
        console.error('Erreur de reprise audio cloud :', err);
    }

    async playCloud(item, operation, action) {
        const blob = await fetchCloudAudio(item.mode, item.id);
        if (operation !== this.operationId) return; // Réponse réseau périmée.
        const objectUrl = URL.createObjectURL(blob);
        if (operation !== this.operationId) {
            URL.revokeObjectURL(objectUrl);
            return;
        }
        this.releaseCloudUrl();
        action.objectUrl = objectUrl;
        // Le replay normal réutilise ce même object URL; le replay lent n'est pas applicable.
        this.setReplayControls(true, false);
        await this.playCloudBlob(action, operation);
    }

    async playCloudBlob(action, operation, fromUserGesture = false) {
        if (operation !== this.operationId || !action.objectUrl) return;
        if (fromUserGesture && this.speech.isSupported) {
            const utterance = new SpeechSynthesisUtterance(' ');
            utterance.volume = 0;
            utterance.rate = 10;
            window.speechSynthesis.speak(utterance);
        }
        this.cloudAudio.pause();
        this.cloudPlaybackOperation = operation;
        this.cloudAudio.src = action.objectUrl;
        this.cloudAudio.currentTime = 0;
        try {
            await this.cloudAudio.play();
        } catch (err) {
            this.handleCloudPlayFailure(operation, err);
            throw err;
        }
        if (!this.isCurrentCloudPlayback(operation)) return;
        this.setTransport(true, !this.cloudAudio.paused);
    }

    setTransport(visible, playing = false) {
        const controls = document.querySelector('.transport-controls');
        if (controls) {
            controls.hidden = !visible;
            // The author's .transport-controls { display:flex } can override UA [hidden].
            controls.style.display = visible ? '' : 'none';
        }
        const toggle = document.getElementById('playPauseBtn');
        const imgs = toggle?.querySelectorAll('img');
        if (imgs?.length > 1) {
            imgs[0].hidden = Boolean(playing);  // Play.png visible only while paused.
            imgs[1].hidden = !playing;         // Pause.png visible only while playing.
        }
        if (toggle) toggle.setAttribute('aria-label', playing ? 'Mettre en pause' : 'Reprendre la lecture');
    }

    /* ---------- Résultat d'un scan ---------- */
    handleResult(result) {
        const scanToken = this.activeScanToken;
        if (scanToken === null || scanToken !== this.operationId) return;
        this.activeScanToken = null;
        this.stopScan(false);
        const operation = this.beginOperation();
        this.releaseCloudUrl();
        this.lastAction = null;
        this.autoResize();
        try {
            const item = parsePayload(result.data);
            if (item.kind === 'cloud') {
                this.resultEl.value = message('drive', 'fr');
                this.autoResize();
                this.releaseCloudUrl();
                const action = { kind: 'cloud', item, objectUrl: null };
                this.lastAction = action;
                this.playCloud(item, operation, action).catch(err => {
                    if (operation !== this.operationId) return;
                    console.error('Erreur audio cloud :', err);
                    this.resultEl.value = message('error', 'fr');
                    this.autoResize();
                    alert(`Lecture cloud indisponible : ${err.message}`);
                });
                return;
            }
            const setup = buildSetup(item);
            this.releaseCloudUrl();
            this.lastAction = { kind: 'tts', setup };
            this.setReplayControls(true, true);
            this.resultEl.value = setup.to_show;
            this.autoResize();
            if (setup.mode === 'dicter' && Array.isArray(setup.list_gds)) {
                this.speech.speakDicter(setup.to_pronounce, setup.list_gds, this.pendingRate === 0.7, setup.settings?.lang ?? 'fr');
            } else {
                this.speech.speakMany(setup.to_pronounce, this.pendingRate, true, setup.settings?.lang ?? 'fr');
            }
        } catch (err) {
            console.error('Erreur de décodage QR :', err);
            this.resultEl.value = `Erreur : ${err.message}`;
            this.autoResize();
            alert(`Erreur : ${err.message}`);
        }
    }

}

/* ============================================================
 * Bootstrap
 * ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
    new ScanApp({
        resultEl:  document.getElementById('result'),
                overlayEl: document.getElementById('scanner-overlay'),
                videoEl:   document.getElementById('qr-video'),
                closeBtn:  document.getElementById('closeBtn'),
                scanBtn:   document.getElementById('scanBtn'),
                repetBtn:  document.getElementById('RepetBtn'),
                slowBtn:   document.getElementById('SlowBtn'),
    });
});
