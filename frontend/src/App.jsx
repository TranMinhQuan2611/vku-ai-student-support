import { useEffect, useState } from 'react';

import {
  Routes,
  Route,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom';

// ==========================================
// COMPONENTS
// ==========================================

import Sidebar from './components/Sidebar';

// ==========================================
// STUDENT PAGES
// ==========================================

import ChatPage from './pages/ChatPage';
import FAQPage from './pages/FAQPage';
import HistoryPage from './pages/HistoryPage';
import SupportPage from './pages/SupportPage';
import StudentAuthPage from './pages/StudentAuthPage';

// ==========================================
// ADMIN PAGES
// ==========================================

import AdminLoginPage from './pages/AdminLoginPage';
import AdminPage from './pages/AdminPage';

// ==========================================
// CSS
// ==========================================

import './App.css';

// ==========================================
// STUDENT LAYOUT
// ==========================================

function StudentLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [session, setSession] = useState({ status: 'loading', student: null });
  const [retry, setRetry] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    async function checkStudentSession() {
      setSession({ status: 'loading', student: null });
      try {
        const response = await fetch('/api/student/me', {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setSession({ status: 'unauthenticated', student: null });
          return;
        }
        if (!response.ok) throw new Error('Không thể kiểm tra phiên đăng nhập.');
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.success !== true || data.authenticated !== true ||
            data.student?.role !== 'student' || data.student?.is_active === false) {
          setSession({ status: 'unauthenticated', student: null });
          return;
        }
        setSession({ status: 'authenticated', student: data.student });
      } catch (error) {
        if (!controller.signal.aborted) {
          setSession({ status: 'error', student: null });
        }
      }
    }

    checkStudentSession();
    return () => controller.abort();
  }, [location.pathname, retry]);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError('');
    try {
      const response = await fetch('/api/student/logout', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await response.json();
      if (!response.ok || data.success !== true) {
        throw new Error(data.message || 'Không thể đăng xuất.');
      }
      setSession({ status: 'unauthenticated', student: null });
      navigate('/student/login', { replace: true });
    } catch (error) {
      setLogoutError(error.message || 'Không thể đăng xuất. Vui lòng thử lại.');
    } finally {
      setLoggingOut(false);
    }
  }

  if (session.status === 'loading') {
    return <div className="vku-session-screen" role="status">Đang kiểm tra phiên đăng nhập...</div>;
  }

  if (session.status === 'error') {
    return (
      <div className="vku-session-screen">
        <p role="alert">Không thể kết nối để kiểm tra phiên đăng nhập.</p>
        <button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button>
      </div>
    );
  }

  if (session.status === 'unauthenticated') {
    return <Navigate to="/student/login" replace state={{ from: location.pathname }} />;
  }

  return (
    <div className="app-layout">
      <Sidebar
        student={session.student}
        onLogout={logout}
        loggingOut={loggingOut}
        logoutError={logoutError}
      />
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}

// ==========================================
// PROTECTED ADMIN ROUTE
// ==========================================

function ProtectedAdminRoute() {
  const location = useLocation();

  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function checkAdminSession() {
      try {
        const response = await fetch('/api/admin/me', {
          method: 'GET',
          credentials: 'include',
          signal: controller.signal,
        });

        if (!response.ok) {
          setAuthenticated(false);
          return;
        }

        const data = await response.json();

        setAuthenticated(
          data.success === true &&
          data.authenticated === true &&
          data.admin?.role === 'admin'
        );
      } catch (error) {
        if (error.name === 'AbortError') {
          return;
        }

        setAuthenticated(false);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    checkAdminSession();

    return () => {
      controller.abort();
    };
  }, []);

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#f5f8ff',
          color: '#2563eb',
          fontSize: '15px',
          fontWeight: 600,
        }}
      >
        Đang xác minh quyền quản trị...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <Navigate
        to="/admin/login"
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  return <Outlet />;
}

// ==========================================
// MAIN APPLICATION
// ==========================================

function App() {
  return (
    <Routes>
      {/* STUDENT AUTHENTICATION */}
      <Route path="/student/login" element={<StudentAuthPage key="login" mode="login" />} />
      <Route path="/student/register" element={<StudentAuthPage key="register" mode="register" />} />

      {/* STUDENT PORTAL */}
      <Route element={<StudentLayout />}>
        <Route path="/" element={<ChatPage />} />

        <Route path="/faq" element={<FAQPage />} />

        <Route path="/history" element={<HistoryPage />} />
        <Route path="/support" element={<SupportPage />} />
      </Route>

      {/* ADMIN LOGIN */}
      <Route
        path="/admin/login"
        element={<AdminLoginPage />}
      />

      {/* PROTECTED ADMIN PORTAL */}
      <Route element={<ProtectedAdminRoute />}>
        <Route
          path="/admin/dashboard"
          element={<AdminPage />}
        />
      </Route>

      {/* ADMIN DEFAULT */}
      <Route
        path="/admin"
        element={
          <Navigate
            to="/admin/dashboard"
            replace
          />
        }
      />

      {/* UNKNOWN ROUTES */}
      <Route
        path="*"
        element={<Navigate to="/" replace />}
      />
    </Routes>
  );
}

export default App;