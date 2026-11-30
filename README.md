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
  money.ts           định dạng tiền (số nguyên đồng, hiển thị "k"), đọc số cho VoiceOver
  parser/expr.ts     tính biểu thức: hậu tố k/tr/củ/đ, 1tr6, 1.375, ×, + − /, ngoặc (shunting-yard, không eval)
  parser/line.ts     tách nhãn + số tiền, viết tắt (ngy → Người yêu)
  parser/note.ts     dán nguyên ghi chú Notes → kế hoạch 3 nhóm, bỏ dòng tổng
  classify.ts        đoán ưu tiên P0–P3, nhóm cắt, ngày VÍ DỤ
  engine.ts          ngân sách tháng: thu/chi/phần còn lại/khoản hứng dư, chia đôi quỹ dự phòng, cắt khi hụt
  cashflow.ts        lần phát sinh theo ngày, dự phóng số dư (Bình thường/Thận trọng),
                     tiêu được hôm nay, phát hiện ngày hụt, chia khoản tiền vừa nhận
src/app/             trạng thái, lưu IndexedDB, sao lưu JSON, xuất lịch .ics
src/ui/              Preact: 3 tab (Hôm nay, Kế hoạch, Lịch) + bảng trượt
tests/               Vitest, dùng đúng số liệu ghi chú gốc và bảng 3.7h
```

## Cách tính chính

- **Ngân sách** (`computeMonth`): thu 4.840k − chi 2.720k = còn lại 2.120k; trừ đi chơi 500k, người yêu 1.000k → khoản hứng dư 620k, chia 310k quỹ dự phòng / 310k chứng khoán cho tới khi quỹ đủ 1 tháng chi cố định. Khi thiếu: cắt chứng khoán → người yêu → đi chơi (đổi được trong Cài đặt); khoản bắt buộc và xăng không bị cắt.
- **Tiêu được hôm nay** (`safeToSpend`): số tiền lớn nhất tiêu được hôm nay mà không ngày nào sau đó (trong 45 ngày, chế độ Thận trọng) tụt dưới **mức giữ lại**. Tương đương spec 3.7d: số dư − tiền giữ cho khoản bắt buộc/thiết yếu tới kỳ thu kế tiếp − mức giữ lại.
- **Thận trọng**: tiền vào tính theo ngày về muộn nhất (ngày dự kiến + số ngày có thể trễ), trong cùng ngày trừ tiền ra trước.
- **Chia khoản tiền vừa nhận** (`splitInflow`): giữ cho khoản bắt buộc → thiết yếu đến hạn trước ngày về muộn nhất của khoản thu kế tiếp (số dư sẵn có che khoản sớm nhất trước) → quỹ dự phòng → khoản linh hoạt theo tỷ lệ → chứng khoán chỉ khi là khoản thu cuối tháng.
- **Ghi chép**: chỉ kế hoạch + đánh dấu đã trả/đã nhận. Đánh dấu làm thay đổi số dư; tick "Quỹ dự phòng"/"Chứng khoán" trong bảng chia trừ tiền khỏi ví chi tiêu.

## Còn thiếu (cần số liệu thật)

Ngày trong app hiện là **VÍ DỤ** lấy từ bảng thiết kế (Claude ngày 2, bố cho 5–8, iCloud 8, học phí 10, đi làm 15–18, Music 18, dạy thêm 30, quỹ ngày 1, xăng mỗi thứ Hai). Khoản nào còn dùng ngày ví dụ sẽ ghi "ngày ví dụ"; chạm vào dòng trong tab Kế hoạch để sửa ngày thật, ví/thẻ trừ, tự trừ thẻ, đệm tỷ giá USD.

## Dữ liệu

Chỉ lưu trên máy (IndexedDB, đã xin `navigator.storage.persist()`). Safari có thể xoá dữ liệu web lâu không dùng → app nhắc **Sao lưu** mỗi 7 ngày (file JSON có `schemaVersion`, khôi phục trong Cài đặt).
