export type DeviceType = 'windows' | 'android-phone' | 'android-tablet' | 'web';
export type ThemeMode = 'dark' | 'light';
export type AccentColor = 'cobalt' | 'teal' | 'amber' | 'indigo' | 'rose';
export type MessageStatus = 'sent' | 'delivered' | 'read';
export type MessageType = 'text' | 'file';
export type FileCategory = 'document' | 'image' | 'video' | 'archive' | 'other';
export type TransferStatus = 'uploading' | 'paused' | 'ready' | 'downloading' | 'downloaded' | 'expired' | 'cancelled' | 'failed';
export interface DeviceInfo {
    id: string;
    displayName: string;
    avatarId: string;
    avatarColor: string;
    deviceType: DeviceType;
    online: boolean;
    lastSeenAt: number;
    createdAt?: number;
    messageCount?: number;
    unreadCount?: number;
    lastMessagePreview?: string;
    lastMessageAt?: number;
}
export interface ReplyPreview {
    id: string;
    senderId: string;
    senderName: string;
    type: MessageType;
    body: string;
    fileName?: string;
}
export interface FileTransferInfo {
    id: string;
    messageId: string;
    senderId: string;
    recipientId: string;
    originalName: string;
    mimeType: string;
    category: FileCategory;
    sizeBytes: number;
    bytesReceived: number;
    status: TransferStatus;
    createdAt: number;
    expiresAt: number;
    downloadedAt: number | null;
}
export interface ChatMessage {
    id: string;
    conversationKey: string;
    senderId: string;
    recipientId: string;
    type: MessageType;
    body: string;
    replyToId: string | null;
    replyTo: ReplyPreview | null;
    transfer: FileTransferInfo | null;
    status: MessageStatus;
    createdAt: number;
    deliveredAt: number | null;
    readAt: number | null;
    editedAt: number | null;
}
export interface StorageStatsResponse {
    dbSizeBytes: number;
    uploadsSizeBytes: number;
    uploadsFileCount: number;
    partialUploadCount: number;
    expiredCount: number;
    totalMessages: number;
    totalDevices: number;
    retentionDays: number;
}
export interface HealthResponse {
    ok: boolean;
    name: string;
    version: string;
    maxFileSizeBytes: number;
    retentionDays: number;
    serverTime: number;
}
export interface InitTransferRequest {
    senderId: string;
    recipientId: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    replyToId?: string | null;
}
export interface InitTransferResponse {
    transfer: FileTransferInfo;
    message: ChatMessage;
}
export type ClientWsEvent = {
    type: 'hello';
    deviceId: string;
    displayName: string;
    avatarId: string;
    avatarColor: string;
    deviceType: DeviceType;
} | {
    type: 'profile:update';
    displayName: string;
    avatarId: string;
    avatarColor: string;
} | {
    type: 'message:send';
    clientTempId?: string;
    recipientId: string;
    body: string;
    replyToId?: string | null;
} | {
    type: 'message:delivered';
    messageIds: string[];
} | {
    type: 'message:read';
    peerId: string;
    upToMessageId?: string;
} | {
    type: 'typing:start';
    recipientId: string;
} | {
    type: 'typing:stop';
    recipientId: string;
} | {
    type: 'message:delete';
    messageId: string;
} | {
    type: 'message:edit';
    messageId: string;
    body: string;
} | {
    type: 'conversation:clear';
    peerId: string;
} | {
    type: 'device:delete';
    deviceId: string;
} | {
    type: 'ping';
    ts: number;
};
export type ServerWsEvent = {
    type: 'state:init';
    self: DeviceInfo;
    devices: DeviceInfo[];
    serverTime: number;
    maxFileSizeBytes: number;
    retentionDays: number;
} | {
    type: 'device:status';
    device: DeviceInfo;
} | {
    type: 'message:new';
    message: ChatMessage;
    clientTempId?: string;
} | {
    type: 'message:status';
    conversationKey: string;
    messageIds: string[];
    status: MessageStatus;
    timestamp: number;
} | {
    type: 'typing:update';
    senderId: string;
    isTyping: boolean;
} | {
    type: 'transfer:update';
    transfer: FileTransferInfo;
    speedBps?: number;
} | {
    type: 'message:deleted';
    conversationKey: string;
    messageId: string;
} | {
    type: 'message:edited';
    conversationKey: string;
    messageId: string;
    body: string;
    editedAt: number;
} | {
    type: 'conversation:cleared';
    conversationKey: string;
} | {
    type: 'device:removed';
    deviceId: string;
} | {
    type: 'pong';
    ts: number;
    serverTime: number;
} | {
    type: 'error';
    code: string;
    message: string;
};
export declare function makeConversationKey(a: string, b: string): string;
export declare function classifyFileCategory(fileName: string, mimeType?: string): FileCategory;
export declare function formatBytes(bytes: number): string;
export declare function formatSpeed(bps: number): string;
export declare function formatEta(seconds: number): string;
