// Bot LINE tự trả lời báo giá bằng Gemini
// Các khóa bí mật đọc từ biến môi trường, KHÔNG ghi thẳng vào mã.
import express from "express";
import { readFileSync } from "node:fs";
import { createHmac, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { renderPhieu } from "./phieu.js";
import { docBangGia, taoChiMuc, goiYChoTinNhan, vanBanGoiY } from "./tim-hang.js";
import { messagingApi, middleware } from "@line/bot-sdk";
import { GoogleGenAI } from "@google/genai";

const {
  LINE_CHANNEL_SECRET,
  LINE_CHANNEL_ACCESS_TOKEN,
  GEMINI_API_KEY,
  // Model chính + các model dự phòng khi Gemini báo quá tải (cách nhau bằng dấu phẩy)
  GEMINI_MODELS = "gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.1-flash-lite,gemini-3.8-flash",
  PORT = 3000,
} = process.env;
const SELF_URL = process.env.RENDER_EXTERNAL_URL;

for (const [k, v] of Object.entries({ LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN, GEMINI_API_KEY })) {
  if (!v) {
    console.error(`Thiếu biến môi trường ${k}`);
    process.exit(1);
  }
}

// Bảng giá và lời dặn cho bot: sửa 2 file này là bot đổi cách trả lời
const BANG_GIA = readFileSync(new URL("./bang-gia.md", import.meta.url), "utf8");
const LOI_DAN = readFileSync(new URL("./loi-dan-bot.md", import.meta.url), "utf8");
// Danh sách siêu thị: mỗi dòng "mã-tên", ví dụ "9829-AK_KHH_DKH - 94 Lý Tự Trọng"
const SIEU_THI = new Map(
  readFileSync(new URL("./sieu-thi.md", import.meta.url), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^\d+/.test(l))
    .map((l) => [l.match(/^\d+/)[0], l])
);
const DINH_DANG = `
===== CÁCH TRẢ KẾT QUẢ =====
Luôn trả về JSON đúng mẫu:
- "items": các món khách muốn báo giá, mỗi món gồm ten (tên đúng như bảng giá), donVi, soLuong (số), donGia (số, đồng).
  Mỗi món có thêm ghiChu: nội dung sửa chữa / mục đích khách ghi riêng cho món đó, thường nằm trong ngoặc
  hoặc sau dấu hai chấm (vd "Dây 2x30: 20m (setup even)" thì ghiChu = "setup even"; "silicon: 1 chai (chống dột)"
  thì ghiChu = "chống dột"). Chép đúng ý khách, gọn gàng. Món nào khách không ghi thì ghiChu = "".
  Khách không nói số lượng thì soLuong = 1. Khách hỏi theo cuộn dây thì đổi ra mét (1 cuộn = 100 mét).
  Nếu chỉ chào hỏi, hỏi chung, hoặc món không có trong bảng giá thì để items rỗng.
  TÌM MÓN THÔNG MINH: khách thường ghi tắt, không dấu, sai chính tả, đảo thứ tự từ, ghi kích thước khác đơn vị
  (vd "box 200/200" = "Hộp box 20x20cm", "phich duc" = "Phích đực", "cb tep doi 32a ls" = "CB tép đôi 32a LS").
  Hiểu theo NGHĨA, không cần khớp chữ. Tin nhắn có thể kèm khối "[Gợi ý tự động ...]" liệt kê các món gần giống
  cho từng dòng: hãy dùng nó để chọn đúng món. Chỉ báo "chưa có giá" khi thật sự không có món nào cùng loại.
  Nếu một dòng khớp rõ ràng 1 món thì lấy món đó. Nếu có 2-3 món đều hợp lý mà không đoán được (vd khác hãng,
  khác cỡ), vẫn báo món hợp lý nhất vào items và trong loiNhan hỏi lại khách ngắn gọn có phải món đó không,
  kèm tên món còn lại để khách chọn.
- "hienTong": true nếu các món là đơn hàng khách muốn mua (cộng tổng). false nếu đó là các lựa chọn
  khác nhau để khách chọn (ví dụ CB 32A của LS và Pana), khi đó không cộng tổng.
- "loiNhan": lời nhắn ngắn gọn 1-3 câu cho khách. KHÔNG liệt kê lại tên món và giá trong loiNhan,
  vì bảng giá đã hiện đủ. Dùng loiNhan để chào, hỏi lại, xin thông tin đặt hàng, hoặc báo món không có.
- "noiDungSuaChua": CHỈ dùng cho nội dung sửa chữa chung của cả đơn, không gắn với món nào (vd khách ghi riêng
  một dòng "sửa ổ cắm quầy thu ngân"). Nội dung đã ghi vào ghiChu của từng món thì KHÔNG chép lại ở đây.
  Có thì chép gọn gàng, mỗi việc một dòng bắt đầu bằng "• ". Không chép tên món hàng, số lượng, mã/tên siêu thị. Nếu trong cuộc trò chuyện trước khách
  đã ghi nội dung sửa chữa cho cùng đơn này thì giữ lại. Không có thì để chuỗi rỗng.
`;
// ===== Bảng giá: đọc từ Google Sheets (link trong file google-sheet.txt) =====
// Mỗi 3 phút đọc lại. Đọc lỗi thì giữ bảng giá cũ; chưa đọc được lần nào thì dùng bang-gia.md.
let bangGiaHienTai = BANG_GIA;
let chiMucHang = taoChiMuc(docBangGia(BANG_GIA));
let SYSTEM_PROMPT = `${LOI_DAN}\n${DINH_DANG}\n===== BẢNG GIÁ =====\n${BANG_GIA}`;
const SHEET_LINK = (() => {
  try {
    return readFileSync(new URL("./google-sheet.txt", import.meta.url), "utf8").split("\n").map((l) => l.trim()).find((l) => /docs\.google\.com\/spreadsheets\/d\//.test(l)) ?? "";
  } catch { return ""; }
})();
function docCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
async function capNhatBangGia() {
  const m = SHEET_LINK.match(/\/spreadsheets\/d\/([\w-]+)/);
  if (!m) return;
  const gid = SHEET_LINK.match(/[#&?]gid=(\d+)/)?.[1] ?? "0";
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = docCsv(await res.text());
    const dong = [];
    for (const [ma, ten, donVi, gia] of rows.slice(1)) {
      if (!ten?.trim()) continue;
      const so = String(gia ?? "").replace(/\D/g, "");
      const giaText = so ? `${Number(so).toLocaleString("vi-VN")}đ` : "chưa có giá";
      dong.push(`| ${String(ma ?? "").trim() || dong.length + 1} | ${ten.trim()} | ${(donVi ?? "").trim() || "cái"} | ${giaText} |`);
    }
    if (dong.length < 10) throw new Error(`chỉ đọc được ${dong.length} dòng`);
    const moi = `# BẢNG GIÁ VẬT TƯ Ý NGỌC\n\nĐơn vị tiền: đồng (VNĐ). Giá tính cho 1 đơn vị.\n\n| Mã | Tên vật tư | Đơn vị | Đơn giá |\n|---|---|---|---|\n${dong.join("\n")}\n`;
    if (moi !== bangGiaHienTai) {
      bangGiaHienTai = moi;
      chiMucHang = taoChiMuc(docBangGia(moi));
      SYSTEM_PROMPT = `${LOI_DAN}\n${DINH_DANG}\n===== BẢNG GIÁ =====\n${moi}`;
      console.log(`Đã cập nhật bảng giá từ Google Sheets: ${dong.length} món`);
    }
  } catch (e) {
    console.error("Không đọc được Google Sheets, dùng bảng giá cũ:", e?.message ?? e);
  }
}
if (SHEET_LINK) {
  capNhatBangGia();
  setInterval(capNhatBangGia, 3 * 60 * 1000);
}

const SCHEMA = {
  type: "object",
  properties: {
    loiNhan: { type: "string" },
    hienTong: { type: "boolean" },
    noiDungSuaChua: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ten: { type: "string" },
          donVi: { type: "string" },
          soLuong: { type: "number" },
          donGia: { type: "number" },
          ghiChu: { type: "string" },
        },
        required: ["ten", "donVi", "soLuong", "donGia"],
      },
    },
  },
  required: ["loiNhan", "hienTong", "items"],
};

