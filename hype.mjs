// hype.mjs — Hoodwarts-style Hype scoring for WL Scout (display only).
//
// Deterministic 0–100 score per drop, computed at bake time in
// build-feeds.mjs from signals the pipeline already has (MintGo snapshot:
// stage timing/status, mint price, floor, 1h sales, mint progress, creator
// history, X presence). Every score ships with human-readable reason
// strings — the reasons are the product, the number is the summary.
//
// Desk-verdict override: standing verdicts from
// goals/robinhood-chain-free-mint-watch/hidden_files/desk-verdicts.json are
// read BEFORE scoring. FAIL / NEVER / DEAD caps the score at 10 and the
// first reason string names the verdict — a standing verdict is never
// re-scored into a high tier. LEAD_ONLY / CAP_BLOCKED are noted, not capped.
//
// Read-only: no wallet, no signing, no minting. This module only reads a
// local JSON file and scores plain objects.
import { readFileSync } from "node:fs";

export const HYPE_CAPS = { desk: 10, upcoming: 69 };
const DESK_HARD = new Set(["FAIL", "NEVER", "DEAD"]);

export function loadDeskVerdicts(path) {
  const map = new Map();
  try {
    const j = JSON.parse(readFileSync(path, "utf8"));
    for (const e of j.verdicts || []) {
      if (e && e.contract) map.set(String(e.contract).toLowerCase(), e);
    }
  } catch (err) {
    console.error("hype: desk-verdicts unavailable:", err.message);
  }
  return map;
}

const fmtEth = (v) => (v == null ? "?" : String(Math.round(v * 1e6) / 1e6));
const fmtH = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : h + "h";
};

export function scoreHype(d, desk, now = Date.now()) {
  const reasons = [];
  let pts = 0;
  const add = (p, text) => { pts += p; reasons.push(text); };

  const startAt = d.startAt ?? null, endAt = d.endAt ?? null;
  const soldOut = !!d.soldOut;
  const liveByClock = startAt != null && startAt <= now && (endAt == null || now <= endAt);
  const live = !soldOut && (d.status === "live" || liveByClock);
  const ended = !soldOut && !live && endAt != null && endAt < now;
  const stage = d.stageLabel || "Stage";

  // --- stage timing (max +25) ---
  if (soldOut) add(20, "Sold out +20");
  else if (live) add(25, `${stage} live now +25`);
  else if (ended) add(0, "Stage already ended +0");
  else if (startAt != null && startAt > now) {
    const dt = startAt - now;
    if (dt < 3600e3) add(18, `Mint window opens in ${fmtH(dt)} (<1h) +18`);
    else if (dt < 6 * 3600e3) add(12, `Mint window opens in ${fmtH(dt)} +12`);
    else if (dt < 24 * 3600e3) add(8, `Mint window opens in ${fmtH(dt)} +8`);
    else add(4, `Mint window opens in ${fmtH(dt)} +4`);
  } else add(0, "Stage timing unknown +0");

  // --- mint price (max +15) ---
  const price = d.mintPriceEth;
  if (price === 0) add(15, "Free mint +15");
  else if (price != null && price <= 0.0005) add(10, `Near-free mint (${fmtEth(price)} ETH) +10`);
  else if (price != null && price <= 0.002) add(6, `Low mint price (${fmtEth(price)} ETH) +6`);
  else add(0, `Paid mint (${fmtEth(price)} ETH) +0`);

  // --- floor vs mint (max +25) ---
  const floor = d.floorEth;
  const ratio = d.ratio === "inf" ? Infinity : (typeof d.ratio === "number" ? d.ratio : null);
  if (floor == null) add(0, "No floor data on any venue +0");
  else if (ratio === Infinity) add(25, `Floor ${fmtEth(floor)} ETH over a free mint +25`);
  else if (ratio != null && ratio >= 2) add(25, `Floor ${ratio.toFixed(1)}× mint price +25`);
  else if (ratio != null && ratio >= 1.5) add(20, `Floor ${ratio.toFixed(1)}× mint price +20`);
  else if (ratio != null && ratio >= 1.1) add(14, `Floor ${ratio.toFixed(1)}× mint price +14`);
  else if (ratio != null && ratio >= 1) add(8, `Floor ${ratio.toFixed(1)}× mint price +8`);
  else if (ratio != null) add(0, `Floor below mint price (${ratio.toFixed(1)}×) +0`);
  else add(0, `Floor ${fmtEth(floor)} ETH, no mint price to compare +0`);

  // --- trading activity, last hour (max +15) ---
  const s1h = d.sales1h;
  if (s1h == null) add(0, "Sales data not reported +0");
  else if (s1h >= 10) add(15, `${s1h} sales in the last hour +15`);
  else if (s1h >= 5) add(11, `${s1h} sales in the last hour +11`);
  else if (s1h >= 2) add(7, `${s1h} sales in the last hour +7`);
  else if (s1h >= 1) add(4, "1 sale in the last hour +4");
  else add(0, "No sales in the last hour +0");

  // --- mint progress (max +10) ---
  const pct = d.progressPct;
  if (pct == null) add(0, "Mint progress not reported +0");
  else if (pct >= 90) add(10, `Supply ${Math.round(pct)}% minted +10`);
  else if (pct >= 75) add(8, `Supply ${Math.round(pct)}% minted +8`);
  else if (pct >= 50) add(6, `Supply ${Math.round(pct)}% minted +6`);
  else if (pct >= 25) add(3, `Supply ${Math.round(pct)}% minted +3`);
  else add(0, `Supply ${Math.round(pct)}% minted +0`);

  // --- presence / creator track record (max +10) ---
  if (d.twitter) add(4, "Project X account linked +4");
  else add(0, "No X account linked +0");
  const dp = d.deployerProjects;
  if (dp != null && dp >= 5) add(6, `Creator has shipped ${dp} collections +6`);
  else if (dp != null && dp >= 2) add(3, `Creator has shipped ${dp} collections +3`);
  else if (dp != null) add(0, "First collection from this creator +0");

  // --- small-supply discount (Hoodwarts lowers tiny supplies) ---
  if (d.supply != null && d.supply > 0 && d.supply < 1000) add(-10, `Small supply (${d.supply}) −10`);

  let score = Math.max(0, Math.min(100, Math.round(pts)));
  let capped = null;

  // --- upcoming cap: "early" drops stay below the top until live ---
  if (!live && !soldOut && !ended && score > HYPE_CAPS.upcoming) {
    score = HYPE_CAPS.upcoming;
    capped = "upcoming";
    reasons.push(`Upcoming — capped at ${HYPE_CAPS.upcoming} until the stage goes live`);
  }

  // --- desk-verdict override (read before scoring; applied last, wins) ---
  let deskVerdict = null;
  if (desk && desk.verdict) {
    deskVerdict = desk.verdict;
    if (DESK_HARD.has(desk.verdict)) {
      const basis = String(desk.basis || "").slice(0, 90);
      reasons.unshift(`⛔ Desk verdict: ${desk.verdict}${basis ? " — " + basis : ""}`);
      if (score > HYPE_CAPS.desk) { score = HYPE_CAPS.desk; capped = "desk"; }
    } else {
      reasons.push(`Desk verdict on file: ${desk.verdict} (noted, not desk-cleared)`);
    }
  }

  const band = capped === "desk" ? "CAPPED" : score >= 70 ? "HOT" : score >= 45 ? "WARM" : score >= 20 ? "MILD" : "COLD";
  return { score, band, capped, deskVerdict, reasons };
}
