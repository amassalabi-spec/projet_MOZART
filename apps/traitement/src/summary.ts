const LIMITS: Record<string, { sentences: number; characters: number }> = {
  short: { sentences: 2, characters: 700 },
  medium: { sentences: 4, characters: 1400 },
  long: { sentences: 7, characters: 2800 },
};

function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?…]+(?:[.!?…]+|$)/g);
  if (!matches) return [text];
  return matches.map((sentence) => sentence.trim()).filter(Boolean);
}

export function generateSummary(text: string, options: Record<string, unknown>): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    throw new Error("Chapter text is empty");
  }
  const requestedLength = typeof options.summaryLength === "string"
    ? options.summaryLength
    : "medium";
  const limit = LIMITS[requestedLength] ?? LIMITS.medium;
  const sentences = splitSentences(normalized);
  const selected: string[] = [];
  let length = 0;
  for (const sentence of sentences) {
    if (selected.length >= limit.sentences) break;
    if (selected.length > 0 && length + sentence.length > limit.characters) break;
    selected.push(sentence);
    length += sentence.length + 1;
  }
  if (selected.length === 0) {
    return normalized.slice(0, limit.characters).trim();
  }
  const summary = selected.join(" ").trim();
  return summary.length > limit.characters
    ? `${summary.slice(0, limit.characters - 1).trimEnd()}…`
    : summary;
}
