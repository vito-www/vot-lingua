// Parts describe real, independently playable media on the original timeline.
export const MAX_PART = 4 * 3600;

export function readParts(data, duration) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw Error("Не удалось определить длительность записи.");
  if (data?.format !== "vot-parts-v1" || !Array.isArray(data.parts) ||
      !data.parts.length || data.parts.length > 1000)
    throw Error("Выберите parts.json, созданный утилитой prepare_parts.py.");
  let end = 0;
  const urls = new Set();
  const parts = data.parts.map((entry) => {
    if (!entry || !Number.isFinite(entry.start) || !Number.isFinite(entry.end) ||
        Math.abs(entry.start - end) > 0.001 || entry.end <= end ||
        entry.end - end > MAX_PART)
      throw Error("В списке частей есть пропуск, перекрытие или слишком длинная часть.");
    let url;
    try { url = new URL(entry.url); } catch {}
    if (url?.protocol !== "https:" || url.username || url.password || url.hash || urls.has(url.href))
      throw Error("Для каждой части нужна отдельная прямая HTTPS-ссылка на файл.");
    urls.add(url.href);
    const part = { start: end, end: entry.end, url: url.href };
    end = entry.end;
    return part;
  });
  if (Math.abs(end - duration) > 1)
    throw Error("Длительность частей отличается от длительности открытого видео.");
  return parts;
}

export function partAt(parts, time) {
  return parts.findIndex((part) => time >= part.start && time < part.end);
}

// Chapter markers in the freeCodeCamp compilation of CS50x 2026.
const courseId = "gmuTjeQUbTM";
const lectures = [
  [0, "0", "Scratch"],
  [7060, "1", "C"],
  [16078, "2", "Arrays"],
  [24812, "3", "Algorithms"],
  [31987, "4", "Memory"],
  [40382, "5", "Data Structures"],
  [47955, "6", "Python"],
  [56926, "7", "SQL"],
  [65059, "ai", "Artificial Intelligence"],
  [67927, "8", "HTML, CSS, JavaScript"],
  [76459, "9", "Flask"],
  [85254, "10", "The End"],
];

export function courseParts(videoData, duration, page) {
  if (videoData.videoId !== courseId || !Number.isFinite(duration) ||
      duration <= lectures.at(-1)[0] || duration - lectures.at(-1)[0] > MAX_PART) return null;
  const url = new URL(page);
  if (!/(^|\.)youtube(?:-nocookie)?\.com$/.test(url.hostname)) return null;
  const id = url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/embed\/([^/]+)\/?$/)?.[1];
  if (id !== courseId) return null;
  return lectures.map(([start, number, title], index) => {
    const file = number === "ai" ? "ai" : "lecture" + number;
    return { start, end: lectures[index + 1]?.[0] ?? duration, title,
      url: `https://cdn.cs50.net/2025/fall/lectures/${number}/${file}-360p.mp4` };
  });
}
