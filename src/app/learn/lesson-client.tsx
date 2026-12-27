'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Lesson } from '@/lib/lessons';

export default function LessonClient({ lessons }: { lessons: Lesson[] }) {
  const [completed, setCompleted] = useState<number[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('Loading your saved learning progress…');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/learn/progress', { cache: 'no-store' }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'progress_unavailable');
      setCompleted((data.completed || []).map((row: { lessonId: number }) => Number(row.lessonId)));
      setMessage('Your lesson progress is saved to your Pulsepit account.');
    }).catch(() => setMessage('Sign in to save lesson progress.'));
  }, []);

  const completeCount = completed.length;
  const activeLesson = useMemo(() => lessons.find(lesson => lesson.id === active) || null, [lessons, active]);

  async function markComplete(lesson: Lesson, answer: number) {
    setBusy(true); setMessage('Saving your quiz result…');
    try {
      const response = await fetch('/api/learn/progress', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lessonId: lesson.id, quizAnswer: answer }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === 'quiz_incorrect' ? 'Not quite. Review the lesson and try again.' : data.error || 'Unable to save progress.');
      setCompleted(old => old.includes(data.lessonId) ? old : [...old, data.lessonId]);
      setMessage('Lesson complete — progress saved.');
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  return <div>
    <div className="panel" style={{ padding: 18, marginBottom: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><h3>Learning path</h3><b>{completeCount}/{lessons.length} lessons complete</b></div>
      <div style={{ height: 8, background: 'var(--border, #344)', borderRadius: 10, overflow: 'hidden', margin: '12px 0' }}><div style={{ height: '100%', width: `${completeCount / lessons.length * 100}%`, background: 'var(--accent, #6ea8fe)' }} /></div>
      <p className="fine">Eight original Pulsepit lessons covering meme-coin basics, liquidity, risk, sizing, drawdown, copy trading, wallet safety and terminal navigation. Each lesson includes key takeaways and a quiz.</p>
      <a className="btn btn-small" href="/markets">Practice in the markets</a>
    </div>
    <p className="fine" role="status">{message}</p>
    <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 12 }}>
      {lessons.map((lesson, index) => <article className="panel" key={lesson.id} style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span className="fine">Lesson {index + 1}</span><b>{completed.includes(index + 1) ? '✓ Complete' : '○ Not complete'}</b></div>
        <h3 style={{ margin: '10px 0 6px' }}>{lesson.title}</h3>
        <p className="fine">{lesson.body}</p>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}><span className="fine">{lesson.level} · {lesson.minutes} min</span><button className="btn btn-small btn-primary" onClick={() => { setActive(lesson.id); setAnswers(old => ({ ...old, [lesson.id]: -1 })); }}>{completed.includes(index + 1) ? 'Review lesson' : 'Open lesson'}</button></div>
      </article>)}
    </div>
    {activeLesson && <div className="modal-scrim" role="presentation" onClick={e => { if (e.target === e.currentTarget) setActive(null); }}>
      <section className="auth-card wide" role="dialog" aria-modal="true" aria-label={activeLesson.title} style={{ maxHeight: '90vh', overflow: 'auto', margin: '5vh auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><h2>{activeLesson.title}</h2><button className="btn btn-small" onClick={() => setActive(null)}>Close</button></div>
        <p className="fine">{activeLesson.level} · {activeLesson.minutes} min read</p>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{activeLesson.full}</div>
        <h3 style={{ marginTop: 20 }}>Key takeaways</h3>
        <ul>{activeLesson.points.map(point => <li key={point}>{point}</li>)}</ul>
        <div className="panel" style={{ padding: 16, marginTop: 18 }}>
          <h3>Quick knowledge check</h3><p>{activeLesson.quiz.q}</p>
          {activeLesson.quiz.options.map((option, index) => <label key={option} style={{ display: 'flex', gap: 10, margin: '10px 0' }}><input type="radio" name={`quiz-${activeLesson.id}`} checked={answers[activeLesson.id] === index} onChange={() => setAnswers(old => ({ ...old, [activeLesson.id]: index }))} /> {option}</label>)}
          <button className="btn btn-primary" disabled={busy || answers[activeLesson.id] == null || answers[activeLesson.id] < 0} onClick={() => markComplete(activeLesson, answers[activeLesson.id])}>{busy ? 'Saving…' : 'Submit answer & mark learned'}</button>
          <p className="fine">You need the correct answer to mark the lesson complete. You can reopen lessons at any time.</p>
        </div>
      </section>
    </div>}
  </div>;
}
