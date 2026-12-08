import { useState } from 'react';

export default function ChannelModal({ onClose, onCreate, onError }) {
  const [title, setTitle] = useState('');
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (title.trim().length < 2) {
      onError('نام کانال باید حداقل ۲ کاراکتر باشد');
      return;
    }
    setBusy(true);
    try {
      await onCreate({ title: title.trim(), about: about.trim() });
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <header className="modal-head">
          <h3>ساخت کانال جدید</h3>
          <button type="button" className="icon-btn" onClick={onClose} title="بستن">
            ✕
          </button>
        </header>

        <p className="modal-note">
          کانال برای انتشار پیام به مخاطبان زیاد است. فقط مدیر کانال می‌تواند پست بگذارد و بقیه اعضا آن را می‌خوانند.
        </p>

        <label className="field">
          <span>نام کانال</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="مثلاً اخبار فناوری"
            maxLength={64}
            autoFocus
            required
          />
        </label>

        <label className="field">
          <span>توضیحات (اختیاری)</span>
          <textarea
            rows={3}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="این کانال درباره چیست؟"
            maxLength={300}
          />
        </label>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            انصراف
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'در حال ساخت...' : 'ساخت کانال'}
          </button>
        </div>
      </form>
    </div>
  );
}
