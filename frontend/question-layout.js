// Lays a question prompt out as: an optional label ("Illustrative load test"), the scenario, then the question itself.
// This only decides where to break the existing text. It never edits, drops or reorders a word of the prompt,
// so question IDs, answer keys and the lesson revision are unaffected.
const labelPattern = /^(Illustrative[^:]{0,40}):\s+/;
const askStart = /^(Select|Choose|Pick|Mark)\b/;
const sentenceBreak = /(?<=[.?!]['"’”]?)\s+(?=[A-Z0-9‘'"(])/;

export function splitPrompt(prompt) {
  let rest = String(prompt).trim();
  let label = null;
  const match = rest.match(labelPattern);
  if (match) {
    label = match[1];
    rest = rest.slice(match[0].length);
  }
  const sentences = rest.split(sentenceBreak);
  const last = sentences[sentences.length - 1];
  // Several sentences: the last one is the thing being asked, when it is a question or an instruction to select.
  if (sentences.length > 1 && (last.endsWith('?') || askStart.test(last))) {
    return { label, scenario: sentences.slice(0, -1).join(' '), ask: last };
  }
  return { label, scenario: null, ask: rest };
}
