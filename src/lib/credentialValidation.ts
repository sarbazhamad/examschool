export const ENGLISH_USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;
export const ENGLISH_PASSWORD_REGEX = /^[\x21-\x7E]{4,64}$/;

export function isValidEnglishUsername(value: string): boolean {
  return ENGLISH_USERNAME_REGEX.test(value.trim());
}

export function isValidEnglishPassword(value: string): boolean {
  return ENGLISH_PASSWORD_REGEX.test(value);
}

const PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#';

export function generateEnglishPassword(length = 10): string {
  const bytes = new Uint32Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PASSWORD_CHARSET[bytes[i] % PASSWORD_CHARSET.length];
  }
  return out;
}

export function generateEnglishUsername(
  prefix: string,
  existingUsernames: Set<string>
): string {
  const cleanPrefix =
    prefix
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 12) || 'user';
  for (let attempt = 0; attempt < 50; attempt++) {
    const suffix = Math.floor(100 + Math.random() * 899);
    const candidate = `${cleanPrefix}_${suffix}`;
    if (!existingUsernames.has(candidate)) {
      return candidate;
    }
  }
  return `${cleanPrefix}_${Date.now().toString(36).slice(-5)}`;
}
