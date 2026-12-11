/**
 * Utility to parse User-Agent headers, HTTP Client Hints (Sec-CH-UA-*),
 * and optional client-side device context into structured forensic device info.
 */
export function parseUserAgent(userAgentString, headers = null, clientMeta = null) {
    const ua = typeof userAgentString === 'string' ? userAgentString : '';
    const chPlatform = headers?.get?.('sec-ch-ua-platform')?.replace(/^"|"$/g, '').trim() || '';
    const chPlatformVersion = headers?.get?.('sec-ch-ua-platform-version')?.replace(/^"|"$/g, '').trim() || '';
    const chModel = headers?.get?.('sec-ch-ua-model')?.replace(/^"|"$/g, '').trim() || '';
    const chMobile = headers?.get?.('sec-ch-ua-mobile')?.trim() || '';

    const meta = clientMeta && typeof clientMeta === 'object' ? clientMeta : {};

    let deviceType = 'desktop';
    let isMobile = chMobile === '?1';

    if (/tablet|ipad|playbook|silk/i.test(ua)) {
        deviceType = 'tablet';
        isMobile = true;
    } else if (isMobile || /mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini/i.test(ua)) {
        deviceType = 'mobile';
        isMobile = true;
    }

    // Detect OS with Windows 10 vs 11 distinction via Client Hints platformVersion (>=13 = Win 11)
    let os = 'Unknown';
    const platformHint = String(meta.platform || chPlatform || '').toLowerCase();
    const versionHint = String(meta.platformVersion || chPlatformVersion || '');
    const majorVer = parseInt(versionHint.split('.')[0] || '0', 10);

    if (/windows phone/i.test(ua)) {
        os = 'Windows Phone';
    } else if (platformHint.includes('windows') || /windows nt 10/i.test(ua)) {
        if (majorVer >= 13) os = 'Windows 11';
        else if (majorVer >= 1 && majorVer < 13) os = 'Windows 10';
        else os = 'Windows 10/11';
    } else if (/windows nt 6\.3/i.test(ua)) {
        os = 'Windows 8.1';
    } else if (/windows nt 6\.1/i.test(ua)) {
        os = 'Windows 7';
    } else if (/windows/i.test(ua)) {
        os = 'Windows';
    } else if (platformHint.includes('android') || /android/i.test(ua)) {
        const androidVer = (ua.match(/Android\s+([0-9.]+)/i) || [])[1];
        os = androidVer ? `Android ${androidVer}` : 'Android';
    } else if (/iphone|ipad|ipod/i.test(ua)) {
        const iosVer = (ua.match(/OS\s+([0-9_]+)/i) || [])[1]?.replace(/_/g, '.');
        os = iosVer ? `iOS ${iosVer}` : 'iOS';
    } else if (platformHint.includes('mac') || /macintosh|mac os x/i.test(ua)) {
        os = 'macOS';
    } else if (/cros/i.test(ua)) {
        os = 'Chrome OS';
    } else if (/linux/i.test(ua)) {
        os = 'Linux';
    }

    // Detect Browser
    let browser = 'Unknown';
    if (/edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
    else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
    else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
    else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';
    else if (/trident|msie/i.test(ua)) browser = 'Internet Explorer';

    // Detect Device Model when available
    let model = String(meta.model || chModel || '').trim() || null;
    if (!model) {
        if (/iphone/i.test(ua)) model = 'iPhone';
        else if (/ipad/i.test(ua)) model = 'iPad';
        else if (/macintosh/i.test(ua)) model = 'Mac';
        else {
            const androidModel = ua.match(/Android[^;]*;\s*([^;)]+?)\s*(?:Build\/|\))/i);
            if (androidModel?.[1] && !/^(wv|K|Linux|U)$/i.test(androidModel[1].trim())) {
                model = androidModel[1].trim();
            }
        }
    }

    return {
        deviceType,
        os,
        browser,
        isMobile,
        ...(model ? { model } : {}),
        ...(meta.screenResolution ? { screenResolution: String(meta.screenResolution) } : {}),
        ...(meta.timezone ? { timezone: String(meta.timezone) } : {}),
        ...(meta.language ? { language: String(meta.language) } : {}),
    };
}
