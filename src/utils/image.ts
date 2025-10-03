import sharp from 'sharp';

export async function toWebp(input: Buffer, quality?: number): Promise<Buffer> {
  const q = quality !== undefined ? Math.min(100, Math.max(1, Math.floor(quality))) : 80;
  return sharp(input).webp({ quality: q }).toBuffer();
}
