import fs from 'node:fs';
import sharp from 'sharp';

export const CURRENT_RANKINGS_PATH = 'intelligence-index-rankings.json';

export function readRankings(file) {
  if (!fs.existsSync(file)) return null;

  const rankings = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rankings) || rankings.length === 0
      || rankings.some((model) => !model?.id || typeof model.id !== 'string'
        || typeof model.name !== 'string' || !model.name.trim() || !Number.isFinite(model.score))
      || new Set(rankings.map(({ id }) => id)).size !== rankings.length) {
    throw new Error(`Invalid Intelligence Index rankings in ${file}.`);
  }
  return rankings;
}

export function compareRankings(previous, current) {
  const previousById = new Map(previous.map((model, index) => [model.id, { ...model, rank: index + 1 }]));
  const changes = [];
  for (const [index, model] of current.entries()) {
    const before = previousById.get(model.id);
    previousById.delete(model.id);
    const rank = index + 1;
    if (!before || before.rank !== rank || before.score !== model.score || before.name !== model.name) {
      changes.push({ model, before, rank });
    }
  }
  for (const before of previousById.values()) {
    changes.push({ model: before, before, rank: null });
  }
  return changes;
}

function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, (char) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]
  ));
}

// The site adds a header and padding to its export. Find the common baseline
// directly in the PNG, and mark bars only when all positions can be matched.
function locateBars({ data, info: { width, height } }, count) {
  const step = width / count;
  const margin = Math.max(2, Math.floor(step * 0.1));
  const hasColor = (x, y) => {
    const offset = (y * width + x) * 3;
    const red = data[offset];
    const green = data[offset + 1];
    const blue = data[offset + 2];
    return Math.min(red, green, blue) < 195;
  };
  const getRuns = (y) => {
    const runs = [];
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && hasColor(x, y)) continue;
      if (x - start >= margin && x - start <= step) runs.push({ left: start, right: x });
      start = x + 1;
    }
    return runs;
  };

  for (let y = height - 1; y >= 2; y--) {
    const runs = getRuns(y);
    if (runs.length !== count || count < 2) continue;
    const centers = runs.map(({ left, right }) => (left + right) / 2);
    const pitch = (centers.at(-1) - centers[0]) / (count - 1);
    if (Math.abs(pitch - step) > step * 0.25
        || centers.some((center, i) => Math.abs(center - centers[0] - i * pitch) > margin)
        || !centers.every((center) => hasColor(Math.floor(center), y - 2))) continue;

    return runs.map(({ left, right }) => {
      const inside = [0.2, 0.8].map((part) => Math.floor(left + (right - left) * part));
      let top = y;
      while (top > 0 && inside.some((x) => hasColor(x, top - 1))) top--;
      return { left, right, top, bottom: y + 1 };
    });
  }
  return [];
}

const UP = '#047857';
const DOWN = '#b91c1c';
const NEW = '#1d4ed8';
const SCORE = '#6d28d9';

function centerOf(bar) {
  return (bar.left + bar.right) / 2;
}

function badge(x, y, text, color, width) {
  const size = Math.max(25, text.length * 7 + 10);
  const center = Math.max(size / 2 + 2, Math.min(width - size / 2 - 2, x));
  return `
    <rect x="${center - size / 2}" y="${y - 15}" width="${size}" height="18" rx="5" fill="#fff" stroke="${color}" stroke-width="1.4"/>
    <text x="${center}" y="${y - 2}" text-anchor="middle" font-size="11" font-weight="bold" fill="${color}">${escapeXml(text)}</text>`;
}

function layoutArrows(changes, bars, width) {
  const lanes = [];
  const arrows = [];
  for (const { before, rank } of changes) {
    if (!before || !rank || before.rank === rank) continue;
    const target = bars[rank - 1];
    const end = centerOf(target);
    const origin = bars[before.rank - 1];
    const color = before.rank > rank ? UP : DOWN;
    // Offset the start within its slot so a bar that also receives an arrow has a separate line.
    const start = origin ? centerOf(origin) + (color === UP ? 8 : -8) : width - 12;
    const left = Math.min(start, end) - 9;
    const right = Math.max(start, end) + 9;
    let lane = lanes.findIndex((intervals) => intervals.every(([a, b]) => b < left || a > right));
    if (lane === -1) {
      lane = lanes.length;
      lanes.push([]);
    }
    lanes[lane].push([left, right]);
    arrows.push({ start, end, target, lane, color, previousRank: before.rank });
  }
  return { arrows, laneCount: lanes.length };
}