// Tìm mã siêu thị trong tin nhắn. Tránh nhầm với số lượng (vd "200 mét").
const DON_VI = /^\s*(m|mét|met|cuộn|cuon|cái|cai|bộ|bo|cây|cay|hộp|hop|chai|kg|bóng|bong|tấm|tam|sợi|soi|bịch|bich|cặp|cap|con|lít|lit|x)(?!\p{L})/iu;
function timSieuThi(text) {
  const coTuKhoa = /(^|[^\p{L}])(mã|ma|st|siêu thị|sieu thi|sthi)(?!\p{L})/iu.test(text);
  const chiCoSo = /^\s*\d+\s*(-.*)?$/.test(text);
  for (const m of text.matchAll(/\d+/g)) {
    const ma = m[0];
    if (!SIEU_THI.has(ma)) continue;
    const sau = text.slice(m.index + ma.length);
    if (/^[.,]\d/.test(sau)) continue; // số thập phân
    if (coTuKhoa || chiCoSo || (ma.length >= 4 && !DON_VI.test(sau))) return SIEU_THI.get(ma);
  }
  // Không có mã số nhưng có tên kiểu "AK_KHH_NTR - 106 Nguyễn Trãi"
  const m = text.match(/(?<![\p{L}\d])(AK1?|AVK|BHX|TGD|AAR|[ĐD]M[A-Z0-9]*|[ĐD]CN)_[A-Z0-9_]+\s*[-–]\s*[^\n:,;]+/iu);
  if (!m) return null;
  // Cắt phần khách hỏi hàng phía sau tên siêu thị (vd "... báo giá 2 ổ cắm")
  return m[0].split(/\s+(?=(báo giá|bao gia|cho em|cho mình|lấy|lay|gửi|gui|cần|can|mua|đặt|dat)(?!\p{L}))/iu)[0].trim();
}

