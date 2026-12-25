import { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  BookOpen,
  GraduationCap,
  CalendarDays,
  House,
  Volume2,
  Bot,
  UserRound,
  CircleCheck,
} from 'lucide-react';

import './ChatPage.css';
import SourceReferences from '../components/SourceReferences';
import AnswerMarkdown from '../components/AnswerMarkdown';

const API_URL = '/api/ask';
const TTS_URL = '/api/tts';

// Các câu hỏi gợi ý
const suggestions = [
  {
    icon: BookOpen,
    title: 'Đăng ký học phần',
    question: 'Làm thế nào để đăng ký học phần tại VKU?',
  },
  {
    icon: GraduationCap,
    title: 'Xét tốt nghiệp',
    question: 'Điều kiện xét tốt nghiệp tại VKU là gì?',
  },
  {
    icon: House,
    title: 'Ký túc xá',
    question: 'Làm thế nào để đăng ký ký túc xá tại VKU?',
  },
  {
    icon: CalendarDays,
    title: 'Lịch thi',
    question: 'Làm thế nào để xem lịch thi tại VKU?',
  },
];

function ChatPage() {
  // Nội dung đang nhập
  const [input, setInput] = useState('');

  // Danh sách tin nhắn
  const [messages, setMessages] = useState([]);

  // Trạng thái chờ AI
  const [isLoading, setIsLoading] = useState(false);
  const [webSearch, setWebSearch] = useState(true);

  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const requestRef = useRef(null);
  const [speakingId, setSpeakingId] = useState(null);

  const stopAudio = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingId(null);
  };

  useEffect(() => {
    return () => {
      requestRef.current?.abort();
      audioRef.current?.pause();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  // Gửi câu hỏi đến Backend
  const handleSend = async (question = input) => {
    const text = question.trim();

    // Không gửi câu hỏi rỗng hoặc khi đang chờ
    if (!text || isLoading) return;

    // Giới hạn theo Backend
    if (text.length > 1000) {
      alert('Câu hỏi không được vượt quá 1000 ký tự.');
      return;
    }

    // Tạo tin nhắn người dùng
    const userMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
    };

    // Hiển thị câu hỏi ngay lập tức
    setMessages((previous) => [
      ...previous,
      userMessage,
    ]);

    // Xóa nội dung ô nhập
    setInput('');

    // Bắt đầu trạng thái chờ
    setIsLoading(true);

    try {
      // Gửi câu hỏi đến Express Backend
      const response = await fetch(API_URL, {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
        },

        body: JSON.stringify({
          question: text,
          web_search: webSearch,
          history_ids: messages
            .filter(item => item.role === 'assistant' && item.historyId != null)
            .slice(-4).map(item => item.historyId),
        }),
      });

      // Đọc dữ liệu Backend trả về
      // Xử lý an toàn phản hồi từ API hoặc reverse proxy
      const data = await response.json().catch(() => null);

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(
          [502, 503, 504].includes(response.status)
            ? 'Trợ lý AI tạm thời chưa phản hồi. Vui lòng thử lại sau.'
            : 'Không nhận được phản hồi hợp lệ từ hệ thống. Vui lòng thử lại.'
        );
      }

      // Kiểm tra lỗi HTTP hoặc lỗi xử lý
      if (!response.ok || data.success === false) {
        throw new Error(
          data.message || 'Không thể xử lý câu hỏi.'
        );
      }

      // Lấy nội dung trả lời từ n8n
      const answer =
        typeof data.answer === 'string' &&
        data.answer.trim()
          ? data.answer
          : 'Xin lỗi, tôi chưa tìm thấy câu trả lời phù hợp. Bạn vui lòng thử đặt câu hỏi khác.';

      // Tạo tin nhắn AI
      const assistantMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: typeof data.answer_text === 'string' && data.answer_text.trim()
          ? data.answer_text : answer,
        verified: data.verified,
        groundingStatus: data.grounding_status || 'legacy',
        historyId: data.history_id ?? null,
        sources: Array.isArray(data.sources) ? data.sources : [],
        category: data.category || null,
      };

      // Hiển thị câu trả lời AI
      setMessages((previous) => [
        ...previous,
        assistantMessage,
      ]);

    } catch (error) {
      console.error('Lỗi gửi câu hỏi:', error);

      // Hiển thị lỗi ngay trong khung chat
      const errorMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content:
          error.message ||
          'Không thể kết nối đến hệ thống. Vui lòng thử lại sau.',
        isError: true,
      };

      setMessages((previous) => [
        ...previous,
        errorMessage,
      ]);

    } finally {
      // Kết thúc trạng thái chờ
      setIsLoading(false);
    }
  };

  // Gọi Google TTS qua Backend và phát MP3
  const handleSpeak = async (message) => {
    if (speakingId === message.id) {
      stopAudio();
      return;
    }

    stopAudio();
    const controller = new AbortController();
    requestRef.current = controller;
    setSpeakingId(message.id);

    try {
      const response = await fetch(TTS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: message.sources?.length
            ? message.content.replace(/\[[KFW]\d+\]/gi, '').trim()
            : message.content
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`API TTS trả về HTTP ${response.status}`);
      }

      const audioBlob = await response.blob();
      if (controller.signal.aborted) return;
      if (!audioBlob.size) throw new Error('File âm thanh rỗng.');

      const audioUrl = URL.createObjectURL(audioBlob);
      audioUrlRef.current = audioUrl;
      const audio = new Audio(audioUrl);
      audioRef.current = audio;

      audio.onended = () => {
        if (audioRef.current === audio) stopAudio();
      };
      audio.onerror = () => {
        if (audioRef.current === audio) {
          console.error('Không thể phát file MP3.');
          stopAudio();
          alert('Không thể phát âm thanh.');
        }
      };

      await audio.play();
    } catch (error) {
      if (error.name !== 'AbortError' && !controller.signal.aborted) {
        console.error('Lỗi Google TTS:', error);
        alert('Không thể phát giọng nói. Hãy kiểm tra Backend và thử lại.');
      }
      if (requestRef.current === controller) stopAudio();
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  return (
    <div className="chat-page">

      {/* HEADER */}
      <header className="chat-header">
        <div>
          <div className="chat-eyebrow">
            <Sparkles size={15} />
            KHÔNG GIAN TRỢ LÝ AI
          </div>

          <h1>Xin chào! 👋</h1>

          <p>
            Tôi có thể giúp gì cho bạn hôm nay?
          </p>
        </div>

        <div className="chat-online">
          <span className="chat-online-dot" />

          {isLoading
            ? 'Đang xử lý câu hỏi...'
            : 'Trợ lý sẵn sàng'}
        </div>
      </header>

      {/* KHUNG CHAT */}
      <section className="chat-panel">

        {messages.length === 0 ? (

          // Giao diện chào mừng
          <div className="chat-welcome">

            <div className="chat-welcome-icon">
              <Sparkles size={30} />
            </div>

            <div className="chat-badge">
              <CircleCheck size={14} />
              VKU AI STUDENT SUPPORT
            </div>

            <h2>
              Học tập dễ dàng hơn
              <br />
              cùng trợ lý AI VKU
            </h2>

            <p className="chat-description">
              Khám phá thông tin học tập, đăng ký học phần,
              lịch thi và dịch vụ sinh viên trong một
              không gian hỗ trợ thông minh.
            </p>

            {/* Câu hỏi gợi ý */}
            <div className="chat-suggestions">

              {suggestions.map((item) => {
                const Icon = item.icon;

                return (
                  <button
                    key={item.title}
                    type="button"
                    className="chat-suggestion"
                    onClick={() => handleSend(item.question)}
                    disabled={isLoading}
                  >
                    <span className="chat-suggestion-icon">
                      <Icon size={19} />
                    </span>

                    <span>{item.title}</span>
                  </button>
                );
              })}

            </div>
          </div>

        ) : (

          // Danh sách tin nhắn
          <div className="chat-messages">

            {messages.map((message) => (

              <div
                key={message.id}
                className={`chat-message ${message.role}`}
              >

                {/* Avatar */}
                <div className="chat-avatar">

                  {message.role === 'user' ? (
                    <UserRound size={19} />
                  ) : (
                    <Bot size={19} />
                  )}

                </div>

                {/* Nội dung tin nhắn */}
                <div className="chat-message-body">

                  <div className="chat-message-label">
                    {message.role === 'user'
                      ? 'Bạn'
                      : 'VKU AI Assistant'}
                  </div>

                  <div className="chat-bubble">
                    {message.role === 'assistant'
                      ? <AnswerMarkdown text={message.content} />
                      : message.content}
                  </div>

                  {message.role === 'assistant' && (
                    <>
                      <SourceReferences sources={message.sources} />
                      {message.groundingStatus === 'general' && (
                        <p className="vku-general-source">
                          Nguồn: Kiến thức mô hình Google Gemini · Chưa đối chiếu nguồn bên ngoài.
                        </p>
                      )}
                    </>
                  )}

                  {/* Nút đọc câu trả lời */}
                  {message.role === 'assistant' &&
                    !message.isError && (

                      <button
                        type="button"
                        className="chat-speak-button"
                        onClick={() =>
                          handleSpeak(message)
                        }
                      >
                        <Volume2 size={15} />
                        {speakingId === message.id
                          ? 'Dừng đọc'
                          : 'Nghe câu trả lời'}
                      </button>

                    )}

                </div>
              </div>

            ))}

            {/* Trạng thái AI đang trả lời */}
            {isLoading && (

              <div className="chat-message assistant">

                <div className="chat-avatar">
                  <Bot size={19} />
                </div>

                <div className="chat-message-body">

                  <div className="chat-message-label">
                    VKU AI Assistant
                  </div>

                  <div className="chat-bubble">
                    <span>✨ Đang tìm câu trả lời...</span>
                  </div>

                </div>
              </div>

            )}

          </div>

        )}

        {/* Ô nhập câu hỏi */}
        <form
          className="chat-input-area"
          onSubmit={(event) => {
            event.preventDefault();
            handleSend();
          }}
        >

          <div className="chat-input-box">

            <Sparkles
              className="chat-input-sparkle"
              size={20}
            />

            <input
              type="text"
              value={input}
              onChange={(event) =>
                setInput(event.target.value)
              }
              placeholder={
                isLoading
                  ? 'Đang chờ trợ lý trả lời...'
                  : 'Nhập câu hỏi của bạn tại đây...'
              }
              aria-label="Nhập câu hỏi"
              maxLength={1000}
              disabled={isLoading}
            />

            <button
              type="submit"
              className="chat-send-button"
              disabled={!input.trim() || isLoading}
              aria-label="Gửi câu hỏi"
            >
              <Send size={19} />
            </button>

          </div>

          <label className="vku-web-toggle"
            title="Khi bật, hệ thống có thể gửi câu hỏi và chủ đề gần nhất tới công cụ tìm kiếm để lấy nguồn.">
            <input type="checkbox" checked={webSearch} disabled={isLoading}
              onChange={(event) => setWebSearch(event.target.checked)} />
            Tìm Internet khi cần (gửi từ khóa truy vấn)
          </label>
          <p className="chat-input-note">
            Trợ lý AI hỗ trợ thông tin sinh viên VKU.
            Hãy kiểm tra các thông báo chính thức
            khi cần xác nhận thông tin quan trọng.
          </p>

        </form>

      </section>
    </div>
  );
}

export default ChatPage;