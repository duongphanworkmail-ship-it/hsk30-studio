# HSK 3.0 Studio — Web Học & Luyện Tập Tiếng Trung (HSK 1 → HSK 4B)

Ứng dụng web tĩnh **100% độc lập** (không cần server backend, không cần AI agent, không phụ thuộc CDN ngoài), tích hợp trọn bộ **68 bài học** từ bộ giáo trình **New HSK 3.0** cho người Việt:

- **68 bài học:** HSK 1 (15 bài), HSK 2 (15 bài), HSK 3 (18 bài), HSK 4A (10 bài), HSK 4B (10 bài)
- **1.900 từ vựng** tách âm tiết & tô màu 4 thanh điệu + chú thích biến điệu (`变调`), kèm Flashcard lật thẻ
- **257 bài khóa / hội thoại song ngữ** & **264 điểm ngữ pháp**
- **1.859 bài tập tương tác** (7 dạng bài) có chấm điểm tự động + Kiểm tra nhanh
- **95 file MP3 phòng thu gốc FLTRP** nhúng trực tiếp trong `audio/` (HSK 1 Bài 1–2, SBT Ngữ âm HSK 1, trọn bộ HSK 4A Bài 1–10) + **518 link audio gốc trên Google Drive**

## Cách triển khai miễn phí vĩnh viễn

### Cách 1: GitHub Pages (Khuyên dùng)
1. Đẩy thư mục này lên một repository GitHub (ví dụ `hsk30-studio`).
2. Vào **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main` / `/ (root)`)**.
3. Sau ~30 giây, trang web hoạt động công khai tại `https://<username>.github.io/hsk30-studio/`.

### Cách 2: Cloudflare Pages hoặc Netlify Drop
- Kéo thả trực tiếp thư mục này (hoặc file ZIP) vào [app.netlify.com/drop](https://app.netlify.com/drop) hoặc **Cloudflare Pages → Direct Upload**.

### Chạy thử cục bộ trên máy tính
```bash
python3 -m http.server 8080
```
Mở `http://localhost:8080` trên trình duyệt.
