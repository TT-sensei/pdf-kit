/* ファイル工房 - ブラウザ内完結のPDF・画像ツール
   外部API・キー・課金なし。ファイルは外部へ送信しない。
   ライブラリは vendor/ に自前配置（オフライン対応）。 */
import * as pdfjsLib from "../vendor/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;

const { PDFDocument, StandardFonts, rgb, degrees } = window.PDFLib;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- 小道具 ---------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
const baseName = (name) => name.replace(/\.[^.]+$/, "");
const extOf = (name) => (name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._timer); toast._timer = setTimeout(() => { t.hidden = true; }, 3400);
}
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 容量不足時は黙って諦める */ } },
};

/* ページ範囲 "1-5,8,10-" → 0始まりindex配列 */
function parseRange(spec, total) {
  if (!spec || !String(spec).trim()) return Array.from({ length: total }, (_, i) => i);
  const out = [];
  for (const part of String(spec).split(/[,、\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)?\s*[-~〜]\s*(\d+)?$/);
    if (m) {
      const from = m[1] ? +m[1] : 1, to = m[2] ? +m[2] : total;
      for (let p = from; p <= to; p++) if (p >= 1 && p <= total) out.push(p - 1);
    } else if (/^\d+$/.test(part)) {
      const p = +part; if (p >= 1 && p <= total) out.push(p - 1);
    }
  }
  return [...new Set(out)];
}
function parseOrder(spec, total) {
  const picked = [];
  for (const part of String(spec || "").split(/[,、\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*[-~〜]\s*(\d+)$/);
    if (m) { const a = +m[1], b = +m[2], step = a <= b ? 1 : -1; for (let p = a; step > 0 ? p <= b : p >= b; p += step) if (p >= 1 && p <= total && !picked.includes(p - 1)) picked.push(p - 1); }
    else if (/^\d+$/.test(part)) { const p = +part; if (p >= 1 && p <= total && !picked.includes(p - 1)) picked.push(p - 1); }
  }
  for (let i = 0; i < total; i++) if (!picked.includes(i)) picked.push(i);
  return picked;
}

/* ---------- ツール定義 ---------- */
const F = {
  range: { key: "range", label: "ページ範囲", type: "text", placeholder: "全ページ（例：1-5,8）", help: "空欄なら全ページです。" },
  format: { key: "format", label: "画像の形式", type: "select", options: [["png", "PNG（きれい）"], ["jpg", "JPG（軽い）"], ["webp", "WebP（もっと軽い）"]] },
  scale: { key: "scale", label: "解像度", type: "select", options: [["1", "標準（72dpi）"], ["1.5", "少し高め（108dpi）"], ["2", "高精細（144dpi）"], ["3", "印刷用（216dpi）"], ["4.17", "最高画質（300dpi）"]] },
  quality: { key: "quality", label: "画質", type: "range", min: 30, max: 100, step: 1, unit: "%" },
};
const TOOLS = [
  { id: "recipe", icon: "流れ", iconClass: "gold", name: "まとめて加工（レシピ）", desc: "結合・回転・ページ番号・軽量化などを好きな順に並べて、保存して繰り返し使えます。", kind: "pdf", keywords: "まとめて レシピ 流れ 一括 配布" },
  { id: "pdf-image", icon: "PDF→画", name: "PDF → 画像", desc: "PDFの各ページをPNG・JPG・WebPに変換します。白紙ページは自動で見つけて外せます。", kind: "pdf", keywords: "画像 png jpg webp 変換 ページ" },
  { id: "extract", icon: "抽出", name: "PDF → 画像・テキスト抽出", desc: "PDFからページ画像と文字を取り出します。", kind: "pdf", keywords: "抽出 テキスト 文字 取り出す" },
  { id: "image-finish", icon: "写真", iconClass: "image", name: "画像の仕上げ・変換", desc: "切り抜き・明るさ・白黒・回転・大きさ変更をして、JPG・PNG・WebPに変換します。学級通信の写真の下ごしらえに。", kind: "image", keywords: "写真 画像 webp jpg png 切り抜き 明るさ 白黒 リサイズ 軽く" },
  { id: "image-pdf", icon: "画→PDF", name: "画像 → PDF", desc: "画像をまとめて1つのPDFにします。余白と収め方を選べます。", kind: "image", keywords: "画像 pdf まとめる 写真" },
  { id: "pdf-merge", icon: "結合", name: "PDFを結合", desc: "複数のPDFを1つにまとめます。ファイル名をしおりにできます。", kind: "pdf", keywords: "結合 まとめる 合冊 しおり" },
  { id: "pdf-split", icon: "分割", name: "PDFを分割", desc: "ページごと・何ページごと・範囲ごとに分けます。", kind: "pdf", keywords: "分割 分ける ページごと" },
  { id: "rotate", icon: "回転", name: "PDFを回転", desc: "ページの向きを90°単位で変えます。", kind: "pdf", keywords: "回転 向き 横 縦" },
  { id: "nup", icon: "2→1", name: "2・4ページ → 1枚", desc: "複数ページを1枚にまとめて印刷しやすくします。", kind: "pdf", keywords: "面付け 2ページ 4ページ 印刷 まとめる" },
  { id: "organize", icon: "整理", name: "PDF整理", desc: "ページのサムネイルを見ながら、並べ替え・削除・抽出ができます。", kind: "pdf", single: true, keywords: "整理 並べ替え 削除 抽出 ページ" },
  { id: "text", icon: "Aa", name: "PDFに文字を入れる", desc: "日本語の文字をページに重ねます。位置・色・大きさを選べます。", kind: "pdf", keywords: "文字 入れる 追加 日本語" },
  { id: "page-numbers", icon: "1/2", name: "ページ番号を追加", desc: "ページ番号と総ページ数を入れます。", kind: "pdf", keywords: "ページ番号 番号 フッター" },
  { id: "stamp", icon: "印", iconClass: "gold", name: "スタンプ・日付・透かし", desc: "「確認済」「○年○組」などのスタンプ、日付印、薄い透かしを全ページに入れます。", kind: "pdf", keywords: "スタンプ 日付 透かし 確認済 印" },
  { id: "print-finish", icon: "印刷", name: "印刷向け仕上げ", desc: "余白を足す、白黒にする、濃くする、A4に収め直す。プリントの原本づくりに。", kind: "pdf", keywords: "印刷 余白 白黒 濃さ a4 プリント" },
  { id: "compress", icon: "軽量", name: "PDFを軽量化", desc: "PDFの容量を小さくします。画質を選べます。", kind: "pdf", keywords: "軽量化 容量 小さく 圧縮" },
  { id: "metadata", icon: "情報", name: "PDF情報の編集・削除", desc: "タイトル・作成者などの情報を書き換えたり消したりします。外へ出す資料の仕上げに。", kind: "pdf", keywords: "情報 メタデータ タイトル 作成者 消す" },
  { id: "password", icon: "鍵", iconClass: "gold", name: "パスワード設定・解除", desc: "PDFに開くためのパスワードを付けたり、外したりします。", kind: "pdf", keywords: "パスワード 鍵 保護 解除 暗号" },
  { id: "signature", icon: "署名", iconClass: "gold", name: "署名・はんこを貼る", desc: "手書きの署名や、はんこの画像をPDFに貼ります。正式な電子署名ではありません。", kind: "pdf", keywords: "署名 はんこ 押印 サイン" },
];
const toolById = (id) => TOOLS.find((t) => t.id === id);

const SETTINGS_SCHEMA = {
  "pdf-image": [F.format, F.scale, F.range,
    { key: "skipBlank", label: "白紙ページを自動で外す", type: "checkbox", help: "ほぼ真っ白なページを見つけて出力しません。" }],
  "extract": [
    { key: "mode", label: "取り出すもの", type: "select", options: [["both", "画像とテキスト"], ["image", "画像だけ"], ["text", "テキストだけ"]] },
    F.scale, F.range],
  "image-finish": [
    { key: "format", label: "変換先の形式", type: "select", options: [["webp", "WebP（軽い）"], ["jpg", "JPG"], ["png", "PNG"]] },
    { key: "quality", label: "画質", type: "range", min: 30, max: 100, step: 1, unit: "%" },
    { key: "maxEdge", label: "長辺の最大サイズ（px）", type: "number", min: 0, max: 8000, help: "0なら元の大きさのままです。Web用は1600くらいが目安です。" },
    { key: "crop", label: "切り抜き（中央）", type: "select", options: [["none", "切り抜かない"], ["1:1", "正方形 1:1"], ["4:3", "4:3"], ["3:4", "3:4（縦）"], ["16:9", "16:9（横長）"], ["3:2", "3:2"]] },
    { key: "brightness", label: "明るさ", type: "range", min: -60, max: 60, step: 1 },
    { key: "contrast", label: "コントラスト", type: "range", min: -60, max: 60, step: 1 },
    { key: "grayscale", label: "白黒にする", type: "checkbox" },
    { key: "rotate", label: "回転", type: "select", options: [["0", "回転しない"], ["90", "右へ90°"], ["180", "180°"], ["270", "左へ90°"]] }],
  "image-pdf": [
    { key: "paper", label: "用紙", type: "select", options: [["a4", "A4縦"], ["a4l", "A4横"], ["auto", "画像の向きに合わせる"], ["fit", "画像の大きさに合わせる"]] },
    { key: "margin", label: "余白（mm）", type: "range", min: 0, max: 30, step: 1, unit: "mm" },
    { key: "fitMode", label: "収め方", type: "select", options: [["contain", "全体が入るように縮める"], ["cover", "用紙いっぱいに広げる（はみ出しは切る）"]] }],
  "pdf-merge": [
    { key: "bookmarks", label: "ファイル名をしおりにする", type: "checkbox", help: "結合後のPDFで、元のファイルの先頭へすぐ飛べるようになります。" }],
  "pdf-split": [
    { key: "mode", label: "分け方", type: "select", options: [["each", "1ページずつ"], ["every", "何ページごと"], ["ranges", "範囲ごと（カンマで区切る）"]] },
    { key: "every", label: "何ページごと（上の選択が該当するとき）", type: "number", min: 1, max: 999 },
    { key: "ranges", label: "範囲（例：1-3,4-6,7-）", type: "text", placeholder: "1-3,4-6" }],
  "rotate": [
    { key: "angle", label: "回転する角度", type: "select", options: [["90", "右へ90°"], ["180", "180°"], ["270", "左へ90°"]] },
    F.range],
  "nup": [
    { key: "count", label: "1枚にまとめるページ数", type: "select", options: [["2", "2ページ → 1枚"], ["4", "4ページ → 1枚"]] },
    { key: "direction", label: "並べ方", type: "select", options: [["vertical", "縦に並べる"], ["horizontal", "横に並べる"]] },
    { key: "paper", label: "用紙の向き", type: "select", options: [["portrait", "A4 縦"], ["landscape", "A4 横"]] }],
  "organize": [
    { key: "mode", label: "出力", type: "select", options: [["keep", "残したページで1つのPDF"], ["each", "残したページを1ページずつ分ける"]] }],
  "text": [
    { key: "text", label: "入れる文字", type: "text", placeholder: "例：6年 社会科資料" },
    { key: "position", label: "位置", type: "select", options: [["bottom-left", "左下"], ["bottom-center", "中央下"], ["bottom-right", "右下"], ["top-left", "左上"], ["top-center", "中央上"], ["top-right", "右上"]] },
    { key: "size", label: "文字の大きさ", type: "range", min: 8, max: 48, step: 1, unit: "pt" },
    { key: "color", label: "文字の色", type: "color" },
    F.range],
  "page-numbers": [
    { key: "start", label: "開始番号", type: "number", min: 1, max: 999999 },
    { key: "position", label: "位置", type: "select", options: [["center", "中央下"], ["right", "右下"], ["left", "左下"], ["top-center", "中央上"], ["top-right", "右上"], ["top-left", "左上"]] },
    { key: "style", label: "書き方", type: "select", options: [["n-total", "1 / 10"], ["n", "1"], ["dash", "- 1 -"], ["page", "1ページ"]] },
    { key: "size", label: "文字の大きさ", type: "range", min: 8, max: 28, step: 1, unit: "pt" },
    { key: "skipFirst", label: "1ページ目には入れない（表紙用）", type: "checkbox" }],
  "stamp": [
    { key: "mode", label: "種類", type: "select", options: [["stamp", "スタンプ（枠付き）"], ["date", "日付印"], ["watermark", "透かし（斜め・薄く）"]] },
    { key: "text", label: "文字", type: "text", placeholder: "例：確認済" },
    { key: "position", label: "位置（透かし以外）", type: "select", options: [["top-right", "右上"], ["top-left", "左上"], ["bottom-right", "右下"], ["bottom-left", "左下"], ["center", "中央"]] },
    { key: "color", label: "色", type: "color" },
    { key: "size", label: "大きさ", type: "range", min: 12, max: 72, step: 1, unit: "pt" },
    F.range],
  "print-finish": [
    { key: "marginMm", label: "足す余白（mm）", type: "range", min: 0, max: 40, step: 1, unit: "mm", help: "ページを少し縮めて周りに余白を作ります。書き込み欄づくりに。" },
    { key: "paper", label: "用紙", type: "select", options: [["same", "元の大きさのまま"], ["a4", "A4に収め直す"], ["a4l", "A4横に収め直す"]] },
    { key: "grayscale", label: "白黒にする", type: "checkbox", help: "白黒化・濃さ調整をすると、ページは画像になります（文字の選択・検索はできなくなります）。" },
    { key: "darkness", label: "濃さ調整", type: "range", min: -40, max: 60, step: 1, help: "0なら調整しません。薄いプリントは＋側へ。" }],
  "compress": [
    { key: "level", label: "軽量化の強さ", type: "select", options: [["light", "軽く（画質優先）"], ["standard", "標準"], ["strong", "強く（容量優先）"]] },
    { key: "rasterize", label: "ページを画像化して小さくする", type: "checkbox", help: "写真の多いPDFで効きます。文字の選択・検索はできなくなります。外すと、構造の整理だけを行います。" }],
  "metadata": [
    { key: "mode", label: "やること", type: "select", options: [["clear", "情報を全部消す"], ["edit", "情報を書き換える"]] },
    { key: "title", label: "タイトル", type: "text" },
    { key: "author", label: "作成者", type: "text" },
    { key: "subject", label: "件名", type: "text" },
    { key: "keywords", label: "キーワード（カンマ区切り）", type: "text" }],
  "password": [
    { key: "mode", label: "やること", type: "select", options: [["set", "パスワードを付ける"], ["remove", "パスワードを外す"]] },
    { key: "password", label: "パスワード", type: "password", help: "付ける場合は新しいパスワード、外す場合は今のパスワードを入れてください。パスワードは保存されません。" },
    { key: "ownerPassword", label: "管理用パスワード（任意）", type: "password", help: "空欄なら上のパスワードと同じにします。" },
    { key: "allowPrint", label: "印刷を許可する", type: "checkbox" },
    { key: "allowCopy", label: "文字のコピーを許可する", type: "checkbox" }],
  "signature": [
    { key: "position", label: "貼る位置", type: "select", options: [["bottom-right", "右下"], ["bottom-left", "左下"], ["bottom-center", "中央下"], ["top-right", "右上"], ["center", "中央"]] },
    { key: "widthMm", label: "横幅（mm）", type: "range", min: 15, max: 90, step: 1, unit: "mm" },
    { key: "pages", label: "貼るページ", type: "select", options: [["last", "最後のページ"], ["first", "最初のページ"], ["all", "全ページ"]] }],
  "recipe": [],
};
const DEFAULTS = {
  "pdf-image": { format: "png", scale: "2", range: "", skipBlank: false },
  "extract": { mode: "both", scale: "2", range: "" },
  "image-finish": { format: "webp", quality: 82, maxEdge: 1600, crop: "none", brightness: 0, contrast: 0, grayscale: false, rotate: "0" },
  "image-pdf": { paper: "a4", margin: 10, fitMode: "contain" },
  "pdf-merge": { bookmarks: true },
  "pdf-split": { mode: "each", every: 2, ranges: "" },
  "rotate": { angle: "90", range: "" },
  "nup": { count: "2", direction: "vertical", paper: "portrait" },
  "organize": { mode: "keep" },
  "text": { text: "", position: "bottom-left", size: 14, color: "#1d2733", range: "" },
  "page-numbers": { start: 1, position: "center", style: "n-total", size: 11, skipFirst: false },
  "stamp": { mode: "stamp", text: "確認済", position: "top-right", color: "#c0392b", size: 28, range: "" },
  "print-finish": { marginMm: 10, paper: "same", grayscale: false, darkness: 0 },
  "compress": { level: "standard", rasterize: true },
  "metadata": { mode: "clear", title: "", author: "", subject: "", keywords: "" },
  "password": { mode: "set", password: "", ownerPassword: "", allowPrint: true, allowCopy: false },
  "signature": { position: "bottom-right", widthMm: 40, pages: "last" },
  "recipe": {},
};
const NAMING_SCHEMA = [
  { key: "prefix", label: "名前の前に付ける言葉", type: "text", placeholder: "例：学級通信_" },
  { key: "date", label: "日付を付ける", type: "checkbox" },
  { key: "sequence", label: "連番を付ける（001、002…）", type: "checkbox" },
];

/* ---------- 状態 ---------- */
const S = {
  tool: null,
  files: [],           // {id,file,name,size,kind,pages,pageSize,encrypted,thumb}
  settings: {},
  naming: store.get("pdfkit.naming.v2", { prefix: "", date: false, sequence: false }),
  results: [],         // {blob,name}
  running: false,
  cancelled: false,
  organizePages: [],   // {srcIndex, removed, thumb}
  recipeSteps: [],
  signatureImage: null, // Blob
};
let fileSeq = 0;

function outputName(base, ext, index = 0, total = 1) {
  let name = (S.naming.prefix || "") + base;
  if (S.naming.date) name += "_" + todayStr();
  if (S.naming.sequence || total > 1) name += "_" + String(index + 1).padStart(3, "0");
  return name.replace(/[\\/:*?"<>|]/g, "_") + "." + ext;
}

/* ---------- ホーム ---------- */
function renderHome() {
  const recent = store.get("pdfkit.recent.v2", []);
  const ordered = [...TOOLS].sort((a, b) => {
    const ia = recent.indexOf(a.id), ib = recent.indexOf(b.id);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });
  const q = $("#tool-search").value.trim().toLowerCase();
  const shown = ordered.filter((t) => !q || (t.name + t.desc + t.keywords).toLowerCase().includes(q));
  $("#tool-grid").innerHTML = shown.map((t) => `
    <button class="tool-card" type="button" data-tool="${t.id}">
      <span class="tool-icon ${t.iconClass || ""}">${esc(t.icon)}</span>
      <span><strong>${esc(t.name)}</strong><small>${esc(t.desc)}</small></span>
      <span class="arrow" aria-hidden="true">›</span>
    </button>`).join("");
  $("#tool-search-count").textContent = shown.length + "件の機能";
  $("#tool-search-empty").hidden = shown.length > 0;
  $$("#tool-grid [data-tool]").forEach((b) => b.addEventListener("click", () => openTool(b.dataset.tool)));
  renderHistory();
}
$("#tool-search").addEventListener("input", renderHome);

/* ---------- 履歴（明示的に選んだときだけ、IndexedDB） ---------- */
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("pdfkit-history", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function historyAdd(items) {
  const db = await idb();
  const tx = db.transaction("files", "readwrite");
  for (const it of items) tx.objectStore("files").add({ name: it.name, type: it.file.type, blob: it.file, at: Date.now() });
  return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}
async function historyList() {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = db.transaction("files").objectStore("files").getAll();
    req.onsuccess = () => res(req.result.sort((a, b) => b.at - a.at));
    req.onerror = () => rej(req.error);
  });
}
async function renderHistory() {
  let list = [];
  try { list = await historyList(); } catch { /* 使えない環境では出さない */ }
  $("#history-panel").hidden = list.length === 0;
  $("#history-list").innerHTML = list.map((h) => `
    <div class="history-row">
      <div><strong>${esc(h.name)}</strong><small>${fmtSize(h.blob.size)} ・ ${new Date(h.at).toLocaleString("ja-JP")}</small></div>
      <div class="file-actions">
        <button class="secondary-button small" type="button" data-hist-use="${h.id}">使う</button>
        <button class="icon-button danger" type="button" data-hist-del="${h.id}" aria-label="履歴から消す">✕</button>
      </div>
    </div>`).join("");
  $$("[data-hist-use]").forEach((b) => b.addEventListener("click", async () => {
    const item = (await historyList()).find((h) => h.id === +b.dataset.histUse);
    if (!item) return;
    const kind = item.type === "application/pdf" || item.name.toLowerCase().endsWith(".pdf") ? "pdf" : "image";
    const tool = kind === "pdf" ? "pdf-merge" : "image-finish";
    openTool(tool);
    await addFiles([new File([item.blob], item.name, { type: item.type })]);
    toast("履歴のファイルを入れました。使う機能は上から選び直せます。");
  }));
  $$("[data-hist-del]").forEach((b) => b.addEventListener("click", async () => {
    const db = await idb();
    db.transaction("files", "readwrite").objectStore("files").delete(+b.dataset.histDel);
    setTimeout(renderHistory, 150);
  }));
}
$("#history-clear").addEventListener("click", async () => {
  const db = await idb();
  db.transaction("files", "readwrite").objectStore("files").clear();
  setTimeout(renderHistory, 150);
  toast("履歴を全部消しました。");
});

/* ---------- ツール画面 ---------- */
function openTool(id) {
  const tool = toolById(id);
  if (!tool) return;
  S.tool = tool;
  S.files = []; S.results = []; S.organizePages = []; S.signatureImage = null;
  const saved = store.get("pdfkit.settings.v2", {});
  S.settings = { ...DEFAULTS[id], ...(saved[id] || {}) };
  if (id === "password") { S.settings.password = ""; S.settings.ownerPassword = ""; }
  const recent = store.get("pdfkit.recent.v2", []).filter((r) => r !== id);
  recent.unshift(id);
  store.set("pdfkit.recent.v2", recent.slice(0, 8));

  $("#home-view").hidden = true;
  $("#tool-view").hidden = false;
  $("#tool-title").textContent = tool.name;
  $("#tool-desc").textContent = tool.desc;
  $("#tool-eyebrow").textContent = tool.kind === "pdf" ? "PDFのツール" : "画像のツール";
  $("#file-hint").textContent = tool.kind === "pdf"
    ? (tool.single ? "PDFを1つ入れてください" : "PDFを選択してください（複数可）")
    : "画像を選択してください（複数可）";
  $("#file-input").accept = tool.kind === "pdf" ? "application/pdf,.pdf" : "image/*";
  $("#keep-history").checked = false;
  $("#result-panel").hidden = true;
  $("#error-panel").hidden = true;
  $("#progress-panel").hidden = true;
  $("#organize-panel").hidden = true;
  $("#recipe-panel").hidden = id !== "recipe";
  $("#signature-panel").hidden = id !== "signature";
  if (id === "recipe") initRecipe();
  if (id === "signature") initSignaturePad();
  renderFiles();
  renderSettings();
  window.scrollTo({ top: 0 });
}
function goHome() {
  $("#tool-view").hidden = true;
  $("#home-view").hidden = false;
  S.tool = null; S.files = [];
  renderHome();
  window.scrollTo({ top: 0 });
}
$("#back-home").addEventListener("click", goHome);
$("#brand-home").addEventListener("click", goHome);

/* ---------- ファイルの追加（積み上がる） ---------- */
async function inspectFile(file) {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const item = { id: ++fileSeq, file, name: file.name, size: file.size, kind: isPdf ? "pdf" : "image", pages: null, pageSize: null, encrypted: false, thumb: null };
  if (isPdf) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      item.pages = doc.getPageCount();
      item.encrypted = !!doc.isEncrypted;
      if (item.pages > 0) {
        const { width, height } = doc.getPage(0).getSize();
        item.pageSize = `${Math.round(width / 2.83465)}×${Math.round(height / 2.83465)}mm`;
      }
    } catch { item.pages = null; }
  } else {
    item.thumb = URL.createObjectURL(file);
    try {
      const bmp = await createImageBitmap(file);
      item.pageSize = `${bmp.width}×${bmp.height}px`;
      bmp.close();
    } catch { /* 読めない画像は実行時に知らせる */ }
  }
  return item;
}
async function addFiles(fileList) {
  if (!S.tool) return;
  const incoming = [...fileList];
  if (!incoming.length) return;
  const wantPdf = S.tool.kind === "pdf";
  let skippedType = 0, skippedDup = 0;
  const accepted = [];
  for (const f of incoming) {
    const isPdf = f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
    const isImage = f.type.startsWith("image/");
    if (wantPdf ? !isPdf : !isImage) { skippedType++; continue; }
    if (S.files.some((x) => x.name === f.name && x.size === f.size) || accepted.some((x) => x.name === f.name && x.size === f.size)) { skippedDup++; continue; }
    accepted.push(f);
  }
  if (S.tool.single && accepted.length) {
    if (S.files.length) toast("このツールは1つずつです。前のファイルと入れ替えました。");
    S.files = [];
    accepted.splice(1);
  }
  for (const f of accepted) S.files.push(await inspectFile(f));
  renderFiles();
  if (S.tool.id === "organize" && S.files.length) await buildOrganize();
  const notes = [];
  if (accepted.length) notes.push(`${accepted.length}件を追加しました（合計${S.files.length}件）`);
  if (skippedDup) notes.push(`同じファイル${skippedDup}件は入れませんでした`);
  if (skippedType) notes.push(`対応していない形式${skippedType}件を除きました`);
  if (notes.length) toast(notes.join("。"));
}
function renderFiles() {
  const panel = $("#files-panel");
  panel.hidden = S.files.length === 0;
  $("#settings-panel").hidden = S.files.length === 0;
  const totalSize = S.files.reduce((a, f) => a + f.size, 0);
  const totalPages = S.files.reduce((a, f) => a + (f.pages || 0), 0);
  $("#files-summary").textContent = S.files.length
    ? `（${S.files.length}件・合計${fmtSize(totalSize)}${totalPages ? `・${totalPages}ページ` : ""}）` : "";
  $("#files-list").innerHTML = S.files.map((f, i) => `
    <div class="file-row" tabindex="0" data-file-row="${f.id}" aria-label="${esc(f.name)}。上下キーで順番を変えられます">
      <div class="file-thumb">${f.thumb ? `<img src="${f.thumb}" alt="">` : (f.kind === "pdf" ? "PDF" : "IMG")}</div>
      <div class="file-main">
        <strong>${i + 1}. ${esc(f.name)}</strong>
        <small>${fmtSize(f.size)}${f.pages != null ? ` ・ ${f.pages}ページ` : ""}${f.pageSize ? ` ・ ${esc(f.pageSize)}` : ""}${f.encrypted ? " ・ 🔒パスワード付き" : ""}${f.kind === "pdf" && f.pages == null ? " ・ 読み取りに失敗（壊れている可能性）" : ""}</small>
      </div>
      <div class="file-actions">
        <button class="icon-button" type="button" data-move="-1" data-id="${f.id}" ${i === 0 ? "disabled" : ""} aria-label="上へ">↑</button>
        <button class="icon-button" type="button" data-move="1" data-id="${f.id}" ${i === S.files.length - 1 ? "disabled" : ""} aria-label="下へ">↓</button>
        <button class="icon-button danger" type="button" data-remove="${f.id}" aria-label="外す">✕</button>
      </div>
    </div>`).join("");
  $$("#files-list [data-move]").forEach((b) => b.addEventListener("click", () => moveFile(+b.dataset.id, +b.dataset.move)));
  $$("#files-list [data-remove]").forEach((b) => b.addEventListener("click", () => {
    S.files = S.files.filter((f) => f.id !== +b.dataset.remove);
    renderFiles();
    if (S.tool?.id === "organize") { S.organizePages = []; $("#organize-panel").hidden = true; }
  }));
  $$("#files-list [data-file-row]").forEach((row) => row.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); moveFile(+row.dataset.fileRow, -1, true); }
    if (e.key === "ArrowDown") { e.preventDefault(); moveFile(+row.dataset.fileRow, 1, true); }
  }));
}
function moveFile(id, dir, refocus = false) {
  const i = S.files.findIndex((f) => f.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= S.files.length) return;
  [S.files[i], S.files[j]] = [S.files[j], S.files[i]];
  renderFiles();
  if (refocus) $(`[data-file-row="${id}"]`)?.focus();
}
$("#file-button").addEventListener("click", (e) => { e.stopPropagation(); $("#file-input").click(); });
$("#add-more").addEventListener("click", () => $("#file-input").click());
$("#clear-files").addEventListener("click", () => { S.files = []; S.organizePages = []; $("#organize-panel").hidden = true; renderFiles(); });
$("#file-input").addEventListener("change", async (e) => { await addFiles(e.target.files); e.target.value = ""; });
const dropZone = $("#drop-zone");
dropZone.addEventListener("click", () => $("#file-input").click());
dropZone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#file-input").click(); } });
for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, (e) => { e.preventDefault(); if (S.tool) dropZone.classList.add("dragging"); });
for (const ev of ["dragleave", "drop"]) document.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove("dragging"); });
document.addEventListener("drop", async (e) => { if (S.tool && e.dataTransfer?.files?.length) await addFiles(e.dataTransfer.files); });
document.addEventListener("paste", async (e) => {
  if (!S.tool) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); await addFiles(files); }
});
window.addEventListener("beforeunload", (e) => {
  if (S.running || S.files.length) { e.preventDefault(); e.returnValue = ""; }
});

