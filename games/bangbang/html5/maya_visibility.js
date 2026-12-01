// Native battle_map_1 bushes: two authored rectangular cell groups.
export function mayaBush(position) {
  const x = Math.floor(position[0] / 24), y = Math.floor(position[1] / 24);
  if (x >= 25 && x <= 30 && y >= 9 && y <= 22) return -5;
  if (x >= 59 && x <= 65 && y >= 27 && y <= 41) return -6;
  return 0;
}
export function mayaVisible(observer, target) {
  const bush = mayaBush(target);
  return !bush || mayaBush(observer) === bush;
}
