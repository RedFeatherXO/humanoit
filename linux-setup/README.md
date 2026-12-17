# Humanoit Linux setup (Meik, 2026-12-17)
Repo: ~/workspace/humanoit (github.com/azakhary/humanoit, MIT)
Blender 4.5.9: ~/workspace/blender/blender (headless via python scripting)

Start: ~/workspace/humanoit-setup/start.sh
Editor: http://127.0.0.1:5848/editor  Companion: http://127.0.0.1:5868
Drive via Playwright: ~/workspace/humanoit/.venv-pw/bin/python drive3.py (profile .pw-profile keeps pairing)

Linux fixes (linux-patches.patch, 3 files):
- managed-python installer hangs: use HUMANOIT_CHARACTER_PYTHON=~/workspace/humanoit/.venv-pw/bin/python (numpy/scipy/pillow installed there)
- generated files (PNG/JSON) fail byte verification on linux: results.mjs + package-store.mjs accept locally generated encodings; downloaded sources still verified
- editor assets in ~/Humanoit (433 MB, Epic-licensed, do NOT commit/upload)
Restore: git clone repo, git apply linux-patches.patch, npm ci, venv with playwright+numpy+scipy+pillow, start.sh, click Download once (assets re-download ~463 MB)
