import base64
import os
import subprocess
import sys

code_b64 = os.environ.get("CODE_B64", "")
if code_b64:
    code = base64.b64decode(code_b64).decode("utf-8")
else:
    code = 'print("Hello Thinker! Il runner isolato funziona.")'

stdin_b64 = os.environ.get("STDIN_B64", "")
stdin_bytes = base64.b64decode(stdin_b64) if stdin_b64 else b""

script_path = "/tmp/main.py"
stdin_path = "/tmp/stdin.txt"
with open(script_path, "w", encoding="utf-8") as f:
    f.write(code)
with open(stdin_path, "wb") as f:
    f.write(stdin_bytes)

try:
    with open(stdin_path, "rb") as stdin_file:
        result = subprocess.run(
            [sys.executable, script_path],
            stdin=stdin_file,
            timeout=10,
            check=False,
        )
    sys.exit(result.returncode)
except subprocess.TimeoutExpired:
    print("Errore: tempo massimo di esecuzione (10s) superato.", file=sys.stderr)
    sys.exit(124)
