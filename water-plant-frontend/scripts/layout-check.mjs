// Drives headless Chrome over CDP to measure the real layout at several viewport widths.
// Usage: node scripts/layout-check.mjs   (needs the dev server on :5173 and the API on :8000)
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://127.0.0.1:5173/";
const SHIFT_ID = process.env.SHIFT_ID ?? "1d8ac8c4-324b-49e1-9d8c-1bcec47af4eb";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), "wp-chrome-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--remote-debugging-port=9333", `--user-data-dir=${profile}`, "--no-first-run", "about:blank",
], { stdio: "ignore" });

async function targetUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("Chrome did not start");
}

const ws = new WebSocket(await targetUrl());
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const n = ++id;
    pending.set(n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const run = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval failed");
  return r.result?.result?.value;
};

const report = [];
const fail = [];
const MEASURE = `(async () => {
  // Force-resolve both @font-face files so the check proves they load, not that the page happened to use them yet.
  await Promise.all([document.fonts.load("700 16px 'Archivo Variable'"), document.fonts.load("16px 'Atkinson Hyperlegible Next Variable'")]);
  const de = document.documentElement;
  const wide = [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > de.clientWidth + 1; }).slice(0,3).map(e => e.className || e.tagName);
  const vis = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return st.display !== "none" && r.width > 0; };
  const small = [...document.querySelectorAll("button, input, select, a")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && !e.classList.contains("sr-only") && (r.height < 40) }).slice(0,4).map(e => (e.textContent||e.id||e.tagName).trim().slice(0,24) + ":" + Math.round(e.getBoundingClientRect().height));
  return { scrollW: de.scrollWidth, clientW: de.clientWidth, overflow: de.scrollWidth > de.clientWidth + 1, wide, small,
    archivo: document.fonts.check("700 16px 'Archivo Variable'"), atkinson: document.fonts.check("16px 'Atkinson Hyperlegible Next Variable'"),
    slip: vis(".slip"), slipbar: vis(".slipbar") };
})()`;

