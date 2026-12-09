# Hướng dẫn dựng bot LINE trả lời báo giá Ý Ngọc (dùng Gemini)

Tổng thời gian: khoảng 30-45 phút. Chi phí: 0đ (dùng gói miễn phí).

QUAN TRỌNG: Không bao giờ dán key / token vào chat, vào mã nguồn hay gửi cho ai.
Chỉ nhập chúng vào mục "Environment" của Render (bước 4).

---

## Bước 0. Gemini Pro khác Gemini API

- Gói Gemini Pro (Google One AI) là để BẠN chat trong app Gemini. Nó KHÔNG cho bot dùng.
- Bot cần một "API key" riêng lấy ở Google AI Studio. Key này có gói miễn phí,
  đủ cho shop nhỏ (vài trăm tin nhắn/ngày).
- Lưu ý: ở gói miễn phí, Google có thể dùng nội dung chat để cải thiện sản phẩm.
  Nếu muốn tránh, bật thanh toán (Billing) cho key, chi phí rất thấp với model Flash.

## Bước 1. Lấy Gemini API key

1. Vào https://aistudio.google.com/apikey (đăng nhập Gmail của bạn).
2. Bấm "Create API key" và chọn/tạo một project.
3. Bấm Copy. Tạm dán vào Ghi chú trên máy của bạn (KHÔNG gửi qua chat).

## Bước 2. Tạo kênh LINE Messaging API

1. Vào https://developers.line.biz/console/ và đăng nhập bằng tài khoản LINE.
2. Tạo Provider (đặt tên ví dụ "Y Ngoc").
3. Tạo Channel loại "Messaging API". Hệ thống sẽ hướng dẫn tạo
   LINE Official Account (nếu chưa có) trong LINE Official Account Manager.
4. Trong LINE Official Account Manager > Cài đặt > Messaging API: bật Messaging API
   và chọn Provider vừa tạo.
5. Quay lại LINE Developers Console, mở channel:
   - Tab "Basic settings": copy "Channel secret".
   - Tab "Messaging API": kéo xuống "Channel access token (long-lived)" > bấm Issue > copy.
6. Trong LINE Official Account Manager > Cài đặt phản hồi (Response settings):
   - TẮT "Tin nhắn trả lời tự động" (Auto-response messages)
   - BẬT "Webhook"
   (Nếu không tắt, khách sẽ nhận 2 tin: một của LINE, một của bot.)

## Bước 3. Đưa mã nguồn lên GitHub

1. Tạo tài khoản https://github.com (nếu chưa có).
2. Bấm "New repository", đặt tên "line-bot-bao-gia", chọn Private, bấm Create.
3. Bấm "uploading an existing file", kéo thả các file trong thư mục bot:
   index.js, package.json, bang-gia.md, loi-dan-bot.md, .gitignore
   (KHÔNG tải file .env nếu bạn có tạo.)
4. Bấm "Commit changes".

## Bước 4. Triển khai miễn phí trên Render

1. Vào https://render.com > đăng nhập bằng GitHub.
2. New > Web Service > chọn repo "line-bot-bao-gia".
3. Điền:
   - Runtime: Node
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: Free
4. Mục "Environment Variables", thêm 3 dòng (dán giá trị từ ghi chú của bạn):
   - `LINE_CHANNEL_SECRET` = Channel secret
   - `LINE_CHANNEL_ACCESS_TOKEN` = Channel access token
   - `GEMINI_API_KEY` = key Gemini
   (Tùy chọn: `GEMINI_MODEL` = `gemini-3.8-flash`, đây là mặc định.)
5. Bấm Deploy. Chờ đến khi thấy "Live". Render cho bạn địa chỉ dạng
   `https://line-bot-bao-gia.onrender.com`. Mở địa chỉ đó, thấy chữ "Bot đang chạy" là được.

## Bước 5. Nối LINE với bot

1. LINE Developers Console > channel > tab "Messaging API" > Webhook URL, điền:
   `https://<địa-chỉ-render-của-bạn>/webhook`
2. Bấm Update, rồi Verify (phải ra "Success").
3. Bật "Use webhook".
4. Quét mã QR của Official Account, kết bạn và nhắn thử "Cho em xin báo giá".

## Bước 6. Giữ bot luôn thức (nên làm)

Gói Free của Render cho server "ngủ" sau 15 phút không có ai nhắn, tin đầu tiên
sau đó sẽ chậm khoảng 1 phút. Cách khắc phục miễn phí:
1. Vào https://cron-job.org, tạo tài khoản.
2. Tạo cron job gọi `https://<địa-chỉ-render-của-bạn>/` mỗi 10 phút.

---

## Sửa bảng giá về sau

- Mở file `bang-gia.md` trên GitHub > bấm biểu tượng bút chì > sửa > Commit.
- Render tự cập nhật bot sau 1-2 phút.
- Muốn đổi giọng văn, quy tắc trả lời: sửa file `loi-dan-bot.md` y như vậy.

## Gặp lỗi?

- Bot không trả lời: Render > Logs, xem dòng báo lỗi.
  - "Thiếu biến môi trường ...": kiểm tra lại Bước 4.
  - "Lỗi Gemini": key sai, hoặc hết lượt miễn phí trong ngày.
- Verify webhook báo lỗi 401: Channel secret nhập sai.
- Khách nhận 2 tin trả lời: chưa tắt "Tin nhắn trả lời tự động" (Bước 2.6).
