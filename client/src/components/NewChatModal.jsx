import { useEffect, useState } from 'react';
import { api, fileUrl } from '../api.js';
import { avatarColor, initials } from '../util.js';

export default function NewChatModal({ onClose, onSelect, onError }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const list = await api(`/users/search?q=${encodeURIComponent(query)}`);
        if (!cancelled) setUsers(list);
      } catch (err) {
        onError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, onError]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h3>شروع چت جدید</h3>
          <button type="button" className="icon-btn" onClick={onClose} title="بستن">
            ✕
          </button>
        </header>

        <div className="search-box modal-search">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو با نام، نام کاربری یا ایمیل..."
            autoFocus
          />
        </div>

        <div className="user-results">
          {loading && <div className="empty-state">در حال جستجو...</div>}
          {!loading && users.length === 0 && <div className="empty-state">کاربری پیدا نشد.</div>}
          {users.map((u) => (
            <button key={u.id} type="button" className="user-row" onClick={() => onSelect(u)}>
              <div className="avatar small">
                {u.avatarFileId ? (
                  <img src={fileUrl(u.avatarFileId)} alt="" />
                ) : (
                  <span style={{ background: avatarColor(u.id) }}>{initials(u.name)}</span>
                )}
              </div>
              <div className="user-row-text">
                <b>{u.name}</b>
                <span dir="ltr">@{u.username || 'user'}</span>
              </div>
              <span className="user-row-action">شروع چت</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
