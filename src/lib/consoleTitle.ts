/**
 * Formats the console display and browser tab title from an optional club/group name.
 * Examples:
 *  - "" -> "DVSwitch Console"
 *  - "GTARC" -> "GTARC Console"
 *  - "GTARC Console" -> "GTARC Console"
 */
export function formatConsoleTitle(clubName?: string | null): string {
  const trimmed = (clubName ?? '').trim();
  if (!trimmed) {
    return 'DVSwitch Console';
  }
  return /\bconsole$/i.test(trimmed) ? trimmed : `${trimmed} Console`;
}
