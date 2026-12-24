import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFile(join(root, file), 'utf8');

// The SMS Daily and Monthly views are embedded children of the SMS shell; they
// intentionally have no standalone header. Every other root page owns a header.
const EMBEDDED_CHILD_PAGES = new Set([
  'SMS Heat Planner Daily.html',
  'SMS Heat Planner Monthly.html',
]);
const SYSTEM_ERROR_PAGES = new Set([
  '404.html',
]);

const pages = (await readdir(root))
  .filter((name) => name.endsWith('.html'))
  .sort();

const appHeaderTags = (html) => {
  const tags = html.match(/<(?:header|div)\b[^>]*>/g) || [];
  return tags
    .map((tag) => ({ tag, classes: tag.match(/\bclass(?:Name)?\s*=\s*["']([^"']*)["']/)?.[1] || '' }))
    .filter(({ classes }) => classes.split(/\s+/).includes('app-header'));
};

test('every root HTML page is covered by the mobile-header audit', () => {
  assert.ok(pages.length >= 14, `expected all root HTML pages to be discovered, found ${pages.length}`);
  for (const child of EMBEDDED_CHILD_PAGES) assert.ok(pages.includes(child), `${child} must be present`);
});

test('shared theme defines one mobile-header role contract', async () => {
  const theme = await read('public/css/theme.css');
  assert.match(theme, /\.app-header\.mobile-header\s*\{[\s\S]*?display:\s*grid\s*!important/, 'header must switch to the shared mobile grid');
  assert.match(theme, /\.mobile-header\s+\.mobile-header-identity\s*\{[\s\S]*?grid-column:\s*1;grid-row:\s*1/, 'identity owns the first row');
  assert.match(theme, /\.mobile-header\s+\.mobile-header-controls\s*\{[\s\S]*?grid-column:\s*2;grid-row:\s*1/, 'page actions share the first row');
  assert.match(theme, /\.mobile-header\s+:is\(\.mobile-header-details,#fileBadge\)\s*\{[\s\S]*?grid-column:\s*1 \/ -1/, 'details span the full width');
  assert.match(theme, /\.mobile-header\s+#hubFrameHeaderSlot:not\(:empty\)\s*\{[\s\S]*?grid-column:\s*1 \/ -1/, 'shared navigation gets its own full-width row');
  assert.match(theme, /\.mobile-header\s+\.mobile-header-controls\s*>\s*button\s*\{[\s\S]*?min-width:\s*44px!important;min-height:\s*44px!important/, 'mobile page actions keep 44px touch targets');
  assert.match(theme, /\.mobile-header\s+#hubFrameHeaderSlot\s+button\s*\{[\s\S]*?min-width:\s*44px!important/, 'shared navigation keeps 44px touch targets');
});

for (const page of pages) {
  if (SYSTEM_ERROR_PAGES.has(page)) {
    test(`${page} stays a standalone error page loading shared theme tokens`, async () => {
      const html = await read(page);
      assert.match(html, /rel=["']stylesheet["'][^>]*href=["'][^"']*theme\.css/, `${page} must load the shared theme stylesheet`);
      assert.equal(appHeaderTags(html).length, 0, `${page} must stay a focused error card without an app header`);
    });
    continue;
  }
  if (EMBEDDED_CHILD_PAGES.has(page)) {
    test(`${page} stays an embedded child without a standalone header`, async () => {
      const html = await read(page);
      assert.match(html, /<body[^>]*class="[^"]*\bpage-sms-child\b/, `${page} must keep its embedded child body class`);
      assert.equal(appHeaderTags(html).length, 0, `${page} must not add a standalone app header`);
      assert.doesNotMatch(html, /\bmobile-header\b/, `${page} must not adopt the standalone mobile-header roles`);
    });
    continue;
  }

  test(`${page} uses the shared mobile-header roles on every header state`, async () => {
    const html = await read(page);
    assert.match(html, /rel=["']stylesheet["'][^>]*href=["'][^"']*theme\.css/, `${page} must load the shared theme stylesheet`);

    const headers = appHeaderTags(html);
    assert.ok(headers.length > 0, `${page} must render an app-header`);
    for (const { tag, classes } of headers) {
      assert.ok(classes.split(/\s+/).includes('mobile-header'), `${page} header is missing the mobile-header role: ${tag.slice(0, 180)}`);
    }

    assert.match(html, /\bmobile-header-identity\b/, `${page} must mark its identity region`);
    assert.match(
      html,
      /\bmobile-header-controls\b|\bmobile-header-navigation\b|id=["']hubFrameHeaderSlot["']/,
      `${page} must expose page controls, shared navigation, or a hub header slot`,
    );
  });
}
