"""Prepare independent MP4 translation inputs. Requires Python 3.8+ and FFmpeg."""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from uuid import uuid4


def probe(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type",
         "-of", "json", str(path)], capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


def prepare(source, directory, base_url, length):
    base = urlsplit(base_url)
    if base.scheme != "https" or not base.hostname or base.query or base.fragment or base.username or base.password:
        raise ValueError("Укажите прямой HTTPS-адрес каталога для будущих MP4.")
    if not 1 <= length <= 10800:
        raise ValueError("Длительность фрагмента должна быть от 1 до 10800 секунд.")
    if not source.is_file():
        raise ValueError("Исходный видеофайл не найден.")
    if directory.exists():
        raise ValueError("Папка результата уже существует. Укажите новую папку.")
    for name in ("ffmpeg", "ffprobe"):
        if not shutil.which(name):
            raise ValueError(f"Для подготовки нужен {name} в PATH.")
    media = probe(source)
    duration = float(media["format"]["duration"])
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("Не удалось определить длительность записи.")
    if not any(stream["codec_type"] == "audio" for stream in media["streams"]):
        raise ValueError("У файла нет звуковой дорожки.")
    count = math.ceil(duration / length)
    if count > 1000:
        raise ValueError("Выберите более длинные части (до 1000 файлов).")
    directory.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as temp:
        stage = Path(temp) / "parts"
        stage.mkdir()
        parts = []
        prefix = uuid4().hex[:12]
        for index in range(count):
            start = index * length
            end = min(duration, start + length)
            name = f"{prefix}-part-{index + 1:03d}.mp4"
            print(f"Часть {index + 1}/{count}  {start:g}–{end:g} с", flush=True)
            # The original picture stays in the browser. A low-rate black video
            # track keeps the translation input an ordinary self-contained MP4.
            subprocess.run([
                "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-ss", str(start), "-i", str(source), "-f", "lavfi", "-i",
                "color=c=black:s=96x64:r=2", "-t", str(end-start),
                "-map", "1:v:0", "-map", "0:a:0", "-map_metadata", "-1",
                "-map_chapters", "-1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-preset", "veryfast", "-threads:v", "1", "-af",
                "aresample=16000:async=1:first_pts=0,apad", "-ac", "1",
                "-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart",
                str(stage / name)], check=True)
            actual = probe(stage / name)
            if (abs(float(actual["format"]["duration"]) - (end-start)) > 1 or
                    not any(s["codec_type"] == "audio" for s in actual["streams"])):
                raise ValueError(f"Неверная длительность или отсутствует звук в {name}.")
            parts.append({"start": start, "end": end, "url": base_url.rstrip("/") + "/" + name})
        (stage / "parts.json").write_text(json.dumps(
            {"format": "vot-parts-v1", "parts": parts}, indent=2) + "\n", encoding="utf-8")
        if directory.exists():
            raise ValueError("Папка результата уже существует.")
        os.rename(stage, directory)
    print(f"Готово. Загрузите MP4 в {base_url} и выберите {directory / 'parts.json'} в VOT.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("base_url", help="HTTPS folder where you will host the generated MP4s")
    parser.add_argument("--seconds", type=int, default=10800)
    args = parser.parse_args()
    try:
        prepare(args.source.absolute(), args.output.absolute(), args.base_url, args.seconds)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"Ошибка подготовки: {error}")
