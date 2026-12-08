import { useEffect, useState } from 'react';
import { api, fileUrl } from '../api.js';
import { avatarColor, initials } from '../util.js';

export default function DiscoverModal({ onClose, onJoin, onError }) {
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const list = await api('/channels');
        setChannels(list);
      } catch (err) {
        onError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [onError]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h3>کشف کانال‌ها</h3>
          <button type="button" className="icon-btn" onClick={onClose} title="بستن">
            ✕
          </button>
        </header>

        <div className="user-results">
          {loading && <div className="empty-state">در حال بارگذاری...</div>}
          {!loading && channels.length === 0 && <div className="empty-state">هنوز کانالی ساخته نشده است.</div>}
          {channels.map((c) => (
            <div key={c.id} className="user-row channel-row">
              <div className="avatar small">
                {c.avatarFileId ? (
                  <img src={fileUrl(c.avatarFileId)} alt="" />
                ) : (
                  <span style={{ background: avatarColor(c.id) }}>📢</span>
                )}
              </div>
              <div className="user-row-text">
                <b>{c.title}</b>
                <span>
                  {c.memberCount} عضو{c.about ? ` · ${c.about}` : ''}
                </span>
              </div>
              {c.joined ? (
                <span className="joined-tag">عضو هستید</span>
              ) : (
                <button type="button" className="btn-primary small" onClick={() => onJoin(c)}>
                  عضویت
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
