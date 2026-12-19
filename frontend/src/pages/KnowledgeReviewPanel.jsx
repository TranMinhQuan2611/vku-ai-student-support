import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './KnowledgeReviewPanel.css';

const BASE = '/api/admin/knowledge/documents';
const STATUS = { pending: 'Chờ duyệt', verified: 'Đã duyệt', rejected: 'Từ chối' };

async function api(path = '', options = {}) {
  const response = await fetch(BASE + path, { credentials: 'include', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || 'Không thể truy cập kho tri thức.');
  }
  return data;
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch { return null; }
}

export default function KnowledgeReviewPanel() {
  const [open, setOpen] = useState(false);
  const [docs, setDocs] = useState([]);
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load(id = null) {
    setBusy(true);
    setError('');
    setDetail(null);
    setConfirmed(false);
    setNote('');
    try {
      const list = await api();
      setDocs(list.documents);
      const selected = id || list.documents[0]?.id;
      if (selected) {
        const result = await api('/' + encodeURIComponent(selected));
        setDetail(result.document);
        setFrom(result.document.effective_from || '');
        setUntil(result.document.effective_until || '');
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy]);

  async function review(action) {
    if (!detail || busy || note.trim().length < 5) return;
    if (action === 'approve' && !confirmed) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/' + encodeURIComponent(detail.id) + '/review', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          note: note.trim(),
          confirmed,
          effective_from: from || null,
          effective_until: until || null,
          expected_content_hash: detail.content_hash,
          expected_file_hash: detail.file_hash,
          expected_status: detail.verification_status,
          expected_is_active: detail.is_active
        })
      });
      setMessage(action === 'approve' ? 'Đã duyệt và kích hoạt tài liệu.' : 'Đã từ chối và ngừng sử dụng tài liệu.');
      await load(detail.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const href = safeUrl(detail?.source_url);
  return (
    <>
      <button type="button" className="kb-trigger" onClick={() => {
        setOpen(true);
        setMessage('');
        load();
      }}>Kho tri thức</button>
      {open && createPortal(
        <div className="kb-overlay">
          <section className="kb-modal" role="dialog" aria-modal="true" aria-labelledby="kb-heading">
            <header className="kb-header">
              <h2 id="kb-heading">Quản lý kho tri thức</h2>
              <div className="kb-actions">
                <button type="button" disabled={busy} onClick={() => { setMessage(''); load(detail?.id); }}>Làm mới</button>
                <button type="button" disabled={busy} onClick={() => setOpen(false)} aria-label="Đóng kho tri thức">Đóng</button>
              </div>
            </header>
            {error && <p className="kb-error" role="alert">{error}</p>}
            {message && <p className="kb-message" role="status">{message}</p>}
            <div className="kb-body">
              <aside className="kb-list">
                <h3>Tài liệu ({docs.length})</h3>
                {docs.length === 0 && !busy && <p>Chưa có tài liệu.</p>}
                {docs.map(doc =>
                  <button type="button" key={doc.id} disabled={busy}
                    className={'kb-list-item' + (detail?.id === doc.id ? ' kb-selected' : '')}
                    onClick={() => { setMessage(''); load(doc.id); }}>
                    <strong>{doc.title}</strong>
                    <span>{STATUS[doc.verification_status] || doc.verification_status} · {doc.chunk_count} đoạn</span>
                  </button>
                )}
              </aside>
              <article className="kb-detail">
                {busy && !detail ? <p>Đang tải...</p> : !detail ? <p>Chọn tài liệu để xem nội dung.</p> : <>
                  <h3>{detail.title}</h3>
                  <div className="kb-meta">
                    <span>Trạng thái: {STATUS[detail.verification_status] || detail.verification_status}</span>
                    <span>RAG: {detail.is_active && detail.source_is_active ? 'Đã kích hoạt' : 'Chưa kích hoạt'}</span>
                    <span>{detail.page_count || 'Không rõ'} trang · {detail.chunk_count} đoạn</span>
                  </div>
                  {href && <a href={href} target="_blank" rel="noopener noreferrer">Mở tài liệu gốc ↗</a>}
                  <h4>Nội dung trích xuất</h4>
                  <pre className="kb-content">{detail.content}</pre>
                  <div className="kb-review">
                    <h4>Kiểm duyệt</h4>
                    {detail.last_review_note && <p>Ghi chú trước: {detail.last_review_note}</p>}
                    <div className="kb-dates">
                      <label>Hiệu lực từ (nếu biết)
                        <input type="date" value={from} disabled={busy} onChange={e => setFrom(e.target.value)} />
                      </label>
                      <label>Hiệu lực đến (nếu biết)
                        <input type="date" value={until} disabled={busy} onChange={e => setUntil(e.target.value)} />
                      </label>
                    </div>
                    <label>Ghi chú kiểm duyệt
                      <textarea rows={3} maxLength={1000} value={note} disabled={busy}
                        placeholder="Nêu căn cứ kiểm duyệt hoặc lý do từ chối"
                        onChange={e => setNote(e.target.value)} />
                    </label>
                    <label className="kb-confirm">
                      <input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />
                      Tôi đã đối chiếu nội dung với tài liệu gốc, xác minh hiệu lực hiện tại và đồng ý cho phép RAG sử dụng tài liệu.
                    </label>
                    <div className="kb-actions">
                      <button className="kb-primary" type="button"
                        disabled={busy || !confirmed || note.trim().length < 5 || detail.chunk_count < 1}
                        onClick={() => review('approve')}>Duyệt và kích hoạt</button>
                      <button className="kb-reject" type="button"
                        disabled={busy || note.trim().length < 5}
                        onClick={() => review('reject')}>Từ chối / ngừng sử dụng</button>
                    </div>
                  </div>
                </>}
              </article>
            </div>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}
