import React, { useState } from 'react';

export const dayLabel = day => 'Day ' + String(day).padStart(2, '0');
export const dateLabel = value => new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
}).format(new Date(value));
export const statusLabel = data => data.completed ? 'Completed' : data.unlocked ? 'Available' : 'Locked';

export function PageHeading({ title, children }) {
  return <header className="page-heading"><h1>{title}</h1>{children && <p>{children}</p>}</header>;
}

export function Meter({ value, max, label }) {
  return <progress aria-label={label} value={value} max={max || 1} />;
}

function LearningPath({ curriculum, summary }) {
  return <div className="path-list">{curriculum.lessons.map(lesson => {
    const data = summary.lessons.find(row => row.id === lesson.id);
    const description = <><span className="day-box">{String(lesson.day).padStart(2, '0')}</span>
      <span className="path-copy"><strong>{lesson.title}</strong><small>{lesson.minutes} min estimate · {lesson.tracks.join(' + ')}</small></span>
      <span className={'pill ' + (data.completed ? 'green' : data.unlocked ? 'purple' : '')}>{statusLabel(data)}</span></>;
    return data.unlocked ? <a className="path-row" href={'#lesson/' + lesson.id} key={lesson.id}>{description}</a>
      : <div className="path-row locked" key={lesson.id}>{description}</div>;
  })}</div>;
}

const eventNames = {
  task: 'Updated study checklist', notes: 'Saved notes', assignment: 'Saved assignment',
  attempt: 'Submitted assessment', review: 'Recorded a rubric review', complete: 'Completed lesson'
};

export function Dashboard({ curriculum, snapshot }) {
  const { summary } = snapshot;
  const current = curriculum.lessons.find(lesson => lesson.id === summary.current);
  const overall = Math.round(summary.completed / summary.total * 100);
  const weakCount = summary.topics.filter(topic => topic.open.length).length;
  const stats = [
    ['↗', 'Released curriculum', overall + '%', summary.completed + ' of ' + summary.total + ' lessons complete'],
    ['▤', 'Available lessons completed', summary.completed + ' / ' + summary.available, (summary.total - summary.available) + ' locked'],
    ['◎', 'Average score', summary.average === null ? '—' : summary.average + '%', summary.attemptCount + ' assessment attempts'],
    ['◴', 'Study streak', summary.streak + (summary.streak === 1 ? ' day' : ' days'), 'Consecutive active days']
  ];
  return <>
    <PageHeading title="Learning dashboard">Your daily lessons, assessments and revision.</PageHeading>
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">{current ? dayLabel(current.day) + ' / Current lesson' : 'Learning path'}</p>
        <h2>{current ? current.title : 'You’ve completed the available lessons'}</h2>
        <p>{current ? current.summary : 'Review your recent attempts and revisit any topics that need practice.'}</p>
        <a className="button primary" href={current ? '#lesson/' + current.id : '#revision'}>
          {current ? 'Continue learning' : 'Open revision center'} <span aria-hidden="true">→</span>
        </a>
      </div>
      <div className="hero-graphic" aria-hidden="true">
        <i className="graphic-grid" /><i className="edge edge-a" /><i className="edge edge-b" /><i className="edge edge-c" />
        <i className="node node-a">▤</i><i className="node node-b">◈</i><i className="node node-c">▱</i><i className="node node-d">⌘</i>
      </div>
    </section>
    <div className="stats">{stats.map(([symbol, label, value, detail]) => <section className="panel stat" key={label}>
      <span className="stat-symbol" aria-hidden="true">{symbol}</span><p>{label}</p><strong>{value}</strong><small>{detail}</small>
    </section>)}</div>
    <div className="dashboard-grid">
      <section className="panel"><div className="section-top"><h2>Learning path</h2><a href="#curriculum">Full curriculum →</a></div>
        <LearningPath curriculum={curriculum} summary={summary} />
      </section>
      <section className="panel"><h2>Design tracks</h2>
        {Object.entries(summary.tracks).map(([track, data]) => <div className="track" key={track}>
          <div className="section-top"><span>{track === 'HLD' ? 'High-level design' : 'Low-level design'}</span>
            <small>{data.completed} / {data.total}</small></div>
          <Meter value={data.completed} max={data.total} label={track + ' completed'} />
        </div>)}
      </section>
      <section className="panel"><h2>Daily assessment scores</h2>
        {summary.lessons.map(row => <div className="track" key={row.id}>
          <div className="section-top"><span>{dayLabel(row.day)}</span><small>{row.best === null ? 'No attempt' : 'Best ' + row.best + '% · Latest ' + row.latest + '%'}</small></div>
          {row.best !== null && <Meter value={row.best} max={100} label={dayLabel(row.day) + ' best score'} />}
        </div>)}
      </section>
      <section className="panel"><h2>Revision</h2><p className="muted">{weakCount ?
        weakCount + (weakCount === 1 ? ' topic has' : ' topics have') + ' unresolved misses.' : 'Unresolved assessment misses will appear here.'}</p>
        <a href="#revision">Go to revision center →</a>
      </section>
    </div>
    <section className="panel"><h2>Learning history</h2>
      {summary.history.length === 0 ? <p className="muted">Study activity will appear here after your first saved activity.</p> :
        <details open><summary>{summary.history.length} saved activities</summary>
          <ol className="activity">{summary.history.map((item, index) => <li key={item.at + index}>
            <div><strong>{eventNames[item.type]}{item.type === 'attempt' ? ' · ' + item.score + '%' : ''}</strong>
              <small>{curriculum.lessons.find(lesson => lesson.id === item.lessonId)?.title ?? item.lessonId}</small></div>
            <time dateTime={item.at}>{dateLabel(item.at)}</time>
          </li>)}</ol>
        </details>}
    </section>
  </>;
}

