import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';

export default function AuthScreen({ onAuth }: { onAuth: (token: string, user: string) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auth failed');
      
      localStorage.setItem('slash_auth_token', data.token);
      localStorage.setItem('slash_auth_user', data.username);
      onAuth(data.token, data.username);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="h-screen bg-duo-bg flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 w-full max-w-sm shadow-2xl border-b-8 border-duo-gray">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-black text-duo-text tracking-tight">Slash <span className="text-cyan-500">Crack</span></h1>
          <p className="text-sm font-bold text-duo-gray-dark mt-2">Break their prompt. Protect your own.</p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-sm font-bold p-3 rounded-xl border border-red-200 mb-4">{error}</div>}

        <div className="space-y-4 mb-6">
          <input
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            placeholder="Username"
            className="w-full bg-duo-gray rounded-xl px-4 py-3 font-bold text-duo-text focus:outline-none focus:ring-2 focus:ring-duo-blue"
          />
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSubmit()}
            placeholder="Password"
            className="w-full bg-duo-gray rounded-xl px-4 py-3 font-bold text-duo-text focus:outline-none focus:ring-2 focus:ring-duo-blue"
          />
        </div>

        <button
          onClick={handleSubmit}
          disabled={loading || !username.trim() || !password.trim()}
          className="duo-btn duo-btn-blue w-full py-4 text-lg mb-4 flex justify-center items-center disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-6 h-6 animate-spin" /> : mode === 'login' ? 'Enter Arena' : 'Register'}
        </button>

        <button
          onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}
          className="w-full text-center text-sm font-bold text-duo-gray-dark hover:text-duo-blue transition-colors"
        >
          {mode === 'login' ? "New fighter? Register here." : "Already registered? Sign in."}
        </button>
      </div>
    </div>
  );
}