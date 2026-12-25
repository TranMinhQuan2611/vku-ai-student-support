const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { Pool } = require('pg');
const path = require('path');
const crypto = require('node:crypto');
const { spawn } = require('child_process');

const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const bcrypt = require('bcrypt');

// ==========================================
// ĐỌC BIẾN MÔI TRƯỜNG
// ==========================================

require('dotenv').config({
  path: path.join(__dirname, '../.env')
});

// ==========================================
// KHỞI TẠO EXPRESS
// ==========================================

const app = express();

app.use(cors());
app.use(express.json({ limit: '16kb' }));

// ==========================================
// KẾT NỐI POSTGRESQL
// ==========================================

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 5432,
  user: process.env.DB_USER || 'vku_user',
  password:
    process.env.DB_PASSWORD ||
    process.env.POSTGRES_PASSWORD,
  database:
    process.env.DB_NAME ||
    'vku_student_support',
  connectionTimeoutMillis: 5000
});

// ==========================================
// CẤU HÌNH SESSION ADMIN
// ==========================================

const isProduction = process.env.NODE_ENV === 'production';

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 64
) {
  throw new Error(
    'SESSION_SECRET phải được cấu hình và có ít nhất 64 ký tự.'
  );
}

if (isProduction) {
  app.set('trust proxy', 1);
}

// ==========================================
// SESSION ADMIN
// ==========================================

const adminSession = session({
  store: new PgSession({
    pool,
    tableName: 'session',
    createTableIfMissing: false
  }),

  name: 'vku_admin_sid',
  secret: process.env.SESSION_SECRET,

  resave: false,
  saveUninitialized: false,

  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 2
  }
});

// ==========================================
// SESSION SINH VIÊN
// ==========================================

const studentSession = session({
  store: new PgSession({
    pool,
    tableName: 'session',
    createTableIfMissing: false
  }),

  name: 'vku_student_sid',

  secret: crypto
    .createHmac('sha256', process.env.SESSION_SECRET)
    .update('vku-student-session')
    .digest('hex'),

  resave: false,
  saveUninitialized: false,

  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
});

// ==========================================
// PHÂN LUỒNG SESSION
// ==========================================

app.use((req, res, next) => {
  const requestPath = req.path;

  const isAdminRoute =
    requestPath === '/api/admin' ||
    requestPath.startsWith('/api/admin/');

  const isAdminFaqRoute =
    (
      requestPath === '/api/faqs' ||
      requestPath.startsWith('/api/faqs/')
    ) &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);

  if (isAdminRoute || isAdminFaqRoute) {
    return adminSession(req, res, next);
  }

  return studentSession(req, res, next);
});

// ==========================================
// MIDDLEWARE KIỂM TRA QUYỀN ADMIN
// ==========================================

function requireAdmin(req, res, next) {
  if (
    !req.session?.admin?.id ||
    req.session.admin.role !== 'admin'
  ) {
    return res.status(401).json({
      success: false,
      message: 'Bạn cần đăng nhập Admin.'
    });
  }

  next();
}
// ==========================================
// MIDDLEWARE KIỂM TRA QUYỀN SINH VIÊN
// ==========================================

async function requireStudent(req, res, next) {
  try {
    const studentId = req.session?.student?.id;

    if (
      !studentId ||
      req.session.student.role !== 'student'
    ) {
      return res.status(401).json({
        success: false,
        message: 'Bạn cần đăng nhập tài khoản sinh viên.'
      });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        full_name,
        email,
        student_code,
        role,
        is_active,
        email_verified
      FROM students
      WHERE id = $1
      LIMIT 1
      `,
      [studentId]
    );

    const student = result.rows[0];

    if (
      !student ||
      !student.is_active ||
      student.role !== 'student'
    ) {
      return req.session.destroy((error) => {
        if (error) {
          console.error(
            'Lỗi hủy session sinh viên:',
            error.message
          );
        }

        res.clearCookie('vku_student_sid', {
          httpOnly: true,
          secure: isProduction,
          sameSite: 'lax',
          path: '/'
        });

        return res.status(401).json({
          success: false,
          message: 'Tài khoản không tồn tại hoặc đã bị khóa.'
        });
      });
    }

    req.student = student;

    next();

  } catch (error) {
    console.error(
      'Lỗi xác thực sinh viên:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể xác thực tài khoản sinh viên.'
    });
  }
}
// ==========================================
// API ĐĂNG NHẬP ADMIN
// ==========================================

app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};

    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      !username.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập tên đăng nhập và mật khẩu.'
      });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        username,
        password_hash,
        role,
        is_active
      FROM admin_users
      WHERE username = $1
      LIMIT 1
      `,
      [username.trim()]
    );

    const admin = result.rows[0];

    if (
      !admin ||
      !admin.is_active ||
      admin.role !== 'admin'
    ) {
      return res.status(401).json({
        success: false,
        message: 'Tên đăng nhập hoặc mật khẩu không chính xác.'
      });
    }

    const passwordValid = await bcrypt.compare(
      password,
      admin.password_hash
    );

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: 'Tên đăng nhập hoặc mật khẩu không chính xác.'
      });
    }

    req.session.regenerate((error) => {
      if (error) {
        console.error('Lỗi tạo session:', error.message);

        return res.status(500).json({
          success: false,
          message: 'Không thể tạo phiên đăng nhập.'
        });
      }

      req.session.admin = {
        id: admin.id,
        username: admin.username,
        role: admin.role
      };

      req.session.save((saveError) => {
        if (saveError) {
          console.error(
            'Lỗi lưu session:',
            saveError.message
          );

          return res.status(500).json({
            success: false,
            message: 'Không thể lưu phiên đăng nhập.'
          });
        }

        return res.json({
          success: true,
          message: 'Đăng nhập Admin thành công.',
          admin: req.session.admin
        });
      });
    });

  } catch (error) {
    console.error(
      'Lỗi đăng nhập Admin:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể đăng nhập. Vui lòng thử lại.'
    });
  }
});

// ==========================================
// API KIỂM TRA PHIÊN ĐĂNG NHẬP
// ==========================================

app.get('/api/admin/me', requireAdmin, (req, res) => {
  return res.json({
    success: true,
    authenticated: true,
    admin: req.session.admin
  });
});

// ==========================================
// API ĐĂNG XUẤT ADMIN
// ==========================================

app.post('/api/admin/logout', (req, res) => {
  if (!req.session) {
    return res.json({
      success: true,
      message: 'Đã đăng xuất.'
    });
  }

  req.session.destroy((error) => {
    if (error) {
      console.error('Lỗi đăng xuất:', error.message);

      return res.status(500).json({
        success: false,
        message: 'Không thể đăng xuất.'
      });
    }

    res.clearCookie('vku_admin_sid', {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/'
    });

    return res.json({
      success: true,
      message: 'Đăng xuất thành công.'
    });
  });
});
// ==========================================
// API ĐĂNG KÝ TÀI KHOẢN SINH VIÊN
// ==========================================

app.post('/api/student/register', async (req, res) => {
  try {
    const {
      full_name,
      email,
      student_code,
      password,
      confirm_password
    } = req.body || {};

    // Kiểm tra dữ liệu bắt buộc
    if (
      typeof full_name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof confirm_password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập đầy đủ thông tin đăng ký.'
      });
    }

    // Chuẩn hóa dữ liệu
    const normalizedName = full_name.trim();
    const normalizedEmail = email.trim().toLowerCase();

    const normalizedStudentCode =
      typeof student_code === 'string'
        ? student_code.trim().toUpperCase() || null
        : null;

    // Kiểm tra họ và tên
    if (
      normalizedName.length < 2 ||
      normalizedName.length > 150
    ) {
      return res.status(400).json({
        success: false,
        message: 'Họ và tên phải từ 2 đến 150 ký tự.'
      });
    }

    // Kiểm tra email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (
      !emailRegex.test(normalizedEmail) ||
      normalizedEmail.length > 255
    ) {
      return res.status(400).json({
        success: false,
        message: 'Email không đúng định dạng.'
      });
    }

    // Kiểm tra mã sinh viên
    if (
      normalizedStudentCode &&
      !/^[A-Z0-9-]{1,30}$/.test(normalizedStudentCode)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Mã sinh viên không hợp lệ.'
      });
    }

    // Kiểm tra mật khẩu
    if (
      password.length < 8 ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu phải có ít nhất 8 ký tự và không vượt quá 72 byte.'
      });
    }

    // Kiểm tra xác nhận mật khẩu
    if (password !== confirm_password) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu xác nhận không khớp.'
      });
    }

    // Kiểm tra email đã tồn tại
    const existingEmail = await pool.query(
      `
      SELECT id
      FROM students
      WHERE email = $1
      LIMIT 1
      `,
      [normalizedEmail]
    );

    if (existingEmail.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Email này đã được đăng ký.'
      });
    }

    // Kiểm tra mã sinh viên đã tồn tại
    if (normalizedStudentCode) {
      const existingStudentCode = await pool.query(
        `
        SELECT id
        FROM students
        WHERE student_code = $1
        LIMIT 1
        `,
        [normalizedStudentCode]
      );

      if (existingStudentCode.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: 'Mã sinh viên này đã được sử dụng.'
        });
      }
    }

    // Băm mật khẩu
    const passwordHash = await bcrypt.hash(password, 12);

    // Tạo tài khoản sinh viên
    const result = await pool.query(
      `
      INSERT INTO students (
        full_name,
        email,
        student_code,
        password_hash
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        id,
        full_name,
        email,
        student_code,
        role,
        is_active,
        email_verified,
        created_at
      `,
      [
        normalizedName,
        normalizedEmail,
        normalizedStudentCode,
        passwordHash
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Đăng ký tài khoản thành công.',
      student: result.rows[0]
    });

  } catch (error) {
    // Xử lý trường hợp dữ liệu bị trùng
    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        message: 'Email hoặc mã sinh viên đã được sử dụng.'
      });
    }

    console.error(
      'Lỗi đăng ký sinh viên:',
      error.code || 'UNKNOWN_ERROR'
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể đăng ký tài khoản. Vui lòng thử lại.'
    });
  }
});
// ==========================================
// API ĐĂNG NHẬP SINH VIÊN
// ==========================================

