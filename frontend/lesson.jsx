import React, { useEffect, useState } from 'react';
import { dayLabel, dateLabel, Meter, PageHeading, RefLinks, ResourceCards } from './views.jsx';

const tabs = [['learn', 'Learn'], ['practice', 'Practice'], ['assessment', 'Assessment'], ['notes', 'Notes']];
const conceptFields = [
  ['mechanism', 'How it works'], ['example', 'Example'], ['tradeoffs', 'Trade-offs'],
  ['use', 'When to use it'], ['avoid', 'When to reconsider'], ['misconception', 'Common misconception']
];
const empty = { tasks: [], notes: '', assignment: '', selfReviewed: false, attempts: [], review: null };

function Checklist({ lesson, record, save, busy }) {
  const [pending, setPending] = useState(null);
  return <section className="panel"><h2>Study checklist</h2>{lesson.tasks.map(task => <label className="check-row" key={task.id}>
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
  </label>)}</section>;
}

function Learn({ lesson, sources }) {
  const [step, setStep] = useState(0);
  return <>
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
    <section className="panel"><h2>Core concepts</h2>{lesson.concepts.map((topic, index) => <details key={topic.id} open={index === 0}>
      <summary>{topic.title}</summary><p>{topic.definition}</p>
      <dl>{conceptFields.map(([field, label]) => <React.Fragment key={field}><dt>{label}</dt><dd>{topic[field]}</dd></React.Fragment>)}</dl>
      <RefLinks ids={topic.refs} sources={sources} />
    </details>)}</section>
    <section className="panel"><h2>Reading list</h2><ResourceCards ids={lesson.resources} sources={sources} /></section>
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
    assignment: { ...lesson.assignment, answer: record.assignment },
    written: attempt?.written ?? []
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = lesson.id + (attempt ? '-assessment' : '') + '-review.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Practice({ lesson, record, draft, setDraft, checked, setChecked, busy, save }) {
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

function QuizForm({ assessment, busy, submit }) {
  const [answers, setAnswers] = useState({});
  const [written, setWritten] = useState({});
  const complete = assessment.questions.every(q => answers[q.id]?.length)
    && assessment.written.every(q => written[q.id]?.trim());
  return <form onSubmit={event => {
    event.preventDefault();
    if (complete) submit({ assessmentRevision: assessment.revision, answers, written });
  }}>
    {assessment.questions.map((q, index) => <fieldset className="question" key={q.id}>
      <legend>{index + 1}. {q.prompt}</legend>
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

function Result({ attempt, lesson, record, sources, busy, save }) {
  if (attempt.legacy) return <p className="notice">Imported reference attempt. The original score is retained. Answer-level evidence is in the original backup archive.</p>;
  return <>
    <p><strong>{attempt.correct} / {attempt.total} correct</strong> · Passing threshold at submission {attempt.threshold}%</p>
    {attempt.items.map(item => <article key={item.id} className={'result ' + (item.correct ? 'correct' : 'incorrect')}>
      <h3>{item.correct ? 'Correct' : 'Incorrect'} · {item.prompt}</h3>
      <p><strong>Your answer</strong> {item.selected.join(', ')}<br /><strong>Expected</strong> {item.expected.join(', ')}</p>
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
    <section className="panel"><div className="section-top"><h2>Daily assessment</h2><span className="pill purple">Pass at {threshold}%</span></div>
      <p className="muted">{lesson.quiz.objectiveCount} objective questions and {lesson.quiz.writtenCount} rubric-reviewed responses.</p>
      {!row.ready && <p className="notice">Complete the study checklist and save a self-reviewed assignment to start.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {assessment && row.ready ? <QuizForm assessment={assessment} busy={busy} submit={async answers => {
        const next = await save({ type: 'attempt', ...answers });
        if (!next) return;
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
  const [notes, setNotes] = useState(record.notes);
  const [assignment, setAssignment] = useState(record.assignment);
  const [checked, setChecked] = useState(record.selfReviewed);
  const [assessment, setAssessment] = useState(null);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState('');
  const active = tabs.some(([id]) => id === tab) ? tab : 'learn';
  const saveWork = action => save({ ...action, lessonId: lesson.id });
  const dirty = notes !== record.notes || assignment !== record.assignment || checked !== record.selfReviewed;
  onDirtyChange(dirty);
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
    <p className="eyebrow">{dayLabel(lesson.day)} / {lesson.tracks.join(' + ')} · {lesson.minutes} min estimate</p>
    <PageHeading title={lesson.title}>{lesson.summary}</PageHeading>
    <nav className="tabs" aria-label="Lesson sections">{tabs.map(([id, name]) => <a key={id}
      aria-current={id === active ? 'page' : undefined} href={'#lesson/' + lesson.id + '/' + id}>{name}</a>)}</nav>
    <div className="lesson-grid">
      <div className="lesson-content">
        {active === 'learn' && <Learn lesson={lesson} sources={curriculum.sources} />}
        {active === 'practice' && <Practice lesson={lesson} record={record} draft={assignment} setDraft={setAssignment}
          checked={checked} setChecked={setChecked} busy={busy} save={saveWork} />}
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
            <button className="primary" disabled={busy}>Save notes</button> <small role="status">{message}</small>
          </form>
        </section>}
      </div>
      <aside className="lesson-side">
        <Checklist lesson={lesson} record={record} save={save} busy={busy} />
        <section className="panel"><h2>Lesson progress</h2>
          <Meter value={row.tasksDone} max={lesson.tasks.length} label="Checklist completion" />
          <ul className="status-list">
            <li><strong>Study tasks</strong><small>{row.tasksDone} / {lesson.tasks.length}</small></li>
            <li><strong>Assignment</strong><small>{record.selfReviewed ? 'Self-reviewed' : 'Pending'}</small></li>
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
