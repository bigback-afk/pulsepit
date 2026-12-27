'use client';

import { useEffect, useRef, useState } from 'react';

type Contact = { id: number; name: string };
type Message = { id: number; senderUserId: number; body: string; createdAt: string; readAt?: string | null };

export default function TraderChatClient({ contacts, currentUserId, initialOtherUserId }: { contacts: Contact[]; currentUserId: number; initialOtherUserId?: number }) {
  const preferred = contacts.some(contact => contact.id === initialOtherUserId) ? initialOtherUserId : contacts[0]?.id;
  const [selected, setSelected] = useState(String(preferred || ''));
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState('');
  const [csrf, setCsrf] = useState('');
  const [notice, setNotice] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  async function load() {
    if (!selected) return;
    const response = await fetch(`/api/copy/messages?otherUserId=${encodeURIComponent(selected)}`, { cache: 'no-store' });
    const data = await response.json();
    if (response.ok) setMessages(data.messages || []);
    else setNotice(data.error || 'Could not load conversation.');
  }
  useEffect(() => {
    void fetch('/api/me', { cache: 'no-store' }).then(r => r.json()).then(data => setCsrf(data.csrf || '')).catch(() => undefined);
  }, []);
  useEffect(() => {
    void load();
    if (!selected) return;
    const timer = window.setInterval(() => { void load(); }, 6000);
    return () => window.clearInterval(timer);
  }, [selected]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim() || !selected) return;
    const response = await fetch('/api/copy/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ otherUserId: Number(selected), body }),
    });
    const data = await response.json();
    if (!response.ok) { setNotice(data.error || 'Message failed.'); return; }
    setBody(''); setNotice(''); await load();
  }

  return <section className="auth-card wide">
    <h2>Trader messages</h2>
    {!contacts.length ? <p className="fine">No active copy-trading conversations yet. Follow a creator to unlock private messaging.</p> : <>
      <label>Conversation<select value={selected} onChange={event => setSelected(event.target.value)}>{contacts.map(contact => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</select></label>
      <div className="chat-window" aria-live="polite">
        {messages.map(message => <div key={message.id} className={`chat-message ${message.senderUserId === currentUserId ? 'mine' : ''}`}><p>{message.body}</p><small>{new Date(message.createdAt).toLocaleString()}</small></div>)}
        {!messages.length && <p className="fine">Start the conversation.</p>}
        <div ref={endRef}/>
      </div>
      <form className="chat-compose" onSubmit={send}><input value={body} onChange={event => setBody(event.target.value)} maxLength={2000} placeholder="Write a message…"/><button className="btn btn-primary" type="submit" disabled={!body.trim()}>Send</button></form>
    </>}
    {notice && <p className="fine" role="status">{notice}</p>}
  </section>;
}
