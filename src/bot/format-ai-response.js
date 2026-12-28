import { esc } from './html.js';

function inline(text) {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/giu;
  let result = '';
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    result += esc(text.slice(end, match.index));
    const token = match[0];
    if (token.startsWith('`')) result += '<code>' + esc(token.slice(1, -1)) + '</code>';
    else if (token.startsWith('**') || token.startsWith('__')) result += '<b>' + esc(token.slice(2, -2)) + '</b>';
    else if (token.startsWith('*')) result += '<i>' + esc(token.slice(1, -1)) + '</i>';
    else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/iu);
      let valid = false;
      try { valid = link[2].length <= 1000 && ['http:', 'https:'].includes(new URL(link[2]).protocol); } catch { /* Render as text. */ }
      result += valid ? '<a href="' + esc(link[2]) + '">' + esc(link[1]) + '</a>' : esc(token);
    }
    end = match.index + token.length;
  }
  return result + esc(text.slice(end));
}

export function formatAiResponse(text) {
  const lines = String(text || '').replace(/\r\n?/gu, '\n').split('\n');
  const output = [];
  let code = null;
  for (const line of lines) {
    if (/^\s*```/u.test(line)) {
      if (code === null) code = [];
      else {
        output.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
        code = null;
      }
      continue;
    }
    if (code !== null) { code.push(line); continue; }
    // Some models escape Markdown markers even outside code blocks.
    const clean = line.replace(/\\([*_`])/gu, '$1').replace(/\s+\\\s*$/u, '');
    const heading = clean.match(/^\s{0,3}#{1,6}\s+(.+)$/u);
    const bullet = clean.match(/^\s*[-*+]\s+(.+)$/u);
    if (heading) output.push('<b>' + inline(heading[1].replace(/^\*\*(.*)\*\*$/u, '$1')) + '</b>');
    else if (bullet) output.push('• ' + inline(bullet[1]));
    else output.push(inline(clean));
  }
  if (code !== null) output.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
  return splitTelegramHtml(output.join('\n'));
}

// Split only generated tags and complete entities, closing and reopening tags
// across messages so Telegram never receives a broken HTML fragment.
export function splitTelegramHtml(html, limit = 3800) {
  const tokens = String(html).match(/<[^>]+>|&(?:amp|lt|gt|quot);|[\s\S]/gu) || [];
  const chunks = [];
  const stack = [];
  let current = '';
  for (const token of tokens) {
    const close = token.match(/^<\/(b|i|code|pre|a)>$/u);
    const open = token.match(/^<(b|i|code|pre|a)(?:\s[^>]*)?>$/u);
    const closingSize = stack.reduce((n, item) => n + item.close.length, 0);
    if (current.length + token.length + closingSize > limit && current) {
      chunks.push(current + stack.slice().reverse().map(item => item.close).join(''));
      current = stack.map(item => item.open).join('');
    }
    current += token;
    if (open) stack.push({ open: token, close: '</' + open[1] + '>' });
    else if (close) stack.pop();
  }
  if (current) chunks.push(current);
  return chunks.filter(chunk => chunk.replace(/<[^>]+>/gu, '').trim());
}
