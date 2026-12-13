export type CropRect = { x: number; y: number; width: number; height: number };

/** Coordinates are relative to the original image, independent of CSS scaling. */
export function cropRect(
  a: { x: number; y: number },
  b: { x: number; y: number },
): CropRect {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const x = Math.min(clamp(a.x), clamp(b.x));
  const y = Math.min(clamp(a.y), clamp(b.y));
  return {
    x,
    y,
    width: Math.max(clamp(a.x), clamp(b.x)) - x,
    height: Math.max(clamp(a.y), clamp(b.y)) - y,
  };
}

export function cropPixels(
  rect: CropRect,
  width: number,
  height: number,
): CropRect {
  if (
    ![rect.x, rect.y, rect.width, rect.height, width, height].every(
      Number.isFinite,
    ) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.x + rect.width > 1.000001 ||
    rect.y + rect.height > 1.000001 ||
    width < 1 ||
    height < 1
  ) {
    throw new Error("Выделите область внутри скрина");
  }
  const x = Math.floor(rect.x * width);
  const y = Math.floor(rect.y * height);
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(rect.width * width))),
    height: Math.max(1, Math.min(height - y, Math.round(rect.height * height))),
  };
}
