import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { compareRankings, CURRENT_RANKINGS_PATH, readRankings, writeAnnotatedChart } from './rank-changes.mjs';

const IMAGE_PATH = 'intelligence-index.png';
const ANNOTATED_PATH = 'intelligence-index-annotated.png';
const STATE_DIR = '.state';
const REFERENCE_PATH = path.join(STATE_DIR, 'last-image-reference.png');
const RANKINGS_REFERENCE_PATH = path.join(STATE_DIR, 'last-rankings.json');
const LEGACY_HASH_PATH = path.join(STATE_DIR, 'last-image.sha256');

// The downloaded chart can be visually identical while differing by tiny
// renderer/color/alpha details. Compare a normalized visual reference instead
// of requiring every decoded pixel to be byte-for-byte identical.
const NORMALIZED_WIDTH = 1024;
const MIN_STRONG_DIFF = 24;
const MIN_VERY_STRONG_DIFF = 48;

// A real score/label/bar change produces many high-contrast pixels.
// Small browser anti-aliasing/rendering noise should stay below these limits.
const STRONG_PIXEL_LIMIT = 120;
const VERY_STRONG_PIXEL_LIMIT = 40;
const MEAN_DIFF_LIMIT = 0.35;

function setOutput(name, value) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outputFile) {
    fs.appendFileSync(outputFile, `${name}=${value}\n`);
  }
  console.log(`${name}=${value}`);
}

async function normalizeToPng(input, output) {
  await sharp(input)
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .resize({
      width: NORMALIZED_WIDTH,
      fit: 'inside',
      withoutEnlargement: true,
      kernel: sharp.kernel.lanczos3,
    })
    .blur(0.5)
    .removeAlpha()
    .png({
      compressionLevel: 9,
      adaptiveFiltering: false,
    })
    .toFile(output);
}

async function readRgb(file) {
  return sharp(file)
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
}

if (!fs.existsSync(IMAGE_PATH)) {
  throw new Error(`${IMAGE_PATH} does not exist.`);
}

const rankings = readRankings(CURRENT_RANKINGS_PATH);
const previousRankings = readRankings(RANKINGS_REFERENCE_PATH);
if (previousRankings && !rankings) {
  throw new Error(`${CURRENT_RANKINGS_PATH} is missing. Run the download step first.`);
}

fs.mkdirSync(STATE_DIR, { recursive: true });

const tempReference = path.join(STATE_DIR, 'current-image-reference.png');
await normalizeToPng(IMAGE_PATH, tempReference);

if (rankings && !previousRankings) {
  fs.renameSync(tempReference, REFERENCE_PATH);
  fs.writeFileSync(RANKINGS_REFERENCE_PATH, `${JSON.stringify(rankings, null, 2)}\n`);
  fs.rmSync(LEGACY_HASH_PATH, { force: true });
  console.log('Rankings baseline created. A second snapshot is needed to report rank changes.');
  setOutput('changed', 'false');
  setOutput('state_updated', 'true');
  setOutput('reason', 'rankings_baseline_created');
  process.exit(0);
}

// If the visual baseline is missing, treat the current chart as a change once.
// This both repairs/migrates old state and ensures the current chart is posted
// instead of silently establishing a baseline forever.
if (!rankings && !fs.existsSync(REFERENCE_PATH)) {
  fs.renameSync(tempReference, REFERENCE_PATH);

  if (fs.existsSync(LEGACY_HASH_PATH)) {
    fs.unlinkSync(LEGACY_HASH_PATH);
  }

  console.log('Visual comparison baseline created. Current chart will be posted once.');
  setOutput('changed', 'true');
  setOutput('state_updated', 'true');
  setOutput('reason', 'baseline_created');
  process.exit(0);
}

const changes = rankings ? compareRankings(previousRankings, rankings) : [];
const previous = fs.existsSync(REFERENCE_PATH) ? await readRgb(REFERENCE_PATH) : null;
const current = await readRgb(tempReference);

let changed = false;
let reason = 'visually_unchanged';

if (changes.length > 0) {
  changed = true;
  reason = 'rankings_changed';
} else if (!previous) {
  changed = true;
  reason = 'visual_baseline_missing';
} else if (
  previous.info.width !== current.info.width ||
  previous.info.height !== current.info.height ||
  previous.info.channels !== current.info.channels
) {
  changed = true;
  reason = 'dimensions_changed';
} else {
  const pixels = current.info.width * current.info.height;
  let strongPixels = 0;
  let veryStrongPixels = 0;
  let totalMaxDiff = 0;
  let maxObservedDiff = 0;

  for (let i = 0; i < current.data.length; i += current.info.channels) {
    let pixelDiff = 0;

    for (let c = 0; c < current.info.channels; c++) {
      const d = Math.abs(current.data[i + c] - previous.data[i + c]);
      if (d > pixelDiff) pixelDiff = d;
    }

    totalMaxDiff += pixelDiff;
    if (pixelDiff > maxObservedDiff) maxObservedDiff = pixelDiff;
    if (pixelDiff >= MIN_STRONG_DIFF) strongPixels++;
    if (pixelDiff >= MIN_VERY_STRONG_DIFF) veryStrongPixels++;
  }

  const meanDiff = totalMaxDiff / pixels;
  const strongRatio = strongPixels / pixels;
  const veryStrongRatio = veryStrongPixels / pixels;

  console.log(`Visual diff mean: ${meanDiff.toFixed(4)}`);
  console.log(`Max observed diff: ${maxObservedDiff}`);
  console.log(
    `Strong pixels (>=${MIN_STRONG_DIFF}): ${strongPixels} / ${pixels} (${(strongRatio * 100).toFixed(5)}%)`
  );
  console.log(
    `Very strong pixels (>=${MIN_VERY_STRONG_DIFF}): ${veryStrongPixels} / ${pixels} (${(veryStrongRatio * 100).toFixed(5)}%)`
  );

  changed =
    meanDiff >= MEAN_DIFF_LIMIT ||
    strongPixels >= STRONG_PIXEL_LIMIT ||
    veryStrongPixels >= VERY_STRONG_PIXEL_LIMIT;

  if (changed) {
    reason = 'meaningful_visual_change';
  }
}

if (changed) {
  if (rankings) {
    await writeAnnotatedChart(IMAGE_PATH, ANNOTATED_PATH, changes, rankings.length);
    fs.writeFileSync(RANKINGS_REFERENCE_PATH, `${JSON.stringify(rankings, null, 2)}\n`);
  }
  fs.renameSync(tempReference, REFERENCE_PATH);
  console.log('Meaningful visual change detected.');
  setOutput('changed', 'true');
  setOutput('state_updated', 'true');
  setOutput('reason', reason);
} else {
  fs.unlinkSync(tempReference);
  console.log('Image is visually unchanged; tiny rendering differences were ignored.');
  setOutput('changed', 'false');
  setOutput('state_updated', 'false');
  setOutput('reason', reason);
}
