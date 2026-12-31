import QrScanner from 'qr-scanner';
import { parsePayload, buildSetup, message } from './domain.js';
import { fetchCloudAudio } from './cloud-audio.js';

/* ============================================================
 * SpeechController — Gère la synthèse vocale (Web Speech API)
 * ============================================================ */
class SpeechController {
    #unlocked = false;

    constructor({ lang = 'fr-FR' } = {}) {
        this.lang = lang;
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
        if (this.isSupported) window.speechSynthesis.cancel();
    }

    /**
     * Lit un texte à voix haute.
     * @param {string} text  Texte à prononcer
     * @param {number} rate  Vitesse (1 = normal, 0.7 = 70 %)
     */
    speak(text, rate = 1) {
        if (!this.isSupported) return;
        const clean = String(text ?? '').trim();
        if (!clean) return;

        this.cancel();

        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = this.lang;
        utterance.rate = rate;
        utterance.pitch = 1;
        utterance.volume = 1;

        // iOS a parfois besoin que la boucle d'événements se termine
        // après la fermeture de la caméra avant d'accepter le speak().
        setTimeout(() => window.speechSynthesis.speak(utterance), 50);
    }

    // Même moteur, mêmes paramètres et délai iOS Alpha; séquence les segments sans annulation intermédiaire.
    speakMany(texts, rate = 1) {
        if (!this.isSupported) return;
        const queue = Array.from(texts || []).map(v => String(v ?? '').trim()).filter(Boolean);
        this.cancel();
        const next = () => {
            if (!queue.length) return;
            const utterance = new SpeechSynthesisUtterance(queue.shift());
            utterance.lang = this.lang;
            utterance.rate = rate;
            utterance.pitch = 1;
            utterance.volume = 1;
            utterance.onend = next;
            utterance.onerror = next;
            window.speechSynthesis.speak(utterance);
        };
        setTimeout(next, 50);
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

        this.speech = new SpeechController({ lang: 'fr-FR' });

        this.scanner = new QrScannerController({
            videoEl,
            onResult: (result) => this.handleResult(result),
        });

        /** Vitesse à appliquer au prochain résultat scanné. */
        this.pendingRate = 1;
        this.lastSetup = null;
        this.lastCloud = null;
        this.cloudAudio = new Audio();
        this.cloudAudio.addEventListener('ended', () => { this.lastCloud = this.cloudAudio.src; this.setTransport(false); });
        this.cloudAudio.addEventListener('play', () => this.setTransport(true));
        this.bindTransport();

        // Bouton "Scanner" : ouvre la caméra, lecture à vitesse normale
        scanBtn.addEventListener('click', () => this.startScan(1));

        // Bouton "Réécouter" : relit le texte affiché à vitesse normale
        repetBtn.addEventListener('click', () => this.replay(1));

        // Bouton "Lent" : relit le texte affiché à vitesse lente (0.7)
        slowBtn.addEventListener('click', () => this.replay(0.7));

        // Fermeture de l'overlay caméra
        closeBtn.addEventListener('click', () => this.stopScan());

        // Recalcule la hauteur du textarea après rotation d'écran (iOS)
        window.addEventListener('orientationchange', () => {
            setTimeout(() => this.autoResize(), 100);
        });

        // Nettoyage propre lors de la fermeture de la page
        window.addEventListener('pagehide', () => {
            this.scanner.stop();
            this.speech.cancel();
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

    /* ---------- Scan (bouton Scanner) ---------- */
    async startScan(rate) {
        // 🔑 Déverrouille la synthèse vocale PENDANT le geste utilisateur
        this.speech.unlock();

        // Mémorise la vitesse à appliquer au résultat qui arrivera
        this.pendingRate = rate;

        if (!(await QrScannerController.hasCamera())) {
            alert("Aucune caméra détectée sur cet appareil.");
            return;
        }

        this.overlayEl.classList.remove('hidden');
        this.overlayEl.setAttribute('aria-hidden', 'false');

        try {
            await this.scanner.start();
        } catch (err) {
            console.error('Erreur caméra :', err);
            alert(
                "Impossible d'accéder à la caméra.\n" +
                "Vérifiez que la page est bien servie en HTTPS " +
                "et que l'autorisation caméra est accordée."
            );
            this.stopScan();
        }
    }

    stopScan() {
        this.scanner.stop();
        this.overlayEl.classList.add('hidden');
        this.overlayEl.setAttribute('aria-hidden', 'true');
    }

    /* ---------- Relecture (boutons Réécouter / Lent) ---------- */
    /**
     * Relit le texte déjà présent dans le textarea, sans ouvrir la caméra.
     * @param {number} rate  Vitesse de lecture (1 = normal, 0.7 = lent)
     */
    replay(rate) {
        // Le clic utilisateur suffit à autoriser la lecture sur iOS
        this.speech.unlock();

        const sequence = this.lastSetup?.to_pronounce || [this.resultEl.value.trim()];
        if (!sequence.some(text => String(text).trim())) {
            alert("Aucun texte à relire.");
            return;
        }
        this.speech.speakMany(sequence, rate);
    }

    bindTransport() {
        const back = document.getElementById('back2sBtn');
        const toggle = document.getElementById('playPauseBtn');
        const forward = document.getElementById('foward2sBtn');
        back?.addEventListener('click', () => { this.cloudAudio.currentTime = Math.max(0, this.cloudAudio.currentTime - 2); });
        forward?.addEventListener('click', () => { this.cloudAudio.currentTime = Math.min(this.cloudAudio.duration || Infinity, this.cloudAudio.currentTime + 2); });
        toggle?.addEventListener('click', () => {
            if (this.cloudAudio.paused) this.cloudAudio.play(); else this.cloudAudio.pause();
            const imgs = toggle.querySelectorAll('img');
            if (imgs.length > 1) { imgs[0].hidden = !this.cloudAudio.paused; imgs[1].hidden = this.cloudAudio.paused; }
        });
    }

    async playCloud(item) {
        const blob = await fetchCloudAudio(item.mode, item.id);
        const objectUrl = URL.createObjectURL(blob);
        this.cloudAudio.pause();
        if (this.lastCloud && this.lastCloud.startsWith('blob:')) URL.revokeObjectURL(this.lastCloud);
        this.lastCloud = objectUrl;
        this.cloudAudio.src = objectUrl;
        await this.cloudAudio.play();
        this.setTransport(true);
    }

    setTransport(visible) {
        const controls = document.querySelector('.transport-controls');
        if (controls) controls.hidden = !visible;
    }

    /* ---------- Résultat d'un scan ---------- */
    handleResult(result) {
        this.autoResize();
        this.stopScan();
        try {
            const item = parsePayload(result.data);
            if (item.kind === 'cloud') {
                this.resultEl.value = message('drive', 'fr');
                this.autoResize();
                this.lastSetup = null;
                this.playCloud(item).catch(err => {
                    console.error('Erreur audio cloud :', err);
                    this.resultEl.value = message('error', 'fr');
                    this.autoResize();
                    alert(`Lecture cloud indisponible : ${err.message}`);
                });
                return;
            }
            const setup = buildSetup(item);
            this.lastSetup = setup;
            this.resultEl.value = setup.to_show;
            this.autoResize();
            this.speech.speakMany(setup.to_pronounce, this.pendingRate);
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
