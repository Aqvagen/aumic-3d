"""Pure path/name/PNG-header tests: never import bpy or convert a mesh."""
import importlib.util
import struct
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "obj_input", Path(__file__).resolve().parents[1] / "tools" / "blender_obj_to_rig_input.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class TestObjInputPreflight(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.obj = self.root / "Meshy source.obj"
        self.obj.write_text("o fixture\n", encoding="ascii")
        self.images = {}
        # Header only: preflight deliberately does not claim full PNG decoding.
        header = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR"
        header += struct.pack(">II", 64, 32) + b"\x08\x02\0\0\0" + b"\0" * 4
        for kind in mod.TEXTURE_SUFFIXES:
            p = self.root / f"Meshy_{kind}.png"
            p.write_bytes(header)
            self.images[kind] = p
        self.out = self.root / "prepared"

    def args(self, *extra):
        flags = ["--obj", str(self.obj), "--name", "cross", "--out-dir", str(self.out)]
        for kind, image in self.images.items():
            flags += ["--" + kind, str(image)]
        return mod.parse_args(flags + list(extra))

    def test_renaming_and_dimensions_no_writes(self):
        before = set(self.root.iterdir())
        plan = mod.preflight(self.args("--preflight"))
        self.assertEqual(plan["names"], {"base": "cross.png", "normal": "cross_normal.png",
                                         "roughness": "cross_roughness.png", "metallic": "cross_metallic.png"})
        self.assertEqual(plan["dimensions"]["normal"], [64, 32])
        self.assertEqual(set(self.root.iterdir()), before)

    def test_existing_destination_rejected(self):
        self.out.mkdir()
        old = self.out / "cross.fbx"
        old.write_bytes(b"existing")
        with self.assertRaises(FileExistsError):
            mod.preflight(self.args())
        self.assertEqual(old.read_bytes(), b"existing")

    def test_missing_and_duplicate_texture_rejected(self):
        with self.assertRaises(FileNotFoundError):
            mod.preflight(self.args("--normal", str(self.root / "missing.png")))
        with self.assertRaises(ValueError):
            mod.preflight(self.args("--normal", str(self.images["base"])))

    def test_wrong_png_header_rejected(self):
        self.images["metallic"].write_bytes(b"not png")
        with self.assertRaises(ValueError):
            mod.preflight(self.args())

    def test_bad_name_and_axes_rejected(self):
        for name in ("../escape", "NUL", "bad name", "cross.fbx"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                mod.preflight(self.args("--name", name))
        with self.assertRaises(ValueError):
            mod.preflight(self.args("--source-forward", "NEGATIVE_Y", "--source-up", "Y"))

    def test_invalid_height_and_missing_parent_rejected(self):
        with self.assertRaises(ValueError):
            mod.preflight(self.args("--height", "nan"))
        with self.assertRaises(FileNotFoundError):
            mod.preflight(self.args("--out-dir", str(self.root / "missing" / "prepared")))

    def test_copy_exclusive_never_overwrites(self):
        dest = self.root / "copied.png"
        mod.copy_exclusive(self.images["base"], dest)
        with self.assertRaises(FileExistsError):
            mod.copy_exclusive(self.images["normal"], dest)
        self.assertEqual(dest.read_bytes(), self.images["base"].read_bytes())


if __name__ == "__main__":
    unittest.main()
