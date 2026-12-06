// Catalog search/status rules shared by the homepage module and Node checks.
export function normalizeSearch(value = "") {
  return String(value).toLocaleLowerCase("vi")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

function searchText(game) {
  return normalizeSearch([game.title, game.id, game.category, game.description,
    ...(Array.isArray(game.aliases) ? game.aliases : [])].filter(Boolean).join(" "));
}

export function matchesGame(game, query) {
  const needle = normalizeSearch(query);
  return !needle || searchText(game).includes(needle);
}

export function isResumable(game, record) {
  const phase = record?.current?.phase;
  if (!phase || phase === "over") return false;
  return phase !== "won" || game?.continueAfterWin === true;
}