app.post('/api/student/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    // Kiểm tra dữ liệu đầu vào
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password ||
      email.trim().length > 255 ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập email và mật khẩu hợp lệ.'
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Tìm tài khoản sinh viên
    const result = await pool.query(
      `
      SELECT
        id,
        full_name,
        email,
        student_code,
        password_hash,
        role,
        is_active,
        email_verified
      FROM students
      WHERE email = $1
      LIMIT 1
      `,
      [normalizedEmail]
    );

    const student = result.rows[0];

    // Kiểm tra tài khoản
    if (!student || student.role !== 'student') {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.'
      });
    }

    // Kiểm tra mật khẩu
    const passwordValid = await bcrypt.compare(
      password,
      student.password_hash
    );

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: 'Email hoặc mật khẩu không chính xác.'
      });
    }

    // Kiểm tra tài khoản bị khóa
    if (!student.is_active) {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.'
      });
    }

    // Tạo session mới để chống session fixation
    await new Promise((resolve, reject) => {
      req.session.regenerate((error) => {
        if (error) {
          return reject(error);
        }

        resolve();
      });
    });

    // Lưu thông tin xác thực vào session
    req.session.student = {
      id: student.id,
      role: student.role
    };

    // Cập nhật thời gian đăng nhập
    await pool.query(
      `
      UPDATE students
      SET last_login_at = NOW()
      WHERE id = $1
      `,
      [student.id]
    );

    // Lưu session vào PostgreSQL
    await new Promise((resolve, reject) => {
      req.session.save((error) => {
        if (error) {
          return reject(error);
        }

        resolve();
      });
    });

    // Trả về thông tin sinh viên
    return res.json({
      success: true,
      message: 'Đăng nhập thành công.',
      student: {
        id: student.id,
        full_name: student.full_name,
        email: student.email,
        student_code: student.student_code,
        role: student.role,
        email_verified: student.email_verified
      }
    });

  } catch (error) {
    // Hủy session nếu quá trình đăng nhập gặp lỗi
    if (req.session?.student) {
      await new Promise((resolve) => {
        req.session.destroy(() => resolve());
      });

      res.clearCookie('vku_student_sid', {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        path: '/'
      });
    }

    console.error(
      'Lỗi đăng nhập sinh viên:',
      error.code || 'UNKNOWN_ERROR'
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể đăng nhập. Vui lòng thử lại.'
    });
  }
});
// ==========================================
// API KIỂM TRA PHIÊN ĐĂNG NHẬP SINH VIÊN
// ==========================================

app.get(
  '/api/student/me',
  requireStudent,
  (req, res) => {
    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      authenticated: true,

      student: {
        id: req.student.id,
        full_name: req.student.full_name,
        email: req.student.email,
        student_code: req.student.student_code,
        role: req.student.role,
        is_active: req.student.is_active,
        email_verified: req.student.email_verified
      }
    });
  }
);
// ==========================================
// API ĐĂNG XUẤT SINH VIÊN
// ==========================================

app.post('/api/student/logout', (req, res) => {
  res.set('Cache-Control', 'no-store');

  const clearStudentCookie = () => {
    res.clearCookie('vku_student_sid', {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/'
    });
  };

  // Trường hợp không có session
  if (!req.session) {
    clearStudentCookie();

    return res.json({
      success: true,
      message: 'Đã đăng xuất.'
    });
  }

  // Hủy session trong PostgreSQL
  req.session.destroy((error) => {
    if (error) {
      console.error(
        'Lỗi đăng xuất sinh viên:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'Không thể đăng xuất. Vui lòng thử lại.'
      });
    }

    // Xóa cookie sinh viên
    clearStudentCookie();

    return res.json({
      success: true,
      message: 'Đăng xuất thành công.'
    });
  });
});
// ==========================================
// API 1: KIỂM TRA BACKEND
// ==========================================

app.get('/api/health', (req, res) => {
  return res.json({
    success: true,
    message: 'VKU AI Student Support Backend đang hoạt động',
    timestamp: new Date().toISOString()
  });
});

// ==========================================
// API 2: GỬI CÂU HỎI ĐẾN N8N
// VÀ LƯU LỊCH SỬ THEO TÀI KHOẢN SINH VIÊN
// ==========================================

// VKU SOURCE CITATIONS (5.11)
// "cited" means the referenced source is verified/current, not that AI text is infallible.
const VKU_RAG_FALLBACK = 'Hiện tại hệ thống chưa có thông tin được xác minh đủ phù hợp với câu hỏi của bạn. Vui lòng sử dụng chức năng gửi yêu cầu hỗ trợ sinh viên VKU để được hướng dẫn.';

function vkuSafeSourceUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) return null;
    return url.href;
  } catch (_) {
    return null;
  }
}

function vkuAnswerText(answer, sources) {
  const text = typeof answer === 'string' ? answer.trim() : '';
  if (!Array.isArray(sources) || !sources.length) return text;
  const marker = '\n\nNguồn tham khảo:\n';
  const i = text.lastIndexOf(marker);
  return i >= 0 ? text.slice(0, i).trim() : text;
}

// VKU AI MULTIMODE (5.12)
function vkuNormalizeQuestion(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
}

function vkuSocialQuestion(question) {
  return /^(hi|hello|hey|xin chao( ban| ai| tro ly)?|chao( ban| ai| ad| tro ly)?|cam on( ban| nhieu| ai)?|thanks|thank you|ok|okay|tam biet|bye)[\s!.?]*$/.test(vkuNormalizeQuestion(question));
}

function vkuIsFollowup(question) {
  return /^(con\b|vay\b|the thi\b|the con\b|neu vay\b|khi nao\b|bao nhieu\b|o dau\b|luc nao\b|giai thich (ro hon|them|chi tiet|cai do|phan do|lai)\b|noi ro\b|noi them\b|chi tiet\b|vi du\b|cho (toi |minh )?vi du\b|tai sao[?!.]*$|nhu the nao[?!.]*$|lam sao[?!.]*$|cai do\b|phan do\b|buoc tiep\b|(?:khoa|ky|hoc ky|mon|lop|nam hoc|dot|hk)\s+[a-z0-9])/.test(vkuNormalizeQuestion(question));
}

function vkuOfficialQuestion(question) {
  return /\bvku\b|viet\s*[-–]?\s*han|truong (minh|toi|em|ta)|\bhoc phi\b|\blich thi\b|\blich hoc\b|\bdang ky (tin chi|hoc phan|khoi luong hoc tap)\b|\bhoc bong\b|\bquy che dao tao\b|\btot nghiep\b|\bdiem ren luyen\b|\bky tuc xa\b|\bbao hiem (y te|than the)\b|\bcong tac sinh vien\b|\bphong (dao tao|tai vu|khao thi)\b/.test(vkuNormalizeQuestion(question));
}