// Logo theo kênh, nhận ra từ mã kênh trong tên siêu thị (vd "9829-AK_KHH_DKH - ...")
const LOGO = [
  [/(^|[^\p{L}])AVK(?!\p{L})/u, "avakids.png", "290:72"],
  [/(^|[^\p{L}])AK1?(?!\p{L})/u, "ankhang.png", "256:75"],
  [/(^|[^\p{L}])BHX(?!\p{L})/u, "bhx.png", "260:67"],
  [/(^|[^\p{L}])TGD(?!\p{L})/u, "tgdd.png", "362:81"],
  [/(^|[^\p{L}])[ĐD]M(L|M|S\d*|SU)(?!\p{L})/u, "dmx.png", "319:72"],
  [/(^|[^\p{L}])AAR(?!\p{L})/u, "topzone.png", "167:65"],
];
function logoKenh(sieuThi) {
  if (!sieuThi || !SELF_URL) return null;
  const kenh = sieuThi.replace(/^\s*\d+\s*[-–]?\s*/, "").toUpperCase();
  for (const [re, file, ratio] of LOGO) if (re.test(kenh.split(/\s[-–]\s/)[0])) {
    const [ratioW, ratioH] = ratio.split(":").map(Number);
    return { url: `${SELF_URL}/logo/${file}`, ratio, file, ratioW, ratioH };
  }
  return null;
}
const sieuThiCuaKhach = new Map(); // nhớ siêu thị khách đã nhập gần nhất

const line = new messagingApi.MessagingApiClient({ channelAccessToken: LINE_CHANNEL_ACCESS_TOKEN });
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// Nhớ vài lượt chat gần nhất của từng khách (mất khi server khởi động lại)
const history = new Map();
const MAX_TURNS = 10;

const MODELS = GEMINI_MODELS.split(",").map((m) => m.trim()).filter(Boolean);

// Thử lần lượt từng model, tối đa 3 vòng trong 45 giây (Gemini hay quá tải tạm thời).
// Model nào lỗi/quá tải/quá 15 giây thì chuyển model sau; hết 1 vòng thì nghỉ một chút rồi thử lại.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function generate(contents) {
  let lastErr;
  const deadline = Date.now() + 45000;
  for (let round = 0; round < 3; round++) {
    for (const model of MODELS) {
      const remaining = deadline - Date.now();
      if (remaining < 3000) throw lastErr ?? new Error("Hết thời gian chờ Gemini");
      const started = Date.now();
      try {
        const res = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: SYSTEM_PROMPT,
            temperature: 0.2,
            responseMimeType: "application/json",
            responseJsonSchema: SCHEMA,
            thinkingConfig: { thinkingLevel: model.includes("lite") ? "minimal" : "low" },
            abortSignal: AbortSignal.timeout(Math.min(15000, remaining)),
          },
        });
        console.log(`Gemini ${model} trả lời sau ${Date.now() - started}ms (vòng ${round + 1})`);
        const data = JSON.parse(res.text ?? "{}");
        return {
          loiNhan: String(data.loiNhan ?? "").trim(),
          hienTong: Boolean(data.hienTong),
          noiDungSuaChua: String(data.noiDungSuaChua ?? "").trim().slice(0, 600),
          items: Array.isArray(data.items) ? data.items.filter((i) => i && i.ten) : [],
        };
      } catch (err) {
        lastErr = err;
        console.error(`Lỗi Gemini ${model} sau ${Date.now() - started}ms (vòng ${round + 1}):`, String(err?.message ?? err).slice(0, 200));
      }
    }
    await sleep(2000 * (round + 1));
  }
  throw lastErr;
}

