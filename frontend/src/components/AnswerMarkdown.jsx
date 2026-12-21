import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './AnswerMarkdown.css';

// Model-generated URLs/HTML must not become trusted, clickable sources.
// SourceReferences is the separate, backend-validated reference list.
const components = {
  a: ({ children }) => <span>{children}</span>,
  img: ({ alt }) => alt ? <span>[Hình ảnh: {alt}]</span> : null,
  table: ({ children }) => (
    <div className="vku-markdown-table"><table>{children}</table></div>
  ),
};

export default function AnswerMarkdown({ text }) {
  return (
    <div className="vku-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {typeof text === 'string' ? text : ''}
      </ReactMarkdown>
    </div>
  );
}
