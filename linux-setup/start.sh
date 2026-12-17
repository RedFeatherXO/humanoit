#!/bin/bash
# Start Humanoit companion + editor (Linux patches applied, see linux-patches.patch)
cd ~/workspace/humanoit
HUMANOIT_CHARACTER_PYTHON=$PWD/.venv-pw/bin/python setsid nohup npm run companion > /tmp/companion.log 2>&1 < /dev/null &
HUMANOIT_PACKAGES_ROOT=$HOME/Humanoit/PrivateAssets/Companion/Packages setsid nohup npm run dev > /tmp/editor.log 2>&1 < /dev/null &
echo "companion http://127.0.0.1:5868  editor http://127.0.0.1:5848/editor (build ~60s)"
