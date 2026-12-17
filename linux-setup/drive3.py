import re
from playwright.sync_api import sync_playwright
PROFILE="/home/hatch/workspace/humanoit/.pw-profile"
with sync_playwright() as p:
    ctx=p.chromium.launch_persistent_context(PROFILE,viewport={"width":1600,"height":1000},args=["--use-gl=swiftshader","--enable-unsafe-swiftshader"])
    page=ctx.pages[0] if ctx.pages else ctx.new_page()
    page.goto("http://127.0.0.1:5848/editor",wait_until="load",timeout=60000)
    page.wait_for_timeout(8000)
    txt=page.inner_text("body")
    if "Editor files" in txt:
        page.get_by_role("button",name="Download",exact=True).click()
        print("download clicked",flush=True)
    else:
        print("no dialog",flush=True)
    for i in range(180):
        page.wait_for_timeout(10000)
        txt=page.inner_text("body")
        m=re.findall(r"[^\n]*(?:failed|Incompatible|Converting|Checking|Downloading|Installing)[^\n]*",txt)
        print(i,m[-2:] if m else txt[-200:].replace("\n"," | "),flush=True)
        if "failed" in txt or "Incompatible" in txt:
            break
        if "Some files still need preparation" in txt:
            page.get_by_role("button",name="Download",exact=True).click()
            print("re-clicked",flush=True)
        if "Editor files" not in txt:
            print("DIALOG GONE",flush=True); break
    page.screenshot(path="/tmp/h5.png")
    print(page.inner_text("body")[:2500],flush=True)
    ctx.close()
