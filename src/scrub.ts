/**
 * Takes the likely secrets out of a message the app logged: an email address, a
 * token, a password or key given by name, and the query string of any address.
 * App errors go into track.json, steps.json and the CI summary, which is posted
 * on pull requests, and redaction can't reach text the app writes to its console.
 */
export function scrubMessage(message: string): string {
  return (
    message
      // Addresses: drop the query string and fragment, which carry tokens.
      .replace(/\b(https?|wss?):\/\/[^\s'"<>()`]+/gi, (url) => url.split(/[?#]/)[0]!)
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
      // JSON web tokens: three base64url parts, the first starting {"
      .replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]+/g, '[token]')
      .replace(/\b(bearer|basic|token)\s+[\w.~+/=-]{8,}/gi, '$1 [token]')
      // password=…, "apiKey": "…", secret: …
      .replace(
        /(["']?\b[\w-]*(?:token|secret|password|passwd|pwd|api[_-]?key|apikey|sess(?:ion)?[_-]?id|cookie|signature|sig)\b["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
        '$1[hidden]',
      )
      // Long random strings: 24 or more letters and digits mixed, as keys and ids are.
      .replace(/\b(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-z])[\w+/=-]{24,}\b/gi, '[token]')
  );
}
