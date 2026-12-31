import { cloudUrl } from './domain.js';

// Worker Cloudflare déjà utilisé pour Google Drive. La route /ls/{UUID}
// est assurée par ce même Worker (GET) : pas de téléchargement direct La Suite.
const WORKER_BASE = 'https://mael-gdrive-audio.mael-phrase.workers.dev';

/**
 * Construit l’URL du fournisseur audio.
 * Drive conserve son endpoint historique; La Suite passe par le Worker existant.
 * Nextcloud reste explicitement non configuré via cloudUrl().
 */
export function cloudAudioUrl(mode, id) {
    if (!id) throw new Error("L'identifiant cloud non vide est requis.");
    if (mode === 'ls') {
        return `${WORKER_BASE}/ls/${encodeURIComponent(id)}`;
    }
    return cloudUrl(mode, id);
}

/** Télécharge un Blob audio depuis l’URL cloud correspondant au mode. */
export async function fetchCloudAudio(mode, id, fetchImpl = globalThis.fetch) {
    const response = await fetchImpl(cloudAudioUrl(mode, id), { method: 'GET' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
}
