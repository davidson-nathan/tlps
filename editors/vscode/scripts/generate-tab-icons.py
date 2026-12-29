"""Render the TLPS Explorer icons at 64px. Requires Pillow."""

from pathlib import Path

from PIL import Image, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "icons"
SCALE = 4


def render(filename, colors):
    image = Image.new("RGBA", (64 * SCALE, 64 * SCALE))
    draw = ImageDraw.Draw(image)

    def polygon(points, color):
        draw.polygon([(x * SCALE, y * SCALE) for x, y in points], fill=color)

    pink, purple, gold = colors
    # The lower layers have open centers so the gaps remain visible at 16px.
    polygon([(3, 42), (12, 37), (32, 49), (52, 37), (61, 42), (32, 60)], gold)
    polygon([(3, 30), (12, 25), (32, 37), (52, 25), (61, 30), (32, 48)], purple)
    polygon([(32, 3), (61, 20), (32, 36), (3, 20)], pink)
    image = image.resize((64, 64), Image.Resampling.LANCZOS)
    image.save(ICONS / filename, optimize=True)


if __name__ == "__main__":
    render("tlps-light-tab.png", ("#c63b78", "#8050ba", "#a76a00"))
    render("tlps-dark-tab.png", ("#ff82b6", "#b991f5", "#ffcc40"))
