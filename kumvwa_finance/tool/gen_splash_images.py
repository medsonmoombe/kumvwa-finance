"""Generates the native splash and app-icon artwork from the brand mark.

Source:  assets/brand/kumvwa-finance.png -- the KUMVWA mark: a gold K with a
         growth arrow on a navy rounded tile. The gold glyphs are lifted off the
         tile so every output is the mark itself, not a picture of a tile.

Outputs:
  assets/brand/splash_logo.png          gold mark, transparent -- iOS, Android
                                        < 12 and the web splash.
  assets/brand/splash_mark.png          the mark on a 1152px canvas, sized to
                                        survive the circle Android 12+ masks its
                                        splash icon to.
  assets/brand/icon_1024.png            the mark centred on brand navy, filling
                                        the canvas -- iOS and legacy Android.
  assets/brand/icon_foreground_1024.png the mark alone, inside the adaptive
                                        icon's safe zone.

Regenerate the platform files afterwards:
  dart run flutter_native_splash:create
  dart run flutter_launcher_icons

Run from the project root:  python tool/gen_splash_images.py
Requires: Pillow (pip install pillow)
"""

from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets" / "brand"
SOURCE = BRAND / "kumvwa-finance.png"

# Brand navy behind the mark on the icon, and the splash's flat background
# colour. Keep this in step with `flutter_native_splash.color` and
# `flutter_launcher_icons.adaptive_icon_background` in pubspec.yaml.
BRAND_NAVY = (0x0D, 0x2C, 0x6E)

# Source pixels land in the xxxhdpi bucket, so a 600px mark draws ~150dp wide.
SPLASH_WIDTH = 600

# Android 12+ clips the icon to a circle centred in the middle two thirds of the
# canvas (768px of 1152), so the art must fit inside that circle.
MARK_CANVAS = 1152
MARK_CIRCLE = MARK_CANVAS * 2 / 3

ICON_CANVAS = 1024
# The mark on the icon canvas. 66% keeps it clear of both iOS's rounded-rect
# mask and Android's adaptive-icon safe zone.
ICON_ART = 0.66


def _gold_mask(image: Image.Image) -> Image.Image:
    """Alpha mask of the gold glyphs.

    Gold is the only warm colour on the sheet: the tile is blue (its red channel
    never rises) and the margin is white (no red/blue separation). The 1px blur
    feathers the threshold so the scaled-down mark has no stair-stepped edge.
    """
    rgb = image.convert("RGB")
    width, height = rgb.size
    src = rgb.load()
    mask = Image.new("L", (width, height), 0)
    out = mask.load()
    for y in range(height):
        for x in range(width):
            r, g, b = src[x, y]
            if r > 110 and g > 80 and (r - b) > 25:
                out[x, y] = 255
    return mask.filter(ImageFilter.GaussianBlur(1))


def _gold_mark() -> Image.Image:
    """The gold mark alone, transparent, cropped to its own artwork box."""
    source = Image.open(SOURCE).convert("RGB")
    mask = _gold_mask(source)
    art = Image.new("RGBA", source.size, (0, 0, 0, 0))
    art.paste(source, (0, 0), mask)
    return art.crop(mask.getbbox())


def _resized(mark: Image.Image, width: int) -> Image.Image:
    height = round(mark.height * width / mark.width)
    return mark.resize((width, height), Image.LANCZOS)


def gen_splash_logo(path: Path, mark: Image.Image) -> None:
    _resized(mark, SPLASH_WIDTH).save(path)


def gen_splash_mark(path: Path, mark: Image.Image) -> None:
    """The mark at the largest size that survives Android 12's circle mask.

    A w x h rectangle centred in a circle of diameter d fits when
    sqrt((w/2)^2 + (h/2)^2) <= d/2.
    """
    ratio = mark.height / mark.width
    # The 2px is slack for integer rounding once the art is centred.
    width = int(MARK_CIRCLE / (1 + ratio**2) ** 0.5) - 2
    canvas = Image.new("RGBA", (MARK_CANVAS, MARK_CANVAS), (0, 0, 0, 0))
    art = _resized(mark, width)
    canvas.alpha_composite(art, ((MARK_CANVAS - art.width) // 2, (MARK_CANVAS - art.height) // 2))
    canvas.save(path)


def gen_icon(path: Path, mark: Image.Image) -> None:
    """Full-bleed brand navy with the mark centred. iOS masks the corners."""
    canvas = Image.new("RGBA", (ICON_CANVAS, ICON_CANVAS), BRAND_NAVY + (255,))
    art = _resized(mark, int(ICON_CANVAS * ICON_ART))
    canvas.alpha_composite(art, ((ICON_CANVAS - art.width) // 2, (ICON_CANVAS - art.height) // 2))
    # No alpha: `remove_alpha_ios` would flatten it anyway, and a launcher icon
    # has no business being translucent.
    canvas.convert("RGB").save(path)


def gen_foreground(path: Path, mark: Image.Image) -> None:
    """Transparent adaptive-icon foreground; the launcher supplies the navy."""
    canvas = Image.new("RGBA", (ICON_CANVAS, ICON_CANVAS), (0, 0, 0, 0))
    art = _resized(mark, int(ICON_CANVAS * ICON_ART))
    canvas.alpha_composite(art, ((ICON_CANVAS - art.width) // 2, (ICON_CANVAS - art.height) // 2))
    canvas.save(path)


if __name__ == "__main__":
    mark = _gold_mark()
    outputs = {
        "splash_logo.png": gen_splash_logo,
        "splash_mark.png": gen_splash_mark,
        "icon_1024.png": gen_icon,
        "icon_foreground_1024.png": gen_foreground,
    }
    for name, generate in outputs.items():
        target = BRAND / name
        generate(target, mark)
        print(f"Wrote {target}")
