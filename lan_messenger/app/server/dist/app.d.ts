import { FastifyInstance } from 'fastify';
import { ServerConfig } from './config.js';
import { LanDatabase } from './db.js';
export interface LanServerInstance {
    fastify: FastifyInstance;
    db: LanDatabase;
    config: ServerConfig;
    start: () => Promise<string>;
    stop: () => Promise<void>;
    runCleanup: () => Promise<number>;
}
export declare function createLanServer(config: ServerConfig): Promise<LanServerInstance>;
