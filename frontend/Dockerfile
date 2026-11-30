# Stage 1: Build ReactJS bằng Node.js
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Cài đặt dependencies
COPY frontend/package*.json ./

RUN npm ci

# Sao chép mã nguồn frontend
COPY frontend/ ./

# Build production
RUN npm run build


# Stage 2: Phục vụ frontend bằng Nginx
FROM nginx:1.27-alpine

# Xóa cấu hình mặc định
RUN rm -f /etc/nginx/conf.d/default.conf

# Sao chép cấu hình Nginx
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf

# Sao chép frontend đã build
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]