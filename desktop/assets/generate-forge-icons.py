"""Reproduce Manbo Forge's vector and Windows icon layers from local geometry.

Requires Pillow only for rasterization. No network or source image editing.
The design is the approved folded-M ribbon on a graphite rounded square.
"""
from pathlib import Path
from io import BytesIO
import struct
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent
BG = "#242424"
RADIUS = 126
# Draw the two legs and folded creases behind the orange ribbon.
PATHS = (
    ("#E85C0C", ((80, 222), (168, 270), (168, 348), (80, 400))),
    ("#E85C0C", ((432, 222), (344, 270), (344, 348), (432, 400))),
    ("#963B12", ((80, 222), (168, 270), (168, 301))),
    ("#963B12", ((432, 222), (344, 270), (344, 301))),
    ("#FF933F", ((80, 128), (256, 222), (256, 320), (80, 224))),
    ("#FF8838", ((256, 222), (432, 128), (432, 224), (256, 320))),
)
SMALL_PATHS = (
    ("#E85C0C", ((64, 222), (176, 279), (176, 352), (64, 400))),
    ("#E85C0C", ((448, 222), (336, 279), (336, 352), (448, 400))),
    ("#FF933F", ((64, 128), (256, 222), (256, 320), (64, 224))),
    ("#FF8838", ((256, 222), (448, 128), (448, 224), (256, 320))),
)
SIZES = (16, 24, 32, 48, 64, 96, 128, 256)


def vector_mark():
    return "".join(
        f'<path fill="{fill}" d="M' + " ".join(f"{x} {y}" for x, y in points) + 'Z"/>'
        for fill, points in PATHS
    )


def create_svg():
    mark = vector_mark()
    asset = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
        f'<rect width="512" height="512" rx="{RADIUS}" fill="{BG}"/>{mark}</svg>'
    )
    (OUT / "forge-icon.svg").write_text(asset + "\n", encoding="utf-8")
    (OUT / "forge-mark.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="80 128 352 272">' + mark + "</svg>\n",
        encoding="utf-8",
    )


def icon(size: int) -> Image.Image:
    # Supersampled vector rasterization. Tiny taskbar layers omit the narrow
    # crease shadows and expand the folded M by one pixel overall for clarity.
    scale = size * 8
    pix = scale / 512
    im = Image.new("RGBA", (scale, scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    draw.rounded_rectangle((0, 0, scale - 1, scale - 1), radius=RADIUS * pix, fill=BG)
    for fill, points in (SMALL_PATHS if size <= 24 else PATHS):
        draw.polygon([(round(x * pix), round(y * pix)) for x, y in points], fill=fill)
    return im.resize((size, size), Image.Resampling.LANCZOS)


def create_ico(images: dict[int, Image.Image]) -> None:
    payloads = []
    for image in images.values():
        stream = BytesIO()
        image.save(stream, "PNG", optimize=True)
        payloads.append(stream.getvalue())
    offset = 6 + 16 * len(images)
    directory = []
    for size, blob in zip(images, payloads):
        dim = size if size < 256 else 0
        directory.append(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)
    (OUT / "forge-icon.ico").write_bytes(
        struct.pack("<HHH", 0, 1, len(images)) + b"".join(directory + payloads)
    )


if __name__ == "__main__":
    create_svg()
    layers = {size: icon(size) for size in SIZES}
    icon(512).save(OUT / "forge-icon.png", optimize=True)
    layers[256].save(OUT / "forge-icon-256.png", optimize=True)
    create_ico(layers)
    with Image.open(OUT / "forge-icon.ico") as ico:
        assert ico.ico.sizes() == {(s, s) for s in SIZES}
        assert all(ico.ico.getimage((s, s)).mode == "RGBA" for s in SIZES)
    print("Manbo Forge assets:", ", ".join(map(str, SIZES)), "ICO sizes; PNG 256/512; SVG")
