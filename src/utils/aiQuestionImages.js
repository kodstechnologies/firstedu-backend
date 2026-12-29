export const AI_PAPER_IMAGE_FOLDER = "ai-paper-images";
export const MAX_AI_IMAGES_PER_TARGET = 5;

const clean = (value) => (typeof value === "string" ? value.trim() : "");

export const toImageList = (value) => {
  const list = Array.isArray(value) ? value : [value];
  return [...new Set(list.map(clean).filter(Boolean))];
};

/** Prefer the multi-image field; fall back to the legacy single imageUrl. */
export const readImageList = (source = {}) => {
  const many = toImageList(source?.imageUrls);
  return many.length ? many : toImageList(source?.imageUrl);
};

export const questionImageFields = (list = []) => {
  const imageUrls = toImageList(list).slice(0, MAX_AI_IMAGES_PER_TARGET);
  return { imageUrls, imageUrl: imageUrls[0] || null };
};

export const optionImageFields = (list = []) => {
  const imageUrls = toImageList(list).slice(0, MAX_AI_IMAGES_PER_TARGET);
  return imageUrls.length ? { imageUrls, imageUrl: imageUrls[0] } : {};
};

export const normalizeAiOptions = (options) => {
  if (!Array.isArray(options)) return options;
  return options.map((opt) => {
    if (!opt || typeof opt !== "object") return opt;
    const plain = typeof opt.toObject === "function" ? opt.toObject() : opt;
    return {
      text: plain.text != null ? String(plain.text) : "",
      isCorrect: Boolean(plain.isCorrect),
      ...optionImageFields(readImageList(plain)),
    };
  });
};

/**
 * Images are managed by the dedicated images endpoint. A content edit keeps
 * whatever images the matching existing option already had.
 */
export const preserveOptionImages = (incoming, existing = []) => {
  if (!Array.isArray(incoming)) return incoming;
  const current = Array.isArray(existing) ? existing : [];
  // The AI edit form echoes each option's own images so removals keep alignment.
  const echoed = incoming.some((opt) => Array.isArray(opt?.imageUrls));
  if (echoed) {
    const known = new Set(current.flatMap((o) => readImageList(o)));
    return incoming.map((opt) => ({
      text: opt?.text != null ? String(opt.text) : "",
      isCorrect: Boolean(opt?.isCorrect),
      ...optionImageFields(readImageList(opt).filter((url) => known.has(url))),
    }));
  }
  return incoming.map((opt, index) => {
    if (!opt || typeof opt !== "object") return opt;
    const byId = opt._id
      ? current.find((o) => o?._id && String(o._id) === String(opt._id))
      : null;
    const prev = byId || current[index];
    const kept = prev ? readImageList(prev) : [];
    return {
      text: opt.text != null ? String(opt.text) : "",
      isCorrect: Boolean(opt.isCorrect),
      ...optionImageFields(kept.length ? kept : readImageList(opt)),
    };
  });
};