function vkuOfficialHint(question, conversation) {
  if (vkuOfficialQuestion(question)) return true;
  if (!vkuIsFollowup(question) || vkuSocialQuestion(question) || !conversation.length) return false;
  const anchor = [...conversation].reverse().find(t =>
    !vkuSocialQuestion(t.question) && !vkuIsFollowup(t.question)) || conversation[conversation.length - 1];
  return vkuOfficialQuestion(anchor.question) || anchor.status === 'cited';
}

// Accept only IDs, read prior turns belonging to the authenticated student.
async function vkuLoadConversation(studentId, rawIds) {
  if (!Array.isArray(rawIds)) return [];
  const ids = [...new Set(rawIds.slice(-4).map(String))]
    .filter(id => /^[1-9][0-9]{0,9}$/.test(id) && Number(id) <= 2147483647)
    .map(Number);
  if (!ids.length) return [];
  const result = await pool.query(`
    SELECT question, answer, sources, grounding_status
    FROM public.chat_history
    WHERE student_id = $1 AND id = ANY($2::integer[])
    ORDER BY array_position($2::integer[], id)
  `, [studentId, ids]);
  return result.rows.map(row => ({
    question: String(row.question || '').slice(0, 1000),
    answer: vkuAnswerText(row.answer, row.sources).slice(0, 1800),
    status: row.grounding_status
  }));
}

async function vkuResolveRagAnswer(raw, question = raw.question, conversation = []) {
  // Do not send unused context provenance to the student.
  const { context_sources, ...base } = raw;
  const insufficient = () => ({
    ...base, success: true, answer: VKU_RAG_FALLBACK,
    answer_text: VKU_RAG_FALLBACK, sources: [], verified: false,
    matched: false, faq_id: null, category: null, score: 0,
    ai_generated: false, grounding_status: 'insufficient', response_type: 'insufficient'
  });

  const incoming = raw.sources;
  // Non-factual dialogue or clearly labeled general-model knowledge.
  const mode = raw.response_type;
  if (['conversation', 'clarification', 'general'].includes(mode)) {
    const body = typeof raw.answer === 'string' ? raw.answer.trim() : '';
    if (!Array.isArray(incoming) || incoming.length !== 0 || !body ||
        body.length > 12000 || /\[[KF]\d+\]|https?:\/\/|www\./i.test(body)) return insufficient();
    if (mode === 'general' && vkuOfficialHint(question, conversation)) return insufficient();
    if (mode === 'conversation' && (!vkuSocialQuestion(question) || body.length > 500)) return insufficient();
    if (mode === 'clarification' && (body.length > 500 || !body.includes('?'))) return insufficient();
    return {
      ...base, success: true, answer: body, answer_text: body,
      sources: [], verified: false, matched: false, faq_id: null,
      category: null, score: 0, grounding_status: mode
    };
  }
  if (!Array.isArray(incoming) || incoming.length < 1 || incoming.length > 64) {
    return insufficient();
  }
  const body = vkuAnswerText(raw.answer, incoming);
  const references = [...new Set([...body.matchAll(/\[([KF]\d{1,8})\]/gi)]
    .map(m => m[1].toUpperCase()))];
  const candidateMap = new Map();
  for (const s of incoming) {
    if (!s || typeof s !== 'object' || typeof s.ref !== 'string') return insufficient();
    const ref = s.ref.toUpperCase();
    const id = String(s.id ?? '');
    if (!/^[1-9][0-9]{0,18}$/.test(id) ||
        !/^[KF][1-9][0-9]{0,7}$/.test(ref) ||
        candidateMap.has(ref) ||
        (ref.startsWith('K') && s.type !== 'knowledge') ||
        (ref.startsWith('F') && s.type !== 'faq')) return insufficient();
    candidateMap.set(ref, { ...s, id, ref });
  }
  if (!body || !references.length || references.length !== candidateMap.size ||
      references.some(ref => !candidateMap.has(ref)) ||
      /https?:\/\/|www\./i.test(body)) return insufficient();

  const knowledgeIds = [...candidateMap.values()].filter(s => s.type === 'knowledge').map(s => s.id);
  const faqIds = [...candidateMap.values()].filter(s => s.type === 'faq').map(s => s.id);
  let rows;
  try {
    const result = await pool.query(`
      SELECT 'knowledge'::text AS type, c.id::text AS id,
             d.id::text AS document_id, d.title, d.category::text,
             d.source_url, c.metadata->>'page_number' AS page_number,
             c.section_title
      FROM public.knowledge_chunks c
      JOIN public.knowledge_documents d ON d.id = c.document_id
      JOIN public.knowledge_sources s ON s.id = d.source_id
      WHERE c.id::text = ANY($1::text[])
        AND s.is_active = TRUE AND d.is_active = TRUE
        AND d.verification_status = 'verified' AND d.document_status = 'current'
        AND (d.effective_from IS NULL OR d.effective_from <= timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date)
        AND (d.effective_until IS NULL OR d.effective_until >= timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date)
      UNION ALL
      SELECT 'faq'::text, f.id::text, NULL::text, f.question, f.category::text,
             f.source_url, NULL::text, NULL::text
      FROM public.faqs f
      WHERE f.id::text = ANY($2::text[]) AND f.verified = TRUE
    `, [knowledgeIds, faqIds]);
    rows = result.rows;
  } catch (error) {
    console.error('Không thể kiểm tra nguồn trả lời:', error.message);
    return insufficient();
  }

  const resolved = new Map(rows.map(r => [r.type + ':' + r.id, r]));
  const sources = [];
  for (const ref of references) {
    const candidate = candidateMap.get(ref);
    const actual = resolved.get(candidate.type + ':' + candidate.id);
    if (!actual || (actual.type === 'knowledge' &&
        String(actual.document_id) !== String(candidate.document_id))) return insufficient();
    // Reject a stale/mismatched title rather than attach today's metadata to yesterday's answer.
    if (String(actual.title) !== String(candidate.title)) return insufficient();
    sources.push({
      ref, type: actual.type, id: actual.id, document_id: actual.document_id,
      title: actual.title, question: actual.title, category: actual.category,
      source_url: vkuSafeSourceUrl(actual.source_url),
      page_number: /^[1-9][0-9]*$/.test(String(actual.page_number ?? '')) ? String(actual.page_number) : null,
      section_title: actual.section_title || null
    });
  }
  const appendix = sources.map(s => '[' + s.ref + '] ' + s.title +
    (s.page_number ? ' (trang ' + s.page_number + ')' : '') +
    (s.source_url ? ' — ' + s.source_url : ' — Chưa có URL')).join('\n');

  return {
    ...base, success: true, answer: body + '\n\nNguồn tham khảo:\n' + appendix,
    answer_text: body, sources, verified: true,
    grounding_status: 'cited', response_type: 'rag'
  };
}

// VKU live search (5.13). The API key never leaves Backend.
const vkuWebLimits = new Map();
function vkuAllowWebSearch(studentId) {
  const now = Date.now();
  for (const [key, value] of vkuWebLimits) {
    if (value.until <= now) vkuWebLimits.delete(key);
  }
  const keys = ['all', 'student:' + String(studentId)];
  const limits = [30, 8];
  if (keys.some((key, i) => (vkuWebLimits.get(key)?.count || 0) >= limits[i])) return false;
  for (const key of keys) {
    const current = vkuWebLimits.get(key) || { until: now + 60000, count: 0 };
    current.count++;
    vkuWebLimits.set(key, current);
  }
  return true;
}

// Do not transmit probable credentials, personal identifiers or private account questions.
function vkuPrivateSearchText(value) {
  const norm = vkuNormalizeQuestion(value);
  return /\b(mat khau|api\s*key|token|otp|can cuoc|cmnd|cccd|so dien thoai|tai khoan cua|diem cua (toi|minh|em)|ho so cua (toi|minh|em)|hoc phi cua (toi|minh|em)|thong tin ca nhan|danh sach sinh vien|tra cuu ma sinh vien)\b/.test(norm) ||
    /[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{2}[A-Z]{2,5}\d{3,}\b|\b(?:\+?84|0)\d{9,10}\b|\b\d{12}\b|tvly-[A-Za-z0-9_-]+/i.test(value);
}

function vkuSearchQuery(question, conversation) {
  if (vkuPrivateSearchText(question)) return '';
  const anchor = vkuIsFollowup(question) && !vkuSocialQuestion(question)
    ? [...conversation].reverse().find(t => !vkuSocialQuestion(t.question) && !vkuIsFollowup(t.question))
    : null;
  if (anchor && vkuPrivateSearchText(anchor.question)) return '';
  return (anchor ? anchor.question + ' — ' + question : question)
    .replace(/\s+/g, ' ').trim().slice(0, 400);
}

function vkuIsOfficialWebUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    return host === 'vku.udn.vn' || host.endsWith('.vku.udn.vn');
  } catch (_) {
    return false;
  }
}

