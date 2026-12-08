import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { closeSocket } from './socket.js';
import AuthPage from './pages/AuthPage.jsx';
import Main from './pages/Main.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [oauthError, setOauthError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthToken = params.get('oauth_token');
    const error = params.get('oauth_error');
    if (oauthToken) setToken(oauthToken);
    if (oauthToken || error) window.history.replaceState({}, '', window.location.pathname);
    if (error) setOauthError(error);

    (async () => {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const data = await api('/auth/me');
        setUser(data.user);
      } catch {
        setToken(null);
      }
      setLoading(false);
    })();
  }, []);

  const handleLogout = () => {
    setToken(null);
    closeSocket();
    setUser(null);
  };

  if (loading) {
    return (
      <div className="boot">
        <img src="/logo.webp" alt="Telegram" className="boot-logo" />
        <div className="boot-text">در حال بارگذاری Telegram...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuthed={setUser} initialError={oauthError} />;
  }

  return <Main user={user} onLogout={handleLogout} onUserChange={setUser} />;
}
