const Canvas = require("@napi-rs/canvas");
const { toCdnIfLocal, patchCanvasLoadImageForCdn } = require("./cdn");

// เปิดใช้งานการแปลง CDN ระดับโกลบอล (ทำครั้งเดียว)
patchCanvasLoadImageForCdn();

class ImageCache {
    constructor() {
        // key -> { image, ts }
        this.cache = new Map();
        this.maxEntries = parseInt(process.env.IMAGE_CACHE_MAX_ENTRIES || '200');
        this.ttlMs = parseInt(process.env.IMAGE_CACHE_TTL_MS || '1800000'); // 30 นาที
    }

    _evictIfNeeded() {
        if (this.cache.size <= this.maxEntries) return;
        // ลบตัวที่เก่าสุดหนึ่งรายการ
        let oldestKey = null;
        let oldestTs = Infinity;
        for (const [k, v] of this.cache.entries()) {
            if (v.ts < oldestTs) { oldestTs = v.ts; oldestKey = k; }
        }
        if (oldestKey) this.cache.delete(oldestKey);
    }

    _isExpired(entry) {
        return (Date.now() - entry.ts) > this.ttlMs;
    }

    async getImage(path) {
        const key = typeof path === 'string' ? toCdnIfLocal(path) : path;
        const existing = this.cache.get(key);
        if (existing && !this._isExpired(existing)) {
            return existing.image;
        }
        try {
            const image = await Canvas.loadImage(key);
            const entry = { image, ts: Date.now() };
            this.cache.set(key, entry);
            this._evictIfNeeded();
            return image;
        } catch (error) {
            console.error(`Failed to load image: ${key}`, error);
            return null;
        }
    }

    clearCache() {
        this.cache.clear();
    }

    getCacheSize() {
        return this.cache.size;
    }
}

// สร้าง singleton instance
const imageCache = new ImageCache();

module.exports = { imageCache }; 