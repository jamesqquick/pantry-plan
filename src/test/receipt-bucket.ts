export type StoredReceiptObject = {
  key: string;
  bytes: Uint8Array;
  contentType: string | undefined;
  uploaded: Date;
};

export function createReceiptBucket() {
  const objects = new Map<string, StoredReceiptObject>();
  const objectMetadata = (stored: StoredReceiptObject) => ({
    key: stored.key,
    size: stored.bytes.byteLength,
    uploaded: stored.uploaded,
  });
  const bucket = {
    async put(key: string, value: BodyInit | null, options?: R2PutOptions) {
      if (value === null) throw new TypeError("Test bucket does not store null objects.");
      const bytes = new Uint8Array(await new Response(value).arrayBuffer());
      const stored = {
        key,
        bytes,
        contentType: options?.httpMetadata && !(options.httpMetadata instanceof Headers)
          ? options.httpMetadata.contentType
          : undefined,
        uploaded: new Date(),
      };
      objects.set(key, stored);
      return objectMetadata(stored);
    },
    async get(key: string) {
      const stored = objects.get(key);
      const bytes = stored ? new Uint8Array(stored.bytes.byteLength) : null;
      if (stored && bytes) bytes.set(stored.bytes);
      return stored ? {
        ...objectMetadata(stored),
        body: new Blob([bytes!.buffer]).stream(),
      } : null;
    },
    async head(key: string) {
      const stored = objects.get(key);
      return stored ? objectMetadata(stored) : null;
    },
    async delete(keys: string | string[]) {
      for (const key of typeof keys === "string" ? [keys] : keys) objects.delete(key);
    },
    async list(options?: R2ListOptions): Promise<R2Objects> {
      const all = [...objects.values()]
        .filter(({ key }) => key.startsWith(options?.prefix ?? ""))
        .sort((a, b) => a.key.localeCompare(b.key));
      const start = options?.cursor ? Number(options.cursor) : 0;
      const limit = options?.limit ?? 1000;
      const page = all.slice(start, start + limit).map((stored) => objectMetadata(stored) as R2Object);
      const next = start + limit;
      return next < all.length
        ? { objects: page, delimitedPrefixes: [], truncated: true, cursor: String(next) }
        : { objects: page, delimitedPrefixes: [], truncated: false };
    },
  };

  return { bucket: bucket as unknown as R2Bucket, objects };
}
