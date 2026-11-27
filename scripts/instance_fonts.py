#!/usr/bin/env python3
"""Instance variable Google Fonts into static Regular/Bold TTFs with clean
name tables, then stage every font into public/fonts."""
import os
import shutil
from fontTools import ttLib
from fontTools.varLib import instancer

SRC = "/tmp/fonts"
OUT = "/home/z/my-project/public/fonts"

VARS = {
    "Montserrat-VF": "Montserrat",
    "Oswald-VF": "Oswald",
    "Roboto-VF": "Roboto",
    "Raleway-VF": "Raleway",
    "Lora-VF": "Lora",
    "PlayfairDisplay-VF": "Playfair Display",
    "Merriweather-VF": "Merriweather",
    "Caveat-VF": "Caveat",
    "DancingScript-VF": "Dancing Script",
}

# copy straight through (already static, proper names)
STATICS = [
    "Anton-Regular", "BebasNeue-Regular", "ArchivoBlack-Regular",
    "Bungee-Regular", "Righteous-Regular", "Creepster-Regular",
    "PatrickHand-Regular", "Pacifico-Regular", "Lobster-Regular",
    "Poppins-Regular", "Poppins-Bold",
]


def set_names(font: ttLib.TTFont, family: str, subfamily: str, ps: str):
    name = font["name"]
    # wipe legacy/typographic family names so only the classic pair remains
    for nid in (1, 2, 4, 6, 16, 17, 18, 20, 21, 22):
        name.removeNames(nameID=nid)
    for plat, enc, lang in ((3, 1, 0x409), (1, 0, 0)):
        name.setName(family, 1, plat, enc, lang)
        name.setName(subfamily, 2, plat, enc, lang)
        name.setName(f"{family} {subfamily}".replace(" Regular", "") or family, 4, plat, enc, lang)
        name.setName(ps, 6, plat, enc, lang)


def apply_weight(font: ttLib.TTFont, weight: int):
    os2 = font["OS/2"]
    os2.usWeightClass = weight
    head = font["head"]
    if weight >= 600:
        head.macStyle |= 0x1
        os2.fsSelection = (os2.fsSelection & ~0x40) | 0x20
    else:
        head.macStyle &= ~0x1
        os2.fsSelection = (os2.fsSelection & ~0x20) | 0x40


def instance(src: str, family: str, weight: int, out_name: str):
    font = ttLib.TTFont(os.path.join(SRC, src + ".ttf"))
    limits = {}
    for axis in font["fvar"].axes:
        if axis.axisTag == "wght":
            limits["wght"] = weight
        else:
            limits[axis.axisTag] = axis.defaultValue  # pin others at default
    instancer.instantiateVariableFont(font, limits, inplace=True, updateFontNames=False)
    sub = "Bold" if weight >= 600 else "Regular"
    ps = family.replace(" ", "") + ("-" + sub if sub == "Bold" else "-Regular")
    apply_weight(font, weight)
    set_names(font, family, sub, ps)
    # drop STAT so fontconfig doesn't relabel the instances
    if "STAT" in font:
        del font["STAT"]
    path = os.path.join(OUT, out_name + ".ttf")
    font.save(path)
    print("instanced", out_name)


def main():
    os.makedirs(OUT, exist_ok=True)
    for s in STATICS:
        shutil.copyfile(os.path.join(SRC, s + ".ttf"), os.path.join(OUT, s + ".ttf"))
        print("copied", s)
    for src, family in VARS.items():
        stem = family.replace(" ", "")
        instance(src, family, 400, stem + "-Regular")
        instance(src, family, 700, stem + "-Bold")


if __name__ == "__main__":
    main()