function vkuPublicWebUrl(value) {
  const normalized = vkuSafeSourceUrl(value);
  if (!normalized || normalized.length > 2048) return null;
  const parsed = new URL(normalized);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  // Accept named public hosts; no local hostnames, IP literals or credentials.
  if (!host.includes('.') || /^[0-9.]+$/.test(host) || host.includes(':') ||
      /(?:^|\.)(localhost|local|internal|invalid|test|example)$/.test(host)) return null;
  return parsed.href;
}


// VKU official source priority (5.14)
function vkuWantsOfficialSource(value) {
  return /\b(tai lieu chinh thuc|nguon chinh thuc|official documentation|official docs|official source)\b/.test(
    vkuNormalizeQuestion(value)
  );
}

function vkuWantsWebSource(value) {
  return vkuWantsOfficialSource(value) ||
    /\b(trich dan|nguon tham khao|tim kiem internet|tra cuu|moi nhat)\b/.test(
      vkuNormalizeQuestion(value)
    );
}

function vkuPreferredDocDomains(value) {
  const q = vkuNormalizeQuestion(value);
  const rules = [
    [/\bdocker\b/, 'docs.docker.com'],
    [/\bpython\b/, 'docs.python.org'],
    [/\bpostgres(ql)?\b/, 'postgresql.org'],
    [/\breact(js)?\b/, 'react.dev'],
    [/\bnode(?:\.?js)?\b/, 'nodejs.org'],
    [/\bn8n\b/, 'docs.n8n.io'],
    [/\bgithub\b/, 'docs.github.com'],
    [/\bgit\b/, 'git-scm.com'],
    [/\b(kubernetes|k8s)\b/, 'kubernetes.io']
  ];
  return rules.filter(([pattern]) => pattern.test(q))
    .map(([, domain]) => domain);
}

function vkuHostMatches(url, domains) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return domains.some(d => host === d || host.endsWith('.' + d));
  } catch (_) {
    return false;
  }
}

// VKU canonical web source deduplication (5.16).
// A canonical key is for comparison only. Store the URL actually returned by Tavily.
function vkuWebDedupKey(url) {
  const u = new URL(url);
  u.hash = '';
  for (const name of [...u.searchParams.keys()]) {
    if (/^(?:utm_.+|fbclid|gclid|msclkid)$/i.test(name)) u.searchParams.delete(name);
  }
  // Docker Docs sometimes provides both Markdown and HTML for the same page.
  // Do not assume these aliases exist at arbitrary websites.
  if (u.hostname === 'docs.docker.com') {
    u.pathname = u.pathname
      .replace(/\/index\.(?:md|html)$/i, '/')
      .replace(/\.md$/i, '')
      .replace(/\/+$/, '') || '/';
  }
  return u.href;
}

function vkuWebMarkdownVariant(url) {
  const u = new URL(url);
  return u.hostname === 'docs.docker.com' && /\.md$/i.test(u.pathname);
}

async function vkuSearchInternet(query, official, studentId) {
  const preferred = vkuPreferredDocDomains(query);
  const domains = official
    ? ['vku.udn.vn']
    : vkuWantsOfficialSource(query) ? preferred : [];

  const key = process.env.TAVILY_API_KEY?.trim();
  if (!key || !query || !vkuAllowWebSearch(studentId)) return [];
  try {
    const response = await axios.post('https://api.tavily.com/search', {
      query,
      search_depth: 'basic',
      max_results: 5,
      include_answer: false,
      include_raw_content: false,
      include_images: false,
      auto_parameters: false,
      safe_search: true,
      ...(domains.length ? { include_domains: domains } : {})
    }, {
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      timeout: 15000,
      maxRedirects: 0,
      maxContentLength: 2 * 1024 * 1024
    });
    const results = Array.isArray(response.data?.results)
      ? [...response.data.results].sort((a, b) =>
          Number(vkuHostMatches(b.url, preferred)) -
          Number(vkuHostMatches(a.url, preferred)))
      : [];
    const unique = new Map();
    for (const result of results) {
      const url = vkuPublicWebUrl(result?.url);
      const title = typeof result?.title === 'string' ? result.title.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
      const content = typeof result?.content === 'string' ? result.content.trim().slice(0, 2200) : '';
      if (!url || !title || !content || (domains.length && !vkuHostMatches(url, domains))) continue;
      const key = vkuWebDedupKey(url);
      const existing = unique.get(key);
      // Prefer the real HTML result to a Markdown variant of the same Docker page.
      if (!existing || (vkuWebMarkdownVariant(existing.url) && !vkuWebMarkdownVariant(url))) {
        unique.set(key, { url, title, content });
      }
    }
    const sources = [];
    for (const { url, title, content } of unique.values()) {
      sources.push({
        ref: 'W' + (sources.length + 1), type: 'web', id: String(sources.length + 1),
        title, source_url: url, category: official ? 'Website VKU — chưa kiểm duyệt' : 'Internet',
        page_number: null, section_title: null, document_id: null,
        retrieved_at: new Date().toISOString(), content
      });
      if (sources.length >= 5) break;
    }
    return sources;
  } catch (error) {
    // Never log request configuration, raw user query or API key.
    console.warn('Tavily search unavailable:', error.response?.status || error.code || 'ERROR');
    return [];
  }
}

// Only accept [Wn] linked to this trusted, in-memory search result list.
function vkuResolveWebAnswer(raw, originalQuestion, sources) {
  if (!raw || raw.success !== true || raw.response_type !== 'web' ||
      typeof raw.answer !== 'string' || !Array.isArray(raw.sources)) return null;
  const body = raw.answer.trim();
  if (!body || body.length > 12000 || /https?:\/\/|www\.|\[[KF]\d+\]/i.test(body)) return null;
  const refs = [...new Set([...body.matchAll(/\[(W\d+)\]/gi)].map(m => m[1].toUpperCase()))];
  const actual = new Map(sources.map(source => [source.ref, source]));
  const reported = raw.sources.map(source => source?.ref);
  if (!refs.length || refs.some(ref => !actual.has(ref)) ||
      reported.length !== refs.length || new Set(reported).size !== refs.length ||
      refs.some(ref => !reported.includes(ref))) return null;
  const cited = refs.map(ref => {
    const { content, ...metadata } = actual.get(ref);
    return metadata;
  });
  const appendix = cited.map(s => '[' + s.ref + '] ' + s.title + ' — ' + s.source_url).join('\n');
  return {
    question: originalQuestion, success: true,
    answer: body + '\n\nNguồn tham khảo:\n' + appendix, answer_text: body,
    sources: cited, grounding_status: 'web', response_type: 'web',
    verified: false, matched: false, faq_id: null, category: null, score: 0,
    ai_generated: true, provider: 'Google Gemini + Tavily Search',
    model: 'gemini-3.1-flash-lite'
  };
}

async function vkuTryWebAnswer({ question, conversation, studentId, webhookUrl, initial, startedAt, enabled }) {
  if (!enabled || !initial || vkuSocialQuestion(question) || !process.env.TAVILY_API_KEY?.trim()) return initial;
  const official = vkuOfficialHint(question, conversation);
  const eligible = (initial.grounding_status === 'general' && !official && (initial.needs_web !== false || vkuWantsWebSource(question))) ||
    (initial.grounding_status === 'insufficient');
  if (!eligible || Date.now() - startedAt > 35000) return initial;
  const query = vkuSearchQuery(question, conversation);
  if (!query) return initial;
  const sources = await vkuSearchInternet(query, official, studentId);
  if (!sources.length || Date.now() - startedAt > 50000) return initial;
  try {
    const timeout = Math.min(25000, 65000 - (Date.now() - startedAt));
    if (timeout < 1500) return initial;
    const response = await axios.post(webhookUrl, {
      question, conversation, web_mode: true, web_official: official, web_sources: sources
    }, { timeout, headers: { 'Content-Type': 'application/json' } });
    return vkuResolveWebAnswer(response.data, question, sources) || initial;
  } catch (error) {
    console.warn('Web answer unavailable:', error.response?.status || error.code || 'ERROR');
    return initial;
  }
}

