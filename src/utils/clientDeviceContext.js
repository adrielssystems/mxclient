/**
 * Captures non-invasive forensic browser & hardware context for auction bid/watchlist auditing.
 */
export async function getClientDeviceContext() {
    if (typeof window === 'undefined') return null;

    const ctx = {
        screenResolution: window.screen ? `${window.screen.width}x${window.screen.height}` : null,
        timezone: (() => {
            try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
        })(),
        language: navigator.language || null,
        platform: navigator.userAgentData?.platform || navigator.platform || null,
        platformVersion: null,
        model: null,
    };

    try {
        if (navigator.userAgentData?.getHighEntropyValues) {
            const hints = await Promise.race([
                navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion', 'platform']),
                new Promise((resolve) => setTimeout(() => resolve(null), 250))
            ]);
            if (hints) {
                if (hints.platform) ctx.platform = hints.platform;
                if (hints.platformVersion) ctx.platformVersion = hints.platformVersion;
                if (hints.model) ctx.model = hints.model;
            }
        }
    } catch {
        // Best-effort only
    }

    return ctx;
}
