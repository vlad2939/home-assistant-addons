import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { WebSocketServer, WebSocket } from 'ws';
import { classifyFileCategory } from '@lan-messenger/shared';
import { LanDatabase } from './db.js';
function toPublicTransfer(tr) {
    const { storagePath: _sp, ...pub } = tr;
    return pub;
}
function sanitizeFileName(name) {
    const base = path.basename(name || 'fisier.bin');
    const cleaned = base.replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim();
    return cleaned.length > 0 ? cleaned.slice(0, 220) : 'fisier.bin';
}
export async function createLanServer(config) {
    const db = new LanDatabase(config.dbPath);
    const fastify = Fastify({
        logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
        bodyLimit: 10 * 1024 * 1024,
        trustProxy: true
    });
    await fastify.register(cors, {
        origin: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
    });
    // Pass raw binary stream directly to route handler for up to 5 GB uploads
    fastify.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
        done(null, payload);
    });
    // Active WebSocket sessions: deviceId -> Set<WebSocket>
    const socketsByDevice = new Map();
    const activeUploadAborts = new Map();
    function getOnlineIds() {
        const ids = new Set();
        for (const [id, set] of socketsByDevice.entries()) {
            if (set.size > 0)
                ids.add(id);
        }
        return ids;
    }
    function sendToSocket(ws, event) {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(event));
        }
    }
    function sendToDevice(deviceId, event) {
        const set = socketsByDevice.get(deviceId);
        if (!set)
            return;
        const raw = JSON.stringify(event);
        for (const ws of set) {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(raw);
            }
        }
    }
    function broadcastAll(event, excludeDeviceId) {
        const raw = JSON.stringify(event);
        for (const [id, set] of socketsByDevice.entries()) {
            if (excludeDeviceId && id === excludeDeviceId)
                continue;
            for (const ws of set) {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(raw);
                }
            }
        }
    }
    function notifyPeersOfTransfer(tr, speedBps) {
        const evt = {
            type: 'transfer:update',
            transfer: toPublicTransfer(tr),
            speedBps
        };
        sendToDevice(tr.senderId, evt);
        if (tr.recipientId !== tr.senderId) {
            sendToDevice(tr.recipientId, evt);
        }
    }
    async function safeUnlink(filePath) {
        try {
            await fsp.unlink(filePath);
        }
        catch {
            // File may already be deleted
        }
    }
    async function removeDeviceCompletely(deviceId) {
        const res = db.deleteDeviceCascade(deviceId);
        if (!res.deleted)
            return false;
        for (const sp of res.storagePaths) {
            await safeUnlink(sp);
            await safeUnlink(`${sp}.uploading`);
        }
        // Close any active sockets for that device
        const activeSet = socketsByDevice.get(deviceId);
        if (activeSet) {
            socketsByDevice.delete(deviceId);
            for (const sock of activeSet) {
                try {
                    sock.close(4001, 'Dispozitiv eliminat din sistem');
                }
                catch {
                    // Ignore
                }
            }
        }
        broadcastAll({ type: 'device:removed', deviceId });
        return true;
    }
    async function getStorageStats() {
        let dbSizeBytes = 0;
        for (const suffix of ['', '-wal', '-shm']) {
            try {
                const st = await fsp.stat(config.dbPath + suffix);
                dbSizeBytes += st.size;
            }
            catch {
                // Optional WAL/SHM file may not exist
            }
        }
        let uploadsSizeBytes = 0;
        let uploadsFileCount = 0;
        try {
            const entries = await fsp.readdir(config.uploadsDir, { withFileTypes: true });
            for (const ent of entries) {
                if (!ent.isFile())
                    continue;
                try {
                    const st = await fsp.stat(path.join(config.uploadsDir, ent.name));
                    uploadsSizeBytes += st.size;
                    uploadsFileCount++;
                }
                catch {
                    // Ignore racing deletions
                }
            }
        }
        catch {
            // Ignore missing uploads dir
        }
        const counts = db.getCountsForStats();
        return {
            dbSizeBytes,
            uploadsSizeBytes,
            uploadsFileCount,
            partialUploadCount: counts.partialUploadCount,
            expiredCount: counts.expiredCount,
            totalMessages: counts.totalMessages,
            totalDevices: counts.totalDevices,
            retentionDays: config.retentionDays
        };
    }
    async function runCleanup() {
        const now = Date.now();
        const staleUploadBefore = now - 6 * 60 * 60 * 1000; // 6 hours for paused/stalled uploads
        const items = db.listExpiredOrStaleTransfers(now, staleUploadBefore);
        let cleaned = 0;
        for (const item of items) {
            await safeUnlink(item.storagePath);
            await safeUnlink(`${item.storagePath}.uploading`);
            const nextStatus = item.status === 'uploading' || item.status === 'paused' ? 'failed' : 'expired';
            const updated = db.updateTransferStatus(item.id, nextStatus);
            if (updated) {
                notifyPeersOfTransfer(updated);
            }
            cleaned++;
        }
        // Remove orphan files on disk not linked to any active/paused/ready transfer
        try {
            const validNames = db.listActiveStorageFileNames();
            const entries = await fsp.readdir(config.uploadsDir, { withFileTypes: true });
            for (const ent of entries) {
                if (!ent.isFile())
                    continue;
                if (!validNames.has(ent.name)) {
                    await safeUnlink(path.join(config.uploadsDir, ent.name));
                    cleaned++;
                }
            }
        }
        catch {
            // Ignore
        }
        return cleaned;
    }
    // ==========================================================================
    // REST API Endpoints
    // ==========================================================================
    fastify.get('/api/health', async () => ({
        ok: true,
        name: 'Lan Messenger Server',
        version: config.version,
        maxFileSizeBytes: config.maxFileSizeBytes,
        retentionDays: config.retentionDays,
        serverTime: Date.now()
    }));
    fastify.get('/api/storage/stats', async () => {
        return getStorageStats();
    });
    fastify.post('/api/storage/cleanup', async () => {
        const before = await getStorageStats();
        const cleanedCount = await runCleanup();
        const after = await getStorageStats();
        const freedBytes = Math.max(0, before.uploadsSizeBytes - after.uploadsSizeBytes);
        return { ok: true, cleanedCount, freedBytes, stats: after };
    });
    fastify.get('/api/devices', async (req) => {
        const selfId = req.query.deviceId ?? '';
        return {
            devices: db.listDevicesForUser(selfId, getOnlineIds())
        };
    });
    fastify.get('/api/devices/all', async () => {
        return {
            devices: db.listAllDevicesWithStats(getOnlineIds())
        };
    });
    fastify.delete('/api/devices/:id', async (req, reply) => {
        const removed = await removeDeviceCompletely(req.params.id);
        if (!removed) {
            return reply.code(404).send({ error: 'Dispozitiv inexistent.' });
        }
        return { ok: true, deviceId: req.params.id };
    });
    fastify.post('/api/devices/prune-offline', async (req) => {
        const days = Number(req.body?.olderThanDays ?? 0);
        const excludeId = req.body?.excludeDeviceId;
        const olderThanTs = Number.isFinite(days) && days > 0 ? Date.now() - days * 24 * 60 * 60 * 1000 : undefined;
        const targets = db
            .listOfflineDeviceIds(getOnlineIds(), olderThanTs)
            .filter((id) => !excludeId || id !== excludeId);
        const removedIds = [];
        for (const id of targets) {
            if (await removeDeviceCompletely(id)) {
                removedIds.push(id);
            }
        }
        return { ok: true, removedCount: removedIds.length, removedIds };
    });
    fastify.get('/api/conversations/:peerId/messages', async (req, reply) => {
        const selfId = req.query.deviceId;
        if (!selfId) {
            return reply.code(400).send({ error: 'Lipsește parametrul deviceId' });
        }
        const limit = req.query.limit ? Number(req.query.limit) : 100;
        const before = req.query.before ? Number(req.query.before) : undefined;
        const messages = db.listMessages(selfId, req.params.peerId, limit, before);
        return { messages };
    });
    // 1. Initialize a file transfer (metadata + chat message creation)
    fastify.post('/api/transfers/init', async (req, reply) => {
        const body = req.body;
        if (!body || !body.senderId || !body.recipientId || !body.originalName) {
            return reply.code(400).send({ error: 'Date incomplete pentru inițierea transferului.' });
        }
        const sizeBytes = Number(body.sizeBytes);
        if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
            return reply.code(400).send({ error: 'Dimensiunea fișierului este invalidă.' });
        }
        if (sizeBytes > config.maxFileSizeBytes) {
            return reply.code(413).send({
                error: `Fișierul depășește limita maximă permisă de ${Math.round(config.maxFileSizeBytes / (1024 * 1024 * 1024))} GB.`
            });
        }
        const now = Date.now();
        const transferId = crypto.randomUUID();
        const messageId = crypto.randomUUID();
        const cleanName = sanitizeFileName(body.originalName);
        const mimeType = body.mimeType || 'application/octet-stream';
        const category = classifyFileCategory(cleanName, mimeType);
        const storagePath = path.join(config.uploadsDir, `${transferId}.bin`);
        const expiresAt = now + config.retentionDays * 24 * 60 * 60 * 1000;
        const transfer = db.insertTransfer({
            id: transferId,
            messageId,
            senderId: body.senderId,
            recipientId: body.recipientId,
            originalName: cleanName,
            mimeType,
            category,
            sizeBytes,
            storagePath,
            createdAt: now,
            expiresAt
        });
        const recipientOnline = getOnlineIds().has(body.recipientId);
        const message = db.insertMessage({
            id: messageId,
            senderId: body.senderId,
            recipientId: body.recipientId,
            type: 'file',
            body: cleanName,
            replyToId: body.replyToId ?? null,
            transferId,
            status: recipientOnline ? 'delivered' : 'sent',
            createdAt: now,
            deliveredAt: recipientOnline ? now : null
        });
        const newMsgEvt = { type: 'message:new', message };
        sendToDevice(body.senderId, newMsgEvt);
        if (body.recipientId !== body.senderId) {
            sendToDevice(body.recipientId, newMsgEvt);
        }
        return reply.code(201).send({
            transfer: toPublicTransfer(transfer),
            message
        });
    });
    // 2a. Query exact uploaded byte offset for resumable uploads
    fastify.get('/api/transfers/:id/status', async (req, reply) => {
        const transfer = db.getTransfer(req.params.id);
        if (!transfer) {
            return reply.code(404).send({ error: 'Transfer inexistent.' });
        }
        let uploadedBytes = transfer.bytesReceived;
        if (transfer.status === 'uploading' || transfer.status === 'paused' || transfer.status === 'failed') {
            try {
                const st = await fsp.stat(`${transfer.storagePath}.uploading`);
                uploadedBytes = st.size;
            }
            catch {
                uploadedBytes = 0;
            }
        }
        else if (transfer.status === 'ready') {
            uploadedBytes = transfer.sizeBytes;
        }
        return {
            transfer: toPublicTransfer(transfer),
            uploadedBytes
        };
    });
    // 2b. Stream binary content straight to disk with X-Upload-Offset resume support (up to 5 GB)
    fastify.put('/api/transfers/:id/content', async (req, reply) => {
        const transfer = db.getTransfer(req.params.id);
        if (!transfer) {
            return reply.code(404).send({ error: 'Transfer inexistent.' });
        }
        if (transfer.status !== 'uploading' && transfer.status !== 'paused' && transfer.status !== 'failed') {
            return reply.code(409).send({ error: `Transferul nu acceptă upload (stare: ${transfer.status}).` });
        }
        const tempPath = `${transfer.storagePath}.uploading`;
        const requestedOffset = Math.max(0, Number(req.headers['x-upload-offset'] ?? 0) || 0);
        let existingSize = 0;
        try {
            const st = await fsp.stat(tempPath);
            existingSize = st.size;
        }
        catch {
            existingSize = 0;
        }
        if (requestedOffset > 0 && requestedOffset !== existingSize) {
            return reply.code(409).send({
                error: 'Offset de reluare nealiniat.',
                expectedOffset: existingSize
            });
        }
        if (transfer.status !== 'uploading') {
            const resumed = db.updateTransferStatus(transfer.id, 'uploading', {
                bytesReceived: requestedOffset
            });
            if (resumed)
                notifyPeersOfTransfer(resumed, 0);
        }
        const writeStream = fs.createWriteStream(tempPath, {
            flags: requestedOffset > 0 ? 'a' : 'w'
        });
        const sourceStream = req.raw;
        let bytesReceived = requestedOffset;
        let aborted = false;
        let exceeded = false;
        let lastEmitTs = Date.now();
        let lastEmitBytes = requestedOffset;
        const abortUpload = () => {
            aborted = true;
            writeStream.destroy();
            sourceStream.destroy();
        };
        activeUploadAborts.set(transfer.id, abortUpload);
        try {
            await new Promise((resolve, reject) => {
                sourceStream.on('data', (chunk) => {
                    bytesReceived += chunk.length;
                    if (bytesReceived > config.maxFileSizeBytes) {
                        exceeded = true;
                        writeStream.destroy();
                        sourceStream.destroy();
                        reject(new Error('LIMIT_EXCEEDED'));
                        return;
                    }
                    const now = Date.now();
                    if (now - lastEmitTs >= 250) {
                        const elapsedSec = Math.max(0.05, (now - lastEmitTs) / 1000);
                        const speedBps = Math.round((bytesReceived - lastEmitBytes) / elapsedSec);
                        lastEmitTs = now;
                        lastEmitBytes = bytesReceived;
                        db.updateTransferProgress(transfer.id, bytesReceived);
                        const latest = db.getTransfer(transfer.id);
                        if (latest) {
                            notifyPeersOfTransfer(latest, speedBps);
                        }
                    }
                });
                sourceStream.on('aborted', () => {
                    aborted = true;
                    writeStream.destroy();
                    reject(new Error('ABORTED'));
                });
                sourceStream.on('error', (err) => {
                    writeStream.destroy();
                    reject(err);
                });
                writeStream.on('error', (err) => {
                    reject(err);
                });
                writeStream.on('finish', () => {
                    resolve();
                });
                sourceStream.pipe(writeStream);
            });
            activeUploadAborts.delete(transfer.id);
            const current = db.getTransfer(transfer.id);
            if (!current || current.status === 'cancelled') {
                await safeUnlink(tempPath);
                return reply.code(409).send({ error: 'Transfer anulat.' });
            }
            // Check actual file size on disk — if incomplete (network dropped cleanly before EOF), pause for resume!
            let finalDiskSize = bytesReceived;
            try {
                finalDiskSize = (await fsp.stat(tempPath)).size;
            }
            catch {
                // Keep bytesReceived
            }
            if (transfer.sizeBytes > 0 && finalDiskSize < transfer.sizeBytes) {
                const paused = db.updateTransferStatus(transfer.id, 'paused', {
                    bytesReceived: finalDiskSize
                });
                if (paused)
                    notifyPeersOfTransfer(paused, 0);
                return reply.code(206).send({
                    ok: false,
                    resumable: true,
                    uploadedBytes: finalDiskSize,
                    transfer: paused ? toPublicTransfer(paused) : null
                });
            }
            await fsp.rename(tempPath, transfer.storagePath);
            const ready = db.updateTransferStatus(transfer.id, 'ready', { bytesReceived: finalDiskSize });
            if (ready) {
                notifyPeersOfTransfer(ready, 0);
            }
            return reply.code(200).send({
                ok: true,
                transfer: ready ? toPublicTransfer(ready) : null
            });
        }
        catch (err) {
            activeUploadAborts.delete(transfer.id);
            const current = db.getTransfer(transfer.id);
            if (exceeded || !current || current.status === 'cancelled') {
                await safeUnlink(tempPath);
            }
            else {
                // Keep partial .uploading file on disk so transfer can be resumed!
                let persistedBytes = bytesReceived;
                try {
                    persistedBytes = (await fsp.stat(tempPath)).size;
                }
                catch {
                    persistedBytes = 0;
                }
                const nextStatus = persistedBytes > 0 ? 'paused' : aborted ? 'paused' : 'failed';
                const updated = db.updateTransferStatus(transfer.id, nextStatus, {
                    bytesReceived: persistedBytes
                });
                if (updated)
                    notifyPeersOfTransfer(updated, 0);
            }
            if (exceeded) {
                return reply.code(413).send({ error: 'Fișierul depășește limita maximă.' });
            }
            if (aborted) {
                return reply.code(499).send({ error: 'Upload întrerupt — poate fi reluat.' });
            }
            fastify.log.error(err, 'Eroare la upload streaming');
            return reply.code(500).send({ error: 'Eroare internă la salvarea fișierului.' });
        }
    });
    // 3. Cancel an uploading or pending transfer and delete temp file
    fastify.delete('/api/transfers/:id', async (req, reply) => {
        const transfer = db.getTransfer(req.params.id);
        if (!transfer) {
            return reply.code(404).send({ error: 'Transfer inexistent.' });
        }
        const abortFn = activeUploadAborts.get(transfer.id);
        if (abortFn) {
            abortFn();
            activeUploadAborts.delete(transfer.id);
        }
        await safeUnlink(transfer.storagePath);
        await safeUnlink(`${transfer.storagePath}.uploading`);
        const updated = db.updateTransferStatus(transfer.id, 'cancelled');
        if (updated) {
            notifyPeersOfTransfer(updated);
        }
        return { ok: true, transfer: updated ? toPublicTransfer(updated) : null };
    });
    // 4. Download file content (streamed directly from disk)
    fastify.get('/api/transfers/:id/content', async (req, reply) => {
        const transfer = db.getTransfer(req.params.id);
        if (!transfer) {
            return reply.code(404).send({ error: 'Transfer inexistent.' });
        }
        if (transfer.status !== 'ready' && transfer.status !== 'downloading') {
            return reply.code(410).send({
                error: transfer.status === 'downloaded'
                    ? 'Fișierul a fost deja descărcat și șters de pe server.'
                    : 'Fișierul nu mai este disponibil pe server.'
            });
        }
        let stat;
        try {
            stat = await fsp.stat(transfer.storagePath);
        }
        catch {
            const updated = db.updateTransferStatus(transfer.id, 'expired');
            if (updated)
                notifyPeersOfTransfer(updated);
            return reply.code(410).send({ error: 'Fișierul nu mai există pe server.' });
        }
        const encodedName = encodeURIComponent(transfer.originalName).replace(/['()]/g, escape);
        const asciiFallback = transfer.originalName.replace(/[^\x20-\x7E]/g, '_');
        reply.header('Content-Type', transfer.mimeType || 'application/octet-stream');
        reply.header('Accept-Ranges', 'bytes');
        reply.header('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`);
        reply.header('Cache-Control', 'no-store');
        const rangeHeader = req.headers.range;
        if (rangeHeader && stat.size > 0) {
            const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
            if (match) {
                const start = Number(match[1]);
                const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
                if (start >= 0 && start < stat.size && end >= start) {
                    reply.code(206);
                    reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
                    reply.header('Content-Length', String(end - start + 1));
                    return reply.send(fs.createReadStream(transfer.storagePath, { start, end }));
                }
                return reply.code(416).header('Content-Range', `bytes */${stat.size}`).send();
            }
        }
        reply.header('Content-Length', String(stat.size));
        const stream = fs.createReadStream(transfer.storagePath);
        return reply.send(stream);
    });
    // 5. Confirm download completion → immediately delete physical file from server
    fastify.post('/api/transfers/:id/complete-download', async (req, reply) => {
        const transfer = db.getTransfer(req.params.id);
        if (!transfer) {
            return reply.code(404).send({ error: 'Transfer inexistent.' });
        }
        if (transfer.status === 'downloaded') {
            return { ok: true, transfer: toPublicTransfer(transfer) };
        }
        await safeUnlink(transfer.storagePath);
        const now = Date.now();
        const updated = db.updateTransferStatus(transfer.id, 'downloaded', { downloadedAt: now });
        if (updated) {
            notifyPeersOfTransfer(updated);
        }
        return { ok: true, transfer: updated ? toPublicTransfer(updated) : null };
    });
    // Serve Web/PWA Frontend if built static directory exists
    if (config.staticDir && fs.existsSync(config.staticDir)) {
        await fastify.register(fastifyStatic, {
            root: config.staticDir,
            prefix: '/'
        });
        fastify.setNotFoundHandler((req, reply) => {
            if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
                return reply.code(404).send({ error: 'Endpoint inexistent.' });
            }
            return reply.sendFile('index.html');
        });
    }
    // ==========================================================================
    // WebSocket Server (/ws)
    // ==========================================================================
    const wss = new WebSocketServer({ noServer: true });
    fastify.server.on('upgrade', (request, socket, head) => {
        const reqUrl = request.url ?? '';
        const pathname = reqUrl.split('?')[0];
        if (pathname === '/ws' || pathname.endsWith('/ws')) {
            wss.handleUpgrade(request, socket, head, (ws) => {
                wss.emit('connection', ws, request);
            });
        }
        else {
            socket.destroy();
        }
    });
    wss.on('connection', (ws) => {
        let boundDeviceId = null;
        ws.on('message', (rawData) => {
            let evt;
            try {
                evt = JSON.parse(rawData.toString());
            }
            catch {
                sendToSocket(ws, { type: 'error', code: 'BAD_JSON', message: 'Mesaj JSON invalid.' });
                return;
            }
            const now = Date.now();
            if (evt.type === 'ping') {
                sendToSocket(ws, { type: 'pong', ts: evt.ts, serverTime: now });
                return;
            }
            if (evt.type === 'hello') {
                if (!evt.deviceId || !evt.displayName?.trim()) {
                    sendToSocket(ws, {
                        type: 'error',
                        code: 'INVALID_HELLO',
                        message: 'deviceId și displayName sunt obligatorii.'
                    });
                    return;
                }
                boundDeviceId = evt.deviceId;
                let set = socketsByDevice.get(boundDeviceId);
                if (!set) {
                    set = new Set();
                    socketsByDevice.set(boundDeviceId, set);
                }
                set.add(ws);
                const self = db.upsertDevice({
                    id: boundDeviceId,
                    displayName: evt.displayName.trim().slice(0, 48),
                    avatarId: evt.avatarId || 'geometric',
                    avatarColor: evt.avatarColor || 'cobalt',
                    deviceType: evt.deviceType || 'web',
                    now
                });
                // Mark pending messages for this recipient as delivered now that it came online
                const deliveredGroups = db.markUndeliveredForRecipient(boundDeviceId, now);
                for (const group of deliveredGroups) {
                    sendToDevice(group.senderId, {
                        type: 'message:status',
                        conversationKey: group.conversationKey,
                        messageIds: group.messageIds,
                        status: 'delivered',
                        timestamp: now
                    });
                }
                const onlineIds = getOnlineIds();
                sendToSocket(ws, {
                    type: 'state:init',
                    self,
                    devices: db.listDevicesForUser(boundDeviceId, onlineIds),
                    serverTime: now,
                    maxFileSizeBytes: config.maxFileSizeBytes,
                    retentionDays: config.retentionDays
                });
                broadcastAll({ type: 'device:status', device: self }, boundDeviceId);
                return;
            }
            if (!boundDeviceId) {
                sendToSocket(ws, {
                    type: 'error',
                    code: 'NOT_REGISTERED',
                    message: 'Trimite evenimentul hello înainte de alte operațiuni.'
                });
                return;
            }
            if (evt.type === 'profile:update') {
                const updated = db.updateDeviceProfile(boundDeviceId, evt.displayName.trim().slice(0, 48) || 'Utilizator', evt.avatarId || 'geometric', evt.avatarColor || 'cobalt', now);
                if (updated) {
                    broadcastAll({ type: 'device:status', device: updated });
                }
                return;
            }
            if (evt.type === 'message:send') {
                const body = (evt.body ?? '').trim();
                if (!body || !evt.recipientId)
                    return;
                const recipientOnline = getOnlineIds().has(evt.recipientId);
                const msg = db.insertMessage({
                    id: crypto.randomUUID(),
                    senderId: boundDeviceId,
                    recipientId: evt.recipientId,
                    type: 'text',
                    body: body.slice(0, 8000),
                    replyToId: evt.replyToId ?? null,
                    transferId: null,
                    status: recipientOnline ? 'delivered' : 'sent',
                    createdAt: now,
                    deliveredAt: recipientOnline ? now : null
                });
                sendToDevice(boundDeviceId, {
                    type: 'message:new',
                    message: msg,
                    clientTempId: evt.clientTempId
                });
                if (evt.recipientId !== boundDeviceId) {
                    sendToDevice(evt.recipientId, {
                        type: 'message:new',
                        message: msg
                    });
                }
                return;
            }
            if (evt.type === 'message:delivered') {
                const groups = db.markMessagesDelivered(boundDeviceId, evt.messageIds ?? [], now);
                for (const group of groups) {
                    sendToDevice(group.senderId, {
                        type: 'message:status',
                        conversationKey: group.conversationKey,
                        messageIds: group.messageIds,
                        status: 'delivered',
                        timestamp: now
                    });
                }
                return;
            }
            if (evt.type === 'message:read') {
                if (!evt.peerId)
                    return;
                const result = db.markConversationRead(boundDeviceId, evt.peerId, now);
                if (result.messageIds.length > 0) {
                    const statusEvt = {
                        type: 'message:status',
                        conversationKey: result.conversationKey,
                        messageIds: result.messageIds,
                        status: 'read',
                        timestamp: now
                    };
                    sendToDevice(evt.peerId, statusEvt);
                    sendToDevice(boundDeviceId, statusEvt);
                }
                return;
            }
            if (evt.type === 'typing:start' || evt.type === 'typing:stop') {
                if (!evt.recipientId)
                    return;
                sendToDevice(evt.recipientId, {
                    type: 'typing:update',
                    senderId: boundDeviceId,
                    isTyping: evt.type === 'typing:start'
                });
                return;
            }
            if (evt.type === 'message:edit') {
                if (!evt.messageId || !evt.body?.trim())
                    return;
                const edited = db.editMessage(evt.messageId, boundDeviceId, evt.body, now);
                if (!edited)
                    return;
                const editEvt = {
                    type: 'message:edited',
                    conversationKey: edited.conversationKey,
                    messageId: evt.messageId,
                    body: edited.body,
                    editedAt: edited.editedAt
                };
                sendToDevice(edited.senderId, editEvt);
                if (edited.recipientId !== edited.senderId) {
                    sendToDevice(edited.recipientId, editEvt);
                }
                return;
            }
            if (evt.type === 'message:delete') {
                if (!evt.messageId)
                    return;
                const deleted = db.deleteMessage(evt.messageId, boundDeviceId);
                if (!deleted)
                    return;
                if (deleted.storagePath) {
                    void safeUnlink(deleted.storagePath);
                    void safeUnlink(`${deleted.storagePath}.uploading`);
                }
                const delEvt = {
                    type: 'message:deleted',
                    conversationKey: deleted.conversationKey,
                    messageId: evt.messageId
                };
                sendToDevice(deleted.senderId, delEvt);
                if (deleted.recipientId !== deleted.senderId) {
                    sendToDevice(deleted.recipientId, delEvt);
                }
                return;
            }
            if (evt.type === 'conversation:clear') {
                if (!evt.peerId)
                    return;
                const cleared = db.clearConversation(boundDeviceId, evt.peerId);
                for (const sp of cleared.storagePaths) {
                    void safeUnlink(sp);
                    void safeUnlink(`${sp}.uploading`);
                }
                const clearEvt = {
                    type: 'conversation:cleared',
                    conversationKey: cleared.conversationKey
                };
                sendToDevice(boundDeviceId, clearEvt);
                if (evt.peerId !== boundDeviceId) {
                    sendToDevice(evt.peerId, clearEvt);
                }
                return;
            }
            if (evt.type === 'device:delete') {
                if (!evt.deviceId || evt.deviceId === boundDeviceId)
                    return;
                void removeDeviceCompletely(evt.deviceId);
            }
        });
        ws.on('close', () => {
            if (!boundDeviceId)
                return;
            const set = socketsByDevice.get(boundDeviceId);
            if (set) {
                set.delete(ws);
                if (set.size === 0) {
                    socketsByDevice.delete(boundDeviceId);
                    const now = Date.now();
                    db.touchDeviceLastSeen(boundDeviceId, now);
                    const dev = db.getDevice(boundDeviceId, getOnlineIds());
                    if (dev) {
                        broadcastAll({ type: 'device:status', device: dev }, boundDeviceId);
                    }
                }
            }
        });
    });
    // Periodic cleanup every 30 minutes
    const cleanupTimer = setInterval(() => {
        void runCleanup();
    }, 30 * 60 * 1000);
    cleanupTimer.unref();
    return {
        fastify,
        db,
        config,
        runCleanup,
        async start() {
            await runCleanup();
            const address = await fastify.listen({ port: config.port, host: config.host });
            return address;
        },
        async stop() {
            clearInterval(cleanupTimer);
            for (const abortFn of activeUploadAborts.values()) {
                abortFn();
            }
            activeUploadAborts.clear();
            for (const client of wss.clients) {
                client.terminate();
            }
            await new Promise((resolve) => wss.close(() => resolve()));
            await fastify.close();
            db.close();
        }
    };
}
//# sourceMappingURL=app.js.map