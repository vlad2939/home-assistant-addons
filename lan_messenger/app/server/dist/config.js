import fs from 'node:fs';
import path from 'node:path';
function readHaOptions() {
    const optionsPath = '/data/options.json';
    try {
        if (fs.existsSync(optionsPath)) {
            const raw = fs.readFileSync(optionsPath, 'utf-8');
            return JSON.parse(raw);
        }
    }
    catch {
        // Ignore when not running inside Home Assistant
    }
    return {};
}
export function loadConfig(overrides = {}) {
    const haOpts = readHaOptions();
    const port = overrides.port ?? Number(process.env.PORT ?? 8086);
    const host = overrides.host ?? process.env.HOST ?? '0.0.0.0';
    const dataDir = overrides.dataDir ?? path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
    const uploadsDir = overrides.uploadsDir ?? path.join(dataDir, 'uploads');
    const dbPath = overrides.dbPath ?? path.join(dataDir, 'lan_messenger.db');
    const maxGb = Number(process.env.MAX_FILE_SIZE_GB ?? haOpts.max_file_size_gb ?? 5);
    const maxFileSizeBytes = overrides.maxFileSizeBytes ?? Math.max(1, Math.min(50, maxGb)) * 1024 * 1024 * 1024;
    const retentionDays = overrides.retentionDays ?? Math.max(1, Number(process.env.FILE_RETENTION_DAYS ?? haOpts.file_retention_days ?? 7));
    const logLevel = overrides.logLevel ?? process.env.LOG_LEVEL ?? haOpts.log_level ?? 'info';
    let staticDir = overrides.staticDir !== undefined ? overrides.staticDir : null;
    if (overrides.staticDir === undefined) {
        const candidates = [
            process.env.STATIC_DIR,
            path.resolve(process.cwd(), 'public'),
            path.resolve(process.cwd(), '../client-web/dist')
        ].filter((p) => Boolean(p));
        for (const candidate of candidates) {
            if (fs.existsSync(path.join(candidate, 'index.html'))) {
                staticDir = candidate;
                break;
            }
        }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(uploadsDir, { recursive: true });
    return {
        host,
        port,
        dataDir,
        uploadsDir,
        dbPath,
        staticDir,
        maxFileSizeBytes,
        retentionDays,
        logLevel,
        version: '1.0.0'
    };
}
//# sourceMappingURL=config.js.map