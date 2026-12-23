import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dashboard, Roadmap, Revision, Sources, Settings } from './views.jsx';
import { Lesson } from './lesson.jsx';
import { applyTheme, readTheme, saveTheme, themes } from './theme.js';
import './style.css';

applyTheme(readTheme()); // before the first render, so a saved choice does not flash the other theme

const navigation = [
  ['dashboard', 'Dashboard'],
  ['curriculum', 'Curriculum'],
  ['revision', 'Revision center'],
  ['sources', 'Source library'],
  ['settings', 'Settings']
];

export async function request(path, options) {
  const response = await fetch('/api' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function readRoute() {
  const [page, id, tab] = window.location.hash.slice(1).split('/');
  return { page: page || 'dashboard', id, tab };
}

function Academy() {
  const [route, setRoute] = useState(readRoute);
  const [curriculum, setCurriculum] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const lessonDirty = useRef(false);
  const currentRoute = useRef(readRoute());
  const [loadKey, setLoadKey] = useState(0);
  const [theme, setTheme] = useState(readTheme);

  useEffect(() => {
    const onHash = () => {
      const next = readRoute();
      const current = currentRoute.current;
      if (lessonDirty.current && (next.page !== 'lesson' || next.id !== current.id)
        && !window.confirm('You have unsaved lesson changes. Leave without saving?')) {
        const tab = current.tab ? '/' + current.tab : '';
        window.history.replaceState(null, '', '#lesson/' + current.id + tab);
        return;
      }
      if (next.page !== 'lesson' || next.id !== current.id) lessonDirty.current = false;
      currentRoute.current = next;
      setRoute(next);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let current = true;
    Promise.all([request('/curriculum'), request('/progress')]).then(([content, progress]) => {
      if (!current) return;
      setCurriculum(content);
      setSnapshot(progress);
      setError('');
    }).catch(error => current && setError(error.message));
    return () => { current = false; };
  }, [loadKey]);

  async function write(path, method, body) {
    if (pending.current) return null;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await request(path, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: snapshot.revision, ...body })
      });
      setSnapshot(next);
      return next;
    } catch (error) {
      setError(error.message);
      return null;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const activePage = route.page === 'lesson' ? 'curriculum' : route.page;
  const activeLesson = curriculum?.lessons.find(lesson => lesson.id === route.id);
  const save = action => write('/progress', 'POST', { action });
  const props = { curriculum, snapshot, save, busy };
  let view = <p>{error ? 'The Academy could not load.' : 'Loading Academy…'}</p>;
  if (curriculum && snapshot) {
    const pages = {
      dashboard: <Dashboard {...props} />,
      curriculum: <Roadmap {...props} />,
      revision: <Revision {...props} />,
      sources: <Sources {...props} />,
      settings: <Settings {...props} restore={backup => write('/backup', 'PUT', { backup })} />,
      lesson: activeLesson ? <Lesson key={activeLesson.id} {...props} lesson={activeLesson}
        tab={route.tab} onDirtyChange={dirty => { lessonDirty.current = dirty; }}
        loadAssessment={() => request('/lessons/' + route.id + '/assessment')} /> : null
    };
    view = pages[route.page] || <section className="panel"><h1>Page unavailable</h1><a href="#dashboard">Return to dashboard</a></section>;
  }

  return <>
    <a className="skip" href="#main-content" onClick={event => {
      event.preventDefault();
      document.getElementById('main-content').focus();
    }}>Skip to content</a>
    <header className="site-header">
      <div className="header-inner">
        <a className="brand" href="#dashboard"><span className="brand-icon" aria-hidden="true">◈</span><span><span className="brand-long">System Design </span>Academy</span></a>
        <nav className="site-nav" aria-label="Main navigation">
          {navigation.map(([id, label]) => <a key={id} href={'#' + id} aria-current={activePage === id ? 'page' : undefined}>{label}</a>)}
        </nav>
        <div className="header-tools">
          <select className="theme-picker" aria-label="Theme" value={theme} onChange={event => setTheme(saveTheme(event.target.value))}>
            {themes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <a href="/api/backup" download className="text-link" aria-label="Export progress">↓ Export</a>
        </div>
      </div>
    </header>
    {error && <div className="error flash" role="alert">{error} <button onClick={() => setLoadKey(n => n + 1)}>Reload saved data</button></div>}
    <main id="main-content" tabIndex="-1">{view}</main>
  </>;
}

createRoot(document.getElementById('root')).render(<Academy />);
