import { DatabaseSync } from 'node:sqlite';
import { makeConversationKey } from '@lan-messenger/shared';
export class LanDatabase {
    db;
    constructor(dbPath) {
        this.db = new DatabaseSync(dbPath);
        this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        avatar_id TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        device_type TEXT NOT NULL,
        last_seen_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_key TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        type TEXT NOT NULL,
        body TEXT NOT NULL,
        reply_to_id TEXT,
        transfer_id TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        delivered_at INTEGER,
        read_at INTEGER,
        edited_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS file_transfers (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        category TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        bytes_received INTEGER NOT NULL DEFAULT 0,
        storage_path TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        downloaded_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv_time
        ON messages(conversation_key, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_messages_recipient_status
        ON messages(recipient_id, status);

      CREATE INDEX IF NOT EXISTS idx_transfers_status_expires
        ON file_transfers(status, expires_at);
    `);
        // Non-destructive migration for existing SQLite databases created before v1.1.0
        const cols = this.db
            .prepare('PRAGMA table_info(messages)')
            .all();
        if (!cols.some((c) => c.name === 'edited_at')) {
            this.db.exec('ALTER TABLE messages ADD COLUMN edited_at INTEGER');
        }
    }
    close() {
        this.db.close();
    }
    upsertDevice(input) {
        const existing = this.db
            .prepare('SELECT * FROM devices WHERE id = ?')
            .get(input.id);
        if (existing) {
            this.db
                .prepare(`UPDATE devices
           SET display_name = ?, avatar_id = ?, avatar_color = ?, device_type = ?, last_seen_at = ?
           WHERE id = ?`)
                .run(input.displayName, input.avatarId, input.avatarColor, input.deviceType, input.now, input.id);
        }
        else {
            this.db
                .prepare(`INSERT INTO devices (id, display_name, avatar_id, avatar_color, device_type, last_seen_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`)
                .run(input.id, input.displayName, input.avatarId, input.avatarColor, input.deviceType, input.now, input.now);
        }
        return {
            id: input.id,
            displayName: input.displayName,
            avatarId: input.avatarId,
            avatarColor: input.avatarColor,
            deviceType: input.deviceType,
            online: true,
            lastSeenAt: input.now
        };
    }
    updateDeviceProfile(id, displayName, avatarId, avatarColor, now) {
        const row = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
        if (!row)
            return null;
        this.db
            .prepare(`UPDATE devices SET display_name = ?, avatar_id = ?, avatar_color = ?, last_seen_at = ? WHERE id = ?`)
            .run(displayName, avatarId, avatarColor, now, id);
        return {
            id: row.id,
            displayName,
            avatarId,
            avatarColor,
            deviceType: row.device_type,
            online: true,
            lastSeenAt: now
        };
    }
    touchDeviceLastSeen(id, now) {
        this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, id);
    }
    getDevice(id, onlineIds) {
        const row = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
        if (!row)
            return null;
        return this.mapDeviceRow(row, onlineIds.has(row.id));
    }
    listDevicesForUser(selfId, onlineIds) {
        const rows = this.db
            .prepare('SELECT * FROM devices ORDER BY last_seen_at DESC')
            .all();
        const unreadStmt = this.db.prepare(`SELECT sender_id, COUNT(*) as cnt
       FROM messages
       WHERE recipient_id = ? AND status != 'read'
       GROUP BY sender_id`);
        const unreadRows = unreadStmt.all(selfId);
        const unreadMap = new Map();
        for (const r of unreadRows) {
            unreadMap.set(r.sender_id, Number(r.cnt));
        }
        const lastMsgStmt = this.db.prepare(`SELECT m.type, m.body, m.created_at, t.original_name
       FROM messages m
       LEFT JOIN file_transfers t ON t.id = m.transfer_id
       WHERE m.conversation_key = ?
       ORDER BY m.created_at DESC
       LIMIT 1`);
        const devices = [];
        for (const row of rows) {
            if (row.id === selfId)
                continue;
            const convKey = makeConversationKey(selfId, row.id);
            const last = lastMsgStmt.get(convKey);
            const info = this.mapDeviceRow(row, onlineIds.has(row.id));
            info.unreadCount = unreadMap.get(row.id) ?? 0;
            if (last) {
                info.lastMessageAt = last.created_at;
                info.lastMessagePreview =
                    last.type === 'file' ? `Fișier: ${last.original_name ?? last.body}` : last.body;
            }
            devices.push(info);
        }
        // Sort: online first, then most recent activity
        devices.sort((a, b) => {
            if (a.online !== b.online)
                return a.online ? -1 : 1;
            const timeA = a.lastMessageAt ?? a.lastSeenAt;
            const timeB = b.lastMessageAt ?? b.lastSeenAt;
            return timeB - timeA;
        });
        return devices;
    }
    insertMessage(input) {
        const conversationKey = makeConversationKey(input.senderId, input.recipientId);
        this.db
            .prepare(`INSERT INTO messages (
          id, conversation_key, sender_id, recipient_id, type, body,
          reply_to_id, transfer_id, status, created_at, delivered_at, read_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`)
            .run(input.id, conversationKey, input.senderId, input.recipientId, input.type, input.body, input.replyToId, input.transferId, input.status, input.createdAt, input.deliveredAt ?? null);
        return this.getMessageById(input.id);
    }
    getMessageById(id) {
        const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
        if (!row)
            return null;
        return this.hydrateMessage(row);
    }
    listMessages(selfId, peerId, limit = 100, beforeTs) {
        const convKey = makeConversationKey(selfId, peerId);
        const safeLimit = Math.max(1, Math.min(200, limit));
        let rows;
        if (beforeTs) {
            rows = this.db
                .prepare(`SELECT * FROM messages
           WHERE conversation_key = ? AND created_at < ?
           ORDER BY created_at DESC
           LIMIT ?`)
                .all(convKey, beforeTs, safeLimit);
        }
        else {
            rows = this.db
                .prepare(`SELECT * FROM messages
           WHERE conversation_key = ?
           ORDER BY created_at DESC
           LIMIT ?`)
                .all(convKey, safeLimit);
        }
        rows.reverse();
        return rows.map((r) => this.hydrateMessage(r));
    }
    markUndeliveredForRecipient(recipientId, now) {
        const rows = this.db
            .prepare(`SELECT id, sender_id, conversation_key FROM messages
         WHERE recipient_id = ? AND status = 'sent'`)
            .all(recipientId);
        if (rows.length === 0)
            return [];
        this.db
            .prepare(`UPDATE messages
         SET status = 'delivered', delivered_at = ?
         WHERE recipient_id = ? AND status = 'sent'`)
            .run(now, recipientId);
        const grouped = new Map();
        for (const r of rows) {
            let g = grouped.get(r.sender_id);
            if (!g) {
                g = { senderId: r.sender_id, conversationKey: r.conversation_key, messageIds: [] };
                grouped.set(r.sender_id, g);
            }
            g.messageIds.push(r.id);
        }
        return Array.from(grouped.values());
    }
    markMessagesDelivered(recipientId, messageIds, now) {
        if (messageIds.length === 0)
            return [];
        const grouped = new Map();
        const selectStmt = this.db.prepare(`SELECT id, sender_id, conversation_key FROM messages
       WHERE id = ? AND recipient_id = ? AND status = 'sent'`);
        const updateStmt = this.db.prepare(`UPDATE messages SET status = 'delivered', delivered_at = ? WHERE id = ?`);
        for (const id of messageIds) {
            const r = selectStmt.get(id, recipientId);
            if (!r)
                continue;
            updateStmt.run(now, r.id);
            let g = grouped.get(r.sender_id);
            if (!g) {
                g = { senderId: r.sender_id, conversationKey: r.conversation_key, messageIds: [] };
                grouped.set(r.sender_id, g);
            }
            g.messageIds.push(r.id);
        }
        return Array.from(grouped.values());
    }
    markConversationRead(recipientId, peerId, now) {
        const convKey = makeConversationKey(recipientId, peerId);
        const rows = this.db
            .prepare(`SELECT id FROM messages
         WHERE conversation_key = ? AND recipient_id = ? AND status != 'read'`)
            .all(convKey, recipientId);
        if (rows.length === 0) {
            return { conversationKey: convKey, messageIds: [] };
        }
        this.db
            .prepare(`UPDATE messages
         SET status = 'read',
             delivered_at = COALESCE(delivered_at, ?),
             read_at = ?
         WHERE conversation_key = ? AND recipient_id = ? AND status != 'read'`)
            .run(now, now, convKey, recipientId);
        return {
            conversationKey: convKey,
            messageIds: rows.map((r) => r.id)
        };
    }
    insertTransfer(input) {
        this.db
            .prepare(`INSERT INTO file_transfers (
          id, message_id, sender_id, recipient_id, original_name, mime_type,
          category, size_bytes, bytes_received, storage_path, status,
          created_at, expires_at, downloaded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'uploading', ?, ?, NULL)`)
            .run(input.id, input.messageId, input.senderId, input.recipientId, input.originalName, input.mimeType, input.category, input.sizeBytes, input.storagePath, input.createdAt, input.expiresAt);
        return this.getTransfer(input.id);
    }
    getTransfer(id) {
        const row = this.db
            .prepare('SELECT * FROM file_transfers WHERE id = ?')
            .get(id);
        if (!row)
            return null;
        return this.mapTransferRow(row);
    }
    updateTransferProgress(id, bytesReceived) {
        this.db
            .prepare('UPDATE file_transfers SET bytes_received = ? WHERE id = ?')
            .run(bytesReceived, id);
    }
    updateTransferStatus(id, status, extra) {
        if (extra?.bytesReceived !== undefined && extra?.downloadedAt !== undefined) {
            this.db
                .prepare('UPDATE file_transfers SET status = ?, bytes_received = ?, downloaded_at = ? WHERE id = ?')
                .run(status, extra.bytesReceived, extra.downloadedAt, id);
        }
        else if (extra?.bytesReceived !== undefined) {
            this.db
                .prepare('UPDATE file_transfers SET status = ?, bytes_received = ? WHERE id = ?')
                .run(status, extra.bytesReceived, id);
        }
        else if (extra?.downloadedAt !== undefined) {
            this.db
                .prepare('UPDATE file_transfers SET status = ?, downloaded_at = ? WHERE id = ?')
                .run(status, extra.downloadedAt, id);
        }
        else {
            this.db.prepare('UPDATE file_transfers SET status = ? WHERE id = ?').run(status, id);
        }
        return this.getTransfer(id);
    }
    listExpiredOrStaleTransfers(now, staleUploadBefore) {
        const rows = this.db
            .prepare(`SELECT * FROM file_transfers
         WHERE (status IN ('ready', 'downloading') AND expires_at < ?)
            OR (status IN ('uploading', 'paused') AND created_at < ?)`)
            .all(now, staleUploadBefore);
        return rows.map((r) => this.mapTransferRow(r));
    }
    listActiveStorageFileNames() {
        const rows = this.db
            .prepare(`SELECT id, status FROM file_transfers
         WHERE status IN ('uploading', 'paused', 'ready', 'downloading')`)
            .all();
        const names = new Set();
        for (const r of rows) {
            names.add(`${r.id}.bin`);
            names.add(`${r.id}.bin.uploading`);
        }
        return names;
    }
    getCountsForStats() {
        const m = this.db.prepare('SELECT COUNT(*) as cnt FROM messages').get();
        const d = this.db.prepare('SELECT COUNT(*) as cnt FROM devices').get();
        const p = this.db
            .prepare("SELECT COUNT(*) as cnt FROM file_transfers WHERE status IN ('uploading', 'paused')")
            .get();
        const e = this.db
            .prepare("SELECT COUNT(*) as cnt FROM file_transfers WHERE status IN ('ready', 'downloading') AND expires_at < ?")
            .get(Date.now());
        return {
            totalMessages: Number(m?.cnt ?? 0),
            totalDevices: Number(d?.cnt ?? 0),
            partialUploadCount: Number(p?.cnt ?? 0),
            expiredCount: Number(e?.cnt ?? 0)
        };
    }
    editMessage(messageId, requesterId, newBody, now) {
        const row = this.db
            .prepare('SELECT * FROM messages WHERE id = ?')
            .get(messageId);
        if (!row || row.sender_id !== requesterId || row.type !== 'text')
            return null;
        const trimmed = newBody.trim().slice(0, 8000);
        if (!trimmed)
            return null;
        this.db
            .prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?')
            .run(trimmed, now, messageId);
        return {
            conversationKey: row.conversation_key,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            body: trimmed,
            editedAt: now
        };
    }
    deleteMessage(messageId, requesterId) {
        const row = this.db
            .prepare('SELECT * FROM messages WHERE id = ?')
            .get(messageId);
        if (!row)
            return null;
        if (row.sender_id !== requesterId && row.recipient_id !== requesterId)
            return null;
        let storagePath = null;
        if (row.transfer_id) {
            const tr = this.getTransfer(row.transfer_id);
            if (tr)
                storagePath = tr.storagePath;
            this.db.prepare('DELETE FROM file_transfers WHERE id = ?').run(row.transfer_id);
        }
        this.db.prepare('UPDATE messages SET reply_to_id = NULL WHERE reply_to_id = ?').run(messageId);
        this.db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
        return {
            conversationKey: row.conversation_key,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            storagePath
        };
    }
    clearConversation(selfId, peerId) {
        const conversationKey = makeConversationKey(selfId, peerId);
        const trRows = this.db
            .prepare(`SELECT t.storage_path FROM file_transfers t
         INNER JOIN messages m ON m.transfer_id = t.id
         WHERE m.conversation_key = ?`)
            .all(conversationKey);
        const storagePaths = trRows.map((r) => r.storage_path).filter(Boolean);
        this.db
            .prepare(`DELETE FROM file_transfers
         WHERE id IN (SELECT transfer_id FROM messages WHERE conversation_key = ? AND transfer_id IS NOT NULL)`)
            .run(conversationKey);
        this.db.prepare('DELETE FROM messages WHERE conversation_key = ?').run(conversationKey);
        return { conversationKey, storagePaths };
    }
    listAllDevicesWithStats(onlineIds) {
        const rows = this.db
            .prepare('SELECT * FROM devices ORDER BY last_seen_at DESC')
            .all();
        const countStmt = this.db.prepare(`SELECT COUNT(*) as cnt FROM messages WHERE sender_id = ? OR recipient_id = ?`);
        const list = rows.map((row) => {
            const c = countStmt.get(row.id, row.id);
            return {
                ...this.mapDeviceRow(row, onlineIds.has(row.id)),
                createdAt: row.created_at,
                messageCount: Number(c?.cnt ?? 0)
            };
        });
        list.sort((a, b) => {
            if (a.online !== b.online)
                return a.online ? -1 : 1;
            return b.lastSeenAt - a.lastSeenAt;
        });
        return list;
    }
    deleteDeviceCascade(deviceId) {
        const existing = this.db
            .prepare('SELECT id FROM devices WHERE id = ?')
            .get(deviceId);
        if (!existing) {
            return { deleted: false, storagePaths: [] };
        }
        const trRows = this.db
            .prepare(`SELECT storage_path FROM file_transfers
         WHERE sender_id = ? OR recipient_id = ?`)
            .all(deviceId, deviceId);
        const storagePaths = trRows.map((r) => r.storage_path).filter(Boolean);
        this.db
            .prepare('DELETE FROM file_transfers WHERE sender_id = ? OR recipient_id = ?')
            .run(deviceId, deviceId);
        this.db
            .prepare(`UPDATE messages SET reply_to_id = NULL
         WHERE reply_to_id IN (SELECT id FROM messages WHERE sender_id = ? OR recipient_id = ?)`)
            .run(deviceId, deviceId);
        this.db
            .prepare('DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?')
            .run(deviceId, deviceId);
        this.db.prepare('DELETE FROM devices WHERE id = ?').run(deviceId);
        return { deleted: true, storagePaths };
    }
    listOfflineDeviceIds(onlineIds, olderThanTs) {
        const rows = this.db
            .prepare('SELECT id, last_seen_at FROM devices')
            .all();
        return rows
            .filter((r) => {
            if (onlineIds.has(r.id))
                return false;
            if (olderThanTs !== undefined && r.last_seen_at > olderThanTs)
                return false;
            return true;
        })
            .map((r) => r.id);
    }
    hydrateMessage(row) {
        let replyTo = null;
        if (row.reply_to_id) {
            const ref = this.db
                .prepare(`SELECT m.id, m.sender_id, m.type, m.body, d.display_name, t.original_name
           FROM messages m
           LEFT JOIN devices d ON d.id = m.sender_id
           LEFT JOIN file_transfers t ON t.id = m.transfer_id
           WHERE m.id = ?`)
                .get(row.reply_to_id);
            if (ref) {
                replyTo = {
                    id: ref.id,
                    senderId: ref.sender_id,
                    senderName: ref.display_name ?? 'Dispozitiv',
                    type: ref.type,
                    body: ref.body,
                    fileName: ref.original_name ?? undefined
                };
            }
        }
        let transfer = null;
        if (row.transfer_id) {
            const tr = this.getTransfer(row.transfer_id);
            if (tr) {
                const { storagePath: _hidden, ...publicInfo } = tr;
                transfer = publicInfo;
            }
        }
        return {
            id: row.id,
            conversationKey: row.conversation_key,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            type: row.type,
            body: row.body,
            replyToId: row.reply_to_id,
            replyTo,
            transfer,
            status: row.status,
            createdAt: row.created_at,
            deliveredAt: row.delivered_at,
            readAt: row.read_at,
            editedAt: row.edited_at ?? null
        };
    }
    mapDeviceRow(row, online) {
        return {
            id: row.id,
            displayName: row.display_name,
            avatarId: row.avatar_id,
            avatarColor: row.avatar_color,
            deviceType: row.device_type,
            online,
            lastSeenAt: row.last_seen_at
        };
    }
    mapTransferRow(row) {
        return {
            id: row.id,
            messageId: row.message_id,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            originalName: row.original_name,
            mimeType: row.mime_type,
            category: row.category,
            sizeBytes: Number(row.size_bytes),
            bytesReceived: Number(row.bytes_received),
            storagePath: row.storage_path,
            status: row.status,
            createdAt: row.created_at,
            expiresAt: row.expires_at,
            downloadedAt: row.downloaded_at
        };
    }
}
//# sourceMappingURL=db.js.map