const roadmap = [
  ['Web and interfaces', 'Networking, DNS, HTTP/HTTPS, APIs and communication protocols'],
  ['Capacity and storage', 'Performance, capacity estimation, scaling, SQL/NoSQL, indexing, transactions, replication and partitioning'],
  ['Traffic and async processing', 'Load balancing, proxies, caching, CDN, API gateways, message queues and Pub/Sub'],
  ['Distributed systems', 'Consistency models, CAP, coordination, reliability, security and observability'],
  ['Architecture styles', 'Monoliths, microservices and event-driven architectures'],
  ['Low-level design', 'SOLID, design patterns, UML, contracts and implementation'],
  ['High-level design', 'End-to-end architecture problems and failure analysis']
];

export function Roadmap({ curriculum, snapshot }) {
  return <>
    <PageHeading title="Curriculum">The proposed 60-day journey adapts to your progress. New lessons are added incrementally.</PageHeading>
    <section className="panel"><h2>Published lessons</h2><LearningPath curriculum={curriculum} summary={snapshot.summary} /></section>
    <section className="panel"><h2>Upcoming topics</h2><ol className="roadmap">{roadmap.map(([title, list]) =>
      <li key={title}><strong>{title}</strong><p className="muted">{list}</p></li>)}</ol></section>
  </>;
}

export function RefLinks({ ids, sources }) {
  return <ul className="refs">{ids.map(id => <li key={id}>{sources[id] ?
    <a href={sources[id].url} target="_blank" rel="noreferrer">{sources[id].title} ↗</a> : <span>{id}</span>}</li>)}</ul>;
}

export function Revision({ curriculum, snapshot }) {
  const topics = snapshot.summary.topics;
  const open = topics.filter(topic => topic.open.length);
  return <>
    <PageHeading title="Revision center">Review missed answers and track performance by concept.</PageHeading>
    <section className="panel"><h2>Topics to revisit</h2>
      {!open.length && <p className="muted">No unresolved objective questions. New misses appear after an assessment.</p>}
      {open.map(topic => <article className="revision-item" key={topic.lessonId + topic.id}>
        <div className="section-top"><h3>{topic.title}</h3><a href={'#lesson/' + topic.lessonId}>Reopen lesson →</a></div>
        {topic.open.map((item, index) => <div key={index}><strong>{item.prompt}</strong><p>{item.explanation}</p>
          <RefLinks ids={item.refs} sources={curriculum.sources} /></div>)}
      </article>)}
    </section>
    <section className="panel"><h2>All assessed topics</h2>
      {!topics.length && <p className="muted">Topic totals appear after your first graded attempt.</p>}
      {topics.map(topic => <div key={topic.lessonId + topic.id} className="track">
        <div className="section-top"><span>{topic.title}</span><small>{topic.correct} / {topic.total} correct</small></div>
        <Meter value={topic.correct} max={topic.total} label={topic.title + ' correct answers'} />
      </div>)}
    </section>
  </>;
}

