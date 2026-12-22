// ============================================================================
// Shared Helpers
// ============================================================================
export function makeConversationKey(a, b) {
    return a < b ? `${a}::${b}` : `${b}::${a}`;
}
export function classifyFileCategory(fileName, mimeType = '') {
    const lower = fileName.toLowerCase();
    const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
    const mime = mimeType.toLowerCase();
    if (mime.startsWith('image/') ||
        ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'avif', 'tiff', 'ico'].includes(ext)) {
        return 'image';
    }
    if (mime.startsWith('video/') ||
        ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'm4v', 'flv', 'mpeg', 'mpg', '3gp'].includes(ext)) {
        return 'video';
    }
    if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'cab', 'tgz'].includes(ext) ||
        mime.includes('zip') ||
        mime.includes('compressed') ||
        mime.includes('archive')) {
        return 'archive';
    }
    if ([
        'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp',
        'txt', 'md', 'csv', 'rtf', 'json', 'xml', 'yaml', 'yml', 'epub', 'log'
    ].includes(ext) ||
        mime.startsWith('text/') ||
        mime.includes('pdf') ||
        mime.includes('document') ||
        mime.includes('spreadsheet')) {
        return 'document';
    }
    return 'other';
}
export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let idx = 0;
    let value = bytes;
    while (value >= 1024 && idx < units.length - 1) {
        value /= 1024;
        idx++;
    }
    const decimals = idx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return `${value.toFixed(decimals)} ${units[idx]}`;
}
export function formatSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0)
        return '0 B/s';
    return `${formatBytes(bps)}/s`;
}
export function formatEta(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0)
        return '< 1s';
    const s = Math.ceil(seconds);
    if (s < 60)
        return `~${s}s`;
    const m = Math.floor(s / 60);
    const remS = s % 60;
    if (m < 60)
        return `${m}m ${String(remS).padStart(2, '0')}s`;
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h}h ${String(remM).padStart(2, '0')}m`;
}
//# sourceMappingURL=index.js.map