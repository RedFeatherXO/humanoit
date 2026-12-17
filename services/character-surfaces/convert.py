"""Generate Humanoit surface files in a private, disposable working directory.

Inputs are the exact licensed textures listed by the surface recipe. This is a
reader for those layouts, not a general-purpose UAsset importer. No engine
installation, original extraction scripts or network connection is used.
"""
from runpy import run_path
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import struct
import sys
import zlib

import numpy as np
from PIL import Image, features
from scipy.ndimage import map_coordinates


# Isolated Python omits the script directory from its import path.
blocks = run_path(str(Path(__file__).resolve().with_name("blocks.py")))
require = blocks["require"]


# (format, byte count) -> (height, width, rows per vertical delta reset).
# All columns reset on the same rows in this fixed set of texture layouts.
LAYOUTS = {
    ("gray", 4096**2): (4096, 4096, 8),
    ("gray", 2048**2): (2048, 2048, 16),
    ("bgra", 4 * 2048**2): (2048, 2048, 32),
    ("bgra", 4 * 1024**2): (1024, 1024, 32),
    ("bgra", 4 * 500**2): (500, 500, 72),
    ("bgra", 4 * 256**2): (256, 256, 128),
    ("bgra", 4 * 512 * 256): (256, 512, 64),
    ("wide", 8 * 1024**2): (1024, 1024, 64),
}


def image_plane(texture, decode):
    require(b"TSCF_UEDELTA" in texture)
    fmt, = [name for tag, name in [(b"TSF_G8", "gray"), (b"TSF_BGRA8", "bgra"),
                                   (b"TSF_RGBA16", "wide")] if tag in texture]
    encoded = blocks["pixels_from_blocks"](texture, decode)
    height, width, reset = LAYOUTS[fmt, len(encoded)]
    values = np.frombuffer(encoded, "<u2" if fmt == "wide" else "u1").reshape(height, width, -1)
    for top in range(0, height, reset):
        band = values[top:top + reset]
        if fmt == "wide":
            np.subtract(band[1:], 0x8080, out=band[1:])
        np.cumsum(band, axis=0, dtype=values.dtype, out=band)
    if fmt == "bgra":
        values[:, :, [0, 2]] = values[:, :, [2, 0]]
    return values


def binary(data, level):
    # Fix metadata across Python versions. Preserve the macOS OS marker of
    # the existing Humanoit gzip archives even on Windows.
    stream = zlib.compressobj(level, zlib.DEFLATED, -15)
    payload = stream.compress(data) + stream.flush()
    return b"\x1f\x8b\x08\0\0\0\0\0\0\x13" + payload + struct.pack("<II", zlib.crc32(data), len(data))


def encoded(image, fmt, **options):
    result = BytesIO()
    if fmt == "PNG":
        pass #
    image.save(result, format=fmt, **options)
    return result.getvalue()


def normal_map(xy):
    pair = xy[..., :2].astype(np.float32) / 127.5 - 1
    depth = np.sqrt((1 - np.square(pair).sum(-1)).clip(min=0))
    return np.dstack((pair, depth))


def combine_normals(base, detail, amount):
    """Blend tangent-space normals after scaling the detail from neutral."""
    axis = np.array([0., 0., 1.])
    top = base + axis
    bottom = (detail - axis) * amount + axis
    bottom[..., :2] *= -1
    blended = top * (top * bottom).sum(-1, keepdims=True) - top[..., 2:3] * bottom
    return blended / np.linalg.norm(blended, axis=-1, keepdims=True).clip(min=1e-7)


def dental_relief(texture, masks, surface):
    """Bake constant layers in bands to avoid several full-sized float64 maps."""
    base, bevel, fine, grain = [texture(name) for name in (
        "T_Teeth_Normal", "T_Teeth_SharpNormal", "T_Teeth_DetailNormal", "T_MicroDetail001_N")]
    side = 2048
    border = Image.fromarray(surface[..., 1]).resize((side, side), Image.Resampling.BILINEAR)
    edges = np.asarray(border)
    out = np.empty((side, side, 3), np.uint8)
    u = np.arange(side, dtype=np.float32)[None, :] + .5
    for y in range(0, side, 64):
        rows = slice(y, y + 64)
        enamel = masks[rows, :, 0].astype(np.float32) / 255
        gums = masks[rows, :, 3].astype(np.float32) / 255
        coverage = (enamel * (1 - gums))[..., None]
        main = normal_map(base[rows])
        sharp = combine_normals(main, normal_map(bevel[rows]), edges[rows, :, None] / 255)
        main = (1 - coverage) * main + coverage * sharp
        main = combine_normals(main, normal_map(fine[rows]), 1 - coverage / 2)

        # Periodic bilinear sampling at the source texel centers.
        v = np.arange(y, y + 64, dtype=np.float32)[:, None] + .5
        repeats = (10 - 7.5 * enamel) * (1 - gums) + gums
        uv = [v * repeats / 2 - .5, u * repeats / 2 - .5]
        samples = np.dstack([map_coordinates(grain[..., k], uv, order=1, mode="grid-wrap") for k in (0, 1)])
        final = combine_normals(main, normal_map(samples), .5 - .3 * coverage)
        final[..., 1] *= -1
        out[rows] = np.rint((final + 1) * 127.5).clip(0, 255)
    return out


