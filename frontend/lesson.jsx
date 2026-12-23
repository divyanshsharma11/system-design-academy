import React, { useEffect, useState } from 'react';
import { dayLabel, dateLabel, Meter, PageHeading, RefLinks, ResourceCards, timingLabel } from './views.jsx';
import { PromptText, QuestionLegend } from './question.jsx';
import { Inline, ListItemText } from './rich-text.jsx';
import { draftsAvailable, readDraft, restoredQuiz, restoredText, updateDraft } from './drafts.js';
import { isRight, nextAfterStep, savedAnswer, sectionDone } from './next-step.js';
import { answerForReview, partAfterStep, partSavedAt, partText, partsOf, reviewMissesParts } from './assignment.js';

const tabs = [['learn', 'Learn'], ['practice', 'Practice'], ['assessment', 'Assessment'], ['notes', 'Notes']];
const conceptFields = [
  ['mechanism', 'How it works'], ['example', 'Example'], ['tradeoffs', 'Trade-offs'],
  ['use', 'When to use it'], ['avoid', 'When to reconsider'], ['misconception', 'Common misconception']
];
const empty = { tasks: [], notes: '', assignment: '', selfReviewed: false, attempts: [], review: null };

const levelNames = { foundations: 'Foundations', applying: 'Applying', advanced: 'Advanced' };
const sectionStatus = (section, record) => sectionDone(section, record) ? 'done'
  : section.checks.some(check => savedAnswer(record, check)) ? 'started' : 'new';
const statusMark = { done: '✓', started: '●', new: '○' };
const statusText = { done: 'Complete', started: 'In progress', new: 'Not started' };

