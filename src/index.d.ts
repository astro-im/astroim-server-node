export declare const HEADER_APP_KEY = "X-Astro-App-Key";
export declare const HEADER_TIMESTAMP = "X-Astro-Timestamp";
export declare const HEADER_NONCE = "X-Astro-Nonce";
export declare const HEADER_SIGNATURE = "X-Astro-Signature";

export declare class AstroApiError extends Error {
  readonly httpStatus: number;
  readonly code: number;
  readonly errorCode: string | null;
  readonly requestId: string | null;
  constructor(opts: {
    httpStatus: number;
    code: number;
    errorCode?: string | null;
    message: string;
    requestId?: string | null;
  });
}

export interface AstroClientOptions {
  baseUrl?: string;
  appKey?: string;
  serverSecret?: string;
  timeoutMs?: number;
  maxRetriesOn429?: number;
  maxRetryDelayMs?: number;
  fetchImpl?: typeof fetch;
}

export interface UserView {
  userId: string;
  accountId: string;
  nickname: string;
  avatar?: string;
  phone?: string;
  email?: string;
  signature?: string;
  status: string;
  onlineStatus: string;
  friendCount: number;
  groupCount: number;
}

export interface PagedUsersView {
  items: UserView[];
  page: number;
  size: number;
  totalCount: number;
  totalPages: number;
}

export interface TokenView {
  userId: string;
  nickname: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
}

export interface DeviceView {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  status: string;
  appVersion?: string;
  clientIp?: string;
  clientLocation?: string;
  lastActiveTime: number;
}

export interface BanRecordView {
  banId: number;
  userId?: string;
  ipAddress?: string;
  deviceId?: string;
  banType: string;
  status: string;
  description?: string;
  startTimeSec: number;
  endTimeSec: number;
}

export interface PagedBansView {
  items: BanRecordView[];
  page: number;
  size: number;
  totalCount: number;
}

export interface UserMuteView {
  userId: string;
  muted: boolean;
  muteEndTimeMs: number;
  reason?: string;
}

export interface GroupView {
  groupId: string;
  groupName: string;
  groupAvatar?: string;
  groupDescription?: string;
  groupAnnouncement?: string;
  ownerUserId: string;
  memberCount: number;
  maxMemberCount: number;
  muteAll: boolean;
  banned: boolean;
  status: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PagedGroupsView {
  items: GroupView[];
  page: number;
  size: number;
  totalCount: number;
  totalPages: number;
}

export interface GroupMemberView {
  userId: string;
  alias?: string;
  admin: boolean;
  status: string;
  joinTimeMs: number;
  mutedUntilMs: number;
}

export interface PagedGroupMembersView {
  items: GroupMemberView[];
  page: number;
  size: number;
  totalCount: number;
}

export interface SendMessageView {
  serverMsgId: string;
  conversationId: string;
  conversationSeq: number;
  sendTimeMs: number;
}

export declare class AstroServerClient {
  readonly baseUrl: string;
  readonly appKey: string;
  constructor(options?: AstroClientOptions);
  healthz(): Promise<Record<string, unknown>>;
  openApiSpec(): Promise<Record<string, unknown>>;

  readonly users: {
    create(req: {
      accountId: string;
      password: string;
      nickname?: string;
      avatar?: string;
      phone?: string;
      email?: string;
      signature?: string;
    }): Promise<UserView>;
    list(query?: { keyword?: string; page?: number; size?: number }): Promise<PagedUsersView>;
    get(userId: string): Promise<UserView>;
    updateProfile(userId: string, req: {
      nickname?: string;
      avatar?: string;
      signature?: string;
      phone?: string;
      email?: string;
    }): Promise<{ updated: boolean }>;
    resetPassword(userId: string, req: { newPassword: string; operatorId?: string }): Promise<{ reset: boolean }>;
    issueToken(userId: string, req?: { deviceId?: string; ttlSeconds?: number; clientIp?: string }): Promise<TokenView>;
    refreshToken(refreshToken: string): Promise<TokenView>;
    logout(accessToken: string): Promise<{ loggedOut: boolean }>;
    listDevices(userId: string): Promise<DeviceView[]>;
    kickDevice(userId: string, deviceId: string): Promise<{ kicked: boolean }>;
  };

  readonly bans: {
    create(req: {
      userId?: string;
      ipAddress?: string;
      deviceId?: string;
      permanent: boolean;
      durationSeconds?: number;
      reason?: string;
    }): Promise<BanRecordView>;
    list(query?: { userId?: string; page?: number; size?: number }): Promise<PagedBansView>;
    revoke(banId: number | string, reason?: string): Promise<{ revoked: boolean }>;
    muteUser(userId: string, req: { durationSeconds: number; reason?: string; operatorId?: string }): Promise<UserMuteView>;
    unmuteUser(userId: string, opts?: { reason?: string; operatorId?: string }): Promise<{ unmuted: boolean }>;
  };

  readonly groups: {
    create(req: {
      ownerUserId: string;
      groupName: string;
      groupAvatar?: string;
      groupDescription?: string;
      maxMemberCount?: number;
      initialMemberIds?: string[];
      customGroupId?: string;
    }): Promise<GroupView>;
    list(query?: { keyword?: string; page?: number; size?: number }): Promise<PagedGroupsView>;
    get(groupId: string): Promise<GroupView>;
    update(groupId: string, req: {
      groupName?: string;
      groupAvatar?: string;
      groupDescription?: string;
      groupAnnouncement?: string;
      reason?: string;
    }): Promise<{ updated: boolean }>;
    dissolve(groupId: string, reason?: string): Promise<{ dissolved: boolean }>;
    listMembers(groupId: string, query?: { page?: number; size?: number }): Promise<PagedGroupMembersView>;
    addMembers(groupId: string, req: { memberUserIds: string[]; operatorUserId?: string }): Promise<{ groupId: string; addedCount: number }>;
    removeMember(groupId: string, userId: string, reason?: string): Promise<{ removed: boolean }>;
    muteAll(groupId: string, req: { muted: boolean; reason?: string }): Promise<{ muted: boolean }>;
    muteMember(groupId: string, userId: string, req: { muteUntilMs: number; reason?: string }): Promise<{ updated: boolean }>;
    transferOwner(groupId: string, req: { newOwnerUserId: string; keepOldOwnerAsAdmin?: boolean; reason?: string }): Promise<{ transferred: boolean }>;
    setMemberRole(groupId: string, userId: string, req: { admin: boolean; reason?: string }): Promise<{ admin: boolean }>;
  };

  readonly messages: {
    send(req: {
      senderUserId: string;
      targetId: string;
      conversationType: "SINGLE" | "GROUP";
      content: string;
      systemTip?: boolean;
      extJson?: string;
      clientMsgId?: string;
    }): Promise<SendMessageView>;
    recall(messageId: string, req: {
      targetId: string;
      conversationType: "SINGLE" | "GROUP";
      operatorUserId?: string;
      reason?: string;
    }): Promise<{ recalled: boolean }>;
  };
}

export declare function sha256Hex(body: string | Uint8Array): string;
export declare function buildCanonicalString(params: {
  method: string;
  path: string;
  rawQuery?: string;
  timestamp: string;
  nonce: string;
  rawBody?: string | Uint8Array;
}): string;
export declare function signRequest(serverSecret: string, params: {
  method: string;
  path: string;
  rawQuery?: string;
  timestamp: string;
  nonce: string;
  rawBody?: string | Uint8Array;
}): string;