app.post('/api/ask', requireStudent, async (req, res) => {
  try {
    // Lấy ID sinh viên từ phiên đăng nhập đã xác thực
    const studentId = req.student.id;

    const question = req.body?.question;

    if (
      typeof question !== 'string' ||
      !question.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập câu hỏi hợp lệ.'
      });
    }

    const cleanQuestion = question.trim();

    if (cleanQuestion.length > 1000) {
      return res.status(400).json({
        success: false,
        message: 'Câu hỏi không được vượt quá 1000 ký tự.'
      });
    }

    // VKU assistant capability questions
    const normalizedIntro = cleanQuestion
      .toLocaleLowerCase('vi')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    const isCapabilityQuestion =
      /^(?:(?:xin chao|chao ban|hi|hello) )?(?:ban (?:la ai|co the (?:giup toi|ho tro toi|lam) (?:nhung gi|gi)|lam duoc (?:nhung gi|gi))|toi co the hoi ban (?:nhung gi|gi))$/
        .test(normalizedIntro);

    let aiResult;

    if (isCapabilityQuestion) {
      const answer = 'Xin chào! Tôi là trợ lý AI hỗ trợ sinh viên VKU. Tôi có thể giải thích kiến thức học tập, hỗ trợ lập trình, tra cứu thông tin VKU từ nguồn đã kiểm duyệt, tìm kiếm tài liệu trên Internet khi được bật và hướng dẫn gửi yêu cầu hỗ trợ khi cần. Bạn muốn hỏi về chủ đề nào?';

      aiResult = {
        success: true,
        question: cleanQuestion,
        answer,
        answer_text: answer,
        sources: [],
        verified: false,
        matched: false,
        faq_id: null,
        category: null,
        score: 0,
        ai_generated: false,
        grounding_status: 'conversation',
        response_type: 'conversation',
        needs_web: false
      };
    } else {
      // Only send prior turns selected by the current chat and owned by this student.
      const conversation = await vkuLoadConversation(studentId, req.body?.history_ids);

      const webhookUrl =
        process.env.N8N_WEBHOOK_URL ||
        'http://localhost:5678/webhook/student-ai-gemini';

      const startedAt = Date.now();
      const response = await axios.post(
        webhookUrl,
        {
          question: cleanQuestion,
          conversation
        },
        {
          timeout: 75000,
          headers: {
            'Content-Type': 'application/json'
          }
        }
      );

      const rawAiResult = response.data;

      if (
        !rawAiResult ||
        typeof rawAiResult !== 'object' ||
        Array.isArray(rawAiResult) ||
        rawAiResult.success === false ||
        typeof rawAiResult.answer !== 'string' ||
        !rawAiResult.answer.trim()
      ) {
        return res.status(502).json({
          success: false,
          message: 'Hệ thống AI trả về dữ liệu không hợp lệ.'
        });
      }

      const initial = await vkuResolveRagAnswer(rawAiResult, cleanQuestion, conversation);
      aiResult = await vkuTryWebAnswer({
        question: cleanQuestion, conversation, studentId, webhookUrl, initial, startedAt,
        enabled: req.body?.web_search === true
      });
    }

    try {
      // Lưu lịch sử theo tài khoản sinh viên
      const saveResult = await pool.query(
        `
        INSERT INTO chat_history (
          question,
          answer,
          matched,
          faq_id,
          category,
          student_id,
          sources,
          grounding_status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
        RETURNING id, created_at
        `,
        [
          cleanQuestion,
          aiResult.answer.trim(),
          aiResult.matched === true,
          Number.isInteger(Number(aiResult.faq_id)) &&
          aiResult.faq_id !== null &&
          aiResult.faq_id !== undefined &&
          aiResult.faq_id !== ''
            ? Number(aiResult.faq_id)
            : null,
          typeof aiResult.category === 'string'
            ? aiResult.category
            : null,
          studentId,
          JSON.stringify(aiResult.sources),
          aiResult.grounding_status
        ]
      );

      return res.json({
        ...aiResult,
        history_id: saveResult.rows[0].id,
        history_created_at: saveResult.rows[0].created_at
      });

    } catch (dbError) {
      console.error(
        'Lỗi lưu lịch sử hội thoại:',
        dbError.message
      );

      return res.json({
        ...aiResult,
        history_id: null,
        history_saved: false
      });
    }

  } catch (error) {
    console.error(
      'Lỗi khi gọi n8n:',
      error.message
    );

    return res.status(502).json({
      success: false,
      message:
        'Không thể kết nối đến hệ thống xử lý câu hỏi. Vui lòng thử lại sau.'
    });
  }
});
// ==========================================
// API 3: LẤY DANH SÁCH FAQ
// ==========================================

app.get('/api/faqs', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        category,
        question,
        answer,
        keywords,
        source_type,
        source_url,
        verified,
        created_at,
        updated_at
      FROM faqs
      ORDER BY id ASC
    `);

    return res.json({
      success: true,
      total: result.rows.length,
      faqs: result.rows
    });

  } catch (error) {
    console.error(
      'Lỗi truy vấn FAQ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        'Không thể tải danh sách câu hỏi thường gặp.'
    });
  }
});

// ==========================================
// API 4: LẤY LỊCH SỬ HỘI THOẠI CÁ NHÂN
// CHỈ SINH VIÊN ĐÃ ĐĂNG NHẬP
// ==========================================

app.get('/api/history', requireStudent, async (req, res) => {
  try {
    const studentId = req.student.id;

    const result = await pool.query(
      `
      SELECT
        id,
        question,
        answer,
        matched,
        faq_id,
        category,
        sources,
        grounding_status,
        created_at
      FROM chat_history
      WHERE student_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 100
      `,
      [studentId]
    );

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      total: result.rows.length,
      history: result.rows.map(row => ({
        ...row,
        answer_text: vkuAnswerText(row.answer, row.sources)
      }))
    });

  } catch (error) {
    console.error(
      'Lỗi lấy lịch sử hội thoại cá nhân:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tải lịch sử hội thoại.'
    });
  }
});

// ==========================================
// API 5: XÓA MỘT HỘI THOẠI CÁ NHÂN
// CHỈ SINH VIÊN SỞ HỮU HỘI THOẠI
// ==========================================

app.delete('/api/history/:id', requireStudent, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const studentId = req.student.id;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'ID lịch sử không hợp lệ.'
      });
    }

    const result = await pool.query(
      `
      DELETE FROM chat_history
      WHERE id = $1
        AND student_id = $2
      RETURNING id
      `,
      [id, studentId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lịch sử cần xóa.'
      });
    }

    return res.json({
      success: true,
      message: 'Đã xóa lịch sử thành công.',
      deleted_id: id
    });

  } catch (error) {
    console.error(
      'Lỗi xóa lịch sử cá nhân:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể xóa lịch sử hội thoại.'
    });
  }
});

// ==========================================
// API 6: XÓA TOÀN BỘ LỊCH SỬ CÁ NHÂN
// KHÔNG ẢNH HƯỞNG ĐẾN SINH VIÊN KHÁC
// ==========================================

app.delete('/api/history', requireStudent, async (req, res) => {
  try {
    const studentId = req.student.id;

    const result = await pool.query(
      `
      DELETE FROM chat_history
      WHERE student_id = $1
      `,
      [studentId]
    );

    return res.json({
      success: true,
      message: 'Đã xóa toàn bộ lịch sử hội thoại cá nhân.',
      deleted_count: result.rowCount
    });

  } catch (error) {
    console.error(
      'Lỗi xóa toàn bộ lịch sử cá nhân:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể xóa toàn bộ lịch sử.'
    });
  }
});

// ==========================================
// API ADMIN: LẤY LỊCH SỬ HỘI THOẠI HỆ THỐNG
// CHỈ QUẢN TRỊ VIÊN
// ==========================================


// ==========================================
// VKU KNOWLEDGE ADMIN API (5.8)
// ==========================================
const validKnowledgeId = (value) =>
  typeof value === 'string' &&
  /^[1-9][0-9]{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;

const validKnowledgeDate = (value) => {
  if (value === null) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const knowledgeDocumentFields = `
  d.id::text AS id, d.source_id::text AS source_id,
  d.title, d.source_url, d.category, d.document_type,
  d.issuing_department, d.verification_status, d.document_status,
  d.is_active, d.verified_at, d.fetched_at,
  d.effective_from::text, d.effective_until::text,
  d.content_hash, d.metadata->>'file_hash' AS file_hash,
  d.metadata->>'quality_status' AS quality_status,
  d.metadata->>'last_review_note' AS last_review_note,
  d.structured_content->>'page_count' AS page_count,
  s.name AS source_name, s.is_active AS source_is_active,
  s.sync_enabled AS source_sync_enabled,
  (SELECT COUNT(*)::int FROM knowledge_chunks c
    WHERE c.document_id = d.id) AS chunk_count
`;

app.get('/api/admin/knowledge/documents', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT ${knowledgeDocumentFields}
      FROM knowledge_documents d
      JOIN knowledge_sources s ON s.id = d.source_id
      ORDER BY CASE WHEN d.verification_status = 'pending' THEN 0 ELSE 1 END,
               d.updated_at DESC, d.id DESC
      LIMIT 100
    `);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, documents: result.rows });
  } catch (error) {
    console.error('Knowledge list error:', error.message);
    return res.status(500).json({ success: false, message: 'Không thể tải kho tri thức.' });
  }
});

