#!/usr/bin/env python3
import os, re, shutil, subprocess, tempfile

PUBLIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
SRC = os.path.join(PUBLIC, "icon.svg")
CHROME = os.environ.get("CHROME") or shutil.which("google-chrome") or shutil.which("chromium") or "/usr/bin/google-chrome"
SPLASHES = [(750, 1334, 2), (828, 1792, 2), (1125, 2436, 3), (1170, 2532, 3), (1179, 2556, 3), (1206, 2622, 3),
            (1242, 2688, 3), (1260, 2736, 3), (1284, 2778, 3), (1290, 2796, 3), (1320, 2868, 3)]


def shoot(body, width, height, out, tmp, background):
    page = os.path.join(tmp, f"{width}x{height}-{background}.html")
    open(page, "w").write(f'<html><body style="margin:0;background:transparent">{body}</body></html>')
    subprocess.run([CHROME, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--password-store=basic",
                    f"--user-data-dir={os.path.join(tmp, 'profile')}", f"--default-background-color={background}",
                    f"--window-size={width},{height}", f"--screenshot={out}", "file://" + page],
                   check=True, timeout=90, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def render(svg, size, out, tmp, transparent):
    src = os.path.join(tmp, f"{size}-{transparent}.svg")
    open(src, "w").write(svg)
    shoot(f'<img src="file://{src}" width="{size}" height="{size}" style="display:block">', size, size, out, tmp,
          "00000000" if transparent else "000000FF")


def splash(width, height, scale, out, tmp):
    size = 72 * scale
    shoot(f'<img src="file://{os.path.abspath(SRC)}" width="{size}" height="{size}" style="position:absolute;left:{(width - size) / 2}px;top:{(height - size) / 2}px">',
          width, height, out, tmp, "0C0D12FF")


def main():
    svg = open(SRC).read()
    flat = re.sub(r'rx="11[35]"', 'rx="0"', svg)
    safe = flat.replace('<g id="mark">', '<g id="mark" transform="translate(256 256) scale(.78) translate(-256 -256)">')
    jobs = [("icon-180.png", flat, 180, False), ("icon-192.png", svg, 192, True), ("icon-512.png", svg, 512, True), ("icon-512-maskable.png", safe, 512, False)]
    with tempfile.TemporaryDirectory() as tmp:
        for name, source, size, transparent in jobs:
            path = os.path.join(PUBLIC, name)
            render(source, size, path, tmp, transparent)
            print(f"{name}: {size}x{size}, {os.path.getsize(path)} bytes")
        for width, height, scale in SPLASHES:
            path = os.path.join(PUBLIC, "splash", f"{width}x{height}.png")
            splash(width, height, scale, path, tmp)
            print(f"splash/{width}x{height}.png: {os.path.getsize(path)} bytes")


if __name__ == "__main__":
    main()
