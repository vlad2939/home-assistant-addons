export interface ServerConfig {
    host: string;
    port: number;
    dataDir: string;
    uploadsDir: string;
    dbPath: string;
    staticDir: string | null;
    maxFileSizeBytes: number;
    retentionDays: number;
    logLevel: string;
    version: string;
}
export declare function loadConfig(overrides?: Partial<ServerConfig>): ServerConfig;
