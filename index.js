// Bot LINE tự trả lời báo giá bằng Gemini
// Các khóa bí mật đọc từ biến môi trường, KHÔNG ghi thẳng vào mã.
import express from "express";
import { readFileSync } from "node:fs";
import { messagingApi, middleware } from "@line/bot-sdk";
import { GoogleGenAI } from "@google/genai";

const {
  LINE_CHANNEL_SECRET,
  LINE_CHANNEL_ACCESS_TOKEN,
  GEMINI_API_KEY,
  GEMINI_MODEL = "gemini-3.8-flash",
  PORT = 3000,
} = process.env;

for (const [k, v] of Object.entries({ LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN, GEMINI_API_KEY })) {
  if (!v) {
    console.error(`Thiếu biến môi trường ${k}`);
    process.exit(1);
  }
}

// Bảng giá và lời dặn cho bot: sửa 2 file này là bot đổi cách trả lời
const BANG_GIA = readFileSync(new URL("./bang-gia.md", import.meta.url), "utf8");
const LOI_DAN = readFileSync(new URL("./loi-dan-bot.md", import.meta.url), "utf8");
const SYSTEM_PROMPT = `${LOI_DAN}\n\n===== BẢNG GIÁ =====\n${BANG_GIA}`;

const line = new messagingApi.MessagingApiClient({ channelAccessToken: LINE_CHANNEL_ACCESS_TOKEN });
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// Nhớ vài lượt chat gần nhất của từng khách (mất khi server khởi động lại)
const history = new Map();
const MAX_TURNS = 10;

async function askGemini(userId, text) {
  const turns = history.get(userId) ?? [];
  turns.push({ role: "user", parts: [{ text }] });
  const res = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: turns,
    config: { systemInstruction: SYSTEM_PROMPT, temperature: 0.3 },
  });
  const answer = (res.text ?? "").trim() || "Dạ, Ý Ngọc sẽ phản hồi bạn sớm nhất ạ.";
  turns.push({ role: "model", parts: [{ text: answer }] });
  history.set(userId, turns.slice(-MAX_TURNS * 2));
  return answer;
}

async function handleEvent(event) {
  if (event.type !== "message" || event.message.type !== "text") return;
  const userId = event.source.userId ?? event.source.groupId ?? "anon";
  let answer;
  try {
    answer = await askGemini(userId, event.message.text);
  } catch (err) {
    console.error("Lỗi Gemini:", err?.message ?? err);
    answer = "Dạ xin lỗi, hệ thống đang bận. Bạn vui lòng nhắn lại sau ít phút hoặc để lại số điện thoại để Ý Ngọc liên hệ ạ.";
  }
  // LINE giới hạn 5000 ký tự mỗi tin
  await line.replyMessage({
    replyToken: event.replyToken,
    messages: [{ type: "text", text: answer.slice(0, 4900) }],
  });
}

const app = express();
app.get("/", (_req, res) => res.send("Bot đang chạy"));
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

app.listen(PORT, () => console.log(`Bot chạy ở cổng ${PORT}, model ${GEMINI_MODEL}`));
