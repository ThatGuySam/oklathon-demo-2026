#!/usr/bin/env python3
"""Fails if a package holds text from the computer that built it, or debug files. Changes nothing.

  check-package.py FOLDER TEXT...

Searches every file, name and link for each TEXT, as UTF-8 and UTF-16 and with both slash styles.
"""
import os
import sys
from pathlib import Path

if len(sys.argv) < 3 or not Path(sys.argv[1]).is_dir() or not all(sys.argv[2:]):
    sys.exit(__doc__)
folder = Path(sys.argv[1])
forms = {
    text: [style.encode(code) for style in {text.replace("\\", "/"), text.replace("/", "\\")} for code in ("utf-8", "utf-16-le")]
    for text in sys.argv[2:]
}

problems = []
files = 0
for path in sorted(folder.rglob("*")):
    name = path.relative_to(folder)
    if path.suffix.lower() in (".pdb", ".dsym"):
        problems.append(f"{name}: debug file")
    data = str(name).encode()
    if path.is_symlink():
        data += b"\n" + os.readlink(path).encode()
    elif path.is_file():
        data += b"\n" + path.read_bytes()
        files += 1
    for text, patterns in forms.items():
        if hits := sum(data.count(pattern) for pattern in patterns):
            problems.append(f"{name}: {text} ({hits})")

print("\n".join(problems) or f"No build paths or debug files in {files} files")
sys.exit(1 if problems or not files else 0)
