import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { loadConfig } from './config.js';
import { createLanServer } from './app.js';
function waitForEvent(ws, predicate, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off('message', onMsg);
            reject(new Error('Timeout waiting for WS event'));
        }, timeoutMs);
        const onMsg = (raw) => {
            const evt = JSON.parse(raw.toString());
            if (predicate(evt)) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve(evt);
            }
        };
        ws.on('message', onMsg);
    });
}
test('Lan Messenger Server — 1-to-1 chat, reply, typing, receipts, and file streaming auto-delete', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-messenger-test-'));
    const config = loadConfig({
        host: '127.0.0.1',
        port: 0,
        dataDir: tempDir,
        staticDir: null,
        maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB for limit test
        retentionDays: 7,
        logLevel: 'silent'
    });
    const server = await createLanServer(config);
    const baseUrl = await server.start();
    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws';
    try {
        // 1. Health check
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const health = (await healthRes.json());
        assert.equal(health.ok, true);
        assert.equal(health.maxFileSizeBytes, 5 * 1024 * 1024);
        // 2. Connect 2 devices (Windows PC + Android Phone)
        const wsA = new WebSocket(wsUrl);
        const wsB = new WebSocket(wsUrl);
        await Promise.all([
            new Promise((res) => wsA.once('open', () => res())),
            new Promise((res) => wsB.once('open', () => res()))
        ]);
        const initA = waitForEvent(wsA, (e) => e.type === 'state:init');
        wsA.send(JSON.stringify({
            type: 'hello',
            deviceId: 'dev-pc',
            displayName: 'Vlad PC',
            avatarId: 'geo-1',
            avatarColor: 'cobalt',
            deviceType: 'windows'
        }));
        await initA;
        const statusOnA = waitForEvent(wsA, (e) => e.type === 'device:status' && e.device.id === 'dev-phone' && e.device.online);
        const initB = waitForEvent(wsB, (e) => e.type === 'state:init');
        wsB.send(JSON.stringify({
            type: 'hello',
            deviceId: 'dev-phone',
            displayName: 'Elena Pixel',
            avatarId: 'geo-2',
            avatarColor: 'teal',
            deviceType: 'android-phone'
        }));
        await Promise.all([initB, statusOnA]);
        // 3. Typing indicator
        const typingEvt = waitForEvent(wsB, (e) => e.type === 'typing:update' && e.senderId === 'dev-pc' && e.isTyping === true);
        wsA.send(JSON.stringify({ type: 'typing:start', recipientId: 'dev-phone' }));
        await typingEvt;
        // 4. Send message & verify delivered status + Reply + Read receipt
        const msgOnB = waitForEvent(wsB, (e) => e.type === 'message:new');
        wsA.send(JSON.stringify({
            type: 'message:send',
            clientTempId: 'tmp-1',
            recipientId: 'dev-phone',
            body: 'Salut de pe Windows!'
        }));
        const firstMsgEvent = await msgOnB;
        assert.equal(firstMsgEvent.type, 'message:new');
        assert.equal(firstMsgEvent.message.status, 'delivered');
        // Reply from B to A
        const replyOnA = waitForEvent(wsA, (e) => e.type === 'message:new');
        wsB.send(JSON.stringify({
            type: 'message:send',
            recipientId: 'dev-pc',
            body: 'Confirm, am primit!',
            replyToId: firstMsgEvent.message.id
        }));
        const replyEvt = await replyOnA;
        assert.equal(replyEvt.type, 'message:new');
        assert.equal(replyEvt.message.replyTo?.id, firstMsgEvent.message.id);
        assert.equal(replyEvt.message.replyTo?.body, 'Salut de pe Windows!');
        // Edit sent message from A -> B receives message:edited with editedAt
        const editOnB = waitForEvent(wsB, (e) => e.type === 'message:edited' && e.messageId === firstMsgEvent.message.id);
        wsA.send(JSON.stringify({
            type: 'message:edit',
            messageId: firstMsgEvent.message.id,
            body: 'Salut de pe Windows (editat)!'
        }));
        const editEvt = await editOnB;
        assert.equal(editEvt.type, 'message:edited');
        assert.equal(editEvt.body, 'Salut de pe Windows (editat)!');
        assert.ok(editEvt.editedAt > 0);
        // Read receipt from B -> A sees status: 'read'
        const readOnA = waitForEvent(wsA, (e) => e.type === 'message:status' && e.status === 'read');
        wsB.send(JSON.stringify({ type: 'message:read', peerId: 'dev-pc' }));
        const readEvt = await readOnA;
        assert.equal(readEvt.type, 'message:status');
        assert.ok(readEvt.messageIds.includes(firstMsgEvent.message.id));
        // 5. Reject oversized file (> 5 MB test cap)
        const tooBigRes = await fetch(`${baseUrl}/api/transfers/init`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderId: 'dev-pc',
                recipientId: 'dev-phone',
                originalName: 'huge.zip',
                mimeType: 'application/zip',
                sizeBytes: 10 * 1024 * 1024
            })
        });
        assert.equal(tooBigRes.status, 413);
        // 6. Full RESUMABLE file transfer lifecycle: partial upload -> resume -> partial Range download -> complete -> auto-delete
        const payload = Buffer.from('Continut binar de test pentru Lan Messenger 1234567890'.repeat(200));
        const splitAt = Math.floor(payload.length / 2);
        const part1 = payload.subarray(0, splitAt);
        const part2 = payload.subarray(splitAt);
        const initTransferRes = await fetch(`${baseUrl}/api/transfers/init`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderId: 'dev-pc',
                recipientId: 'dev-phone',
                originalName: 'Proiect_Final.pdf',
                mimeType: 'application/pdf',
                sizeBytes: payload.length
            })
        });
        assert.equal(initTransferRes.status, 201);
        const { transfer } = (await initTransferRes.json());
        assert.equal(transfer.category, 'document');
        // Upload part 1 only -> server marks paused (206) and preserves .uploading
        const part1Res = await fetch(`${baseUrl}/api/transfers/${transfer.id}/content`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream', 'X-Upload-Offset': '0' },
            body: part1
        });
        assert.equal(part1Res.status, 206);
        const statusRes = (await (await fetch(`${baseUrl}/api/transfers/${transfer.id}/status`)).json());
        assert.equal(statusRes.uploadedBytes, part1.length);
        assert.equal(statusRes.transfer.status, 'paused');
        // Resume upload from exact offset -> server finalizes and marks ready!
        const readyEvtOnB = waitForEvent(wsB, (e) => e.type === 'transfer:update' && e.transfer.id === transfer.id && e.transfer.status === 'ready');
        const part2Res = await fetch(`${baseUrl}/api/transfers/${transfer.id}/content`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/octet-stream',
                'X-Upload-Offset': String(statusRes.uploadedBytes)
            },
            body: part2
        });
        assert.equal(part2Res.status, 200);
        await readyEvtOnB;
        // Verify storage stats endpoint reports DB + uploads bytes accurately
        const statsBefore = (await (await fetch(`${baseUrl}/api/storage/stats`)).json());
        assert.ok(statsBefore.dbSizeBytes > 0);
        assert.equal(statsBefore.uploadsSizeBytes, payload.length);
        assert.equal(statsBefore.uploadsFileCount, 1);
        // Resumable Range Download (part 1 + Range part 2) & verify exact bytes
        const dlPart1Res = await fetch(`${baseUrl}/api/transfers/${transfer.id}/content`, {
            headers: { Range: `bytes=0-${splitAt - 1}` }
        });
        assert.equal(dlPart1Res.status, 206);
        const dlBuf1 = Buffer.from(await dlPart1Res.arrayBuffer());
        const dlPart2Res = await fetch(`${baseUrl}/api/transfers/${transfer.id}/content`, {
            headers: { Range: `bytes=${splitAt}-` }
        });
        assert.equal(dlPart2Res.status, 206);
        const dlBuf2 = Buffer.from(await dlPart2Res.arrayBuffer());
        assert.equal(Buffer.compare(Buffer.concat([dlBuf1, dlBuf2]), payload), 0);
        // Confirm download -> file must be deleted from server disk & sender notified!
        const storedFilePath = path.join(config.uploadsDir, `${transfer.id}.bin`);
        assert.equal(fs.existsSync(storedFilePath), true);
        const doneOnA = waitForEvent(wsA, (e) => e.type === 'transfer:update' &&
            e.transfer.id === transfer.id &&
            e.transfer.status === 'downloaded');
        const completeRes = await fetch(`${baseUrl}/api/transfers/${transfer.id}/complete-download`, {
            method: 'POST'
        });
        assert.equal(completeRes.status, 200);
        await doneOnA;
        assert.equal(fs.existsSync(storedFilePath), false, 'Fișierul trebuie șters de pe server după descărcare');
        // Manual storage cleanup endpoint works cleanly
        const cleanupRes = await fetch(`${baseUrl}/api/storage/cleanup`, { method: 'POST' });
        assert.equal(cleanupRes.status, 200);
        // Subsequent download attempt must return 410 Gone
        const dlAgain = await fetch(`${baseUrl}/api/transfers/${transfer.id}/content`);
        assert.equal(dlAgain.status, 410);
        // 7. Delete single message & clear conversation
        const deletedOnB = waitForEvent(wsB, (e) => e.type === 'message:deleted' && e.messageId === firstMsgEvent.message.id);
        wsA.send(JSON.stringify({ type: 'message:delete', messageId: firstMsgEvent.message.id }));
        await deletedOnB;
        const clearedOnB = waitForEvent(wsB, (e) => e.type === 'conversation:cleared');
        wsA.send(JSON.stringify({ type: 'conversation:clear', peerId: 'dev-phone' }));
        await clearedOnB;
        const afterClearRes = await fetch(`${baseUrl}/api/conversations/dev-phone/messages?deviceId=dev-pc`);
        const afterClear = (await afterClearRes.json());
        assert.equal(afterClear.messages.length, 0);
        // 8. Client/Device management: disconnect B -> verify in /api/devices/all -> prune offline
        wsB.close();
        await new Promise((r) => setTimeout(r, 120));
        const allBefore = (await (await fetch(`${baseUrl}/api/devices/all`)).json());
        assert.equal(allBefore.devices.length, 2);
        assert.equal(allBefore.devices.find((d) => d.id === 'dev-phone')?.online, false);
        const removedOnA = waitForEvent(wsA, (e) => e.type === 'device:removed' && e.deviceId === 'dev-phone');
        const pruneRes = await fetch(`${baseUrl}/api/devices/prune-offline`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ olderThanDays: 0, excludeDeviceId: 'dev-pc' })
        });
        assert.equal(pruneRes.status, 200);
        const pruneData = (await pruneRes.json());
        assert.equal(pruneData.removedCount, 1);
        assert.deepEqual(pruneData.removedIds, ['dev-phone']);
        await removedOnA;
        const allAfter = (await (await fetch(`${baseUrl}/api/devices/all`)).json());
        assert.equal(allAfter.devices.length, 1);
        wsA.close();
    }
    finally {
        await server.stop();
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
//# sourceMappingURL=server.test.js.map