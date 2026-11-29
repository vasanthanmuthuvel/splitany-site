/**
 * Encode/decode a bill into a URL-safe string so a bill can be shared as a
 * link without any server side storage.
 */

/**
 * @param {unknown} payload
 * @returns {string} base64url encoded JSON
 */
export function encodeState(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * @param {string} encoded
 * @returns {unknown} the decoded payload
 */
export function decodeState(encoded) {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
