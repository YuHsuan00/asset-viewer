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

// 打 Supabase REST 一律用這個，不要直接用 fetch。
//
// 為什麼需要重試（2026-12-26 實際發生）：用 sb_secret_ 金鑰時，Supabase 閘道會替每個請求臨時換發 JWT，
// 偶爾因為主機之間的時鐘差被 PostgREST 以 401 / PGRST303 拒絕——同一毫秒、同一把金鑰，一個 200 一個 401。
// 定期定額搶佔成功後，如果扣款或入帳那一步剛好被拒絕，帳就會對不起來，所以一定要重試。
// 只重試 401：這代表請求在執行前就被擋下，資料沒有被動到，重送不會造成重複扣款。
// 逾時或 5xx 不重試，因為無法確定資料庫是否已經執行過。
const RETRY_DELAYS_MS = [500, 1500, 3000];
export async function sbFetch(url, options) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, options);
    if (r.status !== 401 || i >= RETRY_DELAYS_MS.length) return r;
    console.warn(`Supabase 回 401，${RETRY_DELAYS_MS[i]}ms 後重試（第 ${i + 1} 次）`);
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[i]));
  }
}
