import { getMemoryContext } from './repository.js';

export async function buildConversationMessages({ chat, userId, userText, personality, memoryEnabled = true, profile, grant }) {
  const memory = memoryEnabled
    ? await getMemoryContext(chat, userId, profile, grant)
    : { scope: { type: chat.type === 'private' ? 'private' : 'group' }, summary: '', turns: [], memories: '', privateMemoryOnly: chat.type === 'private' };
  const messages = [{ role: 'system', content: personality }];
  if (memory.summary) messages.push({ role: 'system', content: `خلاصه زمینه قبلی همین گفتگو (تاریخچه کوتاه‌مدت، نه حافظه بلندمدت):\n${memory.summary}` });

  const memoryLabel = memory.privateMemoryOnly ? 'حافظه بلندمدت خصوصی همین کاربر' : 'حافظه بلندمدت مشترک همین گروه';
  const memoryStatus = memoryEnabled
    ? (memory.memories || 'هیچ موردی در حافظه بلندمدت این محدوده ثبت نشده است.')
    : 'حافظه بلندمدت این گفتگو خاموش است و هیچ موردی برای بازیابی در اختیار تو نیست.';
  messages.push({
    role: 'system',
    content: `${memoryLabel}:\n${memoryStatus}\n\nفقط مواردی را که در همین بخش حافظه بلندمدت آمده‌اند، ذخیره‌شده و قابل یادآوری در آینده بدان. وجود یک جمله در تاریخچه اخیر به معنی ثبت آن در حافظه بلندمدت نیست. اگر کاربر درباره ثبت‌شدن یا به‌خاطر سپردن چیزی پرسید و آن مورد اینجا نیست، صادقانه بگو در حافظه بلندمدت ثبت نشده؛ هرگز ادعای ذخیره‌سازی یا یادآوری قطعی نکن.`
  });

  for (const turn of memory.turns) {
    const content = memory.scope.type === 'group' && turn.role === 'user' && turn.speaker_name
      ? `${turn.speaker_name}: ${turn.content}`
      : turn.content;
    messages.push({ role: turn.role, content });
  }
  messages.push({ role: 'user', content: String(userText).slice(0, 5000) });
  return messages;
}
