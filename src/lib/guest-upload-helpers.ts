// Pure helpers for shareable multi-uploader tokens and collaborator names

export const UPLOAD_TOKEN_RE = /^[\w-]{20,48}$/;

export function isValidUploadToken(token: string): boolean {
  return UPLOAD_TOKEN_RE.test(token);
}

// Normalizes a guest collaborator's display name (2..60 chars)
export function normalizeUploaderName(raw: string): string | null {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length < 2) return null;
  return cleaned.slice(0, 60);
}