function drawArrow({ start, end, target, lane, color }, sourceY, gap) {
  const through = sourceY - 20 - lane * 14;
  const tip = target.top + gap - 4;
  const bend = Math.sign(end - start) * 6;
  const path = `M ${start} ${sourceY} V ${through + 6} Q ${start} ${through} ${start + bend} ${through}
    H ${end - bend} Q ${end} ${through} ${end} ${through + 6} V ${tip - 6}`;
  return `
    <path d="${path}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
    <path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <path d="M ${end - 4.5} ${tip - 8} H ${end + 4.5} L ${end} ${tip} Z" fill="${color}" stroke="#fff" stroke-width="1"/>`;
}

function chartNotes(changes, bars) {
  if (changes.length === 0) return ['Chart updated · Displayed ranks and scores unchanged'];
  if (bars.length === 0) {
    return changes.map(({ model, before, rank }) => {
      if (!rank) return `Left #${before.rank} · ${model.name}`;
      if (!before) return `New at #${rank} · ${model.name}`;
      const position = before.rank === rank ? `#${rank}` : `#${before.rank} → #${rank}`;
      const score = before.score === model.score ? '' : ` · ${before.score} → ${model.score}`;
      return `${position} · ${model.name}${score}`;
    });
  }
  return changes.filter(({ rank }) => !rank)
    .map(({ model, before }) => `Left #${before.rank} · ${model.name}`);
}

export async function writeAnnotatedChart(image, output, changes, modelCount) {
  const { data, info: { width, height } } = await sharp(image)
    .flatten({ background: '#fff' }).toColourspace('srgb')
    .resize({ width: 1024 }).png().toBuffer({ resolveWithObject: true });
  const raw = await sharp(data).raw().toBuffer({ resolveWithObject: true });
  const bars = changes.some(({ rank }) => rank) ? locateBars(raw, modelCount) : [];
  const { arrows, laneCount } = bars.length ? layoutArrows(changes, bars, width) : { arrows: [], laneCount: 0 };
  const notes = chartNotes(changes, bars);
  const hasNewModels = bars.length && changes.some(({ rank, before }) => rank && !before);

  // Open up space just above the tallest bar, keeping the original chart labels and axes visible.
  const split = bars.length ? Math.max(1, Math.min(...bars.map(({ top }) => top)) - 4) : 0;
  const noteHeight = notes.length * 23;
  const arrowHeight = laneCount ? 32 + laneCount * 14 : 0;
  // Keep the arrowhead below the source badge when two models swap adjacent slots.
  const clearance = hasNewModels ? 20 : laneCount ? 12 : 0;
  const gap = noteHeight + arrowHeight + clearance;
  const sourceY = split + noteHeight + arrowHeight - 12;
  const outputHeight = height + gap;
  const markings = [];
  for (const { before, rank, model } of changes) {
    const bar = rank ? bars[rank - 1] : null;
    if (!bar) continue;
    const color = !before ? NEW : before.rank > rank ? UP : before.rank < rank ? DOWN : SCORE;
    const outline = `x="${bar.left - 2}" y="${bar.top + gap - 2}" width="${bar.right - bar.left + 4}" height="${bar.bottom - bar.top + 4}" rx="4" fill="none"`;
    markings.push(`<rect ${outline} stroke="#fff" stroke-width="5"/><rect ${outline} stroke="${color}" stroke-width="2.5"/>`);
    if (!before) {
      markings.push(badge(centerOf(bar), bar.top + gap - 5, 'NEW', NEW, width));
    } else if (before.score !== model.score || before.name !== model.name) {
      const text = before.score !== model.score ? `${before.score}→${model.score}` : 'RENAMED';
      // Leave the arrowhead visible on moves that also changed score.
      markings.push(badge(centerOf(bar), bar.bottom + gap - 5, text, SCORE, width));
    }
  }
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${outputHeight}">
    <g font-family="DejaVu Sans, sans-serif" font-size="13" fill="#475569">
      ${notes.map((note, i) => `<text x="20" y="${split + 16 + i * 23}">${escapeXml(note)}</text>`).join('')}
      ${markings.join('')}
      ${arrows.map((arrow) => drawArrow(arrow, sourceY, gap)).join('')}
      ${arrows.map(({ start, previousRank, color }) => badge(start, sourceY + 8, `#${previousRank}`, color, width)).join('')}
    </g>
  </svg>`);
  const chartParts = [{ input: data, top: gap, left: 0 }];
  if (split && gap) {
    const header = await sharp(data).extract({ left: 0, top: 0, width, height: split }).png().toBuffer();
    const plot = await sharp(data).extract({ left: 0, top: split, width, height: height - split }).png().toBuffer();
    chartParts[0] = { input: header, top: 0, left: 0 };
    chartParts.push({ input: plot, top: split + gap, left: 0 });
  }
  await sharp({ create: { width, height: outputHeight, channels: 3, background: '#fff' } })
    .composite([...chartParts, { input: overlay }])
    .png().toFile(output);
}
