import { type CropRect, cropPixels, cropRect } from "../capture/crop";
import { blobToLinguaMedia, buildMediaFilename } from "../capture/mediaBlob";
import type { LinguaMediaBlob } from "../types";

export function createCropEditor(options: {
  source: () => LinguaMediaBlob | undefined;
  save: (picture: LinguaMediaBlob) => Promise<void>;
  restore: () => Promise<void>;
  isBusy: () => boolean;
  setBusy: (busy: boolean) => void;
  report: (error: unknown) => void;
}) {
  const root = document.createElement("details");
  root.className = "vot-lingua-crop";
  const summary = document.createElement("summary");
  summary.textContent = "Обрезать скрин";
  const canvas = document.createElement("canvas");
  canvas.setAttribute(
    "aria-label",
    "Выделите область скрина мышкой; размеры можно задать ниже",
  );
  let bitmap: ImageBitmap | undefined;
  let disposed = false;
  let loading = false;
  let rect: CropRect = { x: 0, y: 0, width: 1, height: 1 };
  let anchor: { x: number; y: number } | null = null;
  const fields = ["Лево, %", "Верх, %", "Ширина, %", "Высота, %"].map(
    (title) => {
      const label = document.createElement("label");
      label.textContent = title;
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = "100";
      input.step = "1";
      label.append(input);
      return { label, input };
    },
  );
  const draw = () => {
    if (!bitmap) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const x = rect.x * canvas.width,
      y = rect.y * canvas.height,
      w = rect.width * canvas.width,
      h = rect.height * canvas.height;
    context.fillStyle = "#0008";
    context.fillRect(0, 0, canvas.width, y);
    context.fillRect(0, y + h, canvas.width, canvas.height - y - h);
    context.fillRect(0, y, x, h);
    context.fillRect(x + w, y, canvas.width - x - w, h);
    context.strokeStyle = "#9ee6b0";
    context.lineWidth = 2;
    context.strokeRect(x, y, w, h);
    [rect.x, rect.y, rect.width, rect.height].forEach((value, i) => {
      fields[i].input.value = String(Math.round(value * 100));
    });
  };
  const load = async () => {
    if (loading || options.isBusy()) return;
    const media = options.source();
    if (!media) {
      options.report(new Error("В черновике нет скрина"));
      return;
    }
    loading = true;
    try {
      const next = await createImageBitmap(
        new Blob([Uint8Array.from(atob(media.data), (c) => c.charCodeAt(0))], {
          type: media.mime,
        }),
      );
      if (disposed) {
        next.close();
        return;
      }
      bitmap?.close();
      bitmap = next;
      const scale = Math.min(1, 600 / bitmap.width);
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      rect = { x: 0, y: 0, width: 1, height: 1 };
      draw();
    } catch (error) {
      options.report(error);
    } finally {
      loading = false;
    }
  };
  root.addEventListener("toggle", () => {
    if (root.open) void load();
  });
  const position = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    };
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (!bitmap || loading || options.isBusy()) return;
    anchor = position(event);
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!anchor || options.isBusy()) return;
    rect = cropRect(anchor, position(event));
    draw();
  });
  canvas.addEventListener("pointerup", (event) => {
    if (anchor && !options.isBusy()) {
      rect = cropRect(anchor, position(event));
      draw();
    }
    anchor = null;
  });
  canvas.addEventListener("lostpointercapture", () => {
    anchor = null;
  });
  for (const { input } of fields)
    input.addEventListener("change", () => {
      const values = fields.map((f) => f.input.valueAsNumber / 100);
      const next = {
        x: values[0],
        y: values[1],
        width: values[2],
        height: values[3],
      };
      try {
        cropPixels(next, bitmap?.width ?? 0, bitmap?.height ?? 0);
        rect = next;
        draw();
      } catch (error) {
        options.report(error);
      }
    });
  const apply = document.createElement("button");
  apply.type = "button";
  apply.textContent = "Сохранить область";
  apply.addEventListener("click", () => {
    if (!bitmap || loading || options.isBusy()) return;
    try {
      const pixels = cropPixels(rect, bitmap.width, bitmap.height);
      const output = document.createElement("canvas");
      output.width = pixels.width;
      output.height = pixels.height;
      const context = output.getContext("2d");
      if (!context) throw new Error("Браузер не поддерживает обрезку");
      context.drawImage(
        bitmap,
        pixels.x,
        pixels.y,
        pixels.width,
        pixels.height,
        0,
        0,
        pixels.width,
        pixels.height,
      );
      options.setBusy(true);
      output.toBlob(
        (blob) => {
          void (async () => {
            if (!blob) throw new Error("Не удалось сохранить область скрина");
            const media = await blobToLinguaMedia(
              blob,
              buildMediaFilename("crop", Date.now(), "jpg"),
            );
            if (!disposed) {
              await options.save(media);
              root.open = false;
            }
          })()
            .catch(options.report)
            .finally(() => {
              if (!disposed) options.setBusy(false);
            });
        },
        "image/jpeg",
        0.9,
      );
    } catch (error) {
      options.setBusy(false);
      options.report(error);
    }
  });
  const restore = document.createElement("button");
  restore.type = "button";
  restore.textContent = "Вернуть весь скрин";
  restore.addEventListener("click", () => {
    if (options.isBusy()) return;
    options.setBusy(true);
    void options
      .restore()
      .then(() => {
        root.open = false;
      })
      .catch(options.report)
      .finally(() => {
        if (!disposed) options.setBusy(false);
      });
  });
  const controls = document.createElement("div");
  controls.className = "vot-lingua-draft-actions";
  controls.append(...fields.map((f) => f.label), apply, restore);
  root.append(summary, canvas, controls);
  return {
    root,
    reset: () => {
      root.open = false;
      bitmap?.close();
      bitmap = undefined;
    },
    dispose: () => {
      disposed = true;
      bitmap?.close();
    },
  };
}
