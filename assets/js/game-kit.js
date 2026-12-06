// Shared browser helpers for Máy Game pages: saved record, status announcements and a small synth.
// Loaded as a module before each game's own script; exposes globalThis.MayGameKit.
import { getSettings } from "./settings.js";

const PREFIX = "may-game:v1:";

let saveWarningAt = 0;
function warnSaveFailure(reason = "unknown") {
  const now = Date.now();
  if (now - saveWarningAt < 5000) return;
  saveWarningAt = now;
  let node = document.getElementById("maygame-save-status");
  if (!node) {
    node = document.createElement("div");
    node.id = "maygame-save-status";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;"
      + "max-width:min(92vw,560px);padding:10px 14px;border-radius:8px;background:#2b2b2b;color:#fff;"
      + "font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35)";
    document.body.append(node);
  }
  node.textContent = reason === "quota"
    ? "Không lưu được tiến trình: trình duyệt đã hết dung lượng. Ván chơi vẫn tiếp tục."
    : reason === "denied"
      ? "Không lưu được tiến trình: trình duyệt đang chặn lưu dữ liệu. Ván chơi vẫn tiếp tục."
      : "Không lưu được tiến trình. Ván chơi vẫn tiếp tục; hãy kiểm tra dung lượng và quyền lưu dữ liệu.";
}

let tabWarningAt = 0;
function warnTabConflict() {
  const now = Date.now();
  if (now - tabWarningAt < 5000) return;
  tabWarningAt = now;
  let node = document.getElementById("maygame-tab-status");
  if (!node) {
    node = document.createElement("div");
    node.id = "maygame-tab-status";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.style.cssText = "position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:9999;"
      + "max-width:min(92vw,560px);padding:10px 14px;border-radius:8px;background:#3a2d14;color:#fff;"
      + "font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35)";
    document.body.append(node);
  }
  node.textContent = "Dữ liệu vừa thay đổi ở tab khác. Tải lại tab này trước khi tiếp tục để tránh ghi đè.";
}
if (typeof addEventListener === "function") {
  addEventListener("storage", (event) => {
    if (event.key?.startsWith(PREFIX)) warnTabConflict();
  });
}

function createStore(id) {
  const key = PREFIX + id;
  return {
    read() {
      try {
        const value = JSON.parse(localStorage.getItem(key) || "null");
        return value && typeof value === "object" && !Array.isArray(value) ? value : null;
      } catch { return null; }
    },
    save(record) {
      try {
        localStorage.setItem(key, JSON.stringify({ ...record, version: record.version ?? 1, updatedAt: Date.now() }));
        return { ok: true, savedAt: Date.now() };
      } catch (error) {
        const reason = error?.name === "QuotaExceededError" ? "quota"
          : error?.name === "SecurityError" ? "denied" : "unknown";
        warnSaveFailure(reason);
        return { ok: false, reason };
      }
    },
    write(record) { return this.save(record).ok; }, // Legacy boolean callers keep working.
  };
}

// Notes are [frequency, startOffsetSeconds, durationSeconds, wave?]; gain stays near -20 dBFS.
function createTone(isMuted) {
  let audio = null;
  const unlock = () => {
    if (isMuted() || getSettings().muted) return null;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return null;
      audio ||= new Audio();
      if (audio.state === "suspended") audio.resume().catch(() => {});
      return audio;
    } catch { return null; }
  };
  return {
    unlock,
    play(notes, gain = .1) {
      const context = unlock();
      if (!context || context.state !== "running") return;
      const now = context.currentTime;
      for (const [frequency, start = 0, duration = .08, wave = "square"] of notes) {
        const oscillator = context.createOscillator();
        const volume = context.createGain();
        oscillator.type = wave;
        oscillator.frequency.setValueAtTime(frequency, now + start);
        volume.gain.setValueAtTime(gain, now + start);
        volume.gain.exponentialRampToValueAtTime(.001, now + start + duration);
        oscillator.connect(volume).connect(context.destination);
        oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
        oscillator.start(now + start);
        oscillator.stop(now + start + duration + .02);
      }
    },
  };
}

function createAnnouncer(element) {
  let timer = 0;
  return (text) => {
    if (!element) return;
    clearTimeout(timer);
    element.textContent = "";
    // Re-set after a tick so repeated messages are announced again.
    timer = setTimeout(() => { element.textContent = text; }, 30);
  };
}

globalThis.MayGameKit = { createStore, createTone, createAnnouncer };