/* ---------- 設定フォーム・プリセット ---------- */
function fieldHtml(f, value) {
  const id = "set-" + f.key;
  if (f.type === "checkbox") return `
    <div class="field check-field"><label><input type="checkbox" id="${id}" data-key="${f.key}" ${value ? "checked" : ""}><span>${esc(f.label)}${f.help ? `<span class="help" style="display:block">${esc(f.help)}</span>` : ""}</span></label></div>`;
  if (f.type === "select") return `
    <div class="field"><label for="${id}">${esc(f.label)}</label>
    <select id="${id}" data-key="${f.key}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    ${f.help ? `<span class="help">${esc(f.help)}</span>` : ""}</div>`;
  if (f.type === "range") return `
    <div class="field"><label for="${id}">${esc(f.label)}：<output id="${id}-out">${esc(value)}${f.unit || ""}</output></label>
    <input type="range" id="${id}" data-key="${f.key}" min="${f.min}" max="${f.max}" step="${f.step || 1}" value="${esc(value)}">
    ${f.help ? `<span class="help">${esc(f.help)}</span>` : ""}</div>`;
  return `
    <div class="field"><label for="${id}">${esc(f.label)}</label>
    <input type="${f.type}" id="${id}" data-key="${f.key}" value="${esc(value ?? "")}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ""} ${f.min != null ? `min="${f.min}"` : ""} ${f.max != null ? `max="${f.max}"` : ""} autocomplete="off">
    ${f.help ? `<span class="help">${esc(f.help)}</span>` : ""}</div>`;
}
function bindForm(container, schema, target, onChange) {
  for (const f of schema) {
    const el = container.querySelector(`[data-key="${f.key}"]`);
    if (!el) continue;
    el.addEventListener("input", () => {
      target[f.key] = f.type === "checkbox" ? el.checked : (f.type === "range" || f.type === "number") ? Number(el.value) : el.value;
      const out = container.querySelector(`#set-${f.key}-out`);
      if (out) out.textContent = el.value + (f.unit || "");
      onChange?.();
    });
  }
}
function saveSettings() {
  const all = store.get("pdfkit.settings.v2", {});
  const copy = { ...S.settings };
  delete copy.password; delete copy.ownerPassword;
  all[S.tool.id] = copy;
  store.set("pdfkit.settings.v2", all);
}
function renderSettings() {
  const schema = SETTINGS_SCHEMA[S.tool.id] || [];
  $("#settings-form").innerHTML = schema.length
    ? schema.map((f) => fieldHtml(f, S.settings[f.key])).join("")
    : `<p class="muted">このツールの設定は、上の「加工の流れ」で決めます。</p>`;
  bindForm($("#settings-form"), schema, S.settings, saveSettings);
  $("#naming-form").innerHTML = NAMING_SCHEMA.map((f) => fieldHtml(f, S.naming[f.key])).join("");
  bindForm($("#naming-form"), NAMING_SCHEMA, S.naming, () => store.set("pdfkit.naming.v2", S.naming));
  renderPresets();
}
function renderPresets() {
  const presets = store.get("pdfkit.presets.v2", []).filter((p) => p.tool === S.tool.id);
  $("#preset-select").innerHTML = `<option value="">プリセットを選ぶ</option>` +
    presets.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join("");
}
$("#preset-select").addEventListener("change", (e) => {
  if (e.target.value === "") return;
  const presets = store.get("pdfkit.presets.v2", []).filter((p) => p.tool === S.tool.id);
  const p = presets[+e.target.value];
  if (!p) return;
  S.settings = { ...DEFAULTS[S.tool.id], ...p.settings };
  if (S.tool.id === "password") { S.settings.password = ""; S.settings.ownerPassword = ""; }
  renderSettings(); saveSettings();
  toast(`プリセット「${p.name}」を読み込みました。`);
});
$("#preset-save").addEventListener("click", () => {
  const name = prompt("プリセット名を入れてください（例：学級通信・軽量）");
  if (!name?.trim()) return;
  const presets = store.get("pdfkit.presets.v2", []);
  const copy = { ...S.settings }; delete copy.password; delete copy.ownerPassword;
  presets.push({ tool: S.tool.id, name: name.trim(), settings: copy });
  store.set("pdfkit.presets.v2", presets);
  renderPresets();
  toast(`プリセット「${name.trim()}」を保存しました。`);
});
$("#preset-delete").addEventListener("click", () => {
  const sel = $("#preset-select");
  if (sel.value === "") { toast("消すプリセットを選んでください。"); return; }
  const mine = store.get("pdfkit.presets.v2", []).filter((p) => p.tool === S.tool.id);
  const target = mine[+sel.value];
  const rest = store.get("pdfkit.presets.v2", []).filter((p) => p !== target && !(p.tool === target.tool && p.name === target.name && JSON.stringify(p.settings) === JSON.stringify(target.settings)));
  store.set("pdfkit.presets.v2", rest);
  renderPresets();
  toast("プリセットを消しました。");
});

