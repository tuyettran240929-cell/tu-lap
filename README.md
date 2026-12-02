# Tự Lập · Học tập giảm dần AI

Web app học tập 3 giai đoạn cho mỗi chương: **Học** (AI không giới hạn) → **Luyện tập** (lượt AI giảm dần 5→1 theo chương) → **Kiểm tra** (tắt AI, hẹn giờ, đề biến thể, ghi nhận liêm chính).

## Dùng ngay
https://tuyettran240929-cell.github.io/tu-lap/ — mở được trên điện thoại và laptop. Trên điện thoại chọn "Thêm vào màn hình chính" để dùng như app (chạy được cả khi mất mạng).

## Chạy thử
- Mở trực tiếp `dist/tulap.html` (một file, không cần cài đặt), hoặc
- `python3 -m http.server 8080` rồi vào http://localhost:8080

Dữ liệu lưu trong `localStorage` của trình duyệt (key `tulap.v1`).

## Cấu trúc
- `index.html`, `css/`, `fonts/` (Be Vietnam Pro)
- `js/data.js` khoá mẫu "Thống kê mô tả cơ bản" + bộ sinh câu hỏi biến thể
- `js/store.js` trạng thái, ngưỡng, lượt AI · `js/ai.js` gia sư offline / OpenAI (tuỳ chọn)
- `js/importer.js` đọc TXT/MD/DOCX/PPTX/PDF, câu hỏi CSV/JSON, sinh câu hỏi cần duyệt
- `js/views/` các màn hình · `js/app.js` router

## Tạo bản một file
`python3 scripts/build_single.py` → `dist/tulap.html`

## Lọc nội dung khi nhập bài giảng
`js/importer.js` tự bỏ trang bìa, email/số điện thoại, "Cảm ơn / Q&A", mục lục, tài liệu tham khảo, tiêu đề lặp ở mỗi slide, và gộp chương quá ngắn (< 40 từ) vào chương kề bên. `js/ai.js` dặn AI chỉ hỏi kiến thức cốt lõi, cho phép ra ít câu nếu bài không đủ nội dung, sinh câu hỏi các chương song song (tối đa 3 chương cùng lúc) và tự thử lại khi gặp lỗi 429/503.
