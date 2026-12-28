// `profile` separates Private Mode data from the public profile of the same chat.
export function conversationScope(chat, userId, profile = 'public') {
  if (profile === 'private') {
    if (chat.type !== 'private') throw new Error('The private profile exists only in private chats');
    return { type: 'private_mode', id: String(userId) };
  }
  if (chat.type === 'private') return { type: 'private', id: String(userId) };
  return { type: 'group', id: String(chat.id) };
}
