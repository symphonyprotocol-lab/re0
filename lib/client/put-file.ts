'use client';

import { put } from '@vercel/blob/client';

/** An upload ticket as the API answers it (lib/infra/blob.ts `UploadTicket`). */
export interface UploadTarget {
  pathname: string;
  token: string;
  /** Set when files are kept in an S3-compatible store: the app's own upload address. */
  uploadUrl?: string;
}

/**
 * Sends one file where its ticket says: to the app (`uploadUrl`, a single
 * PUT) or straight to Vercel Blob. Rejects on failure; an aborted transfer
 * rejects with an `AbortError`.
 */
export async function putFile(
  target: UploadTarget,
  file: Blob,
  options: { contentType?: string; signal?: AbortSignal; onProgress?: (percent: number) => void } = {},
): Promise<void> {
  const { contentType, signal, onProgress } = options;
  if (!target.uploadUrl) {
    await put(target.pathname, file, {
      access: 'private',
      token: target.token,
      contentType,
      /* Large files: parts upload in parallel and a dropped one is retried alone. */
      multipart: file.size > 8 * 1024 * 1024,
      abortSignal: signal,
      onUploadProgress: onProgress ? (event) => onProgress(Math.round(event.percentage)) : undefined,
    });
    return;
  }
  const uploadUrl = target.uploadUrl;
  /* XMLHttpRequest, for the progress of what is sent; fetch has none. */
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    request.open('PUT', uploadUrl);
    request.setRequestHeader('content-type', contentType || file.type || 'application/octet-stream');
    if (onProgress) request.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
    request.onload = () => {
      signal?.removeEventListener('abort', abort);
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(`upload failed (${request.status})`));
    };
    request.onerror = () => {
      signal?.removeEventListener('abort', abort);
      reject(new Error('upload failed'));
    };
    request.onabort = () => {
      signal?.removeEventListener('abort', abort);
      reject(new DOMException('aborted', 'AbortError'));
    };
    request.send(file);
  });
}