/* ---------- PDF描画・変換の部品 ---------- */
async function loadPdfJs(bytes, password) {
  return pdfjsLib.getDocument({ data: bytes.slice(), password: password || undefined }).promise;
}
async function renderPageCanvas(pdf, pageIndex, scale) {
  const page = await pdf.getPage(pageIndex + 1);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}
const canvasBlob = (canvas, type, quality) => new Promise((res) => canvas.toBlob(res, type, quality));
const mimeOf = (fmt) => fmt === "jpg" ? "image/jpeg" : fmt === "webp" ? "image/webp" : "image/png";
function isBlankCanvas(canvas) {
  const w = 48, h = Math.max(1, Math.round(48 * canvas.height / canvas.width));
  const small = document.createElement("canvas"); small.width = w; small.height = h;
  const ctx = small.getContext("2d");
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) dark++;
  }
  return dark / (w * h) < 0.001;
}
async function firstPageThumbUrl(bytes, password) {
  try {
    const pdf = await loadPdfJs(bytes, password);
    const canvas = await renderPageCanvas(pdf, 0, 0.7);
    const blob = await canvasBlob(canvas, "image/jpeg", 0.8);
    await pdf.destroy();
    return URL.createObjectURL(blob);
  } catch { return null; }
}
function textImagePng(text, { size = 14, color = "#1d2733", bold = false, padding = 6 } = {}) {
  const scale = 3;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const font = `${bold ? "800 " : ""}${size * scale}px "Hiragino Kaku Gothic ProN","Yu Gothic UI","Noto Sans JP",sans-serif`;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + padding * 2 * scale;
  canvas.height = Math.ceil(size * 1.5 * scale) + padding * 2 * scale;
  const c2 = canvas.getContext("2d");
  c2.font = font; c2.fillStyle = color; c2.textBaseline = "middle";
  c2.fillText(text, padding * scale, canvas.height / 2);
  return { canvas, widthPt: canvas.width / scale, heightPt: canvas.height / scale };
}
async function embedCanvasPng(doc, canvas) {
  const blob = await canvasBlob(canvas, "image/png");
  return doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
}
function hexRgb(hex) {
  const m = String(hex || "#000000").match(/^#?([0-9a-f]{6})$/i);
  if (!m) return rgb(0, 0, 0);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
function positionXY(pos, pageW, pageH, w, h, margin = 36) {
  const map = {
    "top-left": [margin, pageH - margin - h],
    "top-center": [(pageW - w) / 2, pageH - margin - h],
    "top-right": [pageW - margin - w, pageH - margin - h],
    "bottom-left": [margin, margin],
    "bottom-center": [(pageW - w) / 2, margin],
    "bottom-right": [pageW - margin - w, margin],
    "center": [(pageW - w) / 2, (pageH - h) / 2],
    "left": [margin, margin], "right": [pageW - margin - w, margin],
  };
  return map[pos] || map["bottom-center"];
}

/* ---------- PDF操作（bytes → bytes） ---------- */
async function opMerge(items, { bookmarks }) {
  const out = await PDFDocument.create();
  const marks = [];
  for (const item of items) {
    const src = await PDFDocument.load(item.bytes, { ignoreEncryption: true });
    if (src.isEncrypted) throw new Error(`「${item.name}」はパスワード付きです。先に「パスワード設定・解除」で外してください。`);
    marks.push({ title: baseName(item.name), pageIndex: out.getPageCount() });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  if (bookmarks && marks.length > 1) addBookmarks(out, marks);
  return out.save();
}
function addBookmarks(doc, marks) {
  const { PDFName, PDFString, PDFNumber, PDFArray, PDFDict, PDFRef } = window.PDFLib;
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const itemRefs = marks.map(() => ctx.nextRef());
  marks.forEach((mark, i) => {
    const pageRef = doc.getPage(mark.pageIndex).ref;
    const dest = PDFArray.withContext(ctx);
    dest.push(pageRef); dest.push(PDFName.of("XYZ")); dest.push(PDFNumber.of(0));
    dest.push(PDFNumber.of(doc.getPage(mark.pageIndex).getHeight())); dest.push(PDFNumber.of(0));
    const dict = PDFDict.withContext(ctx);
    dict.set(PDFName.of("Title"), PDFString.of(mark.title));
    dict.set(PDFName.of("Parent"), outlinesRef);
    dict.set(PDFName.of("Dest"), dest);
    if (i > 0) dict.set(PDFName.of("Prev"), itemRefs[i - 1]);
    if (i < marks.length - 1) dict.set(PDFName.of("Next"), itemRefs[i + 1]);
    ctx.assign(itemRefs[i], dict);
  });
  const outlines = PDFDict.withContext(ctx);
  outlines.set(PDFName.of("Type"), PDFName.of("Outlines"));
  outlines.set(PDFName.of("First"), itemRefs[0]);
  outlines.set(PDFName.of("Last"), itemRefs[itemRefs.length - 1]);
  outlines.set(PDFName.of("Count"), PDFNumber.of(marks.length));
  ctx.assign(outlinesRef, outlines);
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);
  doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
}
async function opRotate(bytes, { angle, range }) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const targets = new Set(parseRange(range, doc.getPageCount()));
  doc.getPages().forEach((page, i) => {
    if (targets.has(i)) page.setRotation(degrees((page.getRotation().angle + Number(angle)) % 360));
  });
  return doc.save();
}
async function opNup(bytes, { count, direction, paper }) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const n = Number(count);
  const landscape = paper === "landscape";
  const pageW = landscape ? 841.89 : 595.28, pageH = landscape ? 595.28 : 841.89;
  const cols = n === 4 ? 2 : (direction === "horizontal" ? 2 : 1);
  const rows = n === 4 ? 2 : (direction === "horizontal" ? 1 : 2);
  const margin = 24, gap = 14;
  const cellW = (pageW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;
  for (let start = 0; start < src.getPageCount(); start += n) {
    const page = out.addPage([pageW, pageH]);
    for (let k = 0; k < n && start + k < src.getPageCount(); k++) {
      const [embedded] = await out.embedPdf(src, [start + k]);
      const scale = Math.min(cellW / embedded.width, cellH / embedded.height);
      const w = embedded.width * scale, h = embedded.height * scale;
      const col = k % cols, row = Math.floor(k / cols);
      const x = margin + col * (cellW + gap) + (cellW - w) / 2;
      const y = pageH - margin - (row + 1) * cellH - row * gap + (cellH - h) / 2;
      page.drawPage(embedded, { x, y, width: w, height: h });
    }
  }
  return out.save();
}
async function opText(bytes, { text, position, size, color, range }) {
  if (!text?.trim()) throw new Error("入れる文字を入力してください。");
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const { canvas, widthPt, heightPt } = textImagePng(text, { size: Number(size), color });
  const img = await embedCanvasPng(doc, canvas);
  const targets = new Set(parseRange(range, doc.getPageCount()));
  doc.getPages().forEach((page, i) => {
    if (!targets.has(i)) return;
    const { width, height } = page.getSize();
    const [x, y] = positionXY(position, width, height, widthPt, heightPt);
    page.drawImage(img, { x, y, width: widthPt, height: heightPt });
  });
  return doc.save();
}
async function opPageNumbers(bytes, { start, position, style, size, skipFirst }) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const label = (n) => style === "n" ? `${n}` : style === "dash" ? `- ${n} -` : style === "page" ? `${n}` : `${n} / ${total - (skipFirst ? 1 : 0) + Number(start) - 1}`;
  for (let i = 0; i < total; i++) {
    if (skipFirst && i === 0) continue;
    const n = Number(start) + i - (skipFirst ? 1 : 0);
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    if (style === "page") {
      const { canvas, widthPt, heightPt } = textImagePng(`${n}ページ`, { size: Number(size), color: "#333333" });
      const img = await embedCanvasPng(doc, canvas);
      const [x, y] = positionXY(position, width, height, widthPt, heightPt, 28);
      page.drawImage(img, { x, y, width: widthPt, height: heightPt });
    } else {
      const text = label(n);
      const w = font.widthOfTextAtSize(text, Number(size));
      const [x, y] = positionXY(position, width, height, w, Number(size), 28);
      page.drawText(text, { x, y, size: Number(size), font, color: rgb(0.2, 0.2, 0.2) });
    }
  }
  return doc.save();
}
async function opStamp(bytes, { mode, text, position, color, size, range }) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const targets = new Set(parseRange(range, doc.getPageCount()));
  const label = mode === "date" ? todayStr().replace(/-/g, "/") : (text || "確認済");
  if (mode === "watermark") {
    const { canvas, widthPt, heightPt } = textImagePng(label, { size: Number(size) * 2, color, bold: true });
    const img = await embedCanvasPng(doc, canvas);
    doc.getPages().forEach((page, i) => {
      if (!targets.has(i)) return;
      const { width, height } = page.getSize();
      page.drawImage(img, {
        x: (width - widthPt) / 2, y: (height - heightPt) / 2,
        width: widthPt, height: heightPt, rotate: degrees(35), opacity: 0.16,
      });
    });
    return doc.save();
  }
  const scale = 3, pad = 10 * scale;
  const inner = textImagePng(label, { size: Number(size), color, bold: true, padding: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = inner.canvas.width + pad * 2;
  canvas.height = inner.canvas.height + pad * 2;
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = color; ctx.lineWidth = 3 * scale;
  const r = 12 * scale;
  ctx.beginPath(); ctx.roundRect(2 * scale, 2 * scale, canvas.width - 4 * scale, canvas.height - 4 * scale, r); ctx.stroke();
  ctx.drawImage(inner.canvas, pad, pad);
  const img = await embedCanvasPng(doc, canvas);
  const wPt = canvas.width / scale, hPt = canvas.height / scale;
  doc.getPages().forEach((page, i) => {
    if (!targets.has(i)) return;
    const { width, height } = page.getSize();
    const [x, y] = positionXY(position, width, height, wPt, hPt, 30);
    page.drawImage(img, { x, y, width: wPt, height: hPt, opacity: 0.92 });
  });
  return doc.save();
}
async function rasterizePdf(bytes, { scale, quality, grayscale, darkness, onPage }) {
  const pdf = await loadPdfJs(bytes);
  const out = await PDFDocument.create();
  for (let i = 0; i < pdf.numPages; i++) {
    checkCancel();
    const page = await pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const canvas = await renderPageCanvas(pdf, i, scale);
    if (grayscale || darkness) adjustCanvas(canvas, { grayscale, brightness: darkness || 0, contrast: darkness ? Math.round(darkness * 0.6) : 0 });
    const blob = await canvasBlob(canvas, "image/jpeg", quality);
    const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const p = out.addPage([vp1.width, vp1.height]);
    p.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    onPage?.(i + 1, pdf.numPages);
  }
  await pdf.destroy();
  return out.save({ useObjectStreams: true });
}
function adjustCanvas(canvas, { grayscale = false, brightness = 0, contrast = 0 } = {}) {
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const b = brightness * 1.6;
  const c = clamp(contrast, -90, 90);
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], bl = d[i + 2];
    if (grayscale) { const v = 0.299 * r + 0.587 * g + 0.114 * bl; r = g = bl = v; }
    d[i] = clamp(factor * (r - 128) + 128 + b, 0, 255);
    d[i + 1] = clamp(factor * (g - 128) + 128 + b, 0, 255);
    d[i + 2] = clamp(factor * (bl - 128) + 128 + b, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
async function opCompress(bytes, { level, rasterize }, onPage) {
  if (!rasterize) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return doc.save({ useObjectStreams: true });
  }
  const presets = { light: { scale: 2, quality: 0.82 }, standard: { scale: 1.5, quality: 0.72 }, strong: { scale: 1.1, quality: 0.55 } };
  return rasterizePdf(bytes, { ...presets[level], onPage });
}
async function opPrintFinish(bytes, { marginMm, paper, grayscale, darkness }, onPage) {
  let work = bytes;
  if (grayscale || darkness) {
    work = await rasterizePdf(bytes, { scale: 2, quality: 0.85, grayscale, darkness, onPage });
  }
  const src = await PDFDocument.load(work, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const marginPt = Number(marginMm) * 2.83465;
  for (let i = 0; i < src.getPageCount(); i++) {
    const srcPage = src.getPage(i);
    const { width: sw, height: sh } = srcPage.getSize();
    let pw = sw, ph = sh;
    if (paper === "a4") { pw = 595.28; ph = 841.89; }
    if (paper === "a4l") { pw = 841.89; ph = 595.28; }
    const [embedded] = await out.embedPdf(src, [i]);
    const availW = Math.max(50, pw - marginPt * 2), availH = Math.max(50, ph - marginPt * 2);
    const scale = Math.min(availW / sw, availH / sh, paper === "same" && !marginMm ? 1 : 99);
    const w = sw * scale, h = sh * scale;
    const page = out.addPage([pw, ph]);
    page.drawRectangle({ x: 0, y: 0, width: pw, height: ph, color: rgb(1, 1, 1) });
    page.drawPage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return out.save();
}
async function opMetadata(bytes, s) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  if (s.mode === "clear") {
    doc.setTitle(""); doc.setAuthor(""); doc.setSubject(""); doc.setKeywords([]);
    doc.setCreator(""); doc.setProducer("");
  } else {
    if (s.title) doc.setTitle(s.title);
    if (s.author) doc.setAuthor(s.author);
    if (s.subject) doc.setSubject(s.subject);
    if (s.keywords) doc.setKeywords(s.keywords.split(/[,、]/).map((k) => k.trim()).filter(Boolean));
  }
  return doc.save();
}
async function opPassword(bytes, s) {
  if (!s.password) throw new Error("パスワードを入力してください。");
  if (s.mode === "remove") {
    let doc;
    try { doc = await PDFDocument.load(bytes, { password: s.password }); }
    catch { throw new Error("パスワードが違うか、このPDFは解除できませんでした。入力を確認してください。"); }
    return doc.save();
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (doc.isEncrypted) throw new Error("すでにパスワードが付いています。先に解除してください。");
  if (typeof doc.encrypt !== "function") throw new Error("この環境ではパスワード設定に対応していません。");
  doc.encrypt({
    userPassword: s.password,
    ownerPassword: s.ownerPassword || s.password,
    permissions: {
      printing: s.allowPrint ? "highResolution" : undefined,
      copying: !!s.allowCopy,
      modifying: false, annotating: false, fillingForms: false,
      contentAccessibility: true, documentAssembly: false,
    },
  });
  return doc.save();
}
async function opSignature(bytes, s, signatureBlob) {
  if (!signatureBlob) throw new Error("署名を書くか、はんこ画像を選んでください。");
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const sigBytes = new Uint8Array(await signatureBlob.arrayBuffer());
  const img = signatureBlob.type === "image/jpeg" ? await doc.embedJpg(sigBytes) : await doc.embedPng(sigBytes).catch(async () => {
    const bmp = await createImageBitmap(signatureBlob);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext("2d").drawImage(bmp, 0, 0);
    return embedCanvasPng(doc, canvas);
  });
  const wPt = Number(s.widthMm) * 2.83465;
  const hPt = wPt * (img.height / img.width);
  const total = doc.getPageCount();
  const targets = s.pages === "all" ? doc.getPageIndices() : s.pages === "first" ? [0] : [total - 1];
  for (const i of targets) {
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    const [x, y] = positionXY(s.position, width, height, wPt, hPt, 36);
    page.drawImage(img, { x, y, width: wPt, height: hPt });
  }
  return doc.save();
}
async function opSplit(bytes, s, base, onProgress) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  let groups = [];
  if (s.mode === "each") groups = Array.from({ length: total }, (_, i) => [i]);
  else if (s.mode === "every") {
    const n = Math.max(1, Number(s.every) || 1);
    for (let i = 0; i < total; i += n) groups.push(Array.from({ length: Math.min(n, total - i) }, (_, k) => i + k));
  } else {
    const parts = String(s.ranges || "").split(/[,、]/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) throw new Error("範囲を入力してください（例：1-3,4-6）。");
    groups = parts.map((p) => parseRange(p, total)).filter((g) => g.length);
    if (!groups.length) throw new Error("範囲がページ数と合いません。入力を確認してください。");
  }
  const out = [];
  for (let gi = 0; gi < groups.length; gi++) {
    checkCancel();
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(src, groups[gi]);
    pages.forEach((p) => doc.addPage(p));
    const label = groups[gi].length === 1 ? `p${groups[gi][0] + 1}` : `p${groups[gi][0] + 1}-${groups[gi][groups[gi].length - 1] + 1}`;
    out.push({ blob: new Blob([await doc.save()], { type: "application/pdf" }), name: outputName(`${base}_${label}`, "pdf", gi, groups.length) });
    onProgress?.(gi + 1, groups.length);
  }
  return out;
}

/* ---------- 画像操作 ---------- */
async function processImage(file, s) {
  const bmp = await createImageBitmap(file);
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (s.crop && s.crop !== "none") {
    const [a, b] = s.crop.split(":").map(Number);
    const target = a / b, current = sw / sh;
    if (current > target) { const w = Math.round(sh * target); sx = Math.round((sw - w) / 2); sw = w; }
    else { const h = Math.round(sw / target); sy = Math.round((sh - h) / 2); sh = h; }
  }
  const rot = Number(s.rotate || 0);
  const swap = rot === 90 || rot === 270;
  let outW = swap ? sh : sw, outH = swap ? sw : sh;
  const maxEdge = Number(s.maxEdge || 0);
  if (maxEdge && Math.max(outW, outH) > maxEdge) {
    const k = maxEdge / Math.max(outW, outH);
    outW = Math.round(outW * k); outH = Math.round(outH * k);
  }
  const canvas = document.createElement("canvas");
  canvas.width = outW; canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (s.format === "jpg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, outW, outH); }
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rot * Math.PI / 180);
  const dw = swap ? outH : outW, dh = swap ? outW : outH;
  ctx.drawImage(bmp, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  bmp.close();
  if (s.grayscale || s.brightness || s.contrast) {
    adjustCanvas(canvas, { grayscale: s.grayscale, brightness: Number(s.brightness || 0), contrast: Number(s.contrast || 0) });
  }
  return canvasBlob(canvas, mimeOf(s.format), Number(s.quality || 82) / 100);
}
async function opImagePdf(items, s) {
  const doc = await PDFDocument.create();
  const marginPt = Number(s.margin) * 2.83465;
  for (const item of items) {
    checkCancel();
    const bmp = await createImageBitmap(item.file);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width; canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await canvasBlob(canvas, "image/jpeg", 0.92);
    const img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    let pw, ph;
    if (s.paper === "fit") { pw = bmp.width * 0.75; ph = bmp.height * 0.75; }
    else if (s.paper === "a4l") { pw = 841.89; ph = 595.28; }
    else if (s.paper === "auto" && bmp.width > bmp.height) { pw = 841.89; ph = 595.28; }
    else { pw = 595.28; ph = 841.89; }
    const availW = Math.max(40, pw - marginPt * 2), availH = Math.max(40, ph - marginPt * 2);
    const scale = s.fitMode === "cover" && s.paper !== "fit"
      ? Math.max(availW / img.width, availH / img.height)
      : Math.min(availW / img.width, availH / img.height);
    const w = img.width * scale, h = img.height * scale;
    const page = doc.addPage([pw, ph]);
    page.drawRectangle({ x: 0, y: 0, width: pw, height: ph, color: rgb(1, 1, 1) });
    page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return doc.save();
}

/* ---------- PDF整理 ---------- */
async function buildOrganize() {
  const item = S.files[0];
  if (!item) return;
  const bytes = new Uint8Array(await item.file.arrayBuffer());
  const pdf = await loadPdfJs(bytes);
  S.organizePages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const canvas = await renderPageCanvas(pdf, i, 0.45);
    const blob = await canvasBlob(canvas, "image/jpeg", 0.75);
    S.organizePages.push({ srcIndex: i, removed: false, thumb: URL.createObjectURL(blob) });
  }
  await pdf.destroy();
  $("#organize-panel").hidden = false;
  renderOrganize();
}
function renderOrganize() {
  $("#organize-grid").innerHTML = S.organizePages.map((p, i) => `
    <div class="page-card ${p.removed ? "removed" : ""}">
      <img src="${p.thumb}" alt="${p.srcIndex + 1}ページ目" data-org-toggle="${i}" title="タップで外す／戻す">
      <div class="page-meta">${p.srcIndex + 1}ページ目${p.removed ? "（外す）" : ""}</div>
      <div class="page-actions">
        <button class="icon-button" type="button" data-org-move="-1" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="前へ">←</button>
        <button class="icon-button" type="button" data-org-toggle="${i}">${p.removed ? "戻す" : "外す"}</button>
        <button class="icon-button" type="button" data-org-move="1" data-i="${i}" ${i === S.organizePages.length - 1 ? "disabled" : ""} aria-label="後へ">→</button>
      </div>
    </div>`).join("");
  $$("#organize-grid [data-org-toggle]").forEach((el) => el.addEventListener("click", () => {
    const p = S.organizePages[+el.dataset.orgToggle];
    p.removed = !p.removed;
    renderOrganize();
  }));
  $$("#organize-grid [data-org-move]").forEach((b) => b.addEventListener("click", () => {
    const i = +b.dataset.i, j = i + Number(b.dataset.orgMove);
    if (j < 0 || j >= S.organizePages.length) return;
    [S.organizePages[i], S.organizePages[j]] = [S.organizePages[j], S.organizePages[i]];
    renderOrganize();
  }));
}
async function opOrganize(bytes, s, base) {
  const keep = S.organizePages.filter((p) => !p.removed).map((p) => p.srcIndex);
  if (!keep.length) throw new Error("残すページがありません。少なくとも1ページ残してください。");
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (s.mode === "each") {
    const out = [];
    for (let i = 0; i < keep.length; i++) {
      const doc = await PDFDocument.create();
      const [page] = await doc.copyPages(src, [keep[i]]);
      doc.addPage(page);
      out.push({ blob: new Blob([await doc.save()], { type: "application/pdf" }), name: outputName(`${base}_p${keep[i] + 1}`, "pdf", i, keep.length) });
    }
    return out;
  }
  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(src, keep);
  pages.forEach((p) => doc.addPage(p));
  return [{ blob: new Blob([await doc.save()], { type: "application/pdf" }), name: outputName(`${base}_整理済み`, "pdf") }];
}

/* ---------- 署名パッド ---------- */
function initSignaturePad() {
  const pad = $("#signature-pad");
  const ctx = pad.getContext("2d");
  ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.strokeStyle = "#1d2733";
  let drawing = false, last = null, hasInk = false;
  const pos = (e) => {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height];
  };
  pad.onpointerdown = (e) => { drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); };
  pad.onpointermove = (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    last = p; hasInk = true;
  };
  pad.onpointerup = async () => {
    drawing = false;
    if (hasInk && !S.signatureImage) S.signatureImage = await canvasBlob(pad, "image/png");
    else if (hasInk) S.signatureImage = await canvasBlob(pad, "image/png");
  };
  $("#signature-clear").onclick = () => {
    ctx.clearRect(0, 0, pad.width, pad.height);
    hasInk = false; S.signatureImage = null;
    $("#signature-image-name").textContent = "";
  };
  $("#signature-image-button").onclick = () => $("#signature-image-input").click();
  $("#signature-image-input").onchange = (e) => {
    const f = e.target.files[0];
    if (f) { S.signatureImage = f; $("#signature-image-name").textContent = f.name; }
    e.target.value = "";
  };
}

/* ---------- レシピ ---------- */
const RECIPE_STEPS = {
  rotate: { name: "回転する", defaults: { angle: "90", range: "" }, fields: [
    { key: "angle", label: "角度", type: "select", options: [["90", "右へ90°"], ["180", "180°"], ["270", "左へ90°"]] }] },
  text: { name: "文字を入れる", defaults: { text: "", position: "bottom-left", size: 14, color: "#1d2733", range: "" }, fields: [
    { key: "text", label: "文字", type: "text" },
    { key: "position", label: "位置", type: "select", options: [["bottom-left", "左下"], ["bottom-center", "中央下"], ["bottom-right", "右下"], ["top-left", "左上"], ["top-right", "右上"]] }] },
  "page-numbers": { name: "ページ番号を入れる", defaults: { start: 1, position: "center", style: "n-total", size: 11, skipFirst: false }, fields: [
    { key: "start", label: "開始番号", type: "number", min: 1 },
    { key: "position", label: "位置", type: "select", options: [["center", "中央下"], ["right", "右下"], ["left", "左下"]] }] },
  stamp: { name: "スタンプ・透かし", defaults: { mode: "stamp", text: "確認済", position: "top-right", color: "#c0392b", size: 28, range: "" }, fields: [
    { key: "text", label: "文字", type: "text" },
    { key: "mode", label: "種類", type: "select", options: [["stamp", "スタンプ"], ["date", "日付印"], ["watermark", "透かし"]] }] },
  nup: { name: "2・4ページを1枚に", defaults: { count: "2", direction: "vertical", paper: "portrait" }, fields: [
    { key: "count", label: "ページ数", type: "select", options: [["2", "2→1"], ["4", "4→1"]] },
    { key: "paper", label: "用紙", type: "select", options: [["portrait", "A4縦"], ["landscape", "A4横"]] }] },
  "print-finish": { name: "印刷向け仕上げ", defaults: { marginMm: 10, paper: "same", grayscale: false, darkness: 0 }, fields: [
    { key: "marginMm", label: "余白mm", type: "number", min: 0, max: 40 },
    { key: "grayscale", label: "白黒", type: "checkbox" }] },
  compress: { name: "軽量化する", defaults: { level: "standard", rasterize: true }, fields: [
    { key: "level", label: "強さ", type: "select", options: [["light", "軽く"], ["standard", "標準"], ["strong", "強く"]] }] },
  metadata: { name: "PDF情報を消す", defaults: { mode: "clear", title: "", author: "", subject: "", keywords: "" }, fields: [] },
  split: { name: "最後に分割する", defaults: { mode: "each", every: 2, ranges: "" }, fields: [
    { key: "mode", label: "分け方", type: "select", options: [["each", "1ページずつ"], ["every", "何ページごと"]] },
    { key: "every", label: "何ページごと", type: "number", min: 1 }] },
};
function initRecipe() {
  const saved = store.get("pdfkit.recipe-current.v2", null);
  S.recipeSteps = saved?.length ? saved : [
    { type: "page-numbers", settings: { ...RECIPE_STEPS["page-numbers"].defaults } },
    { type: "compress", settings: { ...RECIPE_STEPS.compress.defaults } },
  ];
  $("#recipe-add-select").innerHTML = Object.entries(RECIPE_STEPS)
    .map(([id, s]) => `<option value="${id}">${esc(s.name)}</option>`).join("");
  renderRecipe();
  renderRecipeList();
}
function renderRecipe() {
  store.set("pdfkit.recipe-current.v2", S.recipeSteps);
  $("#recipe-steps").innerHTML = S.recipeSteps.length ? S.recipeSteps.map((step, i) => `
    <div class="recipe-step" data-step="${i}">
      <div class="recipe-step-head">
        <span class="step-no">${i + 1}</span><strong>${esc(RECIPE_STEPS[step.type].name)}</strong>
        <div class="file-actions">
          <button class="icon-button" type="button" data-step-move="-1" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="上へ">↑</button>
          <button class="icon-button" type="button" data-step-move="1" data-i="${i}" ${i === S.recipeSteps.length - 1 ? "disabled" : ""} aria-label="下へ">↓</button>
          <button class="icon-button danger" type="button" data-step-remove="${i}" aria-label="外す">✕</button>
        </div>
      </div>
      <div class="settings-form">${RECIPE_STEPS[step.type].fields.map((f) => fieldHtml(f, step.settings[f.key])).join("")}</div>
    </div>`).join("")
    : `<p class="muted">加工がありません。下から追加してください。複数のPDFを入れた場合は、まず結合してから実行します。</p>`;
  S.recipeSteps.forEach((step, i) => {
    const box = $(`[data-step="${i}"] .settings-form`);
    if (box) bindForm(box, RECIPE_STEPS[step.type].fields, step.settings, () => store.set("pdfkit.recipe-current.v2", S.recipeSteps));
  });
  $$("#recipe-steps [data-step-move]").forEach((b) => b.addEventListener("click", () => {
    const i = +b.dataset.i, j = i + Number(b.dataset.stepMove);
    if (j < 0 || j >= S.recipeSteps.length) return;
    [S.recipeSteps[i], S.recipeSteps[j]] = [S.recipeSteps[j], S.recipeSteps[i]];
    renderRecipe();
  }));
  $$("#recipe-steps [data-step-remove]").forEach((b) => b.addEventListener("click", () => {
    S.recipeSteps.splice(+b.dataset.stepRemove, 1);
    renderRecipe();
  }));
}
function renderRecipeList() {
  const recipes = store.get("pdfkit.recipes.v2", []);
  $("#recipe-load-select").innerHTML = `<option value="">保存したレシピを選ぶ</option>` +
    recipes.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join("");
}
$("#recipe-add-button").addEventListener("click", () => {
  const type = $("#recipe-add-select").value;
  S.recipeSteps.push({ type, settings: { ...RECIPE_STEPS[type].defaults } });
  renderRecipe();
});
$("#recipe-save-button").addEventListener("click", () => {
  const name = $("#recipe-name").value.trim();
  if (!name) { toast("レシピ名を入れてください。"); return; }
  if (!S.recipeSteps.length) { toast("加工を1つ以上入れてください。"); return; }
  const recipes = store.get("pdfkit.recipes.v2", []).filter((r) => r.name !== name);
  recipes.push({ name, steps: S.recipeSteps });
  store.set("pdfkit.recipes.v2", recipes);
  renderRecipeList();
  toast(`レシピ「${name}」を保存しました。次回はファイルを選ぶだけです。`);
});
$("#recipe-load-select").addEventListener("change", (e) => {
  if (e.target.value === "") return;
  const recipe = store.get("pdfkit.recipes.v2", [])[+e.target.value];
  if (!recipe) return;
  S.recipeSteps = recipe.steps.map((s) => ({ type: s.type, settings: { ...RECIPE_STEPS[s.type].defaults, ...s.settings } }));
  $("#recipe-name").value = recipe.name;
  renderRecipe();
  toast(`レシピ「${recipe.name}」を読み込みました。`);
});
$("#recipe-delete-button").addEventListener("click", () => {
  const sel = $("#recipe-load-select");
  if (sel.value === "") { toast("消すレシピを選んでください。"); return; }
  const recipes = store.get("pdfkit.recipes.v2", []);
  const [gone] = recipes.splice(+sel.value, 1);
  store.set("pdfkit.recipes.v2", recipes);
  renderRecipeList();
  toast(`レシピ「${gone.name}」を消しました。`);
});
async function runRecipe(items, onProgress) {
  let bytes;
  let base;
  if (items.length > 1) {
    bytes = await opMerge(items, { bookmarks: true });
    base = "まとめて加工";
  } else {
    bytes = items[0].bytes;
    base = baseName(items[0].name);
  }
  const steps = S.recipeSteps;
  for (let i = 0; i < steps.length; i++) {
    checkCancel();
    const step = steps[i];
    onProgress(i, steps.length, `${i + 1}つ目：${RECIPE_STEPS[step.type].name}`);
    if (step.type === "split") {
      if (i !== steps.length - 1) throw new Error("「最後に分割する」は一番最後に置いてください。");
      return opSplit(bytes, step.settings, base);
    }
    const fn = {
      rotate: opRotate, text: opText, "page-numbers": opPageNumbers, stamp: opStamp,
      nup: opNup, "print-finish": opPrintFinish, compress: opCompress, metadata: opMetadata,
    }[step.type];
    bytes = await fn(bytes, step.settings);
  }
  return [{ blob: new Blob([bytes], { type: "application/pdf" }), name: outputName(base + "_加工済み", "pdf") }];
}

/* ---------- 実行 ---------- */
function checkCancel() {
  if (S.cancelled) throw new Error("__cancelled__");
}
function setProgress(done, total, label) {
  $("#progress-panel").hidden = false;
  $("#progress-label").textContent = label || "処理中…";
  $("#progress-detail").textContent = total ? `${done} / ${total}` : "";
  $("#progress-fill").style.width = total ? Math.round(done / total * 100) + "%" : "30%";
}
$("#cancel-button").addEventListener("click", () => { S.cancelled = true; });
document.addEventListener("keydown", (e) => {
  if (!S.tool) return;
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runTool(); }
  if (e.key === "Escape" && S.running) { S.cancelled = true; }
});
$("#run-button").addEventListener("click", runTool);

