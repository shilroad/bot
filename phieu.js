// Vẽ phiếu báo giá thành ảnh PNG (satori -> SVG -> resvg -> PNG)
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { readFileSync, existsSync } from "node:fs";

// Font Inter (có đủ dấu tiếng Việt), giấy phép SIL OFL
const font = (file, weight, style = "normal") =>
  ({ name: "Inter", weight, style, data: readFileSync(new URL(`./fonts/${file}`, import.meta.url)) });
const FONTS = [font("Inter-Regular.otf", 400), font("Inter-Bold.otf", 700), font("Inter-Italic.otf", 400, "italic")];

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString("vi-VN")}đ`;
const soLuongText = (q) => String(Math.round(q * 100) / 100).replace(".", ",");

// h("div", style, ...con) -> phần tử cho satori
const h = (type, style, ...children) => {
  const kids = children.flat().filter((c) => c !== null && c !== undefined && c !== false);
  return { type, props: { style: { display: "flex", ...style }, children: kids.length === 1 ? kids[0] : kids } };
};
const t = (text, style = {}) => h("div", { fontSize: 13, color: "#222", flexShrink: 1, ...style }, String(text));
const line = (m = 10) => h("div", { height: 1, backgroundColor: "#E0E0E0", marginTop: m, marginBottom: 2 });

const logoCache = new Map();
function logoData(file) {
  if (!file) return null;
  if (!logoCache.has(file)) {
    const p = new URL(`./logo/${file}`, import.meta.url);
    logoCache.set(file, existsSync(p) ? `data:image/png;base64,${readFileSync(p).toString("base64")}` : null);
  }
  return logoCache.get(file);
}

const W = 440;

export async function renderPhieu({ items, hienTong, loiNhan, sieuThi, noiDungSuaChua, nhanVien, logo }) {
  const shown = items.slice(0, 40);
  const tien = (it) => (Number(it.soLuong) || 0) * (Number(it.donGia) || 0);
  const tong = shown.reduce((s, it) => s + tien(it), 0);
  const logoSrc = logo ? logoData(logo.file) : null;

  let logoEl = null;
  if (logoSrc) {
    const hh = 40, w = Math.min(150, Math.round((hh * logo.ratioW) / logo.ratioH));
    logoEl = { type: "img", props: { src: logoSrc, width: w, height: hh, style: { width: w, height: hh, objectFit: "contain" } } };
  }
  const header = h("div", { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    h("div", { flexDirection: "column" },
      t("BÁO GIÁ VẬT TƯ", { fontSize: 20, fontWeight: 700, color: "#1B5E20" }),
      t("Ý Ngọc", { color: "#888" })),
    logoEl,
  );

  const rows = shown.map((it, i) =>
    h("div", { flexDirection: "column", paddingTop: 9 },
      t(`${i + 1}. ${it.ten}`, { fontWeight: 700 }),
      h("div", { flexDirection: "row", justifyContent: "space-between" },
        t(`${soLuongText(Number(it.soLuong) || 0)} ${it.donVi} x ${vnd(it.donGia)}`, { color: "#666" }),
        hienTong ? t(vnd(tien(it))) : null),
      String(it.ghiChu ?? "").trim()
        ? t(`Ghi chú: ${String(it.ghiChu).trim().slice(0, 200)}`, { color: "#E65100", fontStyle: "italic", marginTop: 2 })
        : null,
    ));

  const tree = h("div", { width: W, boxSizing: "border-box", flexDirection: "column", backgroundColor: "#FFFFFF", padding: 20, fontFamily: "Inter" },
    header,
    sieuThi ? t(`Siêu thị: ${sieuThi}`, { fontWeight: 700, color: "#1565C0", marginTop: 6 }) : null,
    nhanVien ? t(`Nhân viên: ${nhanVien}`, { fontWeight: 700, color: "#37474F", marginTop: 3 }) : null,
    noiDungSuaChua
      ? h("div", { flexDirection: "column", marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: "#FFF8E1", border: "1px solid #FFB300" },
          t("NỘI DUNG SỬA CHỮA", { fontWeight: 700, color: "#E65100" }),
          ...noiDungSuaChua.split("\n").filter(Boolean).map((l) => t(l, { color: "#4E342E", marginTop: 3 })))
      : null,
    line(),
    ...rows,
    hienTong ? line(12) : null,
    hienTong
      ? h("div", { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
          t("TỔNG CỘNG", { fontSize: 16, fontWeight: 700 }),
          t(vnd(tong), { fontSize: 18, fontWeight: 700, color: "#C62828" }))
      : null,
    loiNhan ? line(12) : null,
    loiNhan ? t(loiNhan, { color: "#444", marginTop: 8, lineHeight: 1.4 }) : null,
  );

  const svg = await satori(tree, { width: W, fonts: FONTS });
  return new Resvg(svg, { fitTo: { mode: "width", value: W * 2.5 }, background: "#FFFFFF" }).render().asPng();
}
