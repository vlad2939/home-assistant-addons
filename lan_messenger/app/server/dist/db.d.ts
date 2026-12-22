import { ChatMessage, DeviceInfo, DeviceType, FileCategory, FileTransferInfo, MessageStatus, MessageType, TransferStatus } from '@lan-messenger/shared';
export interface StoredTransferRecord extends FileTransferInfo {
    storagePath: string;
}
export declare class LanDatabase {
    private readonly db;
    constructor(dbPath: string);
    close(): void;
    upsertDevice(input: {
        id: string;
        displayName: string;
        avatarId: string;
        avatarColor: string;
        deviceType: DeviceType;
        now: number;
    }): DeviceInfo;
    updateDeviceProfile(id: string, displayName: string, avatarId: string, avatarColor: string, now: number): DeviceInfo | null;
    touchDeviceLastSeen(id: string, now: number): void;
    getDevice(id: string, onlineIds: Set<string>): DeviceInfo | null;
    listDevicesForUser(selfId: string, onlineIds: Set<string>): DeviceInfo[];
    insertMessage(input: {
        id: string;
        senderId: string;
        recipientId: string;
        type: MessageType;
        body: string;
        replyToId: string | null;
        transferId: string | null;
        status: MessageStatus;
        createdAt: number;
        deliveredAt?: number | null;
    }): ChatMessage;
    getMessageById(id: string): ChatMessage | null;
    listMessages(selfId: string, peerId: string, limit?: number, beforeTs?: number): ChatMessage[];
    markUndeliveredForRecipient(recipientId: string, now: number): Array<{
        senderId: string;
        conversationKey: string;
        messageIds: string[];
    }>;
    markMessagesDelivered(recipientId: string, messageIds: string[], now: number): Array<{
        senderId: string;
        conversationKey: string;
        messageIds: string[];
    }>;
    markConversationRead(recipientId: string, peerId: string, now: number): {
        conversationKey: string;
        messageIds: string[];
    };
    insertTransfer(input: {
        id: string;
        messageId: string;
        senderId: string;
        recipientId: string;
        originalName: string;
        mimeType: string;
        category: FileCategory;
        sizeBytes: number;
        storagePath: string;
        createdAt: number;
        expiresAt: number;
    }): StoredTransferRecord;
    getTransfer(id: string): StoredTransferRecord | null;
    updateTransferProgress(id: string, bytesReceived: number): void;
    updateTransferStatus(id: string, status: TransferStatus, extra?: {
        bytesReceived?: number;
        downloadedAt?: number | null;
    }): StoredTransferRecord | null;
    listExpiredOrStaleTransfers(now: number, staleUploadBefore: number): StoredTransferRecord[];
    listActiveStorageFileNames(): Set<string>;
    getCountsForStats(): {
        totalMessages: number;
        totalDevices: number;
        partialUploadCount: number;
        expiredCount: number;
    };
    editMessage(messageId: string, requesterId: string, newBody: string, now: number): {
        conversationKey: string;
        senderId: string;
        recipientId: string;
        body: string;
        editedAt: number;
    } | null;
    deleteMessage(messageId: string, requesterId: string): {
        conversationKey: string;
        senderId: string;
        recipientId: string;
        storagePath: string | null;
    } | null;
    clearConversation(selfId: string, peerId: string): {
        conversationKey: string;
        storagePaths: string[];
    };
    listAllDevicesWithStats(onlineIds: Set<string>): DeviceInfo[];
    deleteDeviceCascade(deviceId: string): {
        deleted: boolean;
        storagePaths: string[];
    };
    listOfflineDeviceIds(onlineIds: Set<string>, olderThanTs?: number): string[];
    private hydrateMessage;
    private mapDeviceRow;
    private mapTransferRow;
}