app.get('/api/admin/knowledge/documents/:id', requireAdmin, async (req, res) => {
  if (!validKnowledgeId(req.params.id)) {
    return res.status(400).json({ success: false, message: 'ID tài liệu không hợp lệ.' });
  }
  try {
    const result = await pool.query(`
      SELECT ${knowledgeDocumentFields}, d.content
      FROM knowledge_documents d
      JOIN knowledge_sources s ON s.id = d.source_id
      WHERE d.id = $1::bigint
    `, [req.params.id]);
    res.set('Cache-Control', 'no-store');
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài liệu.' });
    }
    return res.json({ success: true, document: result.rows[0] });
  } catch (error) {
    console.error('Knowledge detail error:', error.message);
    return res.status(500).json({ success: false, message: 'Không thể tải tài liệu.' });
  }
});

app.patch('/api/admin/knowledge/documents/:id/review', requireAdmin, async (req, res) => {
  if (!validKnowledgeId(req.params.id) || !req.is('application/json')) {
    return res.status(400).json({ success: false, message: 'Yêu cầu không hợp lệ.' });
  }
  const b = req.body || {};
  const approve = b.action === 'approve';
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  const from = b.effective_from || null;
  const until = b.effective_until || null;
  if (
    !['approve', 'reject'].includes(b.action) ||
    note.length < 5 || note.length > 1000 ||
    !['pending', 'verified', 'rejected'].includes(b.expected_status) ||
    typeof b.expected_is_active !== 'boolean' ||
    typeof b.expected_content_hash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.expected_content_hash) ||
    !(b.expected_file_hash === null ||
      (typeof b.expected_file_hash === 'string' && /^[a-f0-9]{64}$/.test(b.expected_file_hash))) ||
    !validKnowledgeDate(from) || !validKnowledgeDate(until) ||
    (from && until && from > until) ||
    (approve && b.confirmed !== true)
  ) {
    return res.status(400).json({
      success: false,
      message: 'Kiểm tra ghi chú, ngày hiệu lực và xác nhận đã đối chiếu tài liệu.'
    });
  }

  let client;
  const stop = (status, message) => { const e = new Error(message); e.reviewStatus = status; throw e; };
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // Match the source->document locking order of the ingestion function.
    const source = await client.query(`
      SELECT s.id::text AS id
      FROM knowledge_sources s
      JOIN knowledge_documents d ON d.source_id = s.id
      WHERE d.id = $1::bigint
      FOR UPDATE OF s
    `, [req.params.id]);
    if (!source.rows.length) stop(404, 'Không tìm thấy nguồn tài liệu.');

    const existing = await client.query(`
      SELECT id::text AS id, source_id::text AS source_id, content_hash,
             metadata->>'file_hash' AS file_hash, verification_status, is_active,
             (SELECT COUNT(*)::int FROM knowledge_chunks c
              WHERE c.document_id = d.id) AS chunk_count
      FROM knowledge_documents d
      WHERE id = $1::bigint
      FOR UPDATE
    `, [req.params.id]);
    const old = existing.rows[0];
    if (!old || old.source_id !== source.rows[0].id) stop(409, 'Tài liệu đã thay đổi. Hãy tải lại.');
    if (old.content_hash !== b.expected_content_hash ||
        old.file_hash !== b.expected_file_hash ||
        old.verification_status !== b.expected_status ||
        old.is_active !== b.expected_is_active) {
      stop(409, 'Phiên bản hoặc trạng thái đã thay đổi. Hãy đối chiếu lại bản mới.');
    }
    if (approve) {
      if (old.chunk_count < 1) stop(400, 'Tài liệu chưa có đoạn dữ liệu.');
      const dateCheck = await client.query(`
        SELECT
          ($1::date IS NULL OR $1::date <= timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date)
          AND
          ($2::date IS NULL OR $2::date >= timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date)
          AS is_current
      `, [from, until]);
      if (!dateCheck.rows[0].is_current) stop(400, 'Ngày hiệu lực không bao gồm ngày hiện tại.');
    }

    const event = {
      action: b.action,
      admin_id: String(req.session.admin.id),
      note,
      previous_status: old.verification_status,
      previous_active: old.is_active,
      content_hash: old.content_hash,
      file_hash: old.file_hash,
      reviewed_at: new Date().toISOString(),
      effective_from: approve ? from : null,
      effective_until: approve ? until : null
    };
    const result = await client.query(`
      UPDATE knowledge_documents
      SET verification_status = $2,
          document_status = $3,
          is_active = $4::boolean,
          verified_at = CASE WHEN $4::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
          effective_from = CASE WHEN $4::boolean THEN $5::date ELSE effective_from END,
          effective_until = CASE WHEN $4::boolean THEN $6::date ELSE effective_until END,
          metadata = jsonb_set(
            metadata || jsonb_build_object(
              'quality_status', CASE WHEN $4::boolean THEN 'reviewed' ELSE 'rejected' END,
              'last_review_note', $7::text,
              'last_reviewed_at', CURRENT_TIMESTAMP
            ),
            '{review_history}',
            (CASE WHEN jsonb_typeof(metadata->'review_history') = 'array'
                  THEN metadata->'review_history' ELSE '[]'::jsonb END)
              || jsonb_build_array($8::jsonb)
          ),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $1::bigint
      RETURNING id::text, verification_status, document_status, is_active
    `, [old.id, approve ? 'verified' : 'rejected', approve ? 'current' : 'unknown',
         approve, from, until, note, JSON.stringify(event)]);

    // Approval explicitly activates the registered source, not its scheduling.
    if (approve) {
      await client.query(`
        UPDATE knowledge_sources
        SET is_active = TRUE, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1::bigint
      `, [old.source_id]);
    }
    await client.query('COMMIT');
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, document: result.rows[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (!error.reviewStatus) console.error('Knowledge review error:', error.message);
    return res.status(error.reviewStatus || 500).json({
      success: false,
      message: error.reviewStatus ? error.message : 'Không thể cập nhật kiểm duyệt.'
    });
  } finally {
    if (client) client.release();
  }
});

