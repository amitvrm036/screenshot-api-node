import { LRUCache } from 'lru-cache';

type CacheValue = { buffer: Buffer; contentType: string };

let cache: LRUCache<string, CacheValue> | null = null;

export function getCache() {
  if (!cache) {
    cache = new LRUCache<string, CacheValue>({
      max: 100, // items
      ttl: 1000 * 60 * 5, // 5 minutes
      allowStale: false,
      updateAgeOnGet: true,
    });
  }
  return cache;
}
