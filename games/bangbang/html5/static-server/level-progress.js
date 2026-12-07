// Pure account level math shared by the static server and its tests.
// `levels` is the client m83_chrome_catalog.levels shape: {"1":{"needExp":350},...}
export function addExperience(progress, gain, levels, maxLevel = 40) {
  let level = Math.max(1, Math.trunc(Number(progress?.level) || 1));
  let exp = Math.max(0, Math.trunc(Number(progress?.exp) || 0)) + Math.max(0, Math.trunc(Number(gain) || 0));
  while (level < maxLevel) {
    const need = Number(levels?.[String(level)]?.needExp);
    if (!(need > 0) || exp < need) break;
    exp -= need;
    level += 1;
  }
  return { level, exp };
}
