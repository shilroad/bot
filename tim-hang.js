// Tìm món gần đúng trong bảng giá: không dấu, viết tắt, sai chính tả nhẹ, thứ tự từ khác nhau.
// Kết quả là danh sách gợi ý đưa cho Gemini chọn, không thay Gemini quyết định.

// Bỏ dấu tiếng Việt, chữ thường, gom khoảng trắng
export function khongDau(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/(\d),(\d)/g, "$1.$2") // 2,5 -> 2.5
    .replace(/(\d)\s*[x×*]\s*(\d)/g, "$1x$2") // 2 x 30 -> 2x30
    .replace(/[^a-z0-9.x/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Từ đồng nghĩa / viết tắt hay gặp -> dạng chuẩn
const DONG_NGHIA = {
  box: "hop", hp: "hop", hop: "hop",
  o: "o", oc: "o", "ổ": "o",
  ct: "cong tac", ctac: "cong tac",
  cb: "cb", ap: "cb", aptomat: "cb", atomat: "cb", "cau dao tu dong": "cb",
  den: "den", bong: "bong", led: "led",
  day: "day", cap: "cap", dien: "dien",
  mat: "mat", hat: "1 chieu", de: "de", // "hạt công tắc" = công tắc 1 chiều
  keo: "keo", bang: "bang",
  ong: "ong", luon: "luon", ruot: "ruot",
  vit: "vit", oc_vit: "vit", tac: "tac", ke: "tac ke",
  silicon: "silicon", silicone: "silicon", silicol: "silicon",
  pana: "panasonic", panasonic: "panasonic",
  ls: "ls", cadivi: "cadivi", cdv: "cadivi", sino: "sino", lioa: "lioa", kawasan: "kawasan",
  cai: "", chiec: "", cay: "", met: "", m: "", cuon: "", bo: "", hop_: "", loai: "", va: "", cho: "", em: "",
  lay: "", can: "", gui: "", bao: "", gia: "", them: "", nha: "", a: "", "1": "1",
};
// Dây đôi ghi theo số sợi
const SOI = { "2x16": "2x0.5", "2x24": "2x0.75", "2x30": "2x1.5", "2x32": "2x2.5" };

function tuKhoa(s) {
  const out = [];
  for (let w of khongDau(s).split(" ")) {
    if (!w) continue;
    if (SOI[w]) w = SOI[w];
    const d = DONG_NGHIA[w];
    if (d === "") continue;
    for (const p of (d ?? w).split(" ")) if (p) out.push(p);
    // 200/200 -> 200 200 ; 20x20cm -> 20 20 cm
    if (/[/x]/.test(w) && /\d/.test(w)) for (const p of w.split(/[/x]|(?<=\d)(?=[a-z])/)) if (p) out.push(p);
  }
  return out;
}

const bigram = (s) => {
  const t = ` ${s} `;
  const m = new Map();
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
};
function dice(a, b) {
  const A = bigram(a), B = bigram(b);
  let chung = 0, tong = 0;
  for (const [g, n] of A) { chung += Math.min(n, B.get(g) ?? 0); tong += n; }
  for (const n of B.values()) tong += n;
  return tong ? (2 * chung) / tong : 0;
}

// Hai từ gần giống nhau (sai 1 chữ, viết thiếu)
function giong(a, b) {
  if (a === b) return 1;
  if (/^\d/.test(a) || /^\d/.test(b)) {
    // số: 200 ~ 20 (mm/cm), 2.5 = 2.5
    return a.replace(/0+$/, "") === b.replace(/0+$/, "") ? 0.7 : 0;
  }
  if (a.length >= 3 && b.startsWith(a)) return 0.8;
  if (a.length >= 4 && b.length >= 4 && dice(a, b) >= 0.6) return 0.7;
  return 0;
}

// bang: [{ ma, ten, donVi, gia }]
export function taoChiMuc(bang) {
  return bang.map((m) => ({ ...m, tu: [...new Set(tuKhoa(m.ten))], chu: khongDau(m.ten) }));
}

export function timGanDung(chiMuc, cauHoi, soLuong = 5) {
  const tu = [...new Set(tuKhoa(cauHoi))].filter((w) => !/^\d+$/.test(w) || w.length <= 4);
  if (!tu.length) return [];
  const chu = khongDau(cauHoi);
  const ketQua = [];
  for (const m of chiMuc) {
    let khop = 0;
    for (const w of tu) {
      let best = 0;
      for (const v of m.tu) { const g = giong(w, v); if (g > best) best = g; if (best === 1) break; }
      khop += best * (/\d/.test(w) ? 1.5 : 1); // số (kích thước, ampe) quan trọng hơn
    }
    const tongTrongSo = tu.reduce((s, w) => s + (/\d/.test(w) ? 1.5 : 1), 0);
    const phuHop = khop / tongTrongSo;
    const diem = 0.75 * phuHop + 0.25 * dice(chu, m.chu);
    if (phuHop > 0.3) ketQua.push({ ...m, diem });
  }
  return ketQua.sort((a, b) => b.diem - a.diem).slice(0, soLuong);
}

// Đọc bảng giá dạng markdown "| Mã | Tên | Đơn vị | Giá |"
export function docBangGia(md) {
  const out = [];
  for (const l of md.split("\n")) {
    const m = l.match(/^\|\s*(\d+)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/);
    if (m) out.push({ ma: m[1], ten: m[2], donVi: m[3], gia: m[4] });
  }
  return out;
}

// Tách tin nhắn thành từng dòng hàng, mỗi dòng lấy vài món gần đúng
export function goiYChoTinNhan(chiMuc, text) {
  const dong = text
    .split(/\n|;|(?:^|\s)-\s+/)
    .map((l) => l.replace(/^[\s\-•*+\d.)]+(?=\D)/, "").trim())
    .filter((l) => l.length >= 2 && /\p{L}/u.test(l) && !/^\[Siêu thị/.test(l));
  const goiY = [];
  for (const l of dong.slice(0, 40)) {
    // bỏ phần số lượng/ghi chú cuối dòng để so tên cho chuẩn
    const ten = l.replace(/\(.*?\)/g, " ").replace(/[:：]\s*\d.*$/, "").replace(/\s\d+([.,]\d+)?\s*(m|mét|met|cái|cai|cuộn|cuon|bộ|bo|cây|cay|hộp|hop|chai|tuýp|tuyp|hủ|hu|kg|sợi|soi)?\s*$/iu, "");
    const ds = timGanDung(chiMuc, ten);
    if (ds.length) goiY.push({ dong: l, ds });
  }
  return goiY;
}

export function vanBanGoiY(goiY) {
  if (!goiY.length) return "";
  return [
    "[Gợi ý tự động: các món trong bảng giá gần giống với từng dòng khách ghi, xếp từ giống nhất. Dùng để tra cho đúng; vẫn phải tự xét nghĩa]",
    ...goiY.map((g) => `- "${g.dong}" → ${g.ds.map((m) => `${m.ten} (${m.donVi}, ${m.gia})`).join(" | ")}`),
  ].join("\n");
}