function friendlyError(fileName, err) {
  const msg = String(err?.message || err || "");
  let reason = msg, next = "";
  if (/password|encrypted/i.test(msg) && !msg.includes("パスワード")) {
    reason = "パスワードが付いているため開けませんでした";
    next = "「パスワード設定・解除」で先に外してください。";
  } else if (/Invalid PDF|No PDF header|parse|corrupt/i.test(msg)) {
    reason = "PDFとして読み取れませんでした（壊れている可能性があります）";
    next = "元のファイルが開けるか確認してください。";
  } else if (/memory|allocation|out of/i.test(msg)) {
    reason = "ファイルが大きすぎて処理できませんでした";
    next = "ページを分けるか、解像度・画質を下げてみてください。";
  } else if (/image|decode|bitmap/i.test(msg)) {
    reason = "画像として読み取れませんでした";
    next = "別の形式（JPG・PNG）で保存し直してみてください。";
  }
  return { fileName, reason, next };
}
function showErrors(errors) {
  const panel = $("#error-panel");
  if (!errors.length) { panel.hidden = true; return; }
  panel.hidden = false;
  panel.innerHTML = `<h3>うまくいかなかったもの（${errors.length}件）</h3><ul>` +
    errors.map((e) => `<li><strong>${esc(e.fileName)}</strong>：${esc(e.reason)}${e.next ? `<br><span>次の一手：${esc(e.next)}</span>` : ""}</li>`).join("") + "</ul>";
}
async function showResults(results, { beforeUrl = null, extractText = null } = {}) {
  S.results = results;
  const panel = $("#result-panel");
  panel.hidden = false;
  $("#download-zip").hidden = results.length < 2;
  $("#result-list").innerHTML = results.map((r, i) => `
    <div class="result-row">
      <div><strong>${esc(r.name)}</strong><small>${fmtSize(r.blob.size)}</small></div>
      <button class="primary-button small" type="button" data-download="${i}">保存する</button>
    </div>`).join("");
  $$("#result-list [data-download]").forEach((b) => b.addEventListener("click", () => {
    const r = S.results[+b.dataset.download];
    downloadBlob(r.blob, r.name);
  }));
  const compare = $("#compare-box");
  compare.hidden = true;
  if (beforeUrl && results.length) {
    const first = results[0];
    let afterUrl = null;
    if (first.blob.type === "application/pdf") {
      afterUrl = await firstPageThumbUrl(new Uint8Array(await first.blob.arrayBuffer()));
    } else if (first.blob.type.startsWith("image/")) {
      afterUrl = URL.createObjectURL(first.blob);
    }
    if (afterUrl) {
      $("#compare-before").src = beforeUrl;
      $("#compare-after").src = afterUrl;
      compare.hidden = false;
    }
  }
  const textBox = $("#extract-text-box");
  if (extractText != null) {
    textBox.hidden = false;
    $("#extract-text").value = extractText;
  } else textBox.hidden = true;
  panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
$("#download-zip").addEventListener("click", async () => {
  const zip = new window.JSZip();
  for (const r of S.results) zip.file(r.name, r.blob);
  const blob = await zip.generateAsync({ type: "blob" });
  downloadBlob(blob, outputName("ファイル工房_変換結果", "zip"));
});
$("#copy-text").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("#extract-text").value);
  toast("テキストをコピーしました。");
});

