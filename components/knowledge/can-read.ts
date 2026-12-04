/** Whether a file can be read now. It asks for its first byte only, and reads nothing of the answer. */
export async function canRead(url: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(url, { headers: { range: 'bytes=0-0' }, signal });
    void response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}
