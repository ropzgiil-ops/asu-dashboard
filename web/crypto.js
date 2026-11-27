'use strict';

/* Client-side decryption of the published dashboard bundle.
 * The site is static, so the only thing published is ciphertext. The key is
 * derived from the password with PBKDF2 and lives only in this browser tab. */
const AsuCrypto = (() => {
  const KEY_NAME = 'asu_key_v1';
  const BUNDLE_URL = 'data/app.enc.json';

  function bytesToB64(bytes) {
    const arr = new Uint8Array(bytes);
    let text = '';
    for (let i = 0; i < arr.length; i++) text += String.fromCharCode(arr[i]);
    return btoa(text);
  }

  function b64ToBytes(value) {
    const text = atob(value);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
    return out;
  }

  async function deriveKey(password, salt, iterations) {
    const material = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: b64ToBytes(salt),
        iterations: Number(iterations) || 600000,
        hash: 'SHA-256',
      },
      material,
      { name: 'AES-GCM', length: 256 },
      true,
      ['decrypt'],
    );
  }

  async function decrypt(blob, key) {
    if (!blob || !blob.salt || !blob.nonce || !blob.ct) throw new Error('bad bundle');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(blob.nonce), tagLength: 128 },
      key,
      b64ToBytes(blob.ct),
    );
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /* Used once on the login page: verifies the password by decrypting the
   * bundle and stores the derived key for this tab only. */
  async function unlock(password, blob) {
    const key = await deriveKey(password, blob.salt, blob.iterations);
    const data = await decrypt(blob, key);
    sessionStorage.setItem(KEY_NAME, bytesToB64(await crypto.subtle.exportKey('raw', key)));
    return data;
  }

  async function loadKey() {
    const stored = sessionStorage.getItem(KEY_NAME);
    if (!stored) return null;
    return crypto.subtle.importKey('raw', b64ToBytes(stored), 'AES-GCM', false, ['decrypt']);
  }

  function isUnlocked() {
    return !!sessionStorage.getItem(KEY_NAME);
  }

  async function decryptWithStoredKey(blob) {
    const key = await loadKey();
    if (!key) throw new Error('locked');
    return decrypt(blob, key);
  }

  async function fetchBundle() {
    const response = await fetch(BUNDLE_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  return { KEY_NAME, BUNDLE_URL, unlock, loadKey, isUnlocked, decryptWithStoredKey, fetchBundle };
})();
