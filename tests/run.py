"""Quick test run: only the test files that belong to the changed files, in parallel, one line when all is well.

  python tests/run.py            tests for the changes since origin/main (committed or not)
  python tests/run.py --all      everything, before a push
  python tests/run.py bridge     test files with this text in their name"""
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TESTS = sorted(p for p in (ROOT / 'tests').iterdir() if re.fullmatch(r'test_\w+\.py|\w+\.test\.cjs', p.name))


def changed():
    def git(*args):
        return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
    return {*git('diff', '--name-only', 'origin/main'), *git('ls-files', '--others', '--exclude-standard')}


def select(files):
    """Test files that changed or that name a changed file or module."""
    names = {name for f in map(Path, files) if f.parts[0] in ('src', 'scripts', 'deploy', 'launcher')
             for name in (f.name, f.stem if f.suffix == '.py' else f.name)}
    pattern = re.compile(r'\b(' + '|'.join(map(re.escape, sorted(names))) + r')\b') if names else None
    return [t for t in TESTS if f'tests/{t.name}' in files or pattern and pattern.search(t.read_text(encoding='utf-8'))]


def run(test):
    command = ['node', str(test)] if test.suffix == '.cjs' else [sys.executable, '-B', '-m', 'unittest', f'tests.{test.stem}']
    done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace')
    text = done.stdout + done.stderr
    count = re.search(r'Ran (\d+) test', text)
    return test.name, done.returncode, int(count[1]) if count else 1, text


def main(args):
    if args == ['--all']: tests = TESTS
    elif args: tests = [t for t in TESTS if any(a in t.name for a in args)]
    else: tests = select(changed())
    if not tests:
        print('no tests for these changes' if not args else 'no such test file')
        return 1 if args else 0
    start = time.monotonic()
    with ThreadPoolExecutor(8) as pool: results = list(pool.map(run, tests))
    failed = [r for r in results if r[1]]
    for name, _, _, text in failed: print(f'--- {name}\n{text.strip()[-3000:]}\n')
    print(f'{"FAILED: " + ", ".join(r[0] for r in failed) if failed else "OK"}, {sum(r[2] for r in results)} tests in {len(tests)} files, {time.monotonic() - start:.1f} s')
    return 1 if failed else 0


if __name__ == '__main__': sys.exit(main(sys.argv[1:]))
