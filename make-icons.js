// Renders viewer/icon.svg to the PNG icons (iPhone home screen, manifest, launcher tile) with headless Chrome or Edge,
// Set CHROME_PATH if the browser is not in a usual place.   node make-icons.js
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const dir = path.join(__dirname, "viewer");
const browser = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => p && fs.existsSync(p));
if (!browser) throw new Error("Chrome or Edge not found. Set CHROME_PATH.");
const svg = fs.readFileSync(path.join(dir, "icon.svg"), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tm-icons-"));

for (const s of [180, 192, 512]) {
  const html = path.join(tmp, `icon-${s}.html`), out = path.join(tmp, `icon-${s}.png`);
  // iOS rounds the corners itself, so the PNGs are full-bleed squares (no transparent corners)
  const body = svg.replace(/width="512" height="512"/, `width="${s}" height="${s}"`).replace(/rx="112"/, 'rx="0"');
  fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${s}px;height:${s}px;overflow:hidden;background:#060606}svg{display:block}</style></head><body>${body}</body></html>`);
  for (let i = 0; i < 3 && !fs.existsSync(out); i++)
    execFileSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--user-data-dir=${path.join(tmp, "profile")}`,
      `--window-size=${s},${s}`, `--screenshot=${out}`, "file:///" + html.replace(/\\/g, "/")], { stdio: "ignore" });
  if (!fs.existsSync(out)) throw new Error(`render failed: ${s}`);
  fs.copyFileSync(out, path.join(dir, `icon-${s}.png`));
  console.log(path.join(dir, `icon-${s}.png`), fs.statSync(out).size, "bytes");
}
