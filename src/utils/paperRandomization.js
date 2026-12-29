import { randomInt } from "crypto";

export const createPaperSeed = () => randomInt(1, 2 ** 31 - 1);

/** mulberry32 — small deterministic PRNG. */
export const createRng = (seed) => {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const shuffleWith = (list = [], rng = Math.random) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export const chapterKey = (item = {}) =>
  `${String(item.subject || item._subject || "").toLowerCase()}::${String(
    item.topicId || item._topicId || item.chapter || item._chapter || ""
  )}`;

const weightedDraw = (candidates, rng) => {
  const total = candidates.reduce((sum, c) => sum + c.weight, 0);
  let roll = rng() * total;
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) return c;
  }
  return candidates[candidates.length - 1];
};

/**
 * Split `count` seats across chapters in proportion to their weights.
 * Whole shares are fixed; leftover seats go by seeded weighted draw,
 * preferring chapters that have no seat yet.
 */
export const distributeChapterSeats = (pool = [], count = 0, { rng = Math.random, weightOf } = {}) => {
  const need = Math.max(0, Number(count) || 0);
  const seen = new Set();
  const entries = [];
  for (const item of pool || []) {
    if (!item) continue;
    const key = chapterKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    const w = Number(weightOf ? weightOf(item) : 1);
    entries.push({ item, key, weight: Number.isFinite(w) && w > 0 ? w : 0.5, seats: 0 });
  }
  if (!need || !entries.length) return [];

  const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
  let assigned = 0;
  for (const e of entries) {
    const share = (need * e.weight) / totalWeight;
    e.seats = Math.floor(share);
    e.remainder = share - e.seats;
    assigned += e.seats;
  }

  while (assigned < need) {
    const unused = entries.filter((e) => e.seats === 0);
    const open = entries.filter((e) => !e.toppedUp);
    const source = unused.length ? unused : open.length ? open : entries;
    const pick = weightedDraw(
      source.map((e) => ({ e, weight: Math.max(e.remainder, 0.05) * e.weight })),
      rng
    ).e;
    pick.seats += 1;
    pick.toppedUp = true;
    assigned += 1;
  }

  const seats = [];
  for (const e of entries) {
    for (let i = 0; i < e.seats; i += 1) {
      seats.push({ ...e.item, _allocScore: e.weight });
    }
  }
  return shuffleWith(seats, rng);
};

export const chapterTargets = (seats = []) => {
  const targets = {};
  for (const seat of seats) {
    const key = chapterKey(seat);
    targets[key] = (targets[key] || 0) + 1;
  }
  return targets;
};

const groupKeyOf = (q) => String(q?._connectedGroup || q?.connectedGroup || "").trim();

/** Shuffle within each subject, keeping passage groups together. */
export const shufflePaperQuestions = (questions = [], seed, subjectOrder = []) => {
  const rng = createRng(Number(seed) ^ 0x5bd1e995);
  const bySubject = new Map();
  for (const s of subjectOrder || []) bySubject.set(String(s).toLowerCase(), []);

  const groupSubject = new Map();
  for (const q of questions || []) {
    const subject = String(q?._subject || q?.subject || "").toLowerCase();
    const group = groupKeyOf(q);
    const owner = group && groupSubject.has(group) ? groupSubject.get(group) : subject;
    if (group && !groupSubject.has(group)) groupSubject.set(group, owner);
    if (!bySubject.has(owner)) bySubject.set(owner, []);
    bySubject.get(owner).push(q);
  }

  const out = [];
  for (const list of bySubject.values()) {
    const blocks = [];
    const groups = new Map();
    for (const q of list) {
      const group = groupKeyOf(q);
      if (!group) {
        blocks.push([q]);
        continue;
      }
      if (!groups.has(group)) {
        const block = [];
        groups.set(group, block);
        blocks.push(block);
      }
      groups.get(group).push(q);
    }
    for (const block of groups.values()) {
      block.sort((a, b) => (Number(a._passagePackIndex) || 0) - (Number(b._passagePackIndex) || 0));
    }
    for (const block of shuffleWith(blocks, rng)) out.push(...block);
  }
  return out;
};