async function runTool() {
  if (S.running || !S.tool) return;
  if (!S.files.length) { toast("先にファイルを入れてください。"); return; }
  S.running = true; S.cancelled = false;
  $("#run-button").disabled = true;
  $("#error-panel").hidden = true;
  $("#result-panel").hidden = true;
  const errors = [];
  const results = [];
  let extractText = null;
  const s = S.settings;
  const items = [];
  try {
    setProgress(0, S.files.length, "ファイルを読み込んでいます…");
    for (const f of S.files) {
      items.push({ ...f, bytes: f.kind === "pdf" ? new Uint8Array(await f.file.arrayBuffer()) : null });
    }
    if ($("#keep-history").checked) {
      try { await historyAdd(S.files); toast("履歴に残しました。トップ画面から呼び出せます。"); }
      catch { toast("履歴に残せませんでした（端末の空き容量を確認してください）。"); }
    }
    let beforeUrl = null;
    if (items[0].kind === "pdf") beforeUrl = await firstPageThumbUrl(items[0].bytes);
    else beforeUrl = URL.createObjectURL(items[0].file);

    const perFilePdf = async (fn, suffix) => {
      for (let i = 0; i < items.length; i++) {
        checkCancel();
        setProgress(i, items.length, `${items[i].name} を処理中…`);
        try {
          const bytes = await fn(items[i]);
          results.push({ blob: new Blob([bytes], { type: "application/pdf" }), name: outputName(baseName(items[i].name) + suffix, "pdf", i, items.length) });
        } catch (err) {
          if (err.message === "__cancelled__") throw err;
          errors.push(friendlyError(items[i].name, err));
        }
      }
    };

    switch (S.tool.id) {
      case "pdf-image": {
        for (let i = 0; i < items.length; i++) {
          checkCancel();
          try {
            const pdf = await loadPdfJs(items[i].bytes);
            const pages = parseRange(s.range, pdf.numPages);
            let made = 0;
            for (const p of pages) {
              checkCancel();
              setProgress(made, pages.length, `${items[i].name}：${p + 1}ページ目を変換中…`);
              const canvas = await renderPageCanvas(pdf, p, Number(s.scale));
              if (s.skipBlank && isBlankCanvas(canvas)) continue;
              const blob = await canvasBlob(canvas, mimeOf(s.format), 0.9);
              results.push({ blob, name: outputName(`${baseName(items[i].name)}_p${p + 1}`, s.format === "jpg" ? "jpg" : s.format, made, pages.length) });
              made++;
            }
            await pdf.destroy();
            if (!made) errors.push({ fileName: items[i].name, reason: "出力できるページがありませんでした（全ページ白紙と判定）", next: "「白紙ページを自動で外す」を切ってみてください。" });
          } catch (err) {
            if (err.message === "__cancelled__") throw err;
            errors.push(friendlyError(items[i].name, err));
          }
        }
        break;
      }
      case "extract": {
        const texts = [];
        for (let i = 0; i < items.length; i++) {
          checkCancel();
          try {
            const pdf = await loadPdfJs(items[i].bytes);
            const pages = parseRange(s.range, pdf.numPages);
            for (const p of pages) {
              checkCancel();
              setProgress(p, pages.length, `${items[i].name}：${p + 1}ページ目を取り出し中…`);
              if (s.mode !== "text") {
                const canvas = await renderPageCanvas(pdf, p, Number(s.scale));
                results.push({ blob: await canvasBlob(canvas, "image/png"), name: outputName(`${baseName(items[i].name)}_p${p + 1}`, "png", p, pages.length) });
              }
              if (s.mode !== "image") {
                const page = await pdf.getPage(p + 1);
                const content = await page.getTextContent();
                let line = "", lastY = null;
                for (const it of content.items) {
                  const y = Math.round(it.transform[5]);
                  if (lastY !== null && Math.abs(y - lastY) > 2) line += "\n";
                  line += it.str + (it.hasEOL ? "\n" : "");
                  lastY = y;
                }
                texts.push(`--- ${items[i].name} ${p + 1}ページ目 ---\n${line.trim()}`);
              }
            }
            await pdf.destroy();
          } catch (err) {
            if (err.message === "__cancelled__") throw err;
            errors.push(friendlyError(items[i].name, err));
          }
        }
        if (texts.length) {
          extractText = texts.join("\n\n");
          results.push({ blob: new Blob([extractText], { type: "text/plain;charset=utf-8" }), name: outputName("取り出したテキスト", "txt") });
        }
        break;
      }
      case "image-finish": {
        for (let i = 0; i < items.length; i++) {
          checkCancel();
          setProgress(i, items.length, `${items[i].name} を仕上げ中…`);
          try {
            const blob = await processImage(items[i].file, s);
            results.push({ blob, name: outputName(baseName(items[i].name), s.format, i, items.length) });
          } catch (err) {
            if (err.message === "__cancelled__") throw err;
            errors.push(friendlyError(items[i].name, err));
          }
        }
        break;
      }
      case "image-pdf": {
        setProgress(0, items.length, "PDFにまとめています…");
        const bytes = await opImagePdf(items, s);
        results.push({ blob: new Blob([bytes], { type: "application/pdf" }), name: outputName(items.length === 1 ? baseName(items[0].name) : "画像まとめ", "pdf") });
        break;
      }
      case "pdf-merge": {
        if (items.length < 2) throw new Error("結合にはPDFが2つ以上必要です。もう1つ追加してください。");
        setProgress(0, items.length, "結合しています…");
        const bytes = await opMerge(items, s);
        results.push({ blob: new Blob([bytes], { type: "application/pdf" }), name: outputName("結合したPDF", "pdf") });
        break;
      }
      case "pdf-split": {
        for (const item of items) {
          checkCancel();
          try {
            results.push(...await opSplit(item.bytes, s, baseName(item.name),
              (done, total) => setProgress(done, total, `${item.name} を分割中…`)));
          } catch (err) {
            if (err.message === "__cancelled__") throw err;
            errors.push(friendlyError(item.name, err));
          }
        }
        break;
      }
      case "rotate": await perFilePdf((it) => opRotate(it.bytes, s), "_回転済み"); break;
      case "nup": await perFilePdf((it) => opNup(it.bytes, s), "_面付け"); break;
      case "text": await perFilePdf((it) => opText(it.bytes, s), "_文字入り"); break;
      case "page-numbers": await perFilePdf((it) => opPageNumbers(it.bytes, s), "_ページ番号付き"); break;
      case "stamp": await perFilePdf((it) => opStamp(it.bytes, s), "_スタンプ付き"); break;
      case "print-finish": await perFilePdf((it) => opPrintFinish(it.bytes, s,
        (done, total) => setProgress(done, total, `${it.name}：${done}/${total}ページ`)), "_印刷用"); break;
      case "compress": await perFilePdf((it) => opCompress(it.bytes, s,
        (done, total) => setProgress(done, total, `${it.name}：${done}/${total}ページ`)), "_軽量化"); break;
      case "metadata": await perFilePdf((it) => opMetadata(it.bytes, s), s.mode === "clear" ? "_情報削除済み" : "_情報編集済み"); break;
      case "password": await perFilePdf((it) => opPassword(it.bytes, s), s.mode === "set" ? "_パスワード付き" : "_解除済み"); break;
      case "signature": await perFilePdf((it) => opSignature(it.bytes, s, S.signatureImage), "_署名入り"); break;
      case "organize": {
        setProgress(0, 1, "整理しています…");
        results.push(...await opOrganize(items[0].bytes, s, baseName(items[0].name)));
        break;
      }
      case "recipe": {
        if (!S.recipeSteps.length) throw new Error("加工を1つ以上追加してください。");
        results.push(...await runRecipe(items,
          (done, total, label) => setProgress(done, total, label)));
        break;
      }
    }
    setProgress(1, 1, "終わりました");
    if (results.length) await showResults(results, { beforeUrl, extractText });
    else if (!errors.length) errors.push({ fileName: "全体", reason: "結果が作れませんでした", next: "設定を確認してもう一度試してください。" });
    showErrors(errors);
    if (results.length) toast(`${results.length}件できました。`);
  } catch (err) {
    if (err.message === "__cancelled__") {
      toast("中止しました。入れたファイルと設定はそのまま残っています。");
    } else {
      showErrors([friendlyError("全体", err), ...errors]);
      if (results.length) await showResults(results, { extractText });
    }
  } finally {
    S.running = false;
    $("#run-button").disabled = false;
    setTimeout(() => { $("#progress-panel").hidden = true; }, 600);
  }
}

/* ---------- 初期化・オフライン ---------- */
renderHome();
const params = new URLSearchParams(location.search);
const startTool = params.get("tool");
if (startTool && toolById(startTool)) openTool(startTool);
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then(() => {
    $("#offline-pill").hidden = false;
  }).catch(() => { /* オフライン対応が使えない環境でも通常利用は可能 */ });
}
