(() => {
  const REFRESH_MS = 60_000;
  const state = { data: null, tab: "trending", loading: false };

  const NOTES = {
    trending: "trending solana pools from coingecko onchain (geckoterminal), long-tail tokens included · pools under $20k liquidity hidden",
    gainers: "biggest 24h gainers among solana ecosystem tokens on coingecko · stablecoins and wrapped / tokenized assets hidden",
    volume: "highest 24h trading volume among solana ecosystem tokens on coingecko · stablecoins and wrapped / tokenized assets hidden",
  };

  const $ = (id) => document.getElementById(id);
  const rowsEl = $("rows");
  const theadEl = $("thead");
  const errEl = $("error");
  const board = document.querySelector(".board");

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function fmtUsd(n, opts = {}) {
    if (n === null || n === undefined || !Number.isFinite(n)) return "–";
    const a = Math.abs(n);
    if (opts.compact) {
      if (a >= 1e12) return "$" + (n / 1e12).toFixed(2) + "t";
      if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "b";
      if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "m";
      if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
      return "$" + n.toFixed(0);
    }
    if (a >= 1000) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (a >= 1) return "$" + n.toFixed(a >= 100 ? 2 : 3);
    if (a === 0) return "$0";
    // small prices: show 4 significant digits
    const digits = Math.min(12, Math.max(4, -Math.floor(Math.log10(a)) + 3));
    return "$" + n.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
  }

  function fmtPct(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return { text: "–", cls: "flat" };
    const sign = n > 0 ? "+" : "";
    const cls = n > 0.05 ? "up" : n < -0.05 ? "down" : "flat";
    return { text: sign + n.toFixed(Math.abs(n) >= 100 ? 0 : 1) + "%", cls };
  }

  function ago(iso) {
    const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (s < 10) return "updated just now";
    if (s < 60) return "updated " + s + "s ago";
    return "updated " + Math.round(s / 60) + "m ago";
  }

  function icon(r) {
    if (r.image) {
      return '<img src="' + esc(r.image) + '" alt="" loading="lazy" onerror="this.outerHTML=\'<span class=&quot;ph&quot;>' + esc((r.symbol || "?").slice(0, 2)) + "</span>'\" />";
    }
    return '<span class="ph">' + esc((r.symbol || "?").slice(0, 2)) + "</span>";
  }

  function swapBtn(r) {
    if (!r.swapUrl) return '<span class="swap off" title="no solana contract found on coingecko">no swap</span>';
    return '<a class="swap" href="' + esc(r.swapUrl) + '" target="_blank" rel="noopener" title="swap ' + esc(r.symbol) + ' on jupiter">swap ↗</a>';
  }

  function header(tab) {
    const last = tab === "trending" ? "liquidity" : "market cap";
    theadEl.innerHTML =
      '<div>#</div><div>token</div>' +
      '<div class="r">price</div><div class="r">24h</div><div class="r">volume 24h</div><div class="r">' + last + '</div>' +
      '<div class="r">jupiter</div>';
  }

  function render() {
    const tab = state.tab;
    const d = state.data;
    board.classList.toggle("onchain", tab === "trending");
    header(tab);
    $("tab-note").textContent = NOTES[tab];
    document.querySelectorAll(".tab").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (!d) return;
    const list = d[tab] || [];
    if (!list.length) {
      rowsEl.innerHTML = '<div class="error">no data for this list right now, try refresh in a bit</div>';
      return;
    }
    rowsEl.innerHTML = list
      .map((r, i) => {
        const p = fmtPct(r.change24h);
        const lastVal = tab === "trending" ? r.liquidity : r.marketCap;
        const lastLbl = tab === "trending" ? "liquidity" : (r.marketCapIsFdv ? "fdv" : "market cap");
        const dex = tab === "trending" && r.dex ? '<span class="dex">' + esc(String(r.dex).toLowerCase()) + "</span>" : "";
        return (
          '<div class="row">' +
            '<div class="rank">' + (i + 1) + "</div>" +
            '<div class="tok">' + icon(r) +
              '<div class="names"><span class="sym">' + esc(r.symbol) + dex + "</span>" +
              '<span class="nm">' + esc(r.name) + "</span></div></div>" +
            '<div class="metrics">' +
              '<div class="cell r"><span class="lbl">price</span><span class="num">' + fmtUsd(r.price) + "</span></div>" +
              '<div class="cell r"><span class="lbl">24h</span><span><span class="chg ' + p.cls + '">' + p.text + "</span></span></div>" +
              '<div class="cell r"><span class="lbl">volume 24h</span><span class="num">' + fmtUsd(r.volume24h, { compact: true }) + "</span></div>" +
              '<div class="cell r"><span class="lbl">' + lastLbl + '</span><span class="num">' + fmtUsd(lastVal, { compact: true }) + "</span></div>" +
            "</div>" +
            swapBtn(r) +
          "</div>"
        );
      })
      .join("");
  }

  function renderStats() {
    const d = state.data;
    if (!d) return;
    const sol = (d.volume || []).find((r) => r.id === "solana") || (d.gainers || []).find((r) => r.id === "solana");
    $("st-sol").textContent = sol ? fmtUsd(sol.price) : "–";
    $("st-trend").textContent = String((d.trending || []).length);
    const t = d.trending || [];
    const g = t.filter((r) => (r.change24h || 0) > 0).length;
    const r = t.filter((r) => (r.change24h || 0) < 0).length;
    $("st-gr").innerHTML = '<span style="color:var(--up)">' + g + '</span> / <span style="color:var(--down)">' + r + "</span>";
    const top = (d.gainers || [])[0];
    if (top) {
      const p = fmtPct(top.change24h);
      $("st-top").innerHTML = esc(top.symbol) + ' <span style="color:var(--up);font-size:14px">' + p.text + "</span>";
    } else {
      $("st-top").textContent = "–";
    }
    $("updated").textContent = ago(d.updatedAt);
  }

  async function load(manual) {
    if (state.loading) return;
    state.loading = true;
    const btn = $("refresh");
    btn.classList.add("spin");
    try {
      const res = await fetch("/api/radar" + (manual ? "?fresh=1" : ""), { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "request failed");
      state.data = j;
      errEl.hidden = true;
      render();
      renderStats();
    } catch (e) {
      if (!state.data) {
        rowsEl.innerHTML = "";
        errEl.hidden = false;
        errEl.textContent = "couldn't load coingecko data: " + e.message;
      }
    } finally {
      state.loading = false;
      setTimeout(() => btn.classList.remove("spin"), 400);
    }
  }

  document.querySelectorAll(".tab").forEach((b) =>
    b.addEventListener("click", () => {
      state.tab = b.dataset.tab;
      history.replaceState(null, "", "#" + state.tab);
      render();
    })
  );
  $("refresh").addEventListener("click", () => load(true));

  const h = location.hash.replace("#", "");
  if (["trending", "gainers", "volume"].includes(h)) state.tab = h;

  load(false);
  setInterval(() => load(false), REFRESH_MS);
  setInterval(() => { if (state.data) $("updated").textContent = ago(state.data.updatedAt); }, 5000);
})();
