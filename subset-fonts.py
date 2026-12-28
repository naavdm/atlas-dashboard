"""Reproduce the optional WOFF2 Latin subsets with fonttools 4.69.1 and brotli 1.2.0.

These files are checked in. Building, installing and running Atlas require no Python
font modules. Keep the originals and both OFL licenses beside the subsets.
"""
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

base = Path(__file__).parent / "public" / "fonts"
latin = "U+0000-017F,U+0300-036F,U+2000-206F,U+2082,U+20AC,U+2122,U+2190-2199,U+2212,U+2248,U+2264-2265,U+2318,U+25CB,U+2610-2612,U+2705,U+2713-2714,U+FEFF,U+FFFD"


def make(original):
    font = TTFont(original, recalcTimestamp=False)
    mapping = font.getBestCmap()
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.recalc_timestamp = False
    s = subset.Subsetter(options=opts)
    keep = set(subset.parse_unicodes(latin)) & set(mapping)
    s.populate(unicodes=keep)
    s.subset(font)
    font.flavor = "woff2"
    target = original.with_name(original.stem + "-latin-v1.woff2")
    font.save(target)
    result = TTFont(target)
    assert keep == set(result.getBestCmap())
    # No dehinting or scaling. Preserve advances and bearings.
    source = TTFont(original)
    for cp in keep:
        assert source["hmtx"][mapping[cp]] == result["hmtx"][result.getBestCmap()[cp]]
    print(target.name, len(keep), target.stat().st_size)


if __name__ == "__main__":
    for w in ("Regular", "Medium", "SemiBold"):
        make(base / "inter" / ("Inter-" + w + ".woff2"))
    make(base / "rajdhani" / "Rajdhani-SemiBold.ttf")
