# Screenshot API (Express + TypeScript + Playwright)

An HTTP API to capture website screenshots using Playwright. Supports caching, ad blocking, full-page captures, format/quality, device presets, and custom viewport sizes.

## Run

- Dev

```bash
npm install
npx playwright install firefox
npm run dev
```

- Prod

```bash
npm run build
npm start
```

Server starts on http://localhost:3000

## Health

- GET `/health` -> `{ ok: true }`

## Screenshot

- GET `/screenshot`

Query parameters:

- url: string (required)
- cache: boolean (default true)
- block_ads: boolean (default false)
- delay: number milliseconds (default 0)
- quality: number 1-100 (jpg/webp only)
- full_page: boolean (default false)
- format: string one of `jpg`, `png`, `webp` (default `png`)
- device: string one of `desktop`, `tablet`, `mobile` (default `desktop`)
- width: number (viewport width override)
- height: number (viewport height override)

Notes:
- For `format=jpg`, we capture as JPEG.
- For `format=webp`, we capture as JPEG then convert to WebP using sharp.
- `quality` is ignored for `png`.

### Example

Save a full-page PNG of example.com:

```bash
curl -L "http://localhost:3000/screenshot?url=https://example.com&full_page=1&format=png" --output example.png
```

JPEG at quality 70 with ad blocking, mobile viewport:

```bash
curl -L "http://localhost:3000/screenshot?url=https://example.com&format=jpg&quality=70&device=mobile&block_ads=1" --output example.jpg
```

WebP at quality 80, custom 1200x800 viewport:

```bash
curl -L "http://localhost:3000/screenshot?url=https://example.com&format=webp&quality=80&width=1200&height=800" --output example.webp
```

## Env

- PORT: server port (default 3000)

## Caching

Simple in-memory LRU (max 100 items, TTL 5 minutes) keyed by URL+params. Disable with `cache=0`.

## Ad Blocking

Basic blocklist for common ad/analytics hosts via Playwright routing. Not exhaustive.

## License

MIT
