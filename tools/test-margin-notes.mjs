#!/usr/bin/env node
/**
 * 빌드한 글을 브라우저로 열어 ToC와 여백 각주의 배치를 확인한다.
 *
 * 사용법: bundle exec jekyll b -d <출력 디렉터리> 다음에
 *         node tools/test-margin-notes.mjs [출력 디렉터리, 기본값 _site]
 *
 * 실제 글의 각주를 기준으로 삼으므로 POSTS의 글에서 각주를 고치면 이 파일의 기대값도 고친다.
 * 브라우저는 Playwright의 Chromium을 쓰고, 없으면 설치된 Chrome을 쓴다.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(ROOT, process.argv[2] || '_site');

const POSTS = {
  // 각주 8개. 본문과 각주에 수식이 있다.
  math: '/ml/2026/11/17/emeans.html',
  // 각주 4개. 첫 각주가 가장 길고 그림이 있다.
  image: '/essay/2026/08/27/matt-pocock-skills.html'
};

// 방문 수와 박수 수를 건드리지 않도록 글을 그리는 데 필요한 곳만 연다.
const ALLOWED_HOSTS = /^(127\.0\.0\.1|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com|.*\.r2\.dev)$/;
const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml'
};

let browser;
let server;
let origin;

before(async () => {
  server = http.createServer((req, res) => {
    const file = path.join(SITE, decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!file.startsWith(SITE) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
});

after(async () => {
  await browser?.close();
  server?.close();
});

/** editHtml로 HTML을 고치면 실제 글에 없는 구성도 확인할 수 있다. */
async function openPost(t, url, { width = 1440, editHtml, ...options } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    serviceWorkers: 'block',
    ...options
  });
  t.after(() => context.close());
  await context.route('**/*', (route) =>
    ALLOWED_HOSTS.test(new URL(route.request().url()).hostname) ? route.continue() : route.abort()
  );
  if (editHtml) {
    await context.route(origin + url, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: editHtml(await response.text()) });
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(20000);
  await page.goto(origin + url, { waitUntil: 'load' });
  return page;
}

const boxOf = (page, selector) => page.locator(selector).first().boundingBox();

