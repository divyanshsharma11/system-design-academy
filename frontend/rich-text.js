// Small, deterministic display rules for lesson text. None of them edits a word: each only decides how to draw
// text that is already in the lesson, and each is covered by a test that rebuilds the original text from its parts.

// A block opts in to bold labels with `labels: true` in the lesson, because a colon alone cannot tell "Weak: ..." from
// "Request A reads slot 42: it is open". Inside an opted-in block, a bullet that starts with a short "Label:" gets a bold
// label: at most five words, and a label cannot end in a connecting word, so "A reliable routine is: measure, then change
// one thing" is left as a sentence.
const connecting = new Set(['is', 'are', 'was', 'were', 'be', 'as', 'that', 'to', 'of', 'the', 'a', 'an', 'and', 'or', 'with', 'for', 'in', 'on']);
export function splitLabel(text) {
  const match = text.match(/^([^:.?!]{1,48}):\s+(?=\S)/);
  if (!match) return { label: null, rest: text };
  const words = match[1].trim().split(/\s+/);
  if (words.length > 5 || connecting.has(words[words.length - 1].toLowerCase())) return { label: null, rest: text };
  return { label: match[1], rest: text.slice(match[0].length) };
}

// A bullet that ends in a long run of plain numbers ("sorted: 80, 85, 90, ...") draws the run on its own line.
export function splitDataRun(text) {
  const match = text.match(/^(.*?:\s+)((?:\d+(?:\.\d+)?,\s+){7,}\d+(?:\.\d+)?\.?)$/);
  return match ? { lead: match[1], run: match[2] } : null;
}

// A paragraph or concept names the terms it defines (`terms` in the lesson). The first exact occurrence of each is drawn
// in bold. Returns alternating plain text and terms (terms at odd positions). A term that is missing or overlaps an earlier
// one is skipped here, and a unit test makes sure that never happens to the real lessons.
export function splitTerms(text, terms = []) {
  const spots = terms.map(term => ({ term, at: text.indexOf(term) })).filter(spot => spot.at >= 0).sort((a, b) => a.at - b.at);
  const parts = [];
  let from = 0;
  for (const { term, at } of spots) {
    if (at < from) continue;
    parts.push(text.slice(from, at), term);
    from = at + term.length;
  }
  parts.push(text.slice(from));
  return parts;
}

// "0.95^20" is drawn as 0.95 with a raised 20. Returns alternating plain text and exponent digits (odd positions).
export function splitPowers(text) {
  return text.split(/\^(\d+)/);
}
