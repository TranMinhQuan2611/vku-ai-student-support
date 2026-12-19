import './SourceReferences.css';

function sourceHref(source) {
  if (typeof source?.source_url !== 'string') return null;
  try {
    const url = new URL(source.source_url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (url.pathname.toLowerCase().endsWith('.pdf') &&
        /^[1-9][0-9]*$/.test(String(source.page_number ?? ''))) {
      url.hash = 'page=' + source.page_number;
    }
    return url.href;
  } catch {
    return null;
  }
}

export default function SourceReferences({ sources, historical = false }) {
  if (!Array.isArray(sources) || !sources.length) return null;
  const items = sources.filter(source => source && typeof source.title === 'string' &&
    ['knowledge', 'faq', 'web'].includes(source.type));
  if (!items.length) return null;

  return (
    <section className="vku-sources" aria-label="Nguồn tham khảo">
      <h4>{historical ? 'Nguồn tại thời điểm trả lời' : 'Nguồn tham khảo'}</h4>
      <ul>
        {items.map((source, index) => {
          const href = sourceHref(source);
          return (
            <li key={String(source.ref || index) + '-' + index}>
              <span className="vku-source-ref">[{source.ref || index + 1}]</span>
              <div className="vku-source-detail">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {source.title} <span aria-hidden="true">↗</span>
                  </a>
                ) : (
                  <span className="vku-source-title">{source.title}</span>
                )}
                <span className="vku-source-meta">
                  {source.type === 'web' ? 'Internet · Chưa kiểm duyệt' : source.type === 'faq' ? 'FAQ' : 'Tài liệu'}
                  {source.type === 'web' && href ? ' · ' + new URL(href).hostname : ''}
                  {source.page_number ? ' · Trang ' + source.page_number : ''}
                  {!href ? ' · Chưa có liên kết' : ''}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <p>{items.some(source => source.type === 'web')
        ? 'Nguồn tìm kiếm Internet chưa qua kiểm duyệt. Kiểm tra nội dung gốc và hiệu lực.'
        : historical ? 'Nguồn có thể đã thay đổi. Hãy đối chiếu văn bản hiện hành.'
          : 'Đối chiếu nguồn khi cần xác nhận thông tin quan trọng.'}</p>
    </section>
  );
}
