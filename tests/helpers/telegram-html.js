import assert from 'node:assert/strict';

/** Strict subset check: balanced b/i/code tags and no unescaped <, > or &. */
export function assertTelegramHtml(text) {
  const stack = [];
  const rest = String(text).replace(/<(\/?)(b|i|code)>/g, (_, closing, tag) => {
    if (closing) assert.equal(stack.pop(), tag, `unbalanced </${tag}> in: ${text}`);
    else stack.push(tag);
    return '';
  });
  assert.deepEqual(stack, [], `unclosed tag in: ${text}`);
  assert.doesNotMatch(rest, /[<>]|&(?!(amp|lt|gt|quot);)/, `unescaped character in: ${text}`);
}
