/** Escape any dynamic value before it enters a Telegram HTML message. */
export const esc = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export const HTML = Object.freeze({ parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
