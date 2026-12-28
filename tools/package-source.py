"""Package reviewable source and demo evidence; exclude all local runtime data."""
from pathlib import Path
import os
import zipfile

root = Path(__file__).resolve().parents[1]
target = root / 'DomDekor-source.zip'
skip_dirs = {'data', 'node_modules', 'dist', 'archive', '__pycache__', '.git', '.venv'}
skip_files = {'.env', 'LOCAL_DEMO.md', 'dfd-detail.png', 'DomDekor_Homework1_2_3.pdf'}
files = []
for directory, dirs, names in os.walk(root):
    dirs[:] = sorted(d for d in dirs if d not in skip_dirs)
    for name in sorted(names):
        if name in skip_files or name.endswith(('.zip', '.pyc', '-audit.png')) or name.startswith(('source-page-', 'review-', 'debug-')):
            continue
        path = Path(directory) / name
        assert path.resolve().is_relative_to(root)
        files.append(path)
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for file in files:
        archive.write(file, Path('domdekor') / file.relative_to(root))
with zipfile.ZipFile(target) as archive:
    assert not any(any(x in name.split('/') for x in skip_dirs) or name.endswith('/.env') for name in archive.namelist())
print(f'Clean source archive: {len(files)} files; no databases, local .env, dependencies or retired code.')
