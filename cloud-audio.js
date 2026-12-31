import { cloudUrl } from './domain.js';

// Directly fetch cloud audio from its configured URL; this is transport, not auth handling.
export async function fetchCloudAudio(mode, id, fetchImpl = globalThis.fetch) {
    const response = await fetchImpl(cloudUrl(mode, id));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
}
