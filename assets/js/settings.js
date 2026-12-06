// Shared local settings: motion preference and a global game mute switch.
const KEY = "may-game:v1:settings";
const DEFAULTS = { muted: false, motion: "system" };

function normalize(value) {
  const motion = ["system", "full", "reduced"].includes(value?.motion) ? value.motion : DEFAULTS.motion;
  return { muted: value?.muted === true, motion };
}

export function getSettings() {
  try { return normalize(JSON.parse(localStorage.getItem(KEY) || "null")); } catch { return { ...DEFAULTS }; }
}

export function setSettings(patch) {
  const next = normalize({ ...getSettings(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* keep the session value */ }
  applySettings(next);
  return next;
}

export function effectiveMotion(settings = getSettings()) {
  if (settings.motion === "reduced") return "reduced";
  if (settings.motion === "full") return "full";
  return matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full";
}

export function applySettings(settings = getSettings()) {
  document.documentElement.dataset.motion = effectiveMotion(settings);
  document.documentElement.dataset.gameMuted = String(settings.muted);
}

if (typeof document !== "undefined") {
  applySettings();
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", () => applySettings());
  addEventListener("storage", (event) => {
    if (event.key === KEY) applySettings(getSettings());
  });
}