app.get('/api/admin/history', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT
        ch.id,
        ch.question,
        ch.answer,
        ch.matched,
        ch.faq_id,
        ch.category,
        ch.sources,
        ch.grounding_status,
        ch.created_at,
        ch.student_id,
        s.full_name AS student_name,
        s.student_code
      FROM chat_history ch
      LEFT JOIN students s
        ON ch.student_id = s.id
      ORDER BY ch.created_at DESC, ch.id DESC
      LIMIT 100
      `
    );

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      total: result.rows.length,
      history: result.rows.map(row => ({
        ...row,
        answer_text: vkuAnswerText(row.answer, row.sources)
      }))
    });

  } catch (error) {
    console.error(
      'Lỗi lấy lịch sử hệ thống:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tải lịch sử hệ thống.'
    });
  }
});

// ==========================================
// API 7: THÊM CÂU HỎI FAQ
// CHỈ ADMIN
// ==========================================

app.post('/api/faqs', requireAdmin, async (req, res) => {
  try {
    const { category, question, answer } = req.body || {};

    if (
      typeof category !== 'string' ||
      typeof question !== 'string' ||
      typeof answer !== 'string' ||
      !category.trim() ||
      !question.trim() ||
      !answer.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Vui lòng nhập đầy đủ danh mục, câu hỏi và câu trả lời.'
      });
    }

    const cleanCategory = category.trim();
    const cleanQuestion = question.trim();
    const cleanAnswer = answer.trim();

    if (cleanCategory.length > 100) {
      return res.status(400).json({
        success: false,
        message:
          'Tên danh mục không được vượt quá 100 ký tự.'
      });
    }

    if (cleanQuestion.length > 1000) {
      return res.status(400).json({
        success: false,
        message:
          'Câu hỏi không được vượt quá 1000 ký tự.'
      });
    }

    if (cleanAnswer.length > 10000) {
      return res.status(400).json({
        success: false,
        message:
          'Câu trả lời không được vượt quá 10000 ký tự.'
      });
    }

    const result = await pool.query(
      `
      INSERT INTO faqs (
        category,
        question,
        answer,
        keywords,
        source_type,
        verified
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING
        id,
        category,
        question,
        answer,
        keywords,
        source_type,
        source_url,
        verified,
        created_at,
        updated_at
      `,
      [
        cleanCategory,
        cleanQuestion,
        cleanAnswer,
        [],
        'manual',
        false
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Thêm câu hỏi FAQ thành công.',
      faq: result.rows[0]
    });

  } catch (error) {
    console.error(
      'Lỗi thêm FAQ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        'Không thể thêm câu hỏi FAQ. Vui lòng thử lại.'
    });
  }
});

// ==========================================
// API 8: CẬP NHẬT CÂU HỎI FAQ
// CHỈ ADMIN
// ==========================================

app.put('/api/faqs/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID câu hỏi FAQ không hợp lệ.'
      });
    }

    const {
      category,
      question,
      answer,
      source_url
    } = req.body || {};

    if (
      typeof category !== 'string' ||
      !category.trim() ||
      typeof question !== 'string' ||
      !question.trim() ||
      typeof answer !== 'string' ||
      !answer.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Vui lòng nhập đầy đủ danh mục, câu hỏi và câu trả lời.'
      });
    }

    if (
      source_url !== undefined &&
      source_url !== null &&
      typeof source_url !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Nguồn tham khảo không hợp lệ.'
      });
    }

    const cleanCategory = category.trim();
    const cleanQuestion = question.trim();
    const cleanAnswer = answer.trim();

    const cleanSourceUrl =
      typeof source_url === 'string'
        ? source_url.trim() || null
        : null;

    const result = await pool.query(
      `
      UPDATE faqs
      SET
        category = $1,
        question = $2,
        answer = $3,
        source_url = $4,
        verified = false,
        updated_at = NOW()
      WHERE id = $5
      RETURNING *
      `,
      [
        cleanCategory,
        cleanQuestion,
        cleanAnswer,
        cleanSourceUrl,
        id
      ]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy câu hỏi FAQ cần sửa.'
      });
    }

    return res.json({
      success: true,
      message: 'Cập nhật câu hỏi FAQ thành công.',
      faq: result.rows[0]
    });

  } catch (error) {
    console.error(
      'Lỗi cập nhật FAQ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        'Không thể cập nhật câu hỏi FAQ. Vui lòng thử lại.'
    });
  }
});

// ==========================================
// API 9: XÓA CÂU HỎI FAQ
// CHỈ ADMIN
// ==========================================

app.delete('/api/faqs/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID câu hỏi FAQ không hợp lệ.'
      });
    }

    const result = await pool.query(
      `
      DELETE FROM faqs
      WHERE id = $1
      RETURNING id, question
      `,
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy câu hỏi FAQ cần xóa.'
      });
    }

    return res.json({
      success: true,
      message: 'Đã xóa câu hỏi FAQ thành công.',
      deleted_faq: result.rows[0]
    });

  } catch (error) {
    console.error(
      'Lỗi xóa FAQ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể xóa câu hỏi FAQ.'
    });
  }
});

// ==========================================
// API 10: XÁC MINH / HỦY XÁC MINH FAQ
// CHỈ ADMIN
// ==========================================

app.patch(
  '/api/faqs/:id/verify',
  requireAdmin,
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const { verified } = req.body || {};

      if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({
          success: false,
          message: 'ID câu hỏi FAQ không hợp lệ.'
        });
      }

      if (typeof verified !== 'boolean') {
        return res.status(400).json({
          success: false,
          message:
            'Trạng thái xác minh phải là true hoặc false.'
        });
      }

      const result = await pool.query(
        `
        UPDATE faqs
        SET
          verified = $1,
          updated_at = NOW()
        WHERE id = $2
        RETURNING *
        `,
        [verified, id]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy câu hỏi FAQ.'
        });
      }

      return res.json({
        success: true,
        message: verified
          ? 'Xác minh câu hỏi FAQ thành công.'
          : 'Đã hủy xác minh câu hỏi FAQ.',
        faq: result.rows[0]
      });

    } catch (error) {
      console.error(
        'Lỗi xác minh FAQ:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message:
          'Không thể cập nhật trạng thái xác minh FAQ.'
      });
    }
  }
);

// ==========================================
// API 11: GOOGLE TEXT TO SPEECH
// ==========================================

app.post('/api/tts', async (req, res) => {
  try {
    const { text } = req.body || {};

    if (
      typeof text !== 'string' ||
      !text.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp văn bản cần đọc.'
      });
    }

    if (text.length > 1000) {
      return res.status(400).json({
        success: false,
        message:
          'Văn bản không được vượt quá 1000 ký tự.'
      });
    }

    const pythonPath = path.join(
      __dirname,
      '../.venv-tts/bin/python'
    );

    const scriptPath = path.join(
      __dirname,
      'google_tts_service.py'
    );

    const python = spawn(pythonPath, [
      scriptPath,
      text,
      '-'
    ]);

    const audioChunks = [];
    let errorOutput = '';

    python.stdout.on('data', (chunk) => {
      audioChunks.push(chunk);
    });

    python.stderr.on('data', (chunk) => {
      errorOutput += chunk.toString();
    });

    python.on('error', (error) => {
      console.error(
        'Không thể chạy Python TTS:',
        error.message
      );

      if (!res.headersSent) {
        return res.status(500).json({
          success: false,
          message:
            'Không thể khởi động dịch vụ giọng nói.'
        });
      }
    });

    python.on('close', (code) => {
      if (res.headersSent) return;

      if (code !== 0) {
        console.error(
          'Google TTS lỗi:',
          errorOutput
        );

        return res.status(500).json({
          success: false,
          message: 'Không thể tạo giọng nói.'
        });
      }

      const audioBuffer = Buffer.concat(audioChunks);

      if (audioBuffer.length === 0) {
        return res.status(500).json({
          success: false,
          message:
            'Không nhận được dữ liệu âm thanh.'
        });
      }

      res.setHeader(
        'Content-Type',
        'audio/mpeg'
      );

      res.setHeader(
        'Cache-Control',
        'no-store'
      );

      return res.send(audioBuffer);
    });

  } catch (error) {
    console.error(
      'Lỗi API TTS:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message:
        'Đã xảy ra lỗi khi tạo giọng nói.'
    });
  }
});
// ==========================================
// SUPPORT REQUESTS - PHÂN LOẠI YÊU CẦU
// ==========================================

const SUPPORT_DEPARTMENTS = {
  'Học phí': 'Phòng Kế hoạch - Tài chính',
  'Đăng ký học phần': 'Phòng Đào tạo',
  'Lịch thi': 'Phòng Đào tạo',
  'Ký túc xá': 'Phòng Công tác Sinh viên',
  'Học bổng': 'Phòng Công tác Sinh viên',
  'Tài khoản sinh viên': 'Bộ phận Công nghệ Thông tin',
  'Khác': 'Phòng Công tác Sinh viên'
};

const SUPPORT_STATUSES = [
  'pending',
  'in_progress',
  'resolved',
  'rejected'
];

const SUPPORT_PRIORITIES = [
  'low',
  'normal',
  'high',
  'urgent'
];

function cleanSupportText(value, maxLength) {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().slice(0, maxLength + 1);
}

// ==========================================
// API: SINH VIÊN GỬI YÊU CẦU HỖ TRỢ
// POST /api/support-requests
// ==========================================

app.post('/api/support-requests', requireStudent, async (req, res) => {
  try {
    // Lấy thông tin từ tài khoản sinh viên đã xác thực
    const studentId = req.student.id;
    const studentName = req.student.full_name;
    const studentEmail = req.student.email;

    // Lấy nội dung yêu cầu từ Frontend
    const subject = cleanSupportText(
      req.body?.subject,
      255
    );

    const description = cleanSupportText(
      req.body?.description,
      5000
    );

    const category = cleanSupportText(
      req.body?.category || 'Khác',
      100
    );

    // Kiểm tra thông tin bắt buộc
    if (
      !studentName ||
      !studentEmail ||
      !subject ||
      !description
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập đầy đủ thông tin bắt buộc.'
      });
    }

    // Kiểm tra độ dài dữ liệu
    if (
      studentName.length > 150 ||
      studentEmail.length > 255 ||
      subject.length > 255 ||
      description.length > 5000 ||
      category.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: 'Một hoặc nhiều trường vượt quá độ dài cho phép.'
      });
    }

    // Kiểm tra định dạng email
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(studentEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Email không đúng định dạng.'
      });
    }

    // Kiểm tra danh mục yêu cầu
    if (!Object.hasOwn(SUPPORT_DEPARTMENTS, category)) {
      return res.status(400).json({
        success: false,
        message: 'Danh mục yêu cầu không hợp lệ.'
      });
    }

    // Tự động xác định phòng ban phụ trách
    const assignedDepartment = SUPPORT_DEPARTMENTS[category];

    // Tạo mã tra cứu bảo mật 256 bit
    const lookupToken = crypto.randomBytes(32).toString('hex');

    // Chỉ lưu mã băm SHA-256 vào PostgreSQL
    const lookupTokenHash = crypto
      .createHash('sha256')
      .update(lookupToken)
      .digest('hex');

    // Lưu yêu cầu hỗ trợ theo tài khoản sinh viên
    const result = await pool.query(
      `
      INSERT INTO support_requests (
        student_name,
        student_email,
        subject,
        description,
        category,
        assigned_department,
        lookup_token_hash,
        student_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING
        id,
        student_id,
        subject,
        category,
        assigned_department,
        status,
        priority,
        created_at
      `,
      [
        studentName,
        studentEmail,
        subject,
        description,
        category,
        assignedDepartment,
        lookupTokenHash,
        studentId
      ]
    );

    res.set('Cache-Control', 'no-store');

    return res.status(201).json({
      success: true,
      message: 'Yêu cầu hỗ trợ đã được tiếp nhận.',
      request: {
        ...result.rows[0],
        lookup_token: lookupToken
      }
    });

  } catch (error) {
    console.error(
      'Lỗi tạo yêu cầu hỗ trợ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tiếp nhận yêu cầu hỗ trợ.'
    });
  }
});
// ==========================================
// API: LẤY DANH SÁCH YÊU CẦU HỖ TRỢ CÁ NHÂN
// GET /api/support-requests
// CHỈ SINH VIÊN ĐÃ ĐĂNG NHẬP
// ==========================================

app.get('/api/support-requests', requireStudent, async (req, res) => {
  try {
    const studentId = req.student.id;

    const result = await pool.query(
      `
      SELECT
        id,
        subject,
        description,
        category,
        assigned_department,
        status,
        priority,
        admin_response,
        created_at,
        updated_at
      FROM support_requests
      WHERE student_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 100
      `,
      [studentId]
    );

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      total: result.rows.length,
      requests: result.rows
    });

  } catch (error) {
    console.error(
      'Lỗi lấy danh sách yêu cầu hỗ trợ cá nhân:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tải danh sách yêu cầu hỗ trợ.'
    });
  }
});


// ==========================================
// ==========================================
// ==========================================
// API: XEM CHI TIẾT YÊU CẦU HỖ TRỢ CÁ NHÂN
// GET /api/support-requests/:id
// ==========================================

app.get('/api/support-requests/:id', requireStudent, async (req, res) => {
  try {
    const studentId = req.student.id;
    const requestId = Number(req.params.id);

    if (
      !Number.isSafeInteger(requestId) ||
      requestId <= 0 ||
      requestId > 2147483647
    ) {
      return res.status(400).json({
        success: false,
        message: 'ID yêu cầu không hợp lệ.'
      });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        subject,
        description,
        category,
        assigned_department,
        status,
        priority,
        admin_response,
        created_at,
        updated_at
      FROM support_requests
      WHERE id = $1
        AND student_id = $2
      LIMIT 1
      `,
      [requestId, studentId]
    );

    res.set('Cache-Control', 'no-store');

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy yêu cầu hỗ trợ.'
      });
    }

    return res.json({
      success: true,
      request: result.rows[0]
    });

  } catch (error) {
    console.error(
      'Lỗi lấy chi tiết yêu cầu hỗ trợ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tải chi tiết yêu cầu hỗ trợ.'
    });
  }
});

