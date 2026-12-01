"""Record the current Git commit for the unpacked extension."""
import json
from datetime import datetime
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parent.parent
commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
commit_date = subprocess.check_output(["git", "show", "-s", "--format=%cI", "HEAD"], cwd=root, text=True).strip()
version = json.loads((root / "manifest.json").read_text())["version"]
(root / "build-info.json").write_text(json.dumps({"commit": commit, "commitDate": commit_date, "updatedAt": datetime.now().astimezone().isoformat(), "version": version, "local": True}) + "\n")
