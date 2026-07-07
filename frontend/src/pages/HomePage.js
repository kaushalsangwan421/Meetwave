import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getApiErrorMessage, meetingApi } from '../utils/api';
import styles from './HomePage.module.css';

const HOST_TOKEN_KEY = 'hostToken';
const HOST_MEETING_CODE_KEY = 'hostMeetingCode';

export default function HomePage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('home'); // home | create | join
  const [form, setForm] = useState({ title: '', name: '', email: '' });
  const [joinCode, setJoinCode] = useState('');
  const [joinName, setJoinName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return setError('Please enter your name');
    setLoading(true); setError('');
    try {
      const meeting = await meetingApi.create(
        form.title || 'My Meeting', form.name, form.email
      );
      sessionStorage.setItem('participantName', form.name.trim());
      sessionStorage.setItem('isHost', 'true');
      sessionStorage.setItem(HOST_TOKEN_KEY, meeting.hostToken);
      sessionStorage.setItem(HOST_MEETING_CODE_KEY, meeting.meetingCode);
      navigate(`/room/${meeting.meetingCode}`);
    } catch (error) {
      setError(getApiErrorMessage(error, 'Failed to create meeting. Is the Spring Boot server running?'));
    } finally { setLoading(false); }
  };

  const handleJoin = async (e) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code || !joinName.trim()) return setError('Please fill all fields');
    setLoading(true); setError('');
    try {
      const { valid, active, message } = await meetingApi.validate(code);
      if (!valid) return setError(message || 'Meeting not found. Check your code.');
      if (active === false) return setError(message || 'This meeting has already ended.');
      if (message && message.toLowerCase().includes('locked')) {
        return setError(message);
      }
      sessionStorage.setItem('participantName', joinName.trim());
      sessionStorage.setItem('isHost', 'false');
      sessionStorage.removeItem(HOST_TOKEN_KEY);
      sessionStorage.removeItem(HOST_MEETING_CODE_KEY);
      navigate(`/room/${code}`);
    } catch (error) {
      setError(getApiErrorMessage(error, 'Failed to join. Check the meeting code.'));
    } finally { setLoading(false); }
  };

  return (
    <div className={styles.page}>
      {/* Background orbs */}
      <div className={styles.orb1} />
      <div className={styles.orb2} />
      <div className={styles.orb3} />

      <header className={styles.header}>
        <div className={styles.logo}>
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
            <circle cx="16" cy="16" r="16" fill="url(#lg1)" />
            <path d="M8 12h10a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H8V12z" fill="white" opacity="0.9"/>
            <path d="M20 14l4-3v10l-4-3V14z" fill="white" opacity="0.7"/>
            <defs>
              <linearGradient id="lg1" x1="0" y1="0" x2="32" y2="32">
                <stop offset="0%" stopColor="#38bdf8"/>
                <stop offset="100%" stopColor="#0284c7"/>
              </linearGradient>
            </defs>
          </svg>
          <span className={styles.logoText}>MeetWave</span>
        </div>
      </header>

      <main className={styles.main}>
        {tab === 'home' && (
          <div className={`${styles.hero} animate-fadeUp`}>
            <div className={styles.badge}>✦ Video Conferencing</div>
            <h1 className={styles.heroTitle}>
              Connect, collaborate,<br />
              <em>anywhere.</em>
            </h1>
            <p className={styles.heroSub}>
              HD video calls with screen sharing, live chat, and instant meeting codes. 
              No downloads required.
            </p>
            <div className={styles.heroActions}>
              <button className={styles.btnPrimary} onClick={() => setTab('create')}>
                <span className={styles.btnIcon}>+</span>
                New Meeting
              </button>
              <button className={styles.btnSecondary} onClick={() => setTab('join')}>
                <span className={styles.btnIcon}>→</span>
                Join Meeting
              </button>
            </div>

            <div className={styles.features}>
              {[
                { icon: '📹', label: 'HD Video', desc: 'Crystal clear video up to 1080p' },
                { icon: '🔒', label: 'Secure', desc: 'End-to-end WebRTC encryption' },
                { icon: '💬', label: 'Live Chat', desc: 'Real-time messaging in calls' },
                { icon: '🖥️', label: 'Screen Share', desc: 'Share your screen instantly' },
              ].map((f, i) => (
                <div key={f.label} className={styles.featureCard} style={{ animationDelay: `${i * 0.1}s` }}>
                  <span className={styles.featureIcon}>{f.icon}</span>
                  <div>
                    <div className={styles.featureLabel}>{f.label}</div>
                    <div className={styles.featureDesc}>{f.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'create' && (
          <div className={`${styles.card} animate-fadeUp`}>
            <button className={styles.backBtn} onClick={() => { setTab('home'); setError(''); }}>
              ← Back
            </button>
            <div className={styles.cardIcon}>🎬</div>
            <h2 className={styles.cardTitle}>Create a Meeting</h2>
            <p className={styles.cardSub}>You'll get a shareable code to invite others</p>

            <form className={styles.form} onSubmit={handleCreate}>
              <div className={styles.field}>
                <label>Your Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Alex Johnson"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label>Meeting Title</label>
                <input
                  type="text"
                  placeholder="e.g. Weekly Team Sync"
                  value={form.title}
                  onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label>Email (optional)</label>
                <input
                  type="email"
                  placeholder="you@example.com"
                  value={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                  className={styles.input}
                />
              </div>
              {error && <div className={styles.error}>{error}</div>}
              <button type="submit" className={styles.btnPrimary} disabled={loading}>
                {loading ? <span className={styles.spinner} /> : '🚀 Start Meeting'}
              </button>
            </form>
          </div>
        )}

        {tab === 'join' && (
          <div className={`${styles.card} animate-fadeUp`}>
            <button className={styles.backBtn} onClick={() => { setTab('home'); setError(''); }}>
              ← Back
            </button>
            <div className={styles.cardIcon}>🔑</div>
            <h2 className={styles.cardTitle}>Join a Meeting</h2>
            <p className={styles.cardSub}>Enter the meeting code shared with you</p>

            <form className={styles.form} onSubmit={handleJoin}>
              <div className={styles.field}>
                <label>Meeting Code *</label>
                <input
                  type="text"
                  placeholder="e.g. ABC-DEF-GHI"
                  value={joinCode}
                  onChange={e => setJoinCode(e.target.value.toUpperCase())}
                  className={`${styles.input} ${styles.codeInput}`}
                  maxLength={11}
                />
              </div>
              <div className={styles.field}>
                <label>Your Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Jamie Smith"
                  value={joinName}
                  onChange={e => setJoinName(e.target.value)}
                  className={styles.input}
                />
              </div>
              {error && <div className={styles.error}>{error}</div>}
              <button type="submit" className={styles.btnPrimary} disabled={loading}>
                {loading ? <span className={styles.spinner} /> : '→ Join Meeting'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