function Checklist({ lesson, record, save, busy }) {
  const [pending, setPending] = useState(null);
  const guided = (lesson.path ?? []).some(section => section.taskId);
  return <section className="panel"><h2>Study checklist</h2>
    {guided && <p className="muted">Tasks with guided steps are earned by answering those steps' check questions correctly. Reading alone does not earn them.</p>}
    {lesson.tasks.map(task => {
      const steps = (lesson.path ?? []).flatMap((section, index) => section.taskId === task.id ? [{ section, number: index + 1 }] : []);
      if (!steps.length) return <label className="check-row" key={task.id}>
        <input type="checkbox" checked={pending?.taskId === task.id ? pending.checked : record.tasks.includes(task.id)}
          disabled={busy} onChange={async event => {
            const change = { type: 'task', lessonId: lesson.id, taskId: task.id, checked: event.target.checked };
            setPending(change);
            try {
              await save(change);
            } finally {
              setPending(null);
            }
          }} /><span><strong>{task.label}</strong><small>{task.description}</small></span>
      </label>;
      const manual = record.tasks.includes(task.id);
      const earned = manual || steps.every(({ section }) => sectionDone(section, record));
      return <div className="check-row static" key={task.id}>
        <span className={'mark' + (earned ? ' earned' : '')} aria-hidden="true">{earned ? '✓' : '○'}</span>
        <span><strong>{task.label}</strong><small>{task.description}</small>
          <small>{earned ? (manual ? 'Earned: checked earlier.' : 'Earned: guided steps complete.')
            : 'Not yet earned. Complete guided step' + (steps.length > 1 ? 's ' : ' ') + steps.map(({ number }) => number).join(', ') + '.'}</small></span>
      </div>;
    })}</section>;
}

function Check({ check, record, save, busy, number }) {
  const saved = savedAnswer(record, check);
  const [answer, setAnswer] = useState(saved?.answer ?? '');
  const right = isRight(record, check);
  const option = check.options.find(item => item.id === answer);
  const reported = saved?.answer === answer;
  return <form className="guided-check" onSubmit={event => {
    event.preventDefault();
    if (answer && !right) save({ type: 'guided-practice', practiceId: check.id, answer });
  }}>
    <fieldset className="question" disabled={right}><QuestionLegend number={number} level={check.level} prompt={check.prompt} />
      {check.options.map(item => <label className="option" key={item.id}>
        <input type="radio" name={'check-' + check.id} value={item.id} checked={answer === item.id}
          onChange={() => setAnswer(item.id)} />{item.label}</label>)}
    </fieldset>
    {!right && <button type="submit" disabled={!answer || busy}>Check answer</button>}
    <div role="status">
      {right && <p className="feedback right"><strong>Correct.</strong> {check.feedback}</p>}
      {!right && reported && <p className="feedback retry"><strong>Not quite.</strong> {option?.why ?? 'Try another option.'} Choose again and re-check; there is no limit on tries.</p>}
    </div>
  </form>;
}

// What comes after the step just finished: one primary action, never a menu.
function NextUp({ lesson, record, next, go, nextLesson }) {
  const total = lesson.path.length;
  if (next.kind === 'step') {
    const target = lesson.path[next.index];
    const number = next.index + 1;
    const verb = next.back ? 'Go to' : sectionStatus(target, record) === 'started' ? 'Continue' : 'Start';
    return <div className="next-up">
      <p className="eyebrow">Next up</p>
      <p><strong>Step {number} of {total}: {target.title}</strong>
        <small>{next.back ? 'This earlier step is not finished yet. ' : ''}About {target.readMinutes} min to read · {target.checks.length} questions</small></p>
      <button className="primary" onClick={() => go(next.index)}>{verb} step {number} <span aria-hidden="true">→</span></button>
    </div>;
  }
  if (next.kind === 'assignment') return <div className="next-up">
    <p className="eyebrow">Next up</p>
    <p><strong>Your assignment</strong><small>All {total} steps are done. {next.parts ? (next.written === next.parts ? 'All ' + next.parts + ' parts are written. Read them against the rubric, then confirm your self-review.'
      : 'Write it in ' + next.parts + ' short parts, saved one at a time' + (next.written ? ': ' + next.written + ' of ' + next.parts + ' written so far.' : '.'))
      : 'Write your design and check it against the rubric.'}</small></p>
    <a className="button primary" href={'#lesson/' + lesson.id + '/practice'}>{next.started ? 'Finish' : 'Start'} your assignment <span aria-hidden="true">→</span></a>
  </div>;
  if (next.kind === 'tasks') return <div className="next-up">
    <p className="eyebrow">Next up</p>
    <p><strong>Your study checklist</strong><small>The steps and assignment are done. Finish the remaining study tasks in the checklist to unlock the assessment.</small></p>
  </div>;
  if (next.kind === 'assessment') return <div className="next-up">
    <p className="eyebrow">Next up</p>
    <p><strong>The assessment</strong><small>The steps and assignment are done, so it is unlocked.</small></p>
    <a className="button primary" href={'#lesson/' + lesson.id + '/assessment'}>{next.attempted ? 'Try the assessment again' : 'Take the assessment'} <span aria-hidden="true">→</span></a>
  </div>;
  return <div className="next-up">
    <p className="eyebrow">Next up</p>
    <p><strong>You have finished this lesson's steps, assignment and assessment</strong><small>{nextLesson ? dayLabel(nextLesson.day) + ' is open: ' + nextLesson.title + '. ' : ''}Your answers and notes stay here whenever you want to look back.</small></p>
    {nextLesson ? <a className="button primary" href={'#lesson/' + nextLesson.id}>Start {dayLabel(nextLesson.day)} <span aria-hidden="true">→</span></a>
      : <a className="button primary" href="#dashboard">Back to the dashboard <span aria-hidden="true">→</span></a>}
  </div>;
}

function Section({ lesson, row, nextLesson, section, number, total, record, taskLabel, sources, save, busy, go }) {
  const correct = section.checks.filter(check => isRight(record, check)).length;
  const done = correct === section.checks.length;
  const next = done ? nextAfterStep(lesson, record, row, number - 1) : null;
  // The sequential "Next step" button is hidden only when the next-up block already offers that same step.
  const nextUpIsNextStep = next?.kind === 'step' && next.index === number;
  const fresh = done ? partAfterStep(lesson, record, section) : null;
  return <section className="panel guided-section" id="guided-section" tabIndex="-1">
    <p className="eyebrow">{levelNames[section.level]} · Step {number} of {total} · about {section.readMinutes} min to read · {section.checks.length} questions</p>
    <h2>{section.title}</h2>
    <p className="goal"><strong>Goal:</strong> {section.goal}</p>
    {section.blocks.map(block => <div className={'block ' + (block.kind ?? '')} key={block.heading}>
      <h3>{block.heading}</h3>{block.text && <p><Inline text={block.text} terms={block.terms} /></p>}
      {block.list && (block.ordered ? <ol>{block.list.map(item => <li key={item}><ListItemText text={item} labels={block.labels} /></li>)}</ol>
        : <ul>{block.list.map(item => <li key={item}><ListItemText text={item} labels={block.labels} /></li>)}</ul>)}
      {block.note && <aside className="note-banner" role="note"><strong>Note</strong><p>{block.note}</p></aside>}
    </div>)}
    <h3>Check yourself</h3>
    <p className="muted">Answer every question. They run from straightforward to tricky, in the style of interview questions. A wrong answer explains why and you can try again. This step is complete when all of its questions are correct.</p>
    {section.checks.map((check, index) => <Check key={check.id} check={check} number={index + 1} record={record} save={save} busy={busy} />)}
    <p className={'notice' + (done ? ' complete' : '')} role="status">{done
      ? 'Step complete.' + (taskLabel ? ' This counts toward the study task "' + taskLabel + '".' : '')
      : correct + ' of ' + section.checks.length + ' questions correct in this step.'}</p>
    {next && <NextUp lesson={lesson} record={record} next={next} go={go} nextLesson={nextLesson} />}
    {fresh && <p className="muted fresh-part">Still fresh from this step: assignment part {fresh.number}, {fresh.part.title}. <a href={'#lesson/' + lesson.id + '/practice'}>Write it now</a> or leave it for later.</p>}
    <RefLinks ids={section.refs} sources={sources} label="Sources for this step" />
    <div className="action-row guided-nav">
      <button disabled={number === 1} onClick={() => go(number - 2)}>Previous step</button>
      {number < total && !nextUpIsNextStep && <button onClick={() => go(number)}>Next step</button>}
    </div>
  </section>;
}

function PathMap({ lesson, record, row, current, go }) {
  const levels = Object.keys(levelNames).filter(level => lesson.path.some(section => section.level === level));
  const assignment = record.selfReviewed ? 'Self-reviewed' : row.assignment?.written ? row.assignment.written + ' of ' + row.assignment.parts + ' parts written'
    : record.assignment.trim() ? 'Draft saved' : 'Not started';
  const assessment = row.attemptPass ? 'Passed' : row.attemptCount ? 'Attempted' : row.ready ? 'Ready to start' : 'Unlocks after the study tasks and assignment';
  return <section className="panel"><h2>Your learning path</h2>
    <p>Work through the steps from beginner to advanced. Each step explains an idea in plain words, shows a worked example, then asks questions. Your answers are saved here and your progress is reported from them; you do not need to tick anything yourself.</p>
    <p><strong>{row.guided.sectionsComplete} of {row.guided.sections} steps complete</strong> · {row.guided.correct} of {row.guided.checks} questions answered correctly</p>
    <progress aria-label="Guided steps complete" value={row.guided.sectionsComplete} max={row.guided.sections} />
    <p className="muted">This reports practice only. It is not an assessment score and does not on its own show mastery or complete the lesson.</p>
    {lesson.timing && <p className="muted">Reading times are estimates: the explanation text of each step divided by {lesson.timing.wordsPerMinute} words a minute, rounded up. Time to answer the questions is not estimated, and the assignment and assessment come after the steps.</p>}
    <nav aria-label="Guided steps">{levels.map(level => <div className="path-level" key={level}><h3>{levelNames[level]}</h3>
      <ol className="path-steps">{lesson.path.flatMap((section, index) => section.level !== level ? [] : [<li key={section.id}>
        <button aria-current={index === current ? 'step' : undefined} onClick={() => go(index)}>
          <span className={'step-mark ' + sectionStatus(section, record)} aria-hidden="true">{statusMark[sectionStatus(section, record)]}</span>
          <span><strong>{index + 1}. {section.title}</strong><small>{statusText[sectionStatus(section, record)]}</small></span>
        </button></li>])}</ol></div>)}
    </nav>
    <h3>After the steps</h3>
    <ul className="after-path">
      <li><a href={'#lesson/' + lesson.id + '/practice'}>Build your assignment</a> <small>{assignment}</small></li>
      <li><a href={'#lesson/' + lesson.id + '/assessment'}>Take the assessment</a> <small>{assessment}</small></li>
    </ul>
  </section>;
}

function Learn({ lesson, sources, record, row, save, busy, nextLesson }) {
  const [step, setStep] = useState(0);
  const [current, setCurrent] = useState(() => {
    const first = (lesson.path ?? []).findIndex(section => !sectionDone(section, record));
    return first === -1 ? 0 : first;
  });
  const section = lesson.path?.[current];
  const go = index => {
    setCurrent(index);
    requestAnimationFrame(() => document.getElementById('guided-section')?.scrollIntoView({ block: 'start' }));
  };
  return <>
    {section && <>
      <PathMap lesson={lesson} record={record} row={row} current={current} go={go} />
      <Section key={section.id} lesson={lesson} row={row} nextLesson={nextLesson} section={section} number={current + 1} total={lesson.path.length} record={record}
        taskLabel={lesson.tasks.find(task => task.id === section.taskId)?.label} sources={sources} save={save} busy={busy} go={go} />
    </>}
    <section className="panel"><h2>Learning objectives</h2><ul>{lesson.objectives.map(item => <li key={item}>{item}</li>)}</ul></section>
    <section className="panel"><h2>{lesson.diagram.caption}</h2>
      <ol className="flow">{lesson.diagram.steps.map((item, index) => <li key={item} className={index === step ? 'current-step' : ''}>
        <button onClick={() => setStep(index)} aria-pressed={index === step}><span>{index + 1}</span>{item}</button>
      </li>)}</ol>
      <div className="section-top"><small aria-live="polite">Step {step + 1} of {lesson.diagram.steps.length}</small><div className="action-row">
        <button onClick={() => setStep(step - 1)} disabled={step === 0}>Previous</button>
        <button onClick={() => setStep(step + 1)} disabled={step === lesson.diagram.steps.length - 1}>Next step</button>
      </div></div>
    </section>
    <section className="panel"><h2>Core concepts</h2>{lesson.concepts.map((topic, index) => <details key={topic.id} open={index === 0 && !section}>
      <summary>{topic.title}</summary><p><Inline text={topic.definition} terms={topic.terms} /></p>
      <dl>{conceptFields.map(([field, label]) => <React.Fragment key={field}><dt>{label}</dt><dd className={field === 'example' ? 'saved-text' : undefined}>{topic[field]}</dd></React.Fragment>)}</dl>
      <RefLinks ids={topic.refs} sources={sources} />
    </details>)}</section>
    <section className="panel"><h2>{section ? 'Sources and further reading' : 'Reading list'}</h2>
      {section && <p>These links support the steps above and are there for checking claims and reading further. The guided path can be completed inside the app.</p>}
      <ResourceCards ids={lesson.resources} sources={sources} referenceOnly={Boolean(section)} /></section>
  </>;
}

function ReviewForm({ review, save, busy, label }) {
  const [verdict, setVerdict] = useState(review?.verdict ?? 'revise');
  const [feedback, setFeedback] = useState(review?.feedback ?? '');
  const [message, setMessage] = useState('');
  return <details className="review-form" open={review ? true : undefined}><summary>{label}</summary>
    <p className="muted">Use the rubric to review the saved work, then record the feedback here.</p>
    {review && <p className="notice"><strong>{review.verdict === 'demonstrated' ? 'Demonstrated' : 'Needs revision'}</strong> · {dateLabel(review.at)}<br />{review.feedback}</p>}
    <form onSubmit={async event => {
      event.preventDefault();
      if (await save({ verdict, feedback })) setMessage('Review saved.');
    }}>
      <label>Rubric verdict <select value={verdict} onChange={event => setVerdict(event.target.value)}>
        <option value="revise">Needs revision</option><option value="demonstrated">Demonstrated</option>
      </select></label>
      <label className="field">Tutor feedback<textarea required maxLength="50000" value={feedback} onChange={event => setFeedback(event.target.value)} /></label>
      <button disabled={busy}>Save rubric review</button> <small role="status">{message}</small>
    </form>
  </details>;
}

function downloadReview(lesson, record, attempt) {
  const bundle = {
    lesson: lesson.title,
    request: 'Review each supplied response using its rubric. Cite the specific evidence and identify what needs revision.',
    assignment: { ...lesson.assignment, answer: answerForReview(lesson, record) },
    written: attempt?.written ?? []
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = lesson.id + (attempt ? '-assessment' : '') + '-review.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const draftHint = 'Unsaved changes are kept on this device as you type. Press Save to add them to your record.';

function Practice({ lesson, record, draft, setDraft, checked, setChecked, busy, save, draftsOn }) {
  const [message, setMessage] = useState('');
  return <section className="panel">
    <h2>{lesson.assignment.title}</h2><p>{lesson.assignment.brief}</p>
    <h3>Requirements</h3><ol>{lesson.assignment.requirements.map(text => <li key={text}>{text}</li>)}</ol>
    {lesson.id === 'day-02' && <div className="action-row demo">
      {[['/demo/appointments/42', '200 · Found'], ['/demo/appointments/99', '404 · Missing'],
        ['/demo/appointments/42?simulate=error', '500 · Simulated error']].map(([href, label]) =>
        <a className="button" key={href} href={href} target="_blank" rel="noreferrer">{label} ↗</a>)}
    </div>}
    <h3>Evaluation rubric</h3><ul>{lesson.assignment.rubric.map(text => <li key={text}>{text}</li>)}</ul>
    <form onSubmit={async event => {
      event.preventDefault();
      if (await save({ type: 'assignment', text: draft, selfReviewed: checked })) setMessage('Assignment saved.');
    }}>
      <label className="field">Assignment response<textarea maxLength="50000" value={draft}
        onChange={event => { setDraft(event.target.value); setChecked(false); setMessage(''); }}
        placeholder="Write your design here. Text diagrams and code are supported." /></label>
      {draftsOn && <small className="muted">{draftHint}</small>}
      <label className="check-row"><input type="checkbox" checked={checked} disabled={!draft.trim()}
        onChange={event => { setChecked(event.target.checked); setMessage(''); }} />I finished the assignment and checked it against the rubric.</label>
      <button className="primary" disabled={busy}>Save assignment</button> <small role="status">{message}</small>
    </form>
    {record.assignment.trim() && <>
      <button className="download-review" onClick={() => downloadReview(lesson, record)}>Download assignment for review</button>
      <ReviewForm key={record.review?.at ?? record.assignment} label="Record assignment review" review={record.review}
        busy={busy} save={review => save({ type: 'review', ...review })} />
    </>}
  </section>;
}

// The assignment for lessons that split it into parts: each part is saved on its own and counted on its own.
function PartsPractice({ lesson, record, partDrafts, setPartDrafts, earlier, setEarlier, busy, save, draftsOn }) {
  const parts = partsOf(lesson);
  const [messages, setMessages] = useState({});
  const [earlierMessage, setEarlierMessage] = useState('');
  const [pendingReview, setPendingReview] = useState(null); // shows the tick at once while the save is in flight
  const hasEarlier = Boolean(record.assignment.trim());
  const written = parts.filter(part => partText(record, part).trim()).length;
  const unsaved = parts.some(part => (partDrafts[part.id] ?? '') !== partText(record, part)) || earlier !== record.assignment;
  const complete = hasEarlier || written === parts.length;
  const started = hasEarlier || written > 0;
  return <section className="panel">
    <h2>{lesson.assignment.title}</h2><p>{lesson.assignment.brief}</p>
    <h3>Requirements</h3><ol>{lesson.assignment.requirements.map(text => <li key={text}>{text}</li>)}</ol>
    <h3>Evaluation rubric</h3><ul>{lesson.assignment.rubric.map(text => <li key={text}>{text}</li>)}</ul>
    <h3>Write it one part at a time</h3>
    <p>Each part is saved on its own, in any order, on any day. Parts you have not written yet do not stop you saving the others.</p>
    <p><strong>{written} of {parts.length} parts saved</strong></p>
    <progress aria-label="Assignment parts saved" value={written} max={parts.length} />
    {draftsOn && <p><small className="muted">{draftHint}</small></p>}
    {parts.map((part, index) => {
      const text = partDrafts[part.id] ?? '';
      const savedText = partText(record, part);
      const savedAt = partSavedAt(record, part);
      return <form className="assignment-part" key={part.id} onSubmit={async event => {
        event.preventDefault();
        if (await save({ type: 'assignment-part', partId: part.id, text })) setMessages(current => ({ ...current, [part.id]: 'Part saved.' }));
      }}>
        <h3>Part {index + 1} of {parts.length}: {part.title}</h3>
        <p className="muted">{text !== savedText ? 'Unsaved changes' : savedAt ? 'Saved ' + dateLabel(savedAt) : 'Not written yet'}</p>
        <p>{part.prompt}</p>{part.items && <ul>{part.items.map(item => <li key={item}>{item}</li>)}</ul>}
        <label className="field"><span className="sr-only">Part {index + 1}: {part.title}</span><textarea maxLength="50000" value={text}
          onChange={event => { setPartDrafts(current => ({ ...current, [part.id]: event.target.value })); setMessages(current => ({ ...current, [part.id]: '' })); }}
          placeholder="Write this part here. Text diagrams and code are supported." /></label>
        <button className="primary" disabled={busy || text === savedText}>Save part {index + 1}</button> <small role="status">{messages[part.id]}</small>
      </form>;
    })}
    {hasEarlier && <details className="earlier-draft" open={earlier !== record.assignment ? true : undefined}>
      <summary>Your earlier combined draft</summary>
      <p className="muted">You saved this before the assignment was split into parts. It still counts, so you do not have to retype it. You can keep it, edit it or copy pieces into the parts.</p>
      <form onSubmit={async event => {
        event.preventDefault();
        if (await save({ type: 'assignment', text: earlier, selfReviewed: false })) setEarlierMessage('Earlier draft saved.');
      }}>
        <label className="field">Earlier combined draft<textarea maxLength="50000" value={earlier}
          onChange={event => { setEarlier(event.target.value); setEarlierMessage(''); }} /></label>
        <button disabled={busy || earlier === record.assignment}>Save earlier draft</button> <small role="status">{earlierMessage}</small>
      </form>
    </details>}
    <h3>Self-review</h3>
    <label className="check-row"><input type="checkbox" checked={pendingReview ?? record.selfReviewed} disabled={busy || !complete || unsaved}
      onChange={async event => {
        setPendingReview(event.target.checked);
        try {
          await save({ type: 'assignment-review', selfReviewed: event.target.checked });
        } finally {
          setPendingReview(null);
        }
      }} />I have written every part and checked it against the rubric.</label>
    {(!complete || unsaved) && <p className="muted">{unsaved ? 'Save your changes first, then confirm.' : 'Save all ' + parts.length + ' parts to confirm.'}</p>}
    {started && <>
      <button className="download-review" onClick={() => downloadReview(lesson, record)}>Download assignment for review</button>
      {reviewMissesParts(lesson, record) && <p className="muted">Some parts were saved after the recorded review, so it does not cover them.</p>}
      <ReviewForm key={record.review?.at ?? answerForReview(lesson, record)} label="Record assignment review" review={record.review}
        busy={busy} save={review => save({ type: 'review', ...review })} />
    </>}
  </section>;
}

function QuizForm({ lessonId, assessment, busy, submit }) {
  const [start] = useState(() => {
    const draft = readDraft(lessonId);
    return { ...restoredQuiz(draft, assessment), at: draft.at };
  });
  const [answers, setAnswers] = useState(start.answers);
  const [written, setWritten] = useState(start.written);
  const [restored, setRestored] = useState(start.restored);
  const blank = Object.values(answers).every(list => !list.length) && Object.values(written).every(text => !text);
  useEffect(() => {
    updateDraft(lessonId, { quiz: blank ? undefined : { revision: assessment.revision, answers, written } });
  }, [lessonId, assessment.revision, answers, written, blank]);
  const complete = assessment.questions.every(q => answers[q.id]?.length)
    && assessment.written.every(q => written[q.id]?.trim());
  return <form onSubmit={event => {
    event.preventDefault();
    if (complete) submit({ assessmentRevision: assessment.revision, answers, written });
  }}>
    {restored && <p className="notice" role="status">Your unsaved answers from {dateLabel(start.at)} were restored on this device. Nothing is submitted until you press Submit assessment.{' '}
      <button type="button" onClick={() => { setAnswers({}); setWritten({}); setRestored(false); }}>Clear restored answers</button></p>}
    {assessment.questions.map((q, index) => <fieldset className="question" key={q.id}>
      <QuestionLegend number={index + 1} level={q.level} prompt={q.prompt} />
      {q.type === 'multiple' && <small>Select all that apply.</small>}
      {q.options.map(option => <label className="option" key={option.id}>
        <input type={q.type === 'multiple' ? 'checkbox' : 'radio'} name={q.id}
          checked={answers[q.id]?.includes(option.id) ?? false}
          onChange={event => {
            const checked = event.target.checked;
            setAnswers(current => {
              const existing = current[q.id] ?? [];
              const selected = q.type !== 'multiple' ? [option.id]
                : checked ? [...existing, option.id] : existing.filter(id => id !== option.id);
              return { ...current, [q.id]: selected };
            });
          }} />{option.label}</label>)}
    </fieldset>)}
    <h3>Written responses</h3><p className="muted">These responses use a rubric and are reviewed separately from the objective score.</p>
    {assessment.written.map(q => <div className="written" key={q.id}>
      <label className="field">{q.prompt}<textarea required maxLength="50000" value={written[q.id] ?? ''}
        onChange={event => setWritten({ ...written, [q.id]: event.target.value })} /></label>
      <details><summary>Review rubric</summary><ul>{q.rubric.map(text => <li key={text}>{text}</li>)}</ul></details>
    </div>)}
    <button className="primary" disabled={busy || !complete}>Submit assessment</button>
  </form>;
}

// One answer stays on the line it is named on. Several chosen options are a list, because each is a full sentence.
function AnswerLine({ title, items }) {
  return items.length > 1 ? <div className="answer-line"><strong>{title}</strong><ul>{items.map(text => <li key={text}>{text}</li>)}</ul></div>
    : <p className="answer-line"><strong>{title}</strong> {items[0]}</p>;
}

function Result({ attempt, lesson, record, sources, busy, save }) {
  if (attempt.legacy) return <p className="notice">Imported reference attempt. The original score is retained. Answer-level evidence is in the original backup archive.</p>;
  return <>
    <p><strong>{attempt.correct} / {attempt.total} correct</strong> · Passing threshold at submission {attempt.threshold}%</p>
    {attempt.items.map(item => <article key={item.id} className={'result ' + (item.correct ? 'correct' : 'incorrect')}>
      <h3 className="result-head"><PromptText prompt={item.prompt} status={<span className="result-status">{item.correct ? 'Correct' : 'Incorrect'}</span>} /></h3>
      <AnswerLine title="Your answer" items={item.selected} /><AnswerLine title="Expected" items={item.expected} />
      <p>{item.explanation}</p><RefLinks ids={item.refs} sources={sources} />
    </article>)}
    <h3>Written work</h3>{attempt.written.map(item => <article className="written" key={item.id}>
      <strong>{item.prompt}</strong><p className="saved-text">{item.answer}</p>
      <details><summary>Review rubric</summary><ul>{item.rubric.map(text => <li key={text}>{text}</li>)}</ul></details>
    </article>)}
    <button className="download-review" onClick={() => downloadReview(lesson, record, attempt)}>Download written work for review</button>
    <ReviewForm key={attempt.review?.at ?? attempt.id} label="Record written assessment review" review={attempt.review} busy={busy}
      save={review => save({ type: 'review', attemptId: attempt.id, ...review })} />
  </>;
}

function Assessment({ lesson, row, record, sources, save, busy, threshold, loadAssessment,
  assessment, setAssessment, selected, setSelected }) {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const attempt = record.attempts.find(item => item.id === selected);
  async function start() {
    setError('');
    setLoading(true);
    try {
      setAssessment(await loadAssessment());
      setSelected(null);
    } catch (error) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  }
  return <>
    <section className="panel"><div className="section-top"><h2>Daily assessment</h2><span className="pill accent">Pass at {threshold}%</span></div>
      <p className="muted">{lesson.quiz.objectiveCount} objective questions, ordered from straightforward to tricky, and {lesson.quiz.writtenCount} rubric-reviewed responses.</p>
      {!row.ready && <p className="notice">Complete the study checklist and save a self-reviewed assignment to start.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {assessment && row.ready ? <QuizForm lessonId={lesson.id} assessment={assessment} busy={busy} submit={async answers => {
        const next = await save({ type: 'attempt', ...answers });
        if (!next) return;
        updateDraft(lesson.id, { quiz: undefined });
        setSelected(next.state.records[lesson.id].attempts.at(-1).id);
        setAssessment(null);
      }} /> : <button className="primary" disabled={!row.ready || busy || loading} onClick={start}>
        {loading ? 'Loading…' : record.attempts.length ? 'Retake assessment' : 'Start assessment'}</button>}
    </section>
    {record.attempts.length > 0 && <section className="panel"><h2>Attempt history</h2>
      <div className="attempts">{[...record.attempts].reverse().map(item => <button
        key={item.id} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
        {dateLabel(item.at)} · {item.score}% · {item.passed ? 'Pass' : 'Retry'}
      </button>)}</div>
      {attempt && <div className="attempt-result"><h2>Result · {attempt.score}% · {attempt.passed ? 'Passed' : 'Keep practicing'}</h2>
        <Result attempt={attempt} lesson={lesson} record={record} sources={sources} busy={busy} save={save} /></div>}
    </section>}
  </>;
}

export function Lesson({ lesson, curriculum, snapshot, tab, save, busy, loadAssessment, onDirtyChange }) {
  const row = snapshot.summary.lessons.find(item => item.id === lesson.id);
  const record = snapshot.state.records[lesson.id] ?? empty;
  const [stored] = useState(() => readDraft(lesson.id));
  const [draftsOn] = useState(draftsAvailable);
  const startNotes = restoredText(stored.notes, record.notes);
  const startAssignment = restoredText(stored.assignment, record.assignment);
  const [notes, setNotes] = useState(startNotes);
  const [assignment, setAssignment] = useState(startAssignment);
  // A restored assignment draft never carries a self-review tick: the learner confirms it again after rereading.
  const [checked, setChecked] = useState(startAssignment === record.assignment && record.selfReviewed);
  const parts = partsOf(lesson);
  const [partDrafts, setPartDrafts] = useState(() => Object.fromEntries(parts.map(part => [part.id, restoredText(stored.parts?.[part.id], partText(record, part))])));
  const changedParts = parts.filter(part => (partDrafts[part.id] ?? '') !== partText(record, part));
  const [restoredAt, setRestoredAt] = useState(() => startNotes !== record.notes || startAssignment !== record.assignment
    || parts.some(part => restoredText(stored.parts?.[part.id], partText(record, part)) !== partText(record, part)) ? stored.at : null);
  const [assessment, setAssessment] = useState(null);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState('');
  const active = tabs.some(([id]) => id === tab) ? tab : 'learn';
  const saveWork = action => save({ ...action, lessonId: lesson.id });
  const dirty = notes !== record.notes || assignment !== record.assignment || checked !== record.selfReviewed || changedParts.length > 0;
  onDirtyChange(dirty);
  useEffect(() => {
    updateDraft(lesson.id, {
      notes: notes === record.notes ? undefined : notes,
      assignment: assignment === record.assignment ? undefined : assignment
    });
  }, [lesson.id, notes, assignment, record.notes, record.assignment]);
  useEffect(() => {
    const changed = Object.fromEntries(changedParts.map(part => [part.id, partDrafts[part.id]]));
    updateDraft(lesson.id, { parts: changedParts.length ? changed : undefined });
  }, [lesson.id, partDrafts, record.assignmentParts]);
  const discardDrafts = () => {
    setNotes(record.notes);
    setAssignment(record.assignment);
    setChecked(record.selfReviewed);
    setPartDrafts(Object.fromEntries(parts.map(part => [part.id, partText(record, part)])));
    setRestoredAt(null);
    setMessage('');
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = event => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!row.unlocked) return <section className="panel"><h1>{lesson.title}</h1>
    <p>Complete the prerequisite lesson first.</p><a href="#curriculum">Return to curriculum →</a></section>;
  const next = curriculum.lessons.find(item => item.day > lesson.day
    && snapshot.summary.lessons.find(status => status.id === item.id).unlocked);
  return <>
    <p className="eyebrow">{dayLabel(lesson.day)} / {lesson.tracks.join(' + ')} · {timingLabel(lesson)}</p>
    <PageHeading title={lesson.title}>{lesson.summary}</PageHeading>
    <nav className="tabs" aria-label="Lesson sections">{tabs.map(([id, name]) => <a key={id}
      aria-current={id === active ? 'page' : undefined} href={'#lesson/' + lesson.id + '/' + id}>{name}</a>)}</nav>
    <div className="lesson-grid">
      <div className="lesson-content">
        {restoredAt && <p className="notice" role="status">Unsaved notes or assignment text from {dateLabel(restoredAt)} was restored on this device. It is not in your saved record until you press Save.{' '}
          <button type="button" onClick={discardDrafts}>Discard unsaved text</button></p>}
        {active === 'learn' && <Learn lesson={lesson} sources={curriculum.sources} record={record} row={row} save={saveWork} busy={busy} nextLesson={next} />}
        {active === 'practice' && (parts.length
          ? <PartsPractice lesson={lesson} record={record} partDrafts={partDrafts} setPartDrafts={setPartDrafts} earlier={assignment}
            setEarlier={setAssignment} busy={busy} save={saveWork} draftsOn={draftsOn} />
          : <Practice lesson={lesson} record={record} draft={assignment} setDraft={setAssignment}
            checked={checked} setChecked={setChecked} busy={busy} save={saveWork} draftsOn={draftsOn} />)}
        <div hidden={active !== 'assessment'}><Assessment lesson={lesson} row={row} record={record} sources={curriculum.sources}
          save={saveWork} busy={busy} threshold={snapshot.state.settings.passingScore} loadAssessment={loadAssessment}
          assessment={assessment} setAssessment={setAssessment} selected={selected} setSelected={setSelected} /></div>
        {active === 'notes' && <section className="panel"><h2>Personal notes</h2>
          <form onSubmit={async event => {
            event.preventDefault();
            if (await saveWork({ type: 'notes', text: notes })) setMessage('Notes saved.');
          }}>
            <label className="field">Lesson notes<textarea value={notes} maxLength="50000" onChange={event => {
              setNotes(event.target.value); setMessage('');
            }} placeholder="Write takeaways, questions or ideas to revisit." /></label>
            {draftsOn && <p><small className="muted">{draftHint}</small></p>}
            <button className="primary" disabled={busy}>Save notes</button> <small role="status">{message}</small>
          </form>
        </section>}
      </div>
      <aside className="lesson-side">
        <Checklist lesson={lesson} record={record} save={save} busy={busy} />
        <section className="panel"><h2>Lesson progress</h2>
          <Meter value={row.tasksDone} max={lesson.tasks.length} label="Checklist completion" />
          <ul className="status-list">
            {row.guided && <li><strong>Guided steps</strong><small><span className="nowrap">{row.guided.sectionsComplete} / {row.guided.sections} complete</span> · <span className="nowrap">{row.guided.correct} / {row.guided.checks} questions correct</span> · <span className="nowrap">{row.guided.attempted} attempted</span></small></li>}
            <li><strong>Study tasks earned</strong><small>{row.tasksDone} / {lesson.tasks.length}</small></li>
            <li><strong>Assignment</strong><small>{record.selfReviewed ? 'Self-reviewed' : row.assignment?.written ? row.assignment.written + ' of ' + row.assignment.parts + ' parts written' : 'Pending'}</small></li>
            <li><strong>Assessment</strong><small>{row.attemptPass ? 'Passed' : row.attemptCount ? 'Attempted' : 'Pending'}</small></li>
            <li><strong>Lesson completion</strong><small>{row.completed ? 'Earned' : 'Pending'}</small></li>
            <li><strong>Demonstrated understanding</strong><small>{row.demonstrated ? 'Rubric evidence recorded' : 'Rubric review pending'}</small></li>
          </ul>
          {next && <a className="button" href={'#lesson/' + next.id}>Next lesson →</a>}
        </section>
      </aside>
    </div>
  </>;
}
