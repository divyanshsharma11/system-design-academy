import React from 'react';
import { splitDataRun, splitLabel, splitPowers, splitTerms } from './rich-text.js';

function Powers({ text }) {
  return <>{splitPowers(text).map((part, index) => index % 2 ? <sup key={index}>{part}</sup> : part)}</>;
}

// Plain lesson text: the terms the lesson says it defines are bold, and powers are raised.
export function Inline({ text, terms }) {
  return <>{splitTerms(text, terms).map((part, index) => index % 2 ? <strong className="term" key={index}>{part}</strong> : <Powers key={index} text={part} />)}</>;
}

// One bullet of a lesson block: a number run goes on its own line, a short label is bold only when the block has
// `labels: true`, and powers are raised.
export function ListItemText({ text, labels }) {
  const data = splitDataRun(text);
  if (data) return <>{data.lead}<code className="data-run">{data.run}</code></>;
  const { label, rest } = labels ? splitLabel(text) : { label: null, rest: text };
  return label ? <><strong className="item-label">{label}:</strong> <Powers text={rest} /></> : <Powers text={text} />;
}