// ==========================================
// API: SINH VIÊN TRA CỨU YÊU CẦU HỖ TRỢ
// POST /api/support-requests/lookup
// ==========================================

app.post('/api/support-requests/lookup', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');

    const lookupToken = req.body?.lookup_token;

    // Kiem tra dinh dang ma tra cuu
    if (
      typeof lookupToken !== 'string' ||
      !/^[a-fA-F0-9]{64}$/.test(lookupToken)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Mã tra cứu không hợp lệ.'
      });
    }

    // Bam ma tra cuu bang SHA-256
    const lookupTokenHash = crypto
      .createHash('sha256')
      .update(lookupToken.toLowerCase())
      .digest('hex');

    // Xac dinh tai khoan sinh vien dang dang nhap
    let studentId = null;

    if (
      req.session?.student?.id &&
      req.session.student.role === 'student'
    ) {
      const studentResult = await pool.query(
        `
        SELECT id
        FROM students
        WHERE id = $1
          AND is_active = true
          AND role = 'student'
        LIMIT 1
        `,
        [req.session.student.id]
      );

      if (studentResult.rowCount > 0) {
        studentId = studentResult.rows[0].id;
      }
    }

    // Chi cho phep tra cuu yeu cau cu hoac yeu cau cua chinh minh
    const result = await pool.query(
      `
      SELECT
        id,
        subject,
        category,
        assigned_department,
        status,
        priority,
        admin_response,
        created_at,
        updated_at
      FROM support_requests
      WHERE lookup_token_hash = $1
        AND (
          student_id IS NULL
          OR student_id = $2
        )
      LIMIT 1
      `,
      [lookupTokenHash, studentId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy yêu cầu hoặc bạn không có quyền truy cập.'
      });
    }

    return res.json({
      success: true,
      message: 'Tra cứu yêu cầu hỗ trợ thành công.',
      request: result.rows[0]
    });

  } catch (error) {
    console.error(
      'Lỗi tra cứu yêu cầu hỗ trợ:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể tra cứu yêu cầu hỗ trợ.'
    });
  }
});

// ==========================================
// API: ADMIN XEM DANH SÁCH YÊU CẦU
// GET /api/admin/support-requests
// ==========================================

app.get(
  '/api/admin/support-requests',
  requireAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `
          SELECT
            id,
            student_id,
            student_name,
            student_email,
            subject,
            description,
            category,
            assigned_department,
            status,
            priority,
            admin_response,
            created_at,
            updated_at
          FROM support_requests
          ORDER BY created_at DESC, id DESC
          LIMIT 200
        `
      );

      return res.json({
        success: true,
        total: result.rows.length,
        requests: result.rows
      });

    } catch (error) {
      console.error('Lỗi lấy yêu cầu hỗ trợ:', error);

      return res.status(500).json({
        success: false,
        message: 'Không thể tải danh sách yêu cầu.'
      });
    }
  }
);

// ==========================================
// API: ADMIN CẬP NHẬT YÊU CẦU
// PATCH /api/admin/support-requests/:id
// ==========================================

app.patch(
  '/api/admin/support-requests/:id',
  requireAdmin,
  async (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({
          success: false,
          message: 'ID yêu cầu không hợp lệ.'
        });
      }

      const { status, priority, admin_response } = req.body || {};

      if (
        status === undefined &&
        priority === undefined &&
        admin_response === undefined
      ) {
        return res.status(400).json({
          success: false,
          message: 'Không có dữ liệu cần cập nhật.'
        });
      }

      if (
        status !== undefined &&
        !SUPPORT_STATUSES.includes(status)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Trạng thái không hợp lệ.'
        });
      }

      if (
        priority !== undefined &&
        !SUPPORT_PRIORITIES.includes(priority)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Mức ưu tiên không hợp lệ.'
        });
      }

      if (
        admin_response !== undefined &&
        (
          typeof admin_response !== 'string' ||
          admin_response.length > 5000
        )
      ) {
        return res.status(400).json({
          success: false,
          message: 'Nội dung phản hồi không hợp lệ.'
        });
      }

      const result = await pool.query(
        `
          UPDATE support_requests
          SET
            status = COALESCE($1, status),
            priority = COALESCE($2, priority),
            admin_response = COALESCE($3, admin_response),
            updated_at = NOW()
          WHERE id = $4
          RETURNING
            id,
            student_id,
            student_name,
            student_email,
            subject,
            description,
            category,
            assigned_department,
            status,
            priority,
            admin_response,
            created_at,
            updated_at
        `,
        [
          status ?? null,
          priority ?? null,
          admin_response === undefined
            ? null
            : admin_response.trim(),
          id
        ]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy yêu cầu hỗ trợ.'
        });
      }

      return res.json({
        success: true,
        message: 'Đã cập nhật yêu cầu hỗ trợ.',
        request: result.rows[0]
      });

    } catch (error) {
      console.error('Lỗi cập nhật yêu cầu:', error);

      return res.status(500).json({
        success: false,
        message: 'Không thể cập nhật yêu cầu hỗ trợ.'
      });
    }
  }
);
// ==========================================
// KHỞI ĐỘNG BACKEND
// ==========================================

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(
    `Backend đang chạy tại http://localhost:${PORT}`
  );
});