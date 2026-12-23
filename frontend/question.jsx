import React from 'react';
import { splitPrompt } from './question-layout.js';

const difficultyNames = { straightforward: 'Straightforward', intermediate: 'Intermediate', tricky: 'Tricky' };

// One layout for every question (guided checks, the assessment and the welcome-back recall): a header line with the
// number and tags, then the scenario in normal weight, then the question itself in bold. The spaces between the
// parts keep the group's accessible name readable. When a label was lifted off the front of the text, the first letter
// of what follows is capitalised by CSS only (q-lead), so the stored wording is never changed.
// The same scenario / question split for a result card: the status ("Correct") and any label share the small header
// line, the scenario is regular weight and only the question itself is bold.
export function PromptText({ prompt, status }) {
  const { label, scenario, ask } = splitPrompt(prompt);
  return <>
    <span className="q-head">{status}{label && <span className="pill q-label">{label}</span>}</span>{' '}
    {scenario && <span className={'q-scenario' + (label ? ' q-lead' : '')}>{scenario}</span>}{' '}
    <span className={'q-ask' + (label && !scenario ? ' q-lead' : '')}>{ask}</span>
  </>;
}

export function QuestionLegend({ number, level, prompt }) {
  const { label, scenario, ask } = splitPrompt(prompt);
  const hasHead = number !== undefined || level || label;
  return <legend>
    {hasHead && <span className="q-head">
      {number !== undefined && <span className="q-number">Question {number}</span>}
      {level && <span className={'pill difficulty ' + level}>{difficultyNames[level]}</span>}
      {label && <span className="pill q-label">{label}</span>}
    </span>}{' '}
    {scenario && <span className={'q-scenario' + (label ? ' q-lead' : '')}>{scenario}</span>}{' '}
    <span className={'q-ask' + (label && !scenario ? ' q-lead' : '')}>{ask}</span>
  </legend>;
}
