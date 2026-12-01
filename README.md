# Thu chi

App thu chi cá nhân dạng PWA (thêm vào Màn hình chính trên iPhone). Giữ cảm giác ghi chú Math Notes: gõ `xăng 130x4`, số tự tính hiện màu vàng. Thêm vào đó: dòng tiền theo từng ngày, con số **Tiêu được hôm nay**, và gợi ý chia mỗi khoản tiền vừa nhận.

Làm theo gói tài liệu đặc tả (spec v2, nhật ký quyết định mục 11, UI/UX mục 12).

## Chạy

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

Thư mục `dist/` là web tĩnh, deploy lên Netlify hoặc Cloudflare Pages (build command `npm run build`, output `dist`). Trên iPhone: mở bằng Safari → Chia sẻ → **Thêm vào MH chính**.

Thử với ngày giả: thêm `?today=2026-12-01` vào URL.

## Cấu trúc

```
src/core/            TypeScript thuần, không phụ thuộc UI (dùng lại được khi chuyển sang Expo)
  dates.ts           LocalDate "YYYY-MM-DD" tính bằng số ngày nguyên (không dùng Date → không lệch UTC+7)
  money.ts           định dạng tiền (số nguyên đồng, hiển thị "k"), đọc số cho VoiceOver
  ledger.ts          chi nhanh, đối soát số dư, ngân sách linh hoạt (phong bì, không trừ kép)
  autopay.ts         cảnh báo thẻ tự trừ 3 ngày tới (gồm đệm tỷ giá USD)
  deficit.ts         gợi ý gỡ hụt: cắt theo thứ tự hoặc dời khoản không bắt buộc (tối đa 2 cách)
  rollover.ts        chốt tháng: thu/chi thực tế, phần dư, đề xuất chuyển phần dư sang chứng khoán
  parser/expr.ts     tính biểu thức: hậu tố k/tr/củ/đ, 1tr6, 1.375, ×, + − /, ngoặc (shunting-yard, không eval)
  parser/line.ts     tách nhãn + số tiền, viết tắt (ngy → Người yêu)
  parser/note.ts     dán nguyên ghi chú Notes → kế hoạch 3 nhóm, bỏ dòng tổng
  classify.ts        đoán ưu tiên P0–P3, nhóm cắt, ngày VÍ DỤ
  engine.ts          ngân sách tháng: thu/chi/phần còn lại/khoản hứng dư, phần dư về chứng khoán, cắt khi hụt
  cashflow.ts        lần phát sinh theo ngày, dự phóng số dư (Bình thường/Thận trọng),
                     tiêu được hôm nay, phát hiện ngày hụt, chia khoản tiền vừa nhận
src/app/             state bất biến + undo, migrate.ts (schema v1→v2), derive.ts (memo), IndexedDB, sao lưu, .ics
src/ui/              Preact: 3 tab (Hôm nay, Kế hoạch, Lịch) + bảng trượt
tests/               Vitest, dùng đúng số liệu ghi chú gốc và bảng 3.7h
```

## Cách tính chính

- **Ngân sách** (`computeMonth`): thu 4.840k − chi 2.720k = còn lại 2.120k; trừ đi chơi 500k, người yêu 1.000k → khoản hứng dư 620k, toàn bộ về chứng khoán. Khi thiếu: cắt chứng khoán → người yêu → đi chơi (đổi được trong Cài đặt); khoản bắt buộc và xăng không bị cắt.
- **Tiêu được hôm nay** (`safeToSpend`): số tiền lớn nhất tiêu được hôm nay mà không ngày nào sau đó (trong 45 ngày, chế độ Thận trọng) tụt dưới **mức giữ lại**. Chỉ trừ khoản chi đã đến hạn (đến kỳ thu kế tiếp), không trừ phần dư dự kiến hay quỹ nào khác: số dư − khoản đến hạn − mức giữ lại.
- **Thận trọng**: tiền vào tính theo ngày về muộn nhất (ngày dự kiến + số ngày có thể trễ), trong cùng ngày trừ tiền ra trước.
- **Chia khoản tiền vừa nhận** (`splitInflow`): giữ cho khoản bắt buộc → thiết yếu đến hạn trước ngày về muộn nhất của khoản thu kế tiếp (số dư sẵn có che khoản sớm nhất trước) → khoản linh hoạt theo tỷ lệ → chứng khoán chỉ khi là khoản thu cuối tháng.
- **Ghi chép**: kế hoạch + đánh dấu đã trả/đã nhận, cộng thêm **Chi nhanh** (`cafe 45k`) và **Đối soát số dư**. Mọi thay đổi số dư là một bút toán; tick "Chứng khoán" trong bảng chia là bút toán chuyển ra khỏi ví chi tiêu.
- **Ngân sách linh hoạt (phong bì)**: tiền chia vào Đi chơi/Người yêu được giữ riêng và trừ khỏi Tiêu được. Chi nhanh gắn ngân sách → số dư và tiền giữ cùng giảm → Tiêu được không đổi. Chi đột xuất → Tiêu được giảm ngay.
- **Khoản thu theo buổi** (dạy kèm, dạy thêm…): mỗi khoản thu trong Kế hoạch có thể ghi **từng buổi** (ngày, số tiền nhận được, ghi chú; thêm nhanh chỉ cần số tiền). Tổng khoản = tổng các buổi. Mỗi buổi có ô tích **đã nhận**: tích thì tiền cộng vào số dư, bỏ tích thì trả lại; hoặc bật **Nhận tiền luôn** khi thêm. Khoản thu không có buổi cũng có ô tích đã nhận ngay trong Kế hoạch. Tab Hôm nay có thẻ **Buổi trong tháng** với nút **+ buổi** để ghi nhanh. Không còn tab Đi dạy riêng và không còn Quỹ dự phòng.
- **Đi học** (khoản chi theo buổi trong Kế hoạch): bật "Tính theo buổi" ở khoản chi, mỗi lần bấm +1 tiền chi tự tăng.
- **Hoàn tác**: mọi thao tác có toast Hoàn tác 5 giây.

## Còn thiếu (cần số liệu thật)

Ngày trong app hiện là **VÍ DỤ** lấy từ bảng thiết kế (Claude ngày 2, bố cho 5–8, iCloud 8, học phí 10, đi làm 15–18, Music 18, dạy thêm 30, quỹ ngày 1, xăng mỗi thứ Hai). Khoản nào còn dùng ngày ví dụ sẽ ghi "ngày ví dụ"; chạm vào dòng trong tab Kế hoạch để sửa ngày thật, ví/thẻ trừ, tự trừ thẻ, đệm tỷ giá USD.

## Dữ liệu

Chỉ lưu trên máy (IndexedDB, đã xin `navigator.storage.persist()`). Safari có thể xoá dữ liệu web lâu không dùng → app nhắc **Sao lưu** mỗi 7 ngày (file JSON có `schemaVersion`, khôi phục trong Cài đặt).

## Đồng bộ máy tính ↔ điện thoại

Tuỳ chọn, mã hoá đầu-cuối (AES-256-GCM, khoá suy từ mật khẩu đồng bộ bằng PBKDF2). Máy chủ là Cloudflare Worker + D1 trong thư mục [`worker/`](worker/README.md), miễn phí. App vẫn chạy offline; có mạng thì tự đồng bộ (khi mở app, 1,5 giây sau mỗi thay đổi, khi quay lại app, mỗi phút). Hai máy cùng sửa thì gộp ba chiều theo từng khoản; số dư cộng dồn thay đổi của cả hai máy.
