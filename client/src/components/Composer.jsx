import { useRef, useState } from 'react';
import { api } from '../api.js';

export default function Composer({ onSend, onTyping, isChannel }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const fileRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const startedRef = useRef(0);
  const timerRef = useRef(null);
  const typingSent = useRef(0);

  const sendText = async (event) => {
    event?.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    setText('');
    try {
      await onSend({ type: 'text', text: value });
    } catch {
      setText(value);
    } finally {
      setBusy(false);
    }
  };

  const handleChange = (event) => {
    setText(event.target.value);
    const now = Date.now();
    if (now - typingSent.current > 1200) {
      typingSent.current = now;
      onTyping?.();
    }
  };

  const uploadAndSend = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const info = await api('/upload', { method: 'POST', form });
      const type = file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('video/')
          ? 'video'
          : 'file';
      await onSend({
        type,
        fileId: info.id,
        fileName: info.name,
        fileSize: info.size,
        mime: info.mime,
      });
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const startRecording = async () => {
    if (recording || busy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      alert('ضبط صدا در این مرورگر پشتیبانی نمی‌شود.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) =>
        MediaRecorder.isTypeSupported?.(t)
      );
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      startedRef.current = Date.now();
      setSeconds(0);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (timerRef.current) clearInterval(timerRef.current);
        setRecording(false);
        const duration = Math.max(1, Math.round((Date.now() - startedRef.current) / 1000));
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size < 800) return;
        const ext = type.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type });
        setBusy(true);
        try {
          const form = new FormData();
          form.append('file', file);
          const info = await api('/upload', { method: 'POST', form });
          await onSend({
            type: 'voice',
            fileId: info.id,
            fileName: info.name,
            fileSize: info.size,
            mime: info.mime,
            duration,
          });
        } catch (err) {
          alert(err.message);
        } finally {
          setBusy(false);
        }
      };

      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      timerRef.current = setInterval(() => {
        setSeconds(Math.round((Date.now() - startedRef.current) / 1000));
      }, 500);
    } catch {
      alert('دسترسی به میکروفون ممکن نشد. مجوز مرورگر را بررسی کنید.');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    if (recorderRef.current) {
      recorderRef.current.onstop = null;
      try {
        recorderRef.current.stop();
      } catch {
        /* ignore */
      }
      if (recorderRef.current.stream) recorderRef.current.stream.getTracks().forEach((t) => t.stop());
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setRecording(false);
    setSeconds(0);
  };

  return (
    <form className="composer" onSubmit={sendText}>
      <input
        ref={fileRef}
        type="file"
        hidden
        onChange={(e) => uploadAndSend(e.target.files?.[0])}
        accept="image/*,video/*,audio/*,.pdf,.zip,.doc,.docx,.xls,.xlsx,.txt,.csv"
      />
      <button
        type="button"
        className="composer-btn"
        onClick={() => fileRef.current?.click()}
        disabled={busy || recording}
        title="پیوست فایل، تصویر یا ویدیو"
      >
        📎
      </button>

      {recording ? (
        <div className="recording-bar">
          <span className="rec-dot" />
          <span>در حال ضبط {seconds} ثانیه</span>
          <button type="button" onClick={cancelRecording} className="rec-cancel">
            لغو
          </button>
        </div>
      ) : (
        <textarea
          rows={1}
          value={text}
          onChange={handleChange}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendText();
            }
          }}
          placeholder={isChannel ? 'ارسال پست در کانال...' : 'پیام خود را بنویسید...'}
        />
      )}

      <button
        type="button"
        className={`composer-btn ${recording ? 'recording' : ''}`}
        onClick={recording ? stopRecording : startRecording}
        disabled={busy}
        title={recording ? 'پایان ضبط و ارسال' : 'ضبط پیام صوتی'}
      >
        {recording ? '⏹' : '🎤'}
      </button>

      <button type="submit" className="send-btn" disabled={busy || recording || !text.trim()} title="ارسال">
        {busy ? '...' : '➤'}
      </button>
    </form>
  );
}