class Surfaces:
    def __init__(self, inputs, decode):
        self.inputs = inputs
        self.decode = decode

    def read(self, name):
        item = self.inputs[name]
        with Path(item["path"]).open("rb") as source:
            data = source.read(item["bytes"] + 1)
        require(len(data) == item["bytes"] and sha256(data).hexdigest() == item["sha256"])
        return data

    def texture(self, name):
        return image_plane(self.read(name + ".uasset"), self.decode)

    def icon(self, name):
        return Image.open(BytesIO(self.read(name)), formats=["PNG"])

    def makeup(self):
        for name in self.inputs:
            stem = Path(name).stem
            if not name.endswith(".uasset") or not ("Makeup_" in stem or stem.startswith("T_Foundation")):
                continue
            foundation = stem.startswith("T_Foundation")
            style = "Foundation" if foundation else stem.rsplit("_", 1)[1]
            # Scalar blush/lip masks and the red-green lanes of color masks
            # are stored as row differences modulo 256.
            mask = self.texture(stem)[:, :, :2]
            deltas = np.empty_like(mask)
            deltas[0] = mask[0]
            np.subtract(mask[1:], mask[:-1], out=deltas[1:])
            yield style + ".bin", binary(deltas.tobytes(), 6)
            if not foundation:
                icon = self.icon(style + ".png")
                icon.thumbnail((224, 224), Image.Resampling.LANCZOS)
                yield style + ".webp", encoded(icon, "WEBP", quality=95, method=6)

    def eyes(self):
        palette = self.texture("T_iris_color_picker")
        yield "picker.png", encoded(Image.fromarray(palette), "PNG")
        yield "picker.bin", binary(palette.tobytes(), 4)
        yield "tear-normal.png", encoded(Image.fromarray(self.texture("T_lacrimal_N")[..., :3]), "PNG")
        def reduce_rgb(name):
            image = Image.fromarray(self.texture(name))
            return image.resize((1024, 1024), Image.Resampling.LANCZOS).convert("RGB").tobytes()
        yield "sclera.bin", binary(reduce_rgb("T_EyeSclera_D") + reduce_rgb("T_Veins_D"), 4)
        for n in range(1, 13):
            image = Image.fromarray(self.texture(f"T_EyePreset_{n:03}"))
            preview = image.resize((196, 196), Image.Resampling.LANCZOS)
            yield f"preset-{n:02}.webp", encoded(preview, "WEBP", quality=94)
        for n, code in enumerate("ABCDEFGHI", 1):
            color = self.texture(f"T_Iris_{code}_M")
            normal = self.texture(f"T_{'Iris' if n == 1 else 'iris'}_{code}_N")
            # Round 16-bit values to 8-bit, omitting the redundant Z component.
            packed = ((normal[..., [0, 1, 3]].astype(np.uint32) + 128) // 257).astype(np.uint8)
            yield f"iris-{n}.bin", binary(color.tobytes() + packed.tobytes(), 4)
            value = (color[..., 0].astype(np.float32) - 35) * 1.5 + color[..., 1] * .17
            display = np.clip(value, 0, 255) * (color[..., 3] / 255)
            icon = Image.fromarray(display.astype(np.uint8)).resize((142, 142), Image.Resampling.LANCZOS)
            yield f"pattern-{n}.webp", encoded(icon, "WEBP", quality=95)

    def materials(self):
        masks = self.texture("T_Teeth_Masks_001")
        surface = self.texture("T_Teeth_Masks_002")
        yield "albedo", self.texture("T_Teeth_BaseColor")[..., :3]
        yield "structure", masks[..., [0, 1, 3]]
        yield "surface", surface[..., :3]
        yield "detail", dental_relief(self.texture, masks, surface)
        yield "hair", self.texture("T_HairColorImage")[..., :3]
        yield "teeth", np.asarray(self.icon("teeth-preview.PNG").convert("RGBA"))
        for title, variant, thumbnail in (
            ("LongCurl", "L_Curl", "LongCurl"),
            ("LongSlightCurl", "L_SlightCurl", "SlightCurl"),
            ("LongThickCurl", "L_ThickCurl", "ThickCurl"),
            ("ShortFine", "S_Fine", "ShortFine"),
            ("ShortSparse", "S_Sparse", "Sparse"),
            ("ShortThin", "S_Thin", "Thin"),
        ):
            yield title, self.texture(f"T_Eyelashes_{variant}_Coverage")[..., 0]
            yield title + "-preview", np.asarray(self.icon(thumbnail + ".png").convert("RGBA"))


def generate(job, decode):
    surfaces = Surfaces(job["inputs"], decode)
    def emit(key, data):
        # Only numbered filenames are allowed in the private working directory.
        with Path(str(job["outputs"].index(key))).open("xb") as output:
            output.write(data)

    for folder, products in [("makeup", surfaces.makeup()), ("eyes", surfaces.eyes())]:
        for filename, payload in products:
            emit(f"Runtime/epic/{folder}/{filename}", payload)
    inventory = {}
    for key, array in surfaces.materials():
        payload = encoded(Image.fromarray(array), "PNG", compress_level=5)
        emit(f"Runtime/epic/head-material/{key}.png", payload)
        inventory[key] = dict(bytes=len(payload), pixels=sha256(array.tobytes()).hexdigest(),
                              shape=array.shape, sha256=sha256(payload).hexdigest())
    emit("Tables/portrait/head-textures.json", (json.dumps(inventory, indent=2) + "\n").encode())


if __name__ == "__main__":
    require(features.check("webp"))
    unpack = blocks["decoder"]()
    if sys.argv[1:] != ["--check"]:
        generate(json.load(sys.stdin), unpack)
