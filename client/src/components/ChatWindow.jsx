import { useEffect, useRef } from 'react';
import { fileUrl } from '../api.js';
import { avatarColor, formatSize, formatTime, initials } from '../util.js';
import Composer from './Composer.jsx';

function Bubble({ message, mine, showSender }) {
  if (message.type === 'system') {
    return <div className="system-msg">{message.text}</div>;
  }

  return (
    <div className={`bubble-row ${mine ? 'mine' : ''}`}>
      {showSender && !mine && <div className="bubble-sender">{message.sender?.name}</div>}
      <div className={`bubble bubble-${message.type}`}>
        {message.type === 'text' && <p className="bubble-text">{message.text}</p>}

        {message.type === 'image' && (
          <a href={fileUrl(message.fileId)} target="_blank" rel="noreferrer">
            <img className="media-img" src={fileUrl(message.fileId)} alt={message.fileName || 'تصویر'} loading="lazy" />
          </a>
        )}

        {message.type === 'video' && (
          <video className="media-video" src={fileUrl(message.fileId)} controls playsInline preload="metadata" />
        )}

        {message.type === 'voice' && (
          <div className="voice-msg">
            <span className="voice-icon">🎤</span>
            <audio src={fileUrl(message.fileId)} controls preload="metadata" />
          </div>
        )}

        {message.type === 'file' && (
          <a className="file-msg" href={fileUrl(message.fileId)} download={message.fileName || 'file'} target="_blank" rel="noreferrer">
            <span className="file-icon">📎</span>
            <span className="file-meta">
              <b>{message.fileName || 'فایل'}</b>
              <i>{formatSize(message.fileSize)}</i>
            </span>
          </a>
        )}

        <span className="bubble-meta">{formatTime(message.createdAt)}</span>
      </div>
    </div>
  );
}

export default function ChatWindow({
  chat,
  me,
  messages,
  loading,
  online,
  typingName,
  onSend,
  onTyping,
  onBack,
  onAudioCall,
  onVideoCall,
  onOpenInfo,
}) {
  const listRef = useRef(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, chat.id]);

  const isOnline = chat.type === 'direct' && chat.peer && online.has(chat.peer.id);
  const canPost = chat.type === 'direct' || chat.isOwner;

  return (
    <section className="chat-window">
      <header className="chat-head">
        <button type="button" className="icon-btn back-btn" onClick={onBack} title="بازگشت">
          ←
        </button>
        <button type="button" className="chat-peer" onClick={onOpenInfo}>
          <div className="avatar small">
            {chat.avatarFileId ? (
              <img src={fileUrl(chat.avatarFileId)} alt="" />
            ) : (
              <span style={{ background: avatarColor(chat.id) }}>
                {chat.type === 'channel' ? '📢' : initials(chat.title)}
              </span>
            )}
            {isOnline && <i className="online-dot" />}
          </div>
          <div className="chat-peer-text">
            <strong>{chat.title}</strong>
            <span>
              {chat.type === 'channel'
                ? `کانال · ${chat.memberCount} عضو${chat.isOwner ? ' · مدیر' : ''}`
                : isOnline
                  ? 'آنلاین'
                  : 'آفلاین'}
            </span>
          </div>
        </button>

        {chat.type === 'direct' && chat.peer && (
          <div className="chat-actions">
            <button type="button" className="icon-btn" onClick={() => onAudioCall(chat.peer)} title="تماس صوتی">
              📞
            </button>
            <button type="button" className="icon-btn" onClick={() => onVideoCall(chat.peer)} title="تماس تصویری">
              🎥
            </button>
          </div>
        )}
      </header>

      <div className="messages" ref={listRef}>
        {loading && <div className="loading-msg">در حال بارگذاری پیام‌ها...</div>}
        {!loading && messages.length === 0 && (
          <div className="empty-chat">
            {chat.type === 'channel' ? 'هنوز پستی در این کانال منتشر نشده است.' : 'اولین پیام را بفرستید 👋'}
          </div>
        )}
        {messages.map((m) => (
          <Bubble key={m.id} message={m} mine={m.senderId === me.id} showSender={chat.type === 'channel'} />
        ))}
        {typingName && <div className="typing-indicator">{typingName} در حال نوشتن...</div>}
      </div>

      {canPost ? (
        <Composer onSend={onSend} onTyping={onTyping} isChannel={chat.type === 'channel'} />
      ) : (
        <div className="readonly-note">فقط مدیر کانال می‌تواند در کانال پیام بفرستد.</div>
      )}
    </section>
  );
}
