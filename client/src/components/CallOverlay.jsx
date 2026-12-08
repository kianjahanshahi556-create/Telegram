import { useEffect, useRef } from 'react';
import { fileUrl } from '../api.js';
import { avatarColor, initials } from '../util.js';

const PHASE_TEXT = {
  outgoing: 'در حال زنگ زدن...',
  incoming: 'تماس ورودی',
  connecting: 'در حال اتصال...',
  active: 'در حال مکالمه',
};

export default function CallOverlay({
  call,
  localStream,
  remoteStream,
  micOn,
  camOn,
  onAccept,
  onReject,
  onEnd,
  onToggleMic,
  onToggleCam,
}) {
  const localRef = useRef(null);
  const remoteRef = useRef(null);

  useEffect(() => {
    if (localRef.current && localStream) localRef.current.srcObject = localStream;
  }, [localStream, call?.phase]);

  useEffect(() => {
    if (remoteRef.current && remoteStream) remoteRef.current.srcObject = remoteStream;
  }, [remoteStream, call?.phase]);

  if (!call) return null;

  const { phase, peer, video } = call;
  const incoming = phase === 'incoming';

  return (
    <div className={`call-overlay ${video ? 'video-call' : 'audio-call'}`}>
      <div className="call-remote">
        {video ? (
          <video ref={remoteRef} autoPlay playsInline className="remote-video" />
        ) : (
          <video ref={remoteRef} autoPlay playsInline className="hidden-video" />
        )}
        {!remoteStream && (
          <div className="call-avatar">
            {peer?.avatarFileId ? (
              <img src={fileUrl(peer.avatarFileId)} alt="" />
            ) : (
              <span style={{ background: avatarColor(peer?.id) }}>{initials(peer?.name)}</span>
            )}
            <h3>{peer?.name || 'کاربر'}</h3>
            <p>{PHASE_TEXT[phase] || 'تماس'}</p>
            {phase === 'outgoing' && <div className="call-ring" />}
          </div>
        )}
        {video && remoteStream && (
          <div className="call-remote-label">
            {peer?.name || 'کاربر'} — {PHASE_TEXT[phase] || 'تماس'}
          </div>
        )}
      </div>

      {video && localStream && (
        <video ref={localRef} autoPlay playsInline muted className="local-video" />
      )}
      {!video && localStream && <video ref={localRef} autoPlay playsInline muted className="hidden-video" />}

      <div className="call-controls">
        {incoming ? (
          <>
            <button type="button" className="call-btn accept" onClick={onAccept} title="پاسخ">
              📞
            </button>
            <button type="button" className="call-btn reject" onClick={onReject} title="رد تماس">
              ✕
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`call-btn ${micOn ? '' : 'off'}`}
              onClick={onToggleMic}
              title={micOn ? 'قطع میکروفون' : 'وصل میکروفون'}
            >
              {micOn ? '🎙' : '🔇'}
            </button>
            {video && (
              <button
                type="button"
                className={`call-btn ${camOn ? '' : 'off'}`}
                onClick={onToggleCam}
                title={camOn ? 'خاموش کردن دوربین' : 'روشن کردن دوربین'}
              >
                {camOn ? '🎥' : '🚫'}
              </button>
            )}
            <button type="button" className="call-btn reject" onClick={onEnd} title="پایان تماس">
              ✕
            </button>
          </>
        )}
      </div>
    </div>
  );
}
