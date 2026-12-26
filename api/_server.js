// 後端共用：Supabase 連線（secret key）＋ Cron 身分檢查。
// 檔名以底線開頭，Vercel 不會把它當成對外的 API 端點。
//
// 需要的 Vercel 環境變數（Settings → Environment Variables）：
//   SUPABASE_URL         例：https://xxxxx.supabase.co
//   SUPABASE_SECRET_KEY  Supabase 的 secret key（sb_secret_...）。會繞過 RLS，絕對不能寫進 index.html 或 repo
//   CRON_SECRET          自己產生的長亂數；Vercel 觸發 Cron 時會自動帶在 Authorization 標頭
//
// 為什麼不再用 anon key：RLS 打開後 anon 讀到的是「空清單」而不是錯誤，
// Cron 會以為沒有規則、沒有資產，安靜地什麼都不做。所以缺 key 就直接報錯，不退回 anon。

import { timingSafeEqual } from "node:crypto";

// 不是 Vercel Cron（或沒帶對密鑰）就回 401。回傳 true 才能繼續。
export function requireCron(req, res) {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) {
    res.status(500).json({ error: "缺少環境變數 CRON_SECRET" });
    return false;
  }
  const got = Buffer.from(String(req.headers?.authorization || ""));
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

// 回傳 { SUPABASE_URL, headers }；缺環境變數時回 500 並回傳 null。
export function getSupabase(res) {
  const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SECRET_KEY || "").trim();
  if (!SUPABASE_URL || !key) {
    res.status(500).json({ error: "缺少環境變數 SUPABASE_URL / SUPABASE_SECRET_KEY" });
    return null;
  }
  const headers = { apikey: key, "Content-Type": "application/json" };
  // 新版 sb_secret_ 不是 JWT，只放 apikey；舊版 service_role 是 JWT，兩個標頭都要帶
  if (!key.startsWith("sb_")) headers.Authorization = `Bearer ${key}`;
  return { SUPABASE_URL, headers };
}
