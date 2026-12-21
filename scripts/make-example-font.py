"""构建内置示例中文子集字体（Noto Sans SC, SIL OFL 1.1）。
用法: python scripts/make-example-font.py
输出: public/fonts/TouchUI-Example-CN.otf 与 src/generated/exampleFontData.ts
"""
from pathlib import Path
import base64
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "vendor" / "fonts" / "NotoSansSC-Regular.otf"
OUT_DIR = ROOT / "public" / "fonts"
OUT_DIR.mkdir(parents=True, exist_ok=True)
OUT = OUT_DIR / "TouchUI-Example-CN.otf"

import re
# 从示例工程与默认控件定义中提取所有字符：保证示例界面、以及新建控件时默认文字用到的中文都包含在子集字体内
SOURCES = [ROOT / "src" / "core" / "example.ts", ROOT / "src" / "core" / "defaults.ts"]
EXTRA = set(
    " 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"
    "，。、；：？！（）【】《》“”‘’…—·℃℉％°±×÷≤≥≠→←↑↓•退格"
)
charset = set(EXTRA)
for f in SOURCES:
    text = f.read_text(encoding="utf-8")
    for ch in text:
        if ord(ch) >= 0x20:
            charset.add(ch)
CHARS = sorted(c for c in charset if ord(c) >= 0x20)

args = [
    sys.executable, "-m", "fontTools.subset", str(SRC),
    f"--output-file={OUT}",
    "--text=" + "".join(CHARS),
    "--layout-features=*",
    "--no-hinting",
    "--desubroutinize",
]
subprocess.check_call(args)

data = base64.b64encode(OUT.read_bytes()).decode("ascii")
target = ROOT / "src" / "generated" / "exampleFontData.ts"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(
    "// 自动生成：Noto Sans SC 子集（SIL OFL 1.1），仅包含示例界面用到的字符与 ASCII。\n"
    "// 重新生成：python scripts/make-example-font.py\n"
    f"export const EXAMPLE_FONT_DATA_URL = 'data:font/otf;base64,{data}';\n"
    f"export const EXAMPLE_FONT_SIZE_BYTES = {OUT.stat().st_size};\n",
    encoding="utf-8",
)
print(f"subset font: {OUT.stat().st_size} bytes, chars={len(CHARS)}, dataUrl chars={len(data)}")