async function setView(width, height) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
}
async function load(url) {
  await send("Page.enable");
  await send("Page.navigate", { url });
  await sleep(2500);
}
async function setInput(selector, value) {
  // Real focus + selection + key events, like a person typing.
  await run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select(); })()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await send("Input.insertText", { text: value });
}
async function waitFor(expr, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await run(expr)) return true;
    await sleep(250);
  }
  throw new Error("timed out waiting for: " + expr);
}
const clickText = (text, sel = "button") =>
  run(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.includes(${JSON.stringify(text)})); if (!b) return false; b.click(); return true; })()`);

function check(label, m, expect = {}) {
  report.push({ label, ...m });
  if (m.overflow) fail.push(`${label}: horizontal overflow ${m.scrollW}>${m.clientW} (${m.wide.join(", ")})`);
  if (!m.archivo || !m.atkinson) fail.push(`${label}: web fonts not loaded (archivo=${m.archivo}, atkinson=${m.atkinson})`);
  for (const [k, v] of Object.entries(expect)) if (m[k] !== v) fail.push(`${label}: expected ${k}=${v}, got ${m[k]}`);
}

for (const [w, h] of [[360, 740], [768, 1024], [1366, 800]]) {
  await setView(w, h);
  await send("Network.enable");
  await send("Network.clearBrowserCookies"); // each viewport starts signed out
  await load(BASE);
  await run("sessionStorage.clear()");
  await load(BASE);
  check(`sign-in @${w}`, await run(MEASURE));

  await setInput("#u", "cashier");
  await setInput("#p", "demo-password-123");
  await clickText("Sign in", "button[type=submit]");
  // PBKDF2 login is slow on this machine (about 7s), so wait for the UI instead of a fixed sleep.
  await waitFor(`!document.querySelector("#u") && !!document.querySelector(".gate__body, .shell__bar")`, 40000);
  await sleep(400);
  await waitFor(`!document.querySelector(".gate .skeleton")`, 20000);
  check(`open-shift @${w}`, await run(MEASURE));
  report.at(-1).slipText = (await run(`document.querySelector(".gate__body")?.innerText ?? ""`))?.replace(/\n+/g, " | ").slice(0, 160);
  // One click continues the cashier's own open shift, no ID typed.
  if (await clickText("Continue shift")) await waitFor(`!!document.querySelector("[role=combobox]")`, 20000);

  await run(`sessionStorage.setItem("wp.cashShiftId", ${JSON.stringify(SHIFT_ID)})`);
  await load(BASE);
  await waitFor(`!!document.querySelector("[role=combobox]")`, 20000);
  check(`sale-empty @${w}`, await run(MEASURE), { slip: true });

  // The customer field is a combobox now: open it, check the list and the add/guest actions fit.
  await run(`(() => { const el = document.querySelector('[role=combobox]'); el.focus(); el.click(); })()`);
  try {
    await waitFor(`!!document.querySelector(".picker__add")`, 20000);
  } catch (e) {
    // The picker is the hardest part to debug headlessly, so print what was on screen.
    console.log("picker did not open. panel:", await run(`document.querySelector(".picker__panel")?.outerHTML?.slice(0,400) ?? "none"`));
    console.log("page text:", await run(`document.body.innerText.replace(/\\n+/g," | ").slice(0,300)`));
    throw e;
  }
  check(`picker-open @${w}`, await run(MEASURE));
  // Urdu is right-to-left: the same screen must still fit with the direction flipped.
  await run(`document.documentElement.setAttribute("dir", "rtl")`);
  check(`picker-rtl @${w}`, await run(MEASURE));
  await run(`document.documentElement.setAttribute("dir", "ltr")`);
  report.at(-1).slipText = (await run(`document.querySelector(".picker__panel")?.innerText ?? ""`))?.replace(/\n+/g, " | ").slice(0, 160);

  // The add-customer form inside the sale must also fit, at every width.
  await clickText("Add new customer", ".picker__add");
  await waitFor(`!!document.querySelector(".newcust")`, 10000);
  check(`new-customer @${w}`, await run(MEASURE));
  await clickText("Cancel", ".newcust button");
  await waitFor(`!!document.querySelector("[role=combobox]")`, 10000);

  await setInput("[role=combobox]", "Ahmed");
  await waitFor(`!!document.querySelector(".result")`, 20000);
  await run(`document.querySelector(".result").click()`);
  await waitFor(`!!document.querySelector(".ledger")`, 20000);
  await waitFor(`!![...document.querySelectorAll(".tile")].find(e => e.textContent.includes("19L refill"))`, 20000);
  await clickText("19L refill", ".tile");
  await setInput("#tender", "500");
  await waitFor(`!!document.querySelector(".slip__change")`, 5000);
  const m = await run(MEASURE);
  // Desktop/tablet: slip is a sticky column and the bottom bar is hidden. Phone: the bar shows.
  check(`sale-filled @${w}`, m, w >= 900 ? { slip: true, slipbar: false } : { slipbar: true });
  const slip = await run(`document.querySelector(".slip")?.innerText`);
  report.at(-1).slipText = slip?.replace(/\n+/g, " | ").slice(0, 160);

  // Save through the real button once (desktop only, so the check does not pile up sales).
  if (w === 1366) {
    await clickText("Save sale", ".slip button");
    await waitFor(`!![...document.querySelectorAll(".slip__title")].find(e => /Sale saved|Sale slip/.test(e.textContent)) && !document.querySelector(".alert--info")`, 30000);
    report.at(-1).saved = await run(`document.querySelector(".slip")?.innerText.replace(/\\n+/g, " | ").slice(0, 160)`);
    if (await run(`!!document.querySelector(".slip .stamp")`)) {
      await clickText("New sale", ".slip button");
      await waitFor(`document.querySelector("[role=combobox]")?.value === ""`, 5000);
    }
  }

  // Main navigation: Bills and Messages are one click away from the sale.
  for (const [label, key] of [["Bills", "bills"], ["Messages", "messages"]]) {
    await clickText(label, ".nav__link");
    await waitFor(`!!document.querySelector(".page__title") && !document.querySelector(".skeleton")`, 20000);
    check(`${key} @${w}`, await run(MEASURE));
    report.at(-1).slipText = (await run(`(document.querySelector(".bills, .msgs, .empty, .alert")?.innerText ?? "")`))?.replace(/\n+/g, " | ").slice(0, 160);
  }
}

ws.close();
chrome.kill();

for (const r of report) {
  console.log(`${r.label.padEnd(18)} ${r.overflow ? "OVERFLOW" : "fits    "} w=${r.clientW} fonts=${r.archivo && r.atkinson ? "ok" : "MISSING"} small-targets=[${r.small.join("; ")}]`);
  if (r.slipText) console.log(`${"".padEnd(18)} text: ${r.slipText}`);
  if (r.saved) console.log(`${"".padEnd(18)} after save: ${r.saved}`);
}
console.log(fail.length ? `\nFAILED:\n- ${fail.join("\n- ")}` : "\nAll layout checks passed.");
process.exit(fail.length ? 1 : 0);
