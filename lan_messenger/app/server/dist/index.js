import { loadConfig } from './config.js';
import { createLanServer } from './app.js';
async function main() {
    const config = loadConfig();
    const server = await createLanServer(config);
    const address = await server.start();
    console.log(`[Lan Messenger Server v${config.version}] Pornit pe ${address} | Data: ${config.dataDir} | Max file: ${Math.round(config.maxFileSizeBytes / (1024 * 1024 * 1024))} GB | Static UI: ${config.staticDir ?? 'dezactivat'}`);
    const shutdown = async (signal) => {
        console.log(`[Lan Messenger Server] Oprire (${signal})...`);
        await server.stop();
        process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
}
main().catch((err) => {
    console.error('[Lan Messenger Server] Eroare fatală la pornire:', err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map