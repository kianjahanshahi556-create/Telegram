import { useRef, useState } from 'react';
import { api, fileUrl } from '../api.js';
import { avatarColor, initials } from '../util.js';

export default function ProfileModal({ user, onClose, onLogout, onUpdated, onError }) {
  const [name, setName] = useState(user.name || '');
  const [username, setUsername] = useState(user.username || '');
  const [bio, setBio] = useState(user.bio || '');
  const [busy, setBusy] = useState(false);
  const avatarRef = useRef(null);

  const save = async () => {
    setBusy(true);
    try {
      const data = await api('/users/me', { method: 'PATCH', body: { name, username, bio } });
      onUpdated(data.user);
      onClose();
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const uploadAvatar = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('avatar', file);
      const data = await api('/users/me/avatar', { method: 'POST', form });
      onUpdated(data.user);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
      if (avatarRef.current) avatarRef.current.value = '';
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h3>پروفایل من</h3>
          <button type="button" className="icon-btn" onClick={onClose} title="بستن">
            ✕
          </button>
        </header>

        <div className="profile-avatar">
          {user.avatarFileId ? (
            <img src={fileUrl(user.avatarFileId)} alt="" />
          ) : (
            <span style={{ background: avatarColor(user.id) }}>{initials(user.name)}</span>
          )}
          <button type="button" className="btn-secondary small" onClick={() => avatarRef.current?.click()} disabled={busy}>
            تغییر عکس
          </button>
          <input
            ref={avatarRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => uploadAvatar(e.target.files?.[0])}
          />
        </div>

        <label className="field">
          <span>نام نمایشی</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
        </label>
        <label className="field">
          <span>نام کاربری</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" placeholder="username" />
        </label>
        <label className="field">
          <span>بیوگرافی</span>
          <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={200} placeholder="درباره من..." />
        </label>

        <div className="profile-meta">
          <div>
            <span>ایمیل</span>
            <b dir="ltr">{user.email}</b>
          </div>
          <div>
            <span>روش ورود</span>
            <b>{user.hasGoogle ? 'گوگل / ایمیل' : 'ایمیل و رمز'}</b>
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onLogout}>
            خروج از حساب
          </button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy}>
            {busy ? 'ذخیره...' : 'ذخیره تغییرات'}
          </button>
        </div>
      </div>
    </div>
  );
}
