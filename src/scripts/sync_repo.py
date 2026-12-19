"""Copy the built site + source into the GitHub repo checkout (Cloudflare deploys from it).
Usage: python3 scripts/build_site.py && python3 scripts/sync_repo.py [repo_dir]"""
import os, shutil, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(ROOT), "hvac-repo")
SITE = os.path.join(ROOT, "dist", "site")
def fresh(dst):
    if os.path.exists(dst): shutil.rmtree(dst)
skip = shutil.ignore_patterns("__pycache__", "*.pyc", ".*", "node_modules")
# 1) deploy output: static files in public/, helper as the Worker script
fresh(os.path.join(REPO, "public"))
shutil.copytree(SITE, os.path.join(REPO, "public"), ignore=shutil.ignore_patterns("_worker.js", "_routes.json"))
shutil.copy(os.path.join(SITE, "_worker.js"), os.path.join(REPO, "worker.js"))
# 2) source, so the project survives outside this workspace
for d in ("app", "data", "scripts", "site", "report-receiver"):
    fresh(os.path.join(REPO, "src", d)); shutil.copytree(os.path.join(ROOT, d), os.path.join(REPO, "src", d), ignore=skip)
os.makedirs(os.path.join(REPO, "src", "docs"), exist_ok=True)
for f in os.listdir(ROOT):
    if f.endswith(".md"): shutil.copy(os.path.join(ROOT, f), os.path.join(REPO, "src", "docs", f))
print("synced to", REPO)
