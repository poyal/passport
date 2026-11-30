// Match PowerShell's EscapeSingleQuotedStringContent in both 5.1 and 7.
export function psQuote(value: string): string {
  return "'" + value.replace(/['\u2018-\u201b]/g, "$&$&") + "'";
}
