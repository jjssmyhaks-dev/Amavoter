import React, { useState } from 'react';
import { api } from '../api';
import Icon, { LogoMark } from '../components/Icons';
import PwaControls from '../components/PwaControls';
import { Button, Field } from '../components/UI';

const demoAccounts = [
  { label: 'Super admin', email: 'admin@amavoter.local', password: 'Admin@123' },
  { label: 'Block admin', email: 'block@amavoter.local', password: 'Block@123' },
  { label: 'Leader', email: 'leader@amavoter.local', password: 'Leader@123' },
];

export default function Login({ onLogin }) {
  const initialToken = new URLSearchParams(window.location.search).get('token') || '';
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState(initialToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialToken);
  const [resetInfo, setResetInfo] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function submitLogin(event) {
    event.preventDefault();
    setError(''); setMessage(''); setLoading(true);
    try {
      const data = await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function requestReset(event) {
    event.preventDefault();
    setError(''); setMessage(''); setLoading(true);
    try {
      const data = await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ identifier }) });
      setResetInfo(data);
      setMessage(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitReset(event) {
    event.preventDefault();
    setError(''); setMessage(''); setLoading(true);
    try {
      const data = await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: resetToken, password }) });
      setMessage(data.message);
      setMode('login');
      setResetToken('');
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(account) {
    setIdentifier(account.email);
    setPassword(account.password);
    setError(''); setMessage('');
  }

  return (
    <main className="login-page">
      <section className="login-brand-panel">
        <div className="brand brand-light"><LogoMark /><div><strong>AMA Voter</strong><span>Village administration</span></div></div>
        <div className="login-brand-copy">
          <div className="eyebrow eyebrow-light">A clearer view of every village</div>
          <h1>Better records.<br />Stronger communities.</h1>
          <p>A secure workspace for authorized village administration, civic coordination and aggregate reporting.</p>
          <div className="brand-benefits">
            <div><span><Icon name="shield" /></span><p><strong>Privacy by design</strong><small>Role-based access and purpose-limited data</small></p></div>
            <div><span><Icon name="geography" /></span><p><strong>Geography first</strong><small>State to village, organized in one place</small></p></div>
            <div><span><Icon name="reports" /></span><p><strong>Decisions with context</strong><small>Aggregate dashboards and useful reports</small></p></div>
          </div>
        </div>
        <div className="login-brand-footer"><Icon name="shield" size={16} /> Built for responsible civic administration</div>
      </section>

      <section className="login-form-panel">
        <div className="login-pwa-controls"><PwaControls /></div>
        <div className="login-mobile-brand brand"><LogoMark /><div><strong>AMA Voter</strong><span>Village administration</span></div></div>
        <div className="login-form-wrap">
          {mode === 'login' && <>
            <div className="eyebrow">Welcome back</div>
            <h2>Sign in to your workspace</h2>
            <p className="form-intro">Use your authorized account to continue.</p>
            <form onSubmit={submitLogin} className="stack-form">
              <Field label="Username, email or mobile" required htmlFor="identifier">
                <input id="identifier" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="you@example.com" autoComplete="username" required />
              </Field>
              <Field label="Password" required htmlFor="password">
                <div className="password-input"><input id="password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" autoComplete="current-password" required /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}><Icon name={showPassword ? 'eyeOff' : 'eye'} size={19} /></button></div>
              </Field>
              <div className="form-row-between"><span className="session-hint"><Icon name="shield" size={14} /> Secure HTTP-only session</span><button type="button" className="text-button" onClick={() => { setMode('forgot'); setError(''); setMessage(''); }}>Forgot password?</button></div>
              {error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}
              {message && <div className="form-message form-message-success"><Icon name="check" size={18} />{message}</div>}
              <Button type="submit" className="full-width login-submit" disabled={loading}>{loading ? <><span className="spinner spinner-light" />Signing in…</> : <>Sign in <Icon name="arrow" size={18} /></>}</Button>
            </form>
            <div className="demo-box">
              <div className="demo-title"><span>Demo accounts</span><small>Click to autofill</small></div>
              <div className="demo-accounts">{demoAccounts.map((account) => <button key={account.email} type="button" onClick={() => fillDemo(account)}>{account.label}</button>)}</div>
            </div>
            <p className="login-legal">By signing in, you agree to the <a href="#terms">Terms of Use</a> and <a href="#privacy">Privacy Policy</a>.</p>
          </>}

          {mode === 'forgot' && <>
            <button className="back-button" onClick={() => { setMode('login'); setError(''); setMessage(''); }}><Icon name="arrow" size={16} /> Back to sign in</button>
            <div className="eyebrow">Account recovery</div><h2>Reset your password</h2><p className="form-intro">Enter your account identifier. We’ll generate a secure reset link if the account exists.</p>
            <form onSubmit={requestReset} className="stack-form">
              <Field label="Username, email or mobile" required htmlFor="reset-identifier"><input id="reset-identifier" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="you@example.com" required /></Field>
              {error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}
              {message && <div className="form-message form-message-success"><Icon name="check" size={18} />{message}</div>}
              <Button type="submit" className="full-width" disabled={loading}>{loading ? 'Generating link…' : 'Generate reset link'}</Button>
            </form>
            {resetInfo?.devResetToken && <div className="dev-reset-note"><strong>Local development only</strong><p>No email provider is connected in the MVP.</p><Button variant="secondary" onClick={() => { setResetToken(resetInfo.devResetToken); setMode('reset'); setMessage(''); }}>Open demo reset form <Icon name="arrow" size={16} /></Button></div>}
          </>}

          {mode === 'reset' && <>
            <button className="back-button" onClick={() => { setMode('login'); setError(''); setMessage(''); }}><Icon name="arrow" size={16} /> Back to sign in</button>
            <div className="eyebrow">Choose a new password</div><h2>Set a new password</h2><p className="form-intro">Use at least 8 characters with a letter and a number.</p>
            <form onSubmit={submitReset} className="stack-form">
              <Field label="Reset token" required htmlFor="reset-token"><input id="reset-token" value={resetToken} onChange={(event) => setResetToken(event.target.value)} placeholder="Paste your reset token" required /></Field>
              <Field label="New password" required htmlFor="new-password"><div className="password-input"><input id="new-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="New password" required /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label="Toggle password visibility"><Icon name={showPassword ? 'eyeOff' : 'eye'} size={19} /></button></div></Field>
              {error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}
              {message && <div className="form-message form-message-success"><Icon name="check" size={18} />{message}</div>}
              <Button type="submit" className="full-width" disabled={loading}>{loading ? 'Updating…' : 'Update password'}</Button>
            </form>
          </>}
        </div>
        <div className="login-form-footer">AMA Voter · Secure civic administration <span>v1.0 MVP</span></div>
      </section>
    </main>
  );
}
