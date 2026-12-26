export function conversationScope(chat, userId) {
  if (chat.type === 'private') return { type: 'private', id: String(userId) };
  return { type: 'group', id: String(chat.id) };
}
