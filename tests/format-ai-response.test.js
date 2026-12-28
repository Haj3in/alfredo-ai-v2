import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAiResponse, splitTelegramHtml } from '../src/bot/format-ai-response.js';

function assertBalanced(html) {
  const stack = [];
  const rest = html.replace(/<(\/?)(b|i|code|pre|a)(?:\s[^>]*)?>/gu, (_, closing, tag) => {
    if (closing) assert.equal(stack.pop(), tag);
    else stack.push(tag);
    return '';
  });
  assert.deepEqual(stack, []);
  assert.doesNotMatch(rest, /[<>]|&(?!(?:amp|lt|gt|quot);)/u);
}

test('formats headings, lists, emphasis and escaped Markdown for Telegram', () => {
  const input = '## راهنما\n- **دستمال** و آب & هوا\n۱. \\*\\*خشک کردن\\*\\*';
  const [html] = formatAiResponse(input);
  assert.equal(html, '<b>راهنما</b>\n• <b>دستمال</b> و آب &amp; هوا\n۱. <b>خشک کردن</b>');
  assertBalanced(html);
});

test('escapes raw HTML and renders links and code safely', () => {
  const input = '<script>x</script> [راهنما](https://example.com/?a=1&b=2)\n\x60a < b\x60\n\x60\x60\x60js\nif (a < b) {}\n\x60\x60\x60';
  const [html] = formatAiResponse(input);
  assert.match(html, /&lt;script&gt;/u);
  assert.match(html, /<a href="https:\/\/example\.com\/\?a=1&amp;b=2">راهنما<\/a>/u);
  assert.match(html, /<pre><code>if \(a &lt; b\)/u);
  assertBalanced(html);
});

test('long formatted responses split without breaking tags or entities', () => {
  const chunks = formatAiResponse('\x60\x60\x60\n' + '<&😀'.repeat(2200) + '\n\x60\x60\x60');
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 3800);
    assertBalanced(chunk);
  }
  assert.deepEqual(splitTelegramHtml(''), []);
});