export function ResourceCards({ ids, sources }) {
  return <div className="resource-list">{ids.map(id => {
    const source = sources[id];
    return <article className="resource" key={id}>
      <div className="section-top"><a href={source.url} target="_blank" rel="noreferrer"><strong>{source.title}</strong> ↗</a>
        <span className="pill">{source.required ? 'Required' : 'Optional'}</span></div>
      <p><strong>{source.publisher}</strong> · {source.minutes} min estimate</p><p>{source.section}</p>
      <p className="muted">{source.why}</p><small>{source.status} · <time dateTime={source.verifiedOn}>{source.verifiedOn}</time></small>
    </article>;
  })}</div>;
}

export function Sources({ curriculum }) {
  return <>
    <PageHeading title="Source library">Reading sections, study estimates and verification records for the published lessons.</PageHeading>
    {curriculum.lessons.map(lesson => <section className="panel" key={lesson.id}>
      <h2>{dayLabel(lesson.day)} · {lesson.title}</h2>
      <ResourceCards ids={lesson.resources} sources={curriculum.sources} />
    </section>)}
  </>;
}

export function Settings({ snapshot, save, restore, busy }) {
  const [threshold, setThreshold] = useState(String(snapshot.state.settings.passingScore));
  const [backup, setBackup] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function choose(event) {
    const file = event.target.files[0];
    event.target.value = '';
    setBackup(null);
    setMessage('');
    setError('');
    if (!file) return;
    try {
      if (file.size > 15 * 1024 * 1024) throw new Error('Choose a backup smaller than 15 MB.');
      setBackup({ name: file.name, data: JSON.parse(await file.text()) });
    } catch (error) {
      setError(error.message);
    }
  }
  return <>
    <PageHeading title="Settings">Manage passing criteria and your local learning record.</PageHeading>
    <section className="panel"><h2>Assessment threshold</h2>
      <p className="muted">Applies to future attempts. Past scores and their passing decisions remain in history.</p>
      <form className="inline-form" onSubmit={async event => {
        event.preventDefault();
        if (await save({ type: 'settings', passingScore: Number(threshold) })) setMessage('Passing score saved.');
      }}>
        <label>Passing score (%) <input type="number" required min="1" max="100" value={threshold} onChange={event => setThreshold(event.target.value)} /></label>
        <button className="primary" disabled={busy}>Save setting</button>
      </form>
    </section>
    <section className="panel"><h2>Backup and restore</h2>
      <p className="muted">Download a backup before replacing saved work. Restore accepts Academy JSON and the reference HTML’s version 1 export.</p>
      <div className="action-row"><a className="button" href="/api/backup" download>Download backup</a>
        <label className="file-label">Choose backup <input aria-label="Choose backup" type="file" accept=".json,application/json" onChange={choose} disabled={busy} /></label></div>
      {backup && <div className="notice"><p>Replace all saved progress and settings with <strong>{backup.name}</strong>?</p>
        <div className="action-row"><button disabled={busy} onClick={async () => {
          const next = await restore(backup.data);
          if (!next) return;
          setThreshold(String(next.state.settings.passingScore));
          setBackup(null);
          setMessage('Backup restored.');
        }}>Confirm restore</button><button onClick={() => setBackup(null)} disabled={busy}>Cancel</button></div></div>}
      {snapshot.legacy && <p className="notice">Reference progress was imported. Historical scores keep their original grading.
        {snapshot.legacy.extra.length > 0 && ' Custom days are preserved in the downloadable backup for review before publication: ' +
          snapshot.legacy.extra.map(lesson => 'Day ' + lesson.day + ' ' + lesson.title).join(', ') + '.'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    {message && <p role="status" className="notice">{message}</p>}
    <section className="panel"><h2>Local API</h2><a href="/api/openapi.json" target="_blank" rel="noreferrer">OpenAPI 3.1 specification ↗</a></section>
  </>;
}