// 테스트마다 브라우저 컨텍스트가 따로라 동시에 돌려도 서로 영향이 없다.
describe('여백 각주', { concurrency: 4 }, () => {
  test('넓은 화면에서 ToC는 본문 왼쪽에 놓이고 본문은 화면 가운데에 남는다', async (t) => {
    const page = await openPost(t, POSTS.math);
    const toc = await boxOf(page, '#toc-wrapper');
    const body = await boxOf(page, 'main');

    assert.ok(toc.x >= 0 && toc.x + toc.width <= body.x, `ToC ${toc.x}~${toc.x + toc.width}, 본문 ${body.x}`);
    assert.ok(toc.y < 200, `ToC가 본문 첫머리 높이에서 시작해야 함: ${toc.y}`);
    assert.ok(Math.abs(body.x + body.width / 2 - 720) < 1);
  });

  /** 여백 각주와 본문 번호의 화면 위치를 문서 순서대로 읽는다. */
  const readNotes = (page) =>
    page.evaluate(() => {
      // 글자의 아래 끝. 본문과 각주의 글자 크기가 달라서 가운데보다 기준선에 가까운 아래 끝을 비교한다.
      // 위 첨자인 번호 대신 번호 바로 앞 글자로 잰다.
      const lineBottom = (textNode, offset) => {
        const range = document.createRange();
        range.setStart(textNode, offset);
        range.setEnd(textNode, offset + 1);
        return range.getBoundingClientRect().bottom;
      };
      const firstText = (root) => document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode();
      const textBefore = (el) => {
        const walker = document.createTreeWalker(document.querySelector('.content'), NodeFilter.SHOW_TEXT);
        walker.currentNode = el;
        return walker.previousNode();
      };

      const refs = [...document.querySelectorAll('.content sup a.footnote')];
      return [...document.querySelectorAll('.margin-note')]
        .filter((note) => note.offsetParent !== null)
        .map((note, i) => {
          const { left, right, top, bottom, width } = note.getBoundingClientRect();
          const before = textBefore(refs[i].parentElement);
          return {
            text: note.textContent.trim(),
            left,
            right,
            top,
            bottom,
            width,
            firstLine: lineBottom(firstText(note), 0),
            refLine: lineBottom(before, before.length - 1)
          };
        });
    });

  /** 그림을 모두 불러오고 배치가 끝난 상태로 만든다. */
  async function settle(page) {
    await page.evaluate(async () => {
      document.querySelectorAll('img[loading="lazy"]').forEach((img) => (img.loading = 'eager'));
      await Promise.all(
        [...document.images].map((img) => (img.complete ? null : new Promise((r) => (img.onload = img.onerror = r))))
      );
      await document.fonts.ready;
      await window.MathJax?.startup?.promise;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
  }

  test('넓은 화면에서 각주는 번호와 같은 줄 높이의 오른쪽 여백에 보이고 각주 목록은 숨는다', async (t) => {
    const page = await openPost(t, POSTS.math);
    await settle(page);
    const notes = await readNotes(page);
    const body = await boxOf(page, 'main');

    assert.equal(notes.length, 8);
    notes.forEach((note, i) => {
      assert.ok(note.text.startsWith(`${i + 1}. `), note.text.slice(0, 20));
      assert.ok(!note.text.includes('↩'), '돌아가기 링크는 여백 각주에 필요 없음');
      assert.ok(note.left >= body.x + body.width && note.right <= 1440);
      assert.ok(Math.abs(note.firstLine - note.refLine) <= 2, `${i + 1}번: 각주 ${note.firstLine}, 번호 ${note.refLine}`);
    });
    assert.equal(await page.locator('.footnotes').isVisible(), false);
  });

  test('각주가 길어 자리가 모자라면 전문을 보여 주고 뒤의 각주를 아래로 민다', async (t) => {
    // 좁은 폭과 큰 글자로 각주 사이 자리를 모자라게 만든다.
    const page = await openPost(t, POSTS.math, { width: 1290 });
    await settle(page);
    await page.addStyleTag({ content: '.margin-note { font-size: 40px !important; }' });
    await settle(page);
    const notes = await readNotes(page);

    const pushed = notes.filter((note) => note.firstLine - note.refLine > 40);
    assert.ok(pushed.length > 0, '밀려난 각주가 있어야 확인할 수 있음');
    notes.slice(1).forEach((note, i) => {
      assert.ok(note.top >= notes[i].bottom, `${i + 1}번과 ${i + 2}번이 겹침`);
    });
  });

  test('그림이 있는 각주는 여백 폭 안에 그림을 보여 주고 다음 각주와 겹치지 않는다', async (t) => {
    const page = await openPost(t, POSTS.image);
    await settle(page);
    const notes = await readNotes(page);
    const image = await boxOf(page, '.margin-note img');

    assert.equal(notes.length, 4);
    assert.ok(image.width > 100 && image.height > 50, `그림 ${image.width}x${image.height}`);
    assert.equal(await page.locator('.margin-note .shimmer').count(), 0, '불러온 그림에 로딩 애니메이션이 남음');
    // 그림이 늦게 표시되어 본문 높이가 바뀐 뒤에도 번호와 줄이 맞는다. 3번은 2번에 밀릴 수 있어 뺀다.
    [notes[0], notes[1]].forEach((note) => assert.ok(Math.abs(note.firstLine - note.refLine) <= 2));
    assert.ok(image.x >= notes[0].left && image.x + image.width <= notes[0].right + 1);
    notes.slice(1).forEach((note, i) => assert.ok(note.top >= notes[i].bottom));

    // 그림을 누르면 크게 보여 준다.
    await page.locator('.margin-note a.popup').click();
    await page.locator('.glightbox-container').waitFor({ timeout: 3000 });
  });

  for (const [width, expected] of [[1290, 244], [1440, 256], [1600, 290]]) {
    test(`화면 폭 ${width}px에서 여백 각주의 글자 폭은 ${expected}px이고 가로 스크롤이 없다`, async (t) => {
      const page = await openPost(t, POSTS.math, { width });
      await settle(page);
      const [note] = await readNotes(page);

      assert.ok(Math.abs(note.width - expected) <= 1, `폭 ${note.width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    });
  }

  const REF = '.content sup a.footnote';
  const backgroundOf = (page, selector) =>
    page.locator(selector).evaluate((el) => {
      el.getAnimations().forEach((animation) => animation.finish());
      return getComputedStyle(el).backgroundColor;
    });

  test('넓은 화면에서 번호에 커서를 올리면 각주 메모 대신 짝이 되는 여백 각주를 강조한다', async (t) => {
    const page = await openPost(t, POSTS.math);
    await settle(page);
    const second = page.locator(REF).nth(1);
    const plain = await backgroundOf(page, '#margin-note-2');

    await second.hover();
    assert.notEqual(await backgroundOf(page, '#margin-note-2'), plain);
    assert.equal(await backgroundOf(page, '#margin-note-1'), plain);
    assert.equal(await page.locator('#footnote-popover').isVisible(), false);
    assert.equal(await second.getAttribute('aria-describedby'), 'margin-note-2');

    await page.mouse.move(5, 5);
    assert.equal(await backgroundOf(page, '#margin-note-2'), plain);
  });

  test('번호를 누르면 여백 각주가 화면 밖에 있을 때만 그 위치로 이동한다', async (t) => {
    const page = await openPost(t, POSTS.math);
    await settle(page);
    const second = page.locator(REF).nth(1);
    const note = page.locator('#margin-note-2');
    await second.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const before = await page.evaluate(() => scrollY);

    await second.click();
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => scrollY), before, '보이는 각주로는 이동하지 않음');

    // 각주 위쪽 끝이 메뉴바 바로 아래에 있어도 모두 보이면 그대로 둔다.
    await note.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - 50, behavior: 'instant' }));
    const atTop = await page.evaluate(() => scrollY);
    await second.click();
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => scrollY), atTop, '메뉴바 바로 아래의 각주로도 이동하지 않음');

    // 앞 각주를 길게 늘려 두 번째 각주를 화면 밖으로 민다.
    await page.addStyleTag({ content: '#margin-note-1 { height: 5000px; }' });
    await settle(page);
    assert.ok((await note.boundingBox()).y > 900);
    await second.click();
    await page.waitForTimeout(1200);
    const { y, height } = await note.boundingBox();
    assert.ok(y >= 47 && y + height <= 901, `각주 위치 ${y}~${y + height}`);
  });

  test('각주로 바로 가는 주소를 넓은 화면에서 열면 여백 각주가 보인다', async (t) => {
    const page = await openPost(t, `${POSTS.math}#fn:5`);
    await settle(page);
    const { y } = await page.locator('#margin-note-5').boundingBox();
    assert.ok(y >= 47 && y < 900, `각주 위치 ${y}`);
  });

  test('각주로 바로 가는 주소라도 새로고침하면 읽던 위치에 머문다', async (t) => {
    const page = await openPost(t, `${POSTS.math}#fn:5`);
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(200);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => scrollY)) < 100);
  });

  test('보조 키를 누른 채 번호를 누르면 새 탭에서 연다', async (t) => {
    const page = await openPost(t, POSTS.math);
    const opened = page.context().waitForEvent('page', { timeout: 3000 });
    await page.locator(REF).first().click({ modifiers: ['ControlOrMeta'] });
    assert.ok((await opened).url);
  });

  test('ToC가 없는 글, 목록으로 시작하는 각주, 두 번 참조한 각주도 번호와 같은 줄 높이에 보인다', async (t) => {
    const page = await openPost(t, POSTS.math, {
      editHtml: (html) =>
        html
          .replace(/<aside aria-label="Panel"[\s\S]*?<\/aside>/, '')
          .replace('data-toc="true"', 'data-toc="false"')
          .replace(/(<li id="fn:1"[^>]*>)/, '$1<ul><li>목록</li></ul>')
          .replace('href="#fn:4"', 'href="#fn:3"')
    });
    await settle(page);
    const notes = await readNotes(page);

    assert.equal(await page.locator('#toc-wrapper').count(), 0);
    assert.equal(notes.length, 8);
    assert.match(notes[0].text, /^1\.\s*목록/);
    notes.forEach((note) => assert.ok(Math.abs(note.firstLine - note.refLine) <= 2));
  });

  test('여백 각주는 굵은 번호와 각주 목록 크기의 글자를 쓰고 Serif 설정에서 함께 줄어든다', async (t) => {
    const page = await openPost(t, POSTS.math);
    const style = () =>
      page.locator('#margin-note-1').evaluate((el) => ({
        size: parseFloat(getComputedStyle(el).fontSize),
        weight: Number(getComputedStyle(el.querySelector('strong')).fontWeight)
      }));

    const sans = await style();
    assert.equal(sans.size, 14);
    assert.ok(sans.weight >= 600);
    await page.evaluate(() => document.documentElement.setAttribute('data-font', 'serif'));
    assert.ok(Math.abs((await style()).size - 13.3) < 0.01);
  });

  test('글꼴 설정을 바꿔도 여백 각주는 번호와 같은 줄 높이에 있다', async (t) => {
    const page = await openPost(t, POSTS.math);
    await settle(page);
    await page.evaluate(() => document.documentElement.setAttribute('data-font', 'serif'));
    await settle(page);
    (await readNotes(page)).forEach((note) => assert.ok(Math.abs(note.firstLine - note.refLine) <= 2));
  });

  test('좁은 화면에서는 각주 목록과 각주 메모를 쓴다', async (t) => {
    const page = await openPost(t, POSTS.math, { width: 1289 });
    assert.equal((await readNotes(page)).length, 0);
    assert.equal(await page.locator('.footnotes').isVisible(), true);

    await page.locator(REF).first().hover();
    await page.locator('#footnote-popover').waitFor();
  });

  test('화면 폭이 바뀌면 여백 각주와 각주 목록이 서로 바뀐다', async (t) => {
    const page = await openPost(t, POSTS.math, { width: 1200 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
    assert.equal((await readNotes(page)).length, 8);
    assert.equal(await page.locator('.footnotes').isVisible(), false);

    await page.setViewportSize({ width: 1200, height: 900 });
    await settle(page);
    assert.equal((await readNotes(page)).length, 0);
    assert.equal(await page.locator('.footnotes').isVisible(), true);
    assert.equal(await page.locator(REF).first().getAttribute('aria-describedby'), null);
  });

  for (const width of [1290, 1440, 1920]) {
    test(`화면 폭 ${width}px에서 맨 위로 버튼은 여백 각주의 글자를 가리지 않는다`, async (t) => {
      const page = await openPost(t, POSTS.math, { width });
      await settle(page);
      const [note] = await readNotes(page);
      await page.evaluate(() => window.scrollTo({ top: 3000, behavior: 'instant' }));
      await page.locator('#back-to-top').waitFor(); // 스크롤해야 나타난다.
      const button = await page.locator('#back-to-top').evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right };
      });

      // 1440px보다 좁으면 버튼을 본문과 여백 각주 사이에 두고, 원의 가장자리가 양쪽으로 2px씩 걸친다.
      assert.ok(
        button.right <= note.left + 2 || button.left >= note.right,
        `버튼 ${button.left}~${button.right}, 각주 ${note.left}~${note.right}`
      );
    });
  }

  test('인쇄할 때와 자바스크립트가 꺼졌을 때는 넓은 화면에서도 각주 목록이 보인다', async (t) => {
    const print = await openPost(t, POSTS.math);
    await print.emulateMedia({ media: 'print' });
    assert.equal(await print.locator('.footnotes').isVisible(), true);
    assert.equal(await print.locator('#margin-notes').isVisible(), false);

    const noScript = await openPost(t, POSTS.math, { javaScriptEnabled: false });
    assert.equal(await noScript.locator('.footnotes').isVisible(), true);
  });
});
