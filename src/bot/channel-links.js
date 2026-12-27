export function getTelegramChannelButtonUrl(value) {
  const raw = typeof value === 'string' ? value : value?.channel_url;
  if (!raw) return null;
  try {
    const url = new URL(String(raw).trim());
    if (url.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(url.hostname.toLowerCase())) return null;
    if (!url.pathname || url.pathname === '/') return null;
    return url.toString();
  } catch {
    return null;
  }
}