async function askGemini(userId, text) {
  const turns = history.get(userId) ?? [];
  // Gợi ý món gần đúng chỉ gửi kèm lần hỏi này, không lưu vào lịch sử cho gọn
  let goiY = "";
  try { goiY = vanBanGoiY(goiYChoTinNhan(chiMucHang, text)); } catch (e) { console.error("Lỗi tìm món:", e?.message ?? e); }
  turns.push({ role: "user", parts: [{ text }] });
  let data;
  try {
    data = await generate(goiY ? [...turns.slice(0, -1), { role: "user", parts: [{ text: `${text}\n\n${goiY}` }] }] : turns);
  } catch (err) {
    turns.pop(); // bỏ câu hỏi lỗi khỏi lịch sử
    throw err;
  }
  turns.push({ role: "model", parts: [{ text: JSON.stringify(data) }] });
  history.set(userId, turns.slice(-MAX_TURNS * 2));
  return data;
}

// ===== Vẽ bảng báo giá (LINE Flex Message) =====
const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString("vi-VN")}đ`;
const soLuongText = (q) => String(Math.round(q * 100) / 100).replace(".", ",");
const txt = (text, opts = {}) => ({ type: "text", text: String(text) || " ", size: "xs", wrap: true, ...opts });

function buildQuote({ items, hienTong, loiNhan, sieuThi, noiDungSuaChua, nhanVien }) {
  const shown = items.slice(0, 40);
  const tien = (it) => (Number(it.soLuong) || 0) * (Number(it.donGia) || 0);
  const rows = shown.map((it, i) => ({
    type: "box",
    layout: "vertical",
    paddingTop: "8px",
    contents: [
      txt(`${i + 1}. ${it.ten}`, { weight: "bold", color: "#222222" }),
      {
        type: "box",
        layout: "horizontal",
        contents: [
          txt(`${soLuongText(Number(it.soLuong) || 0)} ${it.donVi} x ${vnd(it.donGia)}`, { color: "#666666", flex: 3 }),
          txt(hienTong ? vnd(tien(it)) : " ", { align: "end", color: "#222222", flex: 2 }),
        ],
      },
      ...(String(it.ghiChu ?? "").trim()
        ? [txt(`🔧 ${String(it.ghiChu).trim().slice(0, 200)}`, { color: "#E65100", style: "italic", margin: "xs" })]
        : []),
    ],
  }));
  const tong = shown.reduce((s, it) => s + tien(it), 0);
  const logo = logoKenh(sieuThi);
  const tieuDe = [
    txt("BÁO GIÁ VẬT TƯ", { size: "md", weight: "bold", color: "#1B5E20" }),
    txt("Ý Ngọc", { color: "#888888" }),
  ];
  const body = [
    logo
      ? {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "box", layout: "vertical", flex: 3, contents: tieuDe },
            { type: "image", url: logo.url, flex: 2, size: "full", aspectRatio: logo.ratio, aspectMode: "fit", align: "end", gravity: "center" },
          ],
        }
      : { type: "box", layout: "vertical", contents: tieuDe },
    ...(sieuThi ? [txt(`Siêu thị: ${sieuThi}`, { weight: "bold", color: "#1565C0", margin: "sm" })] : []),
    ...(nhanVien ? [txt(`Nhân viên: ${nhanVien}`, { weight: "bold", color: "#37474F", margin: "xs" })] : []),
    ...(noiDungSuaChua
      ? [{
          type: "box",
          layout: "vertical",
          margin: "md",
          paddingAll: "10px",
          cornerRadius: "8px",
          backgroundColor: "#FFF8E1",
          borderColor: "#FFB300",
          borderWidth: "1px",
          contents: [
            txt("🔧 NỘI DUNG SỬA CHỮA", { weight: "bold", color: "#E65100" }),
            txt(noiDungSuaChua, { color: "#4E342E", margin: "sm" }),
          ],
        }]
      : []),
    { type: "separator", margin: "md" },
    ...rows,
  ];
  if (hienTong) {
    body.push({ type: "separator", margin: "md" });
    body.push({
      type: "box",
      layout: "horizontal",
      margin: "md",
      contents: [
        txt("TỔNG CỘNG", { size: "sm", weight: "bold", flex: 3 }),
        txt(vnd(tong), { size: "sm", weight: "bold", align: "end", color: "#C62828", flex: 3 }),
      ],
    });
  }
  if (loiNhan) {
    body.push({ type: "separator", margin: "md" });
    body.push(txt(loiNhan, { color: "#444444", margin: "md" }));
  }
  return {
    type: "flex",
    altText: hienTong ? `Báo giá Ý Ngọc: tổng ${vnd(tong)}` : "Báo giá Ý Ngọc",
    contents: { type: "bubble", size: "mega", body: { type: "box", layout: "vertical", contents: body } },
  };
}

// ===== Phiếu báo giá dạng ảnh =====
// Link ảnh chứa sẵn nội dung phiếu (nén + ký), nên máy chủ khởi động lại vẫn vẽ lại được.
const kyTen = (s) => createHmac("sha256", LINE_CHANNEL_SECRET).update(s).digest("base64url").slice(0, 16);
const phieuNho = new Map(); // phiếu quá dài để nhét vào link: giữ trong bộ nhớ
const anhCache = new Map(); // ảnh đã vẽ gần đây
function nhoAnh(token, png) {
  anhCache.set(token, png);
  if (anhCache.size > 60) anhCache.delete(anhCache.keys().next().value);
}
function taoToken(data) {
  const goi = {
    i: data.items.slice(0, 40).map((it) => [it.ten, it.donVi, it.soLuong, it.donGia, it.ghiChu || ""]),
    t: data.hienTong ? 1 : 0, l: data.loiNhan || "", s: data.sieuThi || "", n: data.noiDungSuaChua || "", v: data.nhanVien || "",
  };
  const z = deflateRawSync(Buffer.from(JSON.stringify(goi))).toString("base64url");
  if (z.length <= 1500) return `z${z}.${kyTen(z)}`;
  const id = randomBytes(9).toString("base64url");
  phieuNho.set(id, goi);
  if (phieuNho.size > 500) phieuNho.delete(phieuNho.keys().next().value);
  return `m${id}`;
}
function docToken(token) {
  let goi;
  if (token.startsWith("z")) {
    const [z, sig] = token.slice(1).split(".");
    if (!z || sig !== kyTen(z)) return null;
    goi = JSON.parse(inflateRawSync(Buffer.from(z, "base64url")).toString());
  } else if (token.startsWith("m")) {
    goi = phieuNho.get(token.slice(1));
  }
  if (!goi) return null;
  return {
    items: goi.i.map(([ten, donVi, soLuong, donGia, ghiChu]) => ({ ten, donVi, soLuong, donGia, ghiChu })),
    hienTong: Boolean(goi.t), loiNhan: goi.l, sieuThi: goi.s || null, noiDungSuaChua: goi.n, nhanVien: goi.v || null,
  };
}
const veAnh = (data) => renderPhieu({ ...data, logo: logoKenh(data.sieuThi) });

async function buildMessages(data) {
  if (data.items.length && SELF_URL) {
    try {
      const token = taoToken(data);
      nhoAnh(token, await veAnh(data)); // vẽ sẵn: lỗi thì quay về phiếu thường
      const url = `${SELF_URL}/phieu/${token}.png`;
      return [{ type: "image", originalContentUrl: url, previewImageUrl: url }];
    } catch (e) {
      console.error("Lỗi vẽ phiếu ảnh:", e?.message ?? e);
    }
  }
  if (data.items.length) return [buildQuote(data)];
  const loi = data.loiNhan || "Dạ, Ý Ngọc sẽ phản hồi anh/chị sớm nhất ạ.";
  return [{ type: "text", text: (data.sieuThi ? `Siêu thị: ${data.sieuThi}\n${loi}` : loi).slice(0, 4900) }];
}

// Lấy tên LINE của người nhắn (nhớ lại để khỏi hỏi LINE nhiều lần)
const tenNguoiNhan = new Map();
async function layTen(src) {
  if (!src.userId) return null;
  const key = `${src.groupId ?? src.roomId ?? ""}:${src.userId}`;
  if (tenNguoiNhan.has(key)) return tenNguoiNhan.get(key);
  try {
    const p = src.groupId
      ? await line.getGroupMemberProfile(src.groupId, src.userId)
      : src.roomId
        ? await line.getRoomMemberProfile(src.roomId, src.userId)
        : await line.getProfile(src.userId);
    const ten = p?.displayName?.trim() || null;
    tenNguoiNhan.set(key, ten);
    return ten;
  } catch (e) {
    console.error("Không lấy được tên người nhắn:", e?.message ?? e);
    return null;
  }
}

async function handleEvent(event) {
  if (event.type !== "message" || event.message.type !== "text") return;
  const userId = event.source.userId ?? event.source.groupId ?? "anon";
  // Trong nhóm: chỉ trả lời khi khách tag (@) bot. Chat 1-1 thì trả lời bình thường.
  const mentionees = event.message.mention?.mentionees ?? [];
  if (event.source.type !== "user" && !mentionees.some((m) => m.isSelf)) return;
  let text = event.message.text;
  for (const m of [...mentionees].filter((m) => m.isSelf).sort((a, b) => b.index - a.index)) {
    text = text.slice(0, m.index) + text.slice(m.index + m.length); // bỏ chữ @tên bot
  }
  text = text.trim() || "Xin chào";
  // Khách nhập mã siêu thị: tự gắn "mã - tên siêu thị" và nhớ cho các tin sau
  const stMoi = timSieuThi(text);
  if (stMoi) sieuThiCuaKhach.set(userId, stMoi);
  const sieuThi = sieuThiCuaKhach.get(userId) ?? null;
  const textChoGemini = sieuThi ? `[Siêu thị của khách: ${sieuThi}]\n${text}` : text;
  // Hiện dấu "đang soạn tin" cho khách trong lúc chờ Gemini (chỉ chat 1-1)
  if (event.source.type === "user") {
    line.showLoadingAnimation({ chatId: userId, loadingSeconds: 30 }).catch(() => {});
  }
  const tenPromise = layTen(event.source);
  let messages;
  try {
    const data = await askGemini(userId, textChoGemini);
    messages = await buildMessages({ ...data, sieuThi, nhanVien: await tenPromise });
  } catch (err) {
    messages = [{ type: "text", text: "Dạ xin lỗi, hệ thống đang bận. Anh/chị vui lòng nhắn lại sau ít phút hoặc để lại số điện thoại để Ý Ngọc liên hệ ạ." }];
  }
  await line.replyMessage({ replyToken: event.replyToken, messages });
}

const app = express();
app.use("/logo", express.static(new URL("./logo", import.meta.url).pathname, { maxAge: "7d" }));
app.get("/", (_req, res) => res.send("Bot đang chạy"));
app.get("/phieu/:token.png", async (req, res) => {
  try {
    const token = req.params.token;
    let png = anhCache.get(token);
    if (!png) {
      const data = docToken(token);
      if (!data) return res.sendStatus(404);
      png = await veAnh(data);
      nhoAnh(token, png);
    }
    res.set({ "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" }).send(png);
  } catch (e) {
    console.error("Lỗi trả ảnh phiếu:", e?.message ?? e);
    res.sendStatus(500);
  }
});
app.post("/webhook", middleware({ channelSecret: LINE_CHANNEL_SECRET }), (req, res) => {
  res.sendStatus(200); // trả lời LINE ngay, xử lý sau
  for (const ev of req.body.events ?? []) {
    handleEvent(ev).catch((e) => console.error("Lỗi xử lý:", e?.message ?? e));
  }
});
app.use((err, _req, res, _next) => {
  console.error(err?.message ?? err);
  res.sendStatus(err?.name === "SignatureValidationFailed" ? 401 : 500);
});

app.listen(PORT, () => console.log(`Bot chạy ở cổng ${PORT}, model ${MODELS.join(" > ")}`));

// Render free tắt máy sau 15 phút không có truy cập, khách nhắn lúc đó sẽ bị mất tin.
// Tự gọi địa chỉ công khai của mình mỗi 10 phút để máy luôn thức.
if (SELF_URL) {
  setInterval(() => {
    fetch(SELF_URL, { signal: AbortSignal.timeout(30000) }).catch((e) => console.error("Tự ping lỗi:", e?.message ?? e));
  }, 10 * 60 * 1000);
}
