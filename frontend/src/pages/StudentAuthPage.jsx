import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { GraduationCap, ArrowRight, Loader2 } from 'lucide-react';
import './StudentAuthPage.css';

const studentPaths = new Set(['/', '/faq', '/history', '/support']);

export default function StudentAuthPage({ mode = 'login' }) {
  const register = mode === 'register';
  const location = useLocation();
  const navigate = useNavigate();
  const from = studentPaths.has(location.state?.from) ? location.state.from : '/';
  const [fields, setFields] = useState({
    full_name: '',
    email: typeof location.state?.email === 'string' ? location.state.email : '',
    student_code: '',
    password: '',
    confirm_password: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const notice = !register && location.state?.registered
    ? 'Đăng ký thành công. Hãy đăng nhập bằng tài khoản vừa tạo.'
    : '';

  function change(event) {
    const { name, value } = event.target;
    setFields(previous => ({ ...previous, [name]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');

    if (new TextEncoder().encode(fields.password).length > 72) {
      setError('Mật khẩu không được vượt quá 72 byte.');
      return;
    }
    if (register && fields.password !== fields.confirm_password) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    if (register && fields.student_code.trim() &&
        !/^[A-Z0-9-]{1,30}$/.test(fields.student_code.trim().toUpperCase())) {
      setError('Mã sinh viên chỉ gồm chữ cái, số và dấu gạch ngang.');
      return;
    }

    const email = fields.email.trim().toLowerCase();
    const body = register ? {
      full_name: fields.full_name.trim(),
      email,
      student_code: fields.student_code.trim().toUpperCase() || null,
      password: fields.password,
      confirm_password: fields.confirm_password,
    } : { email, password: fields.password };

    setBusy(true);
    try {
      const response = await fetch(register ? '/api/student/register' : '/api/student/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.success !== true) {
        throw new Error(data?.message || 'Không thể xử lý yêu cầu. Vui lòng thử lại.');
      }
      if (register) {
        navigate('/student/login', { replace: true, state: { from, email, registered: true } });
        return;
      }
      if (data.student?.role !== 'student') {
        throw new Error('Tài khoản không có quyền sinh viên.');
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.message || 'Không thể kết nối tới hệ thống.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="vku-auth-page">
      <section className="vku-auth-card">
        <header className="vku-auth-brand">
          <div className="vku-auth-logo"><GraduationCap size={28} /></div>
          <div><strong>VKU AI</strong><span>Student Support</span></div>
        </header>
        <h1>{register ? 'Đăng ký tài khoản' : 'Đăng nhập sinh viên'}</h1>
        <p className="vku-auth-intro">
          {register ? 'Tạo tài khoản để sử dụng trợ lý và lưu lịch sử hội thoại.'
            : 'Đăng nhập để tiếp tục sử dụng trợ lý AI VKU.'}
        </p>
        {notice && <p className="vku-auth-notice" role="status">{notice}</p>}
        {error && <p className="vku-auth-error" role="alert">{error}</p>}

        <form onSubmit={submit} className="vku-auth-form">
          {register && (
            <label>Họ và tên
              <input name="full_name" value={fields.full_name} onChange={change}
                required minLength={2} maxLength={150} autoComplete="name"
                placeholder="Nguyễn Văn A" disabled={busy} />
            </label>
          )}
          <label>Email
            <input type="email" name="email" value={fields.email} onChange={change}
              required maxLength={255} autoComplete="username"
              placeholder="Nhập địa chỉ email" disabled={busy} />
          </label>
          {register && (
            <label>Mã sinh viên <span className="vku-auth-optional">(không bắt buộc)</span>
              <input name="student_code" value={fields.student_code} onChange={change}
                maxLength={30} placeholder="Nhập mã sinh viên" disabled={busy} />
            </label>
          )}
          <label>Mật khẩu
            <input type="password" name="password" value={fields.password} onChange={change}
              required minLength={register ? 8 : undefined} maxLength={72}
              autoComplete={register ? 'new-password' : 'current-password'}
              placeholder={register ? 'Tối thiểu 8 ký tự' : 'Nhập mật khẩu'} disabled={busy} />
          </label>
          {register && (
            <label>Xác nhận mật khẩu
              <input type="password" name="confirm_password" value={fields.confirm_password}
                onChange={change} required minLength={8} maxLength={72}
                autoComplete="new-password" placeholder="Nhập lại mật khẩu" disabled={busy} />
            </label>
          )}
          <button type="submit" className="vku-auth-submit" disabled={busy}>
            {busy ? <><Loader2 size={18} className="vku-auth-spinner" /> Đang xử lý...</>
              : <>{register ? 'Đăng ký' : 'Đăng nhập'} <ArrowRight size={18} /></>}
          </button>
        </form>
        <div className="vku-auth-switch">
          {register ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
          <Link to={register ? '/student/login' : '/student/register'} state={{ from, email: fields.email }}>
            {register ? 'Đăng nhập' : 'Đăng ký ngay'}
          </Link>
        </div>
        <p className="vku-auth-admin"><Link to="/admin/login">Đăng nhập quản trị viên</Link></p>
      </section>
    </main>
  );
}
