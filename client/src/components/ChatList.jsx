import { useState } from 'react';
import { fileUrl } from '../api.js';
import { avatarColor, formatTime, initials, previewOf } from '../util.js';

export default function ChatList({
  me,
  chats,
  activeId,
  online,
  onSelect,
  onNewChat,
  onNewChannel,
  onDiscover,
  onProfile,
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = chats.filter((c) => !q || c.title.toLowerCase().includes(q));

  return (
    <aside className="sidebar">
      <header className="sidebar-head">
        <button className="avatar-btn" onClick={onProfile} title="پروفایل من" type="button">
          {me.avatarFileId ? (
            <img src={fileUrl(me.avatarFileId)} alt="" />
          ) : (
            <span style={{ background: avatarColor(me.id) }}>{initials(me.name)}</span>
          )}
        </button>
        <div className="sidebar-title">
          <strong>{me.name}</strong>
          <span>@{me.username || 'user'}</span>
        </div>
        <div className="sidebar-actions">
          <button onClick={onNewChat} title="چت جدید" type="button">
            💬
          </button>
          <button onClick={onNewChannel} title="کانال جدید" type="button">
            📢
          </button>
          <button onClick={onDiscover} title="کشف کانال‌ها" type="button">
            🔍
          </button>
        </div>
      </header>

      <div className="search-box">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="جستجوی گفتگو..."
          aria-label="جستجوی گفتگو"
        />
      </div>

      <div className="chat-list">
        {filtered.length === 0 && <div className="empty-state">هنوز گفتگویی ندارید. یک چت یا کانال بسازید.</div>}
        {filtered.map((c) => {
          const isOnline = c.type === 'direct' && c.peer && online.has(c.peer.id);
          return (
            <button
              key={c.id}
              type="button"
              className={`chat-item ${activeId === c.id ? 'active' : ''}`}
              onClick={() => onSelect(c)}
            >
              <div className="avatar">
                {c.avatarFileId ? (
                  <img src={fileUrl(c.avatarFileId)} alt="" />
                ) : (
                  <span style={{ background: avatarColor(c.id) }}>
                    {c.type === 'channel' ? '📢' : initials(c.title)}
                  </span>
                )}
                {isOnline && <i className="online-dot" />}
              </div>
              <div className="chat-item-body">
                <div className="chat-item-row">
                  <span className="chat-item-name">{c.title}</span>
                  <span className="chat-item-time">{formatTime(c.lastMessage?.createdAt || c.createdAt)}</span>
                </div>
                <div className="chat-item-row">
                  <span className="chat-item-preview">
                    {c.type === 'channel' && <span className="chan-tag">کانال · {c.memberCount} عضو</span>}
                    {previewOf(c.lastMessage) || 'بدون پیام'}
                  </span>
                  {c.unread > 0 && <span className="unread-badge">{c.unread}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <footer className="sidebar-foot">
        <span>{chats.length} گفتگو</span>
        <button type="button" onClick={onProfile}>
          تنظیمات پروفایل
        </button>
      </footer>
    </aside>
  );
}
