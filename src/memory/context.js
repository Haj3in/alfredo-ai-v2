import { getMemoryContext } from './repository.js';

export async function buildConversationMessages({ chat, userId, userText, personality, memoryEnabled = true }) {
  const memory = memoryEnabled ? await getMemoryContext(chat, userId) : { scope: { type: chat.type === 'private' ? 'private' : 'group' }, summary: '', turns: [], memories: '', privateMemoryOnly: chat.type === 'private' };
  const messages = [{ role: 'system', content: personality }];
  if (memory.summary) messages.push({ role: 'system', content: `خلاصه زمینه قبلی همین گفتگو:\n${memory.summary}` });
  if (memory.memories) {
    const label = memory.privateMemoryOnly ? 'حافظه خصوصی همین کاربر' : 'اطلاعات مشترک همین گروه';
    messages.push({ role: 'system', content: `${label}:\n${memory.memories}` });
  }
  for (const turn of memory.turns) {
    const content = memory.scope.type === 'group' && turn.role === 'user' && turn.speaker_name
      ? `${turn.speaker_name}: ${turn.content}`
      : turn.content;
    messages.push({ role: turn.role, content });
  }
  messages.push({ role: 'user', content: String(userText).slice(0, 5000) });
  return messages;
}
