import { chromium } from 'playwright-core';
import fs from 'node:fs';

const PAGE_URL = 'https://artificialanalysis.ai/#intelligence';
const OUTPUT = 'intelligence-index.png';
const RANKINGS_OUTPUT = 'intelligence-index-rankings.json';

function findSystemChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/google-chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'Google Chrome was not found. This workflow expects the preinstalled Chrome on the GitHub Ubuntu runner.'
  );
}

const chromePath = findSystemChrome();
console.log(`Using system Chrome: ${chromePath}`);

const browser = await chromium.launch({
  headless: true,
  executablePath: chromePath,
});

const context = await browser.newContext({
  acceptDownloads: true,
  viewport: { width: 1600, height: 1200 },
});
const page = await context.newPage();

async function acceptCookiesIfPresent() {
  const patterns = [
    /accept all/i,
    /accept cookies/i,
    /^accept$/i,
    /allow all/i,
    /^agree$/i,
  ];

  for (const pattern of patterns) {
    const button = page.getByRole('button', { name: pattern }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => {});
      await page.waitForTimeout(700);
      break;
    }
  }
}

async function readRankings(panel) {
  const chart = panel.locator('svg.recharts-surface');
  await chart.locator('.recharts-bar-rectangle [data-chart-item-id]').first().waitFor();
  return chart.evaluate((svg) => {
    const bars = [...svg.querySelectorAll('.recharts-bar-rectangle [data-chart-item-id]')]
      .map((bar) => ({
        id: bar.getAttribute('data-chart-item-id'),
        x: Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2,
      }))
      .sort((a, b) => a.x - b.x);
    const labels = [...svg.querySelectorAll('.recharts-xAxis-tick-labels > g > g')]
      .map((tick) => ({
        name: tick.querySelector('a, title')?.textContent.trim(),
        x: tick.transform.baseVal.getItem(0).matrix.e,
      }))
      .sort((a, b) => a.x - b.x);
    const scores = [...svg.querySelectorAll('.recharts-label-list > text')]
      .map((text) => ({ x: Number(text.getAttribute('x')), score: text.textContent.trim() }))
      .sort((a, b) => a.x - b.x);

    if (bars.length === 0 || new Set(bars.map(({ id }) => id)).size !== bars.length
        || bars.length !== labels.length || bars.length !== scores.length) {
      throw new Error('Could not match Intelligence Index bars to model names and scores.');
    }

    return bars.map(({ id, x }, index) => {
      const label = labels[index];
      const { score, x: scoreX } = scores[index];
      if (!id || !label.name || !/^\d+(?:\.\d+)?$/.test(score)
          || Math.abs(x - label.x) > 2 || Math.abs(x - scoreX) > 2) {
        throw new Error(`Could not read the model and score for chart position ${index + 1}.`);
      }
      return { id, name: label.name, score: Number(score) };
    });
  });
}

try {
  console.log(`Opening ${PAGE_URL}`);

  await page.goto(PAGE_URL, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });

  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await acceptCookiesIfPresent();

  // Allow the chart and controls to finish rendering.
  await page.waitForTimeout(3000);

  const panel = page.locator('#intelligence').getByRole('tabpanel', { name: /^Intelligence Index/i });
  const button = panel.getByRole('button', { name: 'Download chart as image', exact: true });
  await button.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const rankings = await readRankings(panel);

  console.log('Clicking Download Image...');

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    button.click(),
  ]);

  console.log(`Browser download filename: ${download.suggestedFilename()}`);
  await download.saveAs(OUTPUT);

  const stats = fs.statSync(OUTPUT);
  if (stats.size < 1000) {
    throw new Error(`Downloaded file is suspiciously small: ${stats.size} bytes`);
  }

  fs.writeFileSync(RANKINGS_OUTPUT, `${JSON.stringify(rankings, null, 2)}\n`);
  console.log(`Saved ${OUTPUT} (${Math.round(stats.size / 1024)} KB)`);
  console.log(`Saved ${rankings.length} chart positions to ${RANKINGS_OUTPUT}`);
} catch (error) {
  console.error(error);

  await page.screenshot({
    path: 'debug-page.png',
    fullPage: true,
  }).catch(() => {});

  process.exitCode = 1;
} finally {
  await browser.close();
}
