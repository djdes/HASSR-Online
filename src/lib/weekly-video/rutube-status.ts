/**
 * Rutube подключён только после того, как агент сообщил об успешном входе
 * (`weeklyVideo.rutubeStatus` = {"loggedIn":true,...}). Чистая функция — без БД.
 */
export function rutubeConnected(statusJson: string | null | undefined): boolean {
  if (!statusJson) return false;
  try {
    const parsed: unknown = JSON.parse(statusJson);
    return Boolean(parsed) && typeof parsed === "object" && (parsed as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    return false;
  }
}
