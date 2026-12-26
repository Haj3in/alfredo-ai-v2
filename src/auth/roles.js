export const Roles = Object.freeze({
  PLATFORM_OWNER: 'platform_owner',
  USER: 'user',
  GROUP_OWNER: 'group_owner',
  GROUP_ADMIN: 'group_admin',
  BOT_MANAGER: 'bot_manager',
  MEMBER: 'member'
});

export function isPlatformOwner(userId, ownerId) {
  return /^\d{5,20}$/.test(String(ownerId || '')) && String(userId || '') === String(ownerId);
}

export function canManagePlatform(userId, ownerId) {
  return isPlatformOwner(userId, ownerId);
}

export function canManageGroup(role) {
  return [Roles.PLATFORM_OWNER, Roles.GROUP_OWNER, Roles.GROUP_ADMIN, Roles.BOT_MANAGER].includes(role);
}

export function canChangeGroupSettings(role) {
  return [Roles.PLATFORM_OWNER, Roles.GROUP_OWNER, Roles.GROUP_ADMIN].includes(role);
}